const DEFAULT_ENDPOINTS = {
  init: '/init',
  chunk: '/upload',
  check: '/check',
  merge: '/merge',
}

/** 跨页面 / 断电恢复：内存会话 */
const sessionStore = new Map()

const INTERRUPTED_STATUSES = new Set([
  CHUNK_STATUS.UPLOADING,
  CHUNK_STATUS.HASHING,
])

const RESUMABLE_STATUSES = new Set([
  CHUNK_STATUS.WAITING,
  CHUNK_STATUS.PAUSED,
  CHUNK_STATUS.ERROR,
])

function normalizeFileItem(raw) {
  const filePath = raw.path || raw.url || raw.tempFilePath || raw.persistPath || ''
  const fileName = raw.name || raw.fileName || filePath.split('/').pop() || 'file'
  return {
    uid: raw.uid || createFileUid(),
    name: fileName,
    fileName,
    size: raw.size || 0,
    url: raw.url || filePath,
    path: filePath,
    persistPath: raw.persistPath || '',
    storeType: raw.storeType || '',
    file: raw.file || null,
    status: raw.status || CHUNK_STATUS.WAITING,
    progress: raw.progress || 0,
    fileId: raw.fileId || '',
    filePath: raw.filePath || '',
    fileUrl: raw.fileUrl || '',
    error: raw.error || '',
    hash: raw.hash || '',
    uploadId: raw.uploadId || '',
  }
}

function itemFromCache(cache, chunkSize) {
  return normalizeFileItem({
    uid: cache.persistUid || createFileUid(),
    name: cache.fileName,
    fileName: cache.fileName,
    size: cache.fileSize,
    path: cache.filePath,
    persistPath: cache.persistPath || cache.filePath,
    storeType: cache.storeType || (cache.persistPath ? 'path' : ''),
    hash: cache.hash,
    uploadId: cache.uploadId,
    progress: computeProgressFromCache(cache, chunkSize),
    status: CHUNK_STATUS.PAUSED,
  })
}

function createUploadSession(initialOptions = {}) {
  let options = { ...initialOptions }
  options.chunkSize = options.chunkSize || 2 * 1024 * 1024
  options.maxRetry = options.maxRetry ?? 3
  options.concurrent = options.concurrent ?? 1
  /** 单文件内分片并发数 */
  options.chunkConcurrent = options.chunkConcurrent ?? 3
  options.autoUpload = options.autoUpload ?? true
  options.persistQueue = options.persistQueue ?? !!options.sessionId
  options.apiBase = options.apiBase || getChunkApiBase()

  const callbacks = {
    onProgress: options.onProgress,
    onSuccess: options.onSuccess,
    onError: options.onError,
  }

  const sessionId = options.sessionId || 'default'
  const endpoints = { ...DEFAULT_ENDPOINTS, ...(options.endpoints || {}) }
  const userStore = useUserStore()
  const headers = computed(() => ({
    Authorization: userStore.userInfo?.token,
    platformType,
    ...(options.headers || {}),
  }))

  const queue = ref([])
  const uploaders = new Map()
  const cachedTasks = ref([])
  const runningCount = ref(0)
  let persistTimer = null
  let restored = false

  const findItem = uid => queue.value.find(v => v.uid === uid)
  const decRunning = () => {
    runningCount.value = Math.max(0, runningCount.value - 1)
  }
  const finishRun = () => {
    decRunning()
    processWaitingQueue()
  }
  const forStatus = (statuses, fn) => {
    queue.value.forEach((item) => {
      if (statuses.has(item.status))
        fn(item)
    })
  }

  const overallProgress = computed(() => {
    let total = 0
    let uploaded = 0
    for (const item of queue.value) {
      const size = item.size || 0
      total += size
      uploaded += size * (item.progress || 0) / 100
    }
    return total ? Math.floor((uploaded / total) * 100) : 0
  })

  const hasUploading = computed(() =>
    queue.value.some(item => INTERRUPTED_STATUSES.has(item.status)),
  )
  const hasPaused = computed(() =>
    queue.value.some(item => item.status === CHUNK_STATUS.PAUSED),
  )
  const hasError = computed(() =>
    queue.value.some(item => item.status === CHUNK_STATUS.ERROR),
  )
  const hasPending = computed(() =>
    queue.value.some(item => RESUMABLE_STATUSES.has(item.status)),
  )
  const hasResumable = hasPending
  const completedFiles = computed(() =>
    queue.value.filter(item => item.status === CHUNK_STATUS.SUCCESS),
  )

  function setCallbacks(next = {}) {
    for (const key of ['onProgress', 'onSuccess', 'onError']) {
      if (next[key] !== undefined)
        callbacks[key] = next[key]
    }
  }

  function updateOptions(next = {}) {
    options = { ...options, ...next }
    if (next.apiBase !== undefined && !options.apiBase)
      options.apiBase = getChunkApiBase()
  }

  function schedulePersist() {
    if (!options.persistQueue)
      return
    clearTimeout(persistTimer)
    persistTimer = setTimeout(() => saveQueueSession(sessionId, queue.value), 200)
  }

  function syncQueueItem(uid, patch) {
    const index = queue.value.findIndex(item => item.uid === uid)
    if (index === -1)
      return
    queue.value[index] = { ...queue.value[index], ...patch }
    schedulePersist()
  }

  function refreshCachedTasks() {
    const hashes = new Set(queue.value.map(item => item.hash).filter(Boolean))
    cachedTasks.value = listUploadCaches().filter(cache => !hashes.has(cache.hash))
  }

  async function hydrateItem(item) {
    await hydrateFileItem(item)
    if (item.hash) {
      const cache = loadUploadCache(item.hash)
      if (cache) {
        item.uploadId = item.uploadId || cache.uploadId || ''
        item.progress = Math.max(item.progress || 0, computeProgressFromCache(cache, options.chunkSize))
      }
    }
    if (!(await verifyFileAccessible(item))) {
      item.status = CHUNK_STATUS.ERROR
      item.error = item.error || 'fileExpired'
    }
    else if (INTERRUPTED_STATUSES.has(item.status)) {
      item.status = CHUNK_STATUS.PAUSED
    }
    return item
  }

  async function restoreQueue() {
    if (restored || !options.persistQueue)
      return
    restored = true

    const restoredItems = []
    for (const raw of loadQueueSession(sessionId)) {
      const item = normalizeFileItem(raw)
      restoredItems.push(raw.status === CHUNK_STATUS.SUCCESS ? item : await hydrateItem(item))
    }

    const existingHashes = new Set(restoredItems.map(item => item.hash).filter(Boolean))
    for (const cache of listUploadCaches().filter(c => !existingHashes.has(c.hash)))
      restoredItems.push(await hydrateItem(itemFromCache(cache, options.chunkSize)))

    queue.value = restoredItems
    refreshCachedTasks()
    schedulePersist()

    restoredItems
      .filter(item => item.status === CHUNK_STATUS.SUCCESS)
      .forEach(item => callbacks.onSuccess?.(item, { id: item.fileId, fileName: item.fileName }))

    return restoredItems
  }

  async function addFiles(files) {
    const list = []
    for (const raw of (Array.isArray(files) ? files : [files])) {
      const item = normalizeFileItem(raw)
      try {
        const persisted = await persistFile(item.uid, raw)
        item.persistPath = persisted.persistPath
        item.storeType = persisted.storeType
        if (item.storeType === 'path')
          item.path = item.persistPath
      }
      catch (e) {
        console.warn('[useChunkUpload] persist file failed', e)
        // 小程序用户目录配额约 200MB；持久化失败仍可用临时路径上传，但无法断电续传
        if (!item.path && !item.url) {
          item.status = CHUNK_STATUS.ERROR
          item.error = e?.errMsg || e?.message || 'persistFailed'
        }
      }
      list.push(item)
    }

    queue.value.push(...list)
    schedulePersist()
    if (options.autoUpload)
      list.forEach(item => item.status !== CHUNK_STATUS.ERROR && startUpload(item.uid))
    return list
  }

  async function removeFile(uid) {
    const item = findItem(uid)
    const uploader = uploaders.get(uid)
    if (uploader?.isRunning)
      decRunning()
    uploader?.abort()
    uploaders.delete(uid)

    if (item?.hash)
      removeUploadCache(item.hash)
    if (item)
      await removePersistedFile(item)

    queue.value = queue.value.filter(v => v.uid !== uid)
    refreshCachedTasks()
    schedulePersist()
  }

  function handleUploaderEvent(uid, event, payload) {
    switch (event) {
      case 'status':
        syncQueueItem(uid, { status: payload.status })
        break
      case 'hash':
        syncQueueItem(uid, { hash: payload.hash, progress: payload.progress })
        break
      case 'progress':
        syncQueueItem(uid, { progress: payload.progress })
        callbacks.onProgress?.(findItem(uid), payload.progress, overallProgress.value)
        break
      case 'success': {
        const data = payload || {}
        const cur = findItem(uid)
        syncQueueItem(uid, {
          status: CHUNK_STATUS.SUCCESS,
          progress: 100,
          fileId: data.id || data.fileId,
          fileName: data.fileName || cur?.name,
          filePath: data.id || data.filePath || data.fileId,
          fileUrl: data.fileUrl || data.url || data.id,
          error: '',
        })
        finishRun()
        callbacks.onSuccess?.(findItem(uid), data)
        refreshCachedTasks()
        break
      }
      case 'error':
        syncQueueItem(uid, { status: CHUNK_STATUS.ERROR, error: payload.error })
        finishRun()
        callbacks.onError?.(findItem(uid), payload.error)
        break
    }
  }

  function processWaitingQueue() {
    if (runningCount.value >= options.concurrent)
      return
    const next = queue.value.find(item => item.status === CHUNK_STATUS.WAITING)
    if (next)
      startUpload(next.uid)
  }

  async function startUpload(uid) {
    const item = findItem(uid)
    if (!item || item.status === CHUNK_STATUS.SUCCESS)
      return

    // UPLOADING / HASHING 期间禁止重入；uploader.isRunning 再兜一层
    const existing = uploaders.get(uid)
    if (
      item.status === CHUNK_STATUS.UPLOADING
      || item.status === CHUNK_STATUS.HASHING
      || existing?.isRunning
    ) {
      return
    }

    if (runningCount.value >= options.concurrent) {
      syncQueueItem(uid, { status: CHUNK_STATUS.WAITING })
      return
    }

    await hydrateFileItem(item)
    if (!(await verifyFileAccessible(item))) {
      syncQueueItem(uid, { status: CHUNK_STATUS.ERROR, error: 'fileExpired' })
      return
    }

    let uploader = uploaders.get(uid)
    if (!uploader) {
      uploader = new ChunkUploader({
        file: item,
        filePath: item.path || item.url,
        persistPath: item.storeType === 'path' ? item.persistPath : item.path,
        persistUid: item.uid,
        storeType: item.storeType,
        fileName: item.name,
        fileSize: item.size,
        chunkSize: options.chunkSize,
        maxRetry: options.maxRetry,
        chunkConcurrent: options.chunkConcurrent,
        headers: () => headers.value,
        apiBase: options.apiBase,
        endpoints,
        onEvent: (event, payload) => handleUploaderEvent(uid, event, payload),
      })
      uploaders.set(uid, uploader)
    }

    runningCount.value++
    syncQueueItem(uid, { status: CHUNK_STATUS.UPLOADING, error: '' })
    try {
      await uploader.start()
    }
    catch {
      // handled in event
    }
  }

  function startAll() {
    forStatus(RESUMABLE_STATUSES, item => startUpload(item.uid))
  }

  function pauseFile(uid) {
    const uploader = uploaders.get(uid)
    const wasRunning = !!uploader?.isRunning
      || INTERRUPTED_STATUSES.has(findItem(uid)?.status)
    uploader?.pause()
    syncQueueItem(uid, { status: CHUNK_STATUS.PAUSED })
    if (wasRunning)
      decRunning()
    processWaitingQueue()
  }

  function resumeFile(uid) {
    const item = findItem(uid)
    if (!item)
      return
    if (item.status === CHUNK_STATUS.ERROR)
      syncQueueItem(uid, { status: CHUNK_STATUS.PAUSED, error: '' })

    const uploader = uploaders.get(uid)
    if (uploader?.status === CHUNK_STATUS.PAUSED) {
      if (runningCount.value >= options.concurrent) {
        syncQueueItem(uid, { status: CHUNK_STATUS.WAITING })
        return
      }
      if (uploader.isRunning)
        return
      runningCount.value++
      syncQueueItem(uid, { status: CHUNK_STATUS.UPLOADING, error: '' })
      uploader.resume()
      return
    }
    startUpload(uid)
  }

  function retryFile(uid) {
    uploaders.get(uid)?.abort()
    uploaders.delete(uid)
    syncQueueItem(uid, { status: CHUNK_STATUS.WAITING, error: '' })
    startUpload(uid)
  }

  function pauseAll() {
    forStatus(INTERRUPTED_STATUSES, item => pauseFile(item.uid))
    schedulePersist()
  }

  function resumeAll() {
    forStatus(RESUMABLE_STATUSES, item => resumeFile(item.uid))
  }

  async function resumeCachedTask(hash) {
    const cache = loadUploadCache(hash)
    if (!cache)
      return
    const existing = queue.value.find(item => item.hash === hash)
    if (existing)
      return resumeFile(existing.uid)

    const item = await hydrateItem(itemFromCache(cache, options.chunkSize))
    queue.value.push(item)
    refreshCachedTasks()
    schedulePersist()
    resumeFile(item.uid)
  }

  async function dismissCache(hash) {
    removeUploadCache(hash)
    const item = queue.value.find(v => v.hash === hash)
    if (item)
      await removeFile(item.uid)
    refreshCachedTasks()
  }

  function getSuccessValue(limit = 0) {
    const files = completedFiles.value.map(item => ({
      fileId: item.fileId,
      fileName: item.fileName || item.name,
      filePath: item.filePath || item.fileId,
      fileUrl: item.fileUrl || item.filePath,
      name: item.fileName || item.name,
      url: formatUrl(item.fileId || item.filePath),
    }))
    return limit === 1 ? (files[0] || null) : files
  }

  async function destroy() {
    clearTimeout(persistTimer)
    uploaders.forEach(uploader => uploader.abort())
    uploaders.clear()
    for (const item of queue.value)
      await removePersistedFile(item)
    queue.value = []
    runningCount.value = 0
    removeQueueSession(sessionId)
    cachedTasks.value = []
  }

  restoreQueue()

  return {
    queue,
    cachedTasks,
    overallProgress,
    hasUploading,
    hasPaused,
    hasError,
    hasPending,
    hasResumable,
    completedFiles,
    addFiles,
    removeFile,
    cancelFile: removeFile,
    startUpload,
    startAll,
    pauseFile,
    resumeFile,
    retryFile,
    pauseAll,
    resumeAll,
    resumeCachedTask,
    refreshCachedTasks,
    dismissCache,
    getSuccessValue,
    restoreQueue,
    setCallbacks,
    updateOptions,
    destroy,
  }
}

export function useChunkUpload(options = {}) {
  const sessionId = options.sessionId
  const persistOnNavigate = options.persistOnNavigate ?? !!sessionId

  let session
  if (sessionId) {
    if (!sessionStore.has(sessionId))
      sessionStore.set(sessionId, createUploadSession({ ...options, sessionId }))
    session = sessionStore.get(sessionId)
    session.updateOptions(options)
    session.setCallbacks({
      onProgress: options.onProgress,
      onSuccess: options.onSuccess,
      onError: options.onError,
    })
  }
  else {
    session = createUploadSession(options)
  }

  onBeforeUnmount(() => {
    if (sessionId && !persistOnNavigate) {
      session.destroy()
      sessionStore.delete(sessionId)
      return
    }
    session.pauseAll()
    session.setCallbacks({})
  })

  const { setCallbacks: _sc, updateOptions: _uo, destroy: _d, ...api } = session
  return api
}

/** 销毁指定会话（如表单重置时手动调用） */
export function destroyChunkUploadSession(sessionId) {
  const session = sessionStore.get(sessionId)
  if (session) {
    session.destroy()
    sessionStore.delete(sessionId)
  }
  else {
    removeQueueSession(sessionId)
  }
}
