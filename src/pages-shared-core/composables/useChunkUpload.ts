import {
  CHUNK_STATUS,
  ChunkUploader,
  computeProgressFromCache,
  createFileUid,
  getChunkApiBase,
  hydrateFileItem,
  listUploadCaches,
  loadQueueSession,
  loadUploadCache,
  persistFile,
  removePersistedFile,
  removeQueueSession,
  removeUploadCache,
  saveQueueSession,
  verifyFileAccessible,
} from '@/pages-shared-core/utils/chunkUpload'

const DEFAULT_ENDPOINTS = {
  init: '/init',
  chunk: '/upload',
  check: '/check',
  merge: '/merge',
}

const sessionStore = new Map()
const BUSY = new Set([CHUNK_STATUS.UPLOADING, CHUNK_STATUS.HASHING])
const RESUMABLE = new Set([CHUNK_STATUS.WAITING, CHUNK_STATUS.PAUSED, CHUNK_STATUS.ERROR])

function normalizeFileItem(raw) {
  const path = raw.path || raw.url || raw.tempFilePath || raw.persistPath || ''
  const name = raw.name || raw.fileName || path.split('/').pop() || 'file'
  return {
    uid: raw.uid || createFileUid(),
    name,
    fileName: name,
    size: raw.size || 0,
    url: raw.url || path,
    path,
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
  let options = {
    chunkSize: 2 * 1024 * 1024,
    maxRetry: 3,
    concurrent: 1,
    chunkConcurrent: 3,
    autoUpload: true,
    ...initialOptions,
  }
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
  const decRunning = () => { runningCount.value = Math.max(0, runningCount.value - 1) }
  const finishRun = () => { decRunning(); processWaitingQueue() }
  const eachStatus = (set, fn) => queue.value.forEach(item => set.has(item.status) && fn(item))

  const overallProgress = computed(() => {
    let total = 0
    let uploaded = 0
    for (const item of queue.value) {
      total += item.size || 0
      uploaded += (item.size || 0) * (item.progress || 0) / 100
    }
    return total ? Math.floor((uploaded / total) * 100) : 0
  })
  const hasUploading = computed(() => queue.value.some(i => BUSY.has(i.status)))
  const hasPending = computed(() => queue.value.some(i => RESUMABLE.has(i.status)))

  const setCallbacks = (next = {}) => {
    for (const key of ['onProgress', 'onSuccess', 'onError']) {
      if (next[key] !== undefined)
        callbacks[key] = next[key]
    }
  }
  const updateOptions = (next = {}) => {
    options = { ...options, ...next }
    if (next.apiBase !== undefined && !options.apiBase)
      options.apiBase = getChunkApiBase()
  }
  const schedulePersist = () => {
    if (!options.persistQueue)
      return
    clearTimeout(persistTimer)
    persistTimer = setTimeout(() => saveQueueSession(sessionId, queue.value), 200)
  }
  const syncQueueItem = (uid, patch) => {
    const i = queue.value.findIndex(item => item.uid === uid)
    if (i === -1)
      return
    queue.value[i] = { ...queue.value[i], ...patch }
    schedulePersist()
  }
  const refreshCachedTasks = () => {
    const hashes = new Set(queue.value.map(i => i.hash).filter(Boolean))
    cachedTasks.value = listUploadCaches().filter(c => !hashes.has(c.hash))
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
    else if (BUSY.has(item.status)) {
      item.status = CHUNK_STATUS.PAUSED
    }
    return item
  }

  async function restoreQueue() {
    if (restored || !options.persistQueue)
      return
    restored = true
    const items = []
    for (const raw of loadQueueSession(sessionId)) {
      const item = normalizeFileItem(raw)
      items.push(raw.status === CHUNK_STATUS.SUCCESS ? item : await hydrateItem(item))
    }
    const hashes = new Set(items.map(i => i.hash).filter(Boolean))
    for (const cache of listUploadCaches().filter(c => !hashes.has(c.hash)))
      items.push(await hydrateItem(itemFromCache(cache, options.chunkSize)))
    queue.value = items
    refreshCachedTasks()
    schedulePersist()
    items.filter(i => i.status === CHUNK_STATUS.SUCCESS)
      .forEach(i => callbacks.onSuccess?.(i, { id: i.fileId, fileName: i.name }))
    return items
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
      list.forEach(i => i.status !== CHUNK_STATUS.ERROR && startUpload(i.uid))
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
    if (event === 'status')
      return syncQueueItem(uid, { status: payload.status })
    if (event === 'hash')
      return syncQueueItem(uid, { hash: payload.hash, progress: payload.progress })
    if (event === 'progress') {
      syncQueueItem(uid, { progress: payload.progress })
      return callbacks.onProgress?.(findItem(uid), payload.progress, overallProgress.value)
    }
    if (event === 'success') {
      const data = payload || {}
      const cur = findItem(uid)
      const fileId = data.id || data.fileId || ''
      const fileName = data.fileName || cur?.name
      syncQueueItem(uid, {
        status: CHUNK_STATUS.SUCCESS,
        progress: 100,
        fileId,
        fileName,
        name: fileName,
        filePath: fileId || data.filePath || '',
        fileUrl: data.fileUrl || data.url || fileId,
        error: '',
      })
      finishRun()
      callbacks.onSuccess?.(findItem(uid), data)
      return refreshCachedTasks()
    }
    if (event === 'error') {
      syncQueueItem(uid, { status: CHUNK_STATUS.ERROR, error: payload.error })
      finishRun()
      callbacks.onError?.(findItem(uid), payload.error)
    }
  }

  function processWaitingQueue() {
    if (runningCount.value >= options.concurrent)
      return
    const next = queue.value.find(i => i.status === CHUNK_STATUS.WAITING)
    if (next)
      startUpload(next.uid)
  }

  async function startUpload(uid) {
    const item = findItem(uid)
    if (!item || item.status === CHUNK_STATUS.SUCCESS)
      return
    const existing = uploaders.get(uid)
    if (BUSY.has(item.status) || existing?.isRunning)
      return
    if (runningCount.value >= options.concurrent)
      return syncQueueItem(uid, { status: CHUNK_STATUS.WAITING })

    await hydrateFileItem(item)
    if (!(await verifyFileAccessible(item)))
      return syncQueueItem(uid, { status: CHUNK_STATUS.ERROR, error: 'fileExpired' })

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
    catch { /* event handled */ }
  }

  const startAll = () => eachStatus(RESUMABLE, i => startUpload(i.uid))

  function pauseFile(uid) {
    const uploader = uploaders.get(uid)
    const wasRunning = !!uploader?.isRunning || BUSY.has(findItem(uid)?.status)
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
      if (runningCount.value >= options.concurrent)
        return syncQueueItem(uid, { status: CHUNK_STATUS.WAITING })
      if (uploader.isRunning)
        return
      runningCount.value++
      syncQueueItem(uid, { status: CHUNK_STATUS.UPLOADING, error: '' })
      return uploader.resume()
    }
    startUpload(uid)
  }

  function retryFile(uid) {
    uploaders.get(uid)?.abort()
    uploaders.delete(uid)
    syncQueueItem(uid, { status: CHUNK_STATUS.WAITING, error: '' })
    startUpload(uid)
  }

  const pauseAll = () => { eachStatus(BUSY, i => pauseFile(i.uid)); schedulePersist() }
  const resumeAll = () => eachStatus(RESUMABLE, i => resumeFile(i.uid))

  async function resumeCachedTask(hash) {
    const cache = loadUploadCache(hash)
    if (!cache)
      return
    const existing = queue.value.find(i => i.hash === hash)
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
    const files = queue.value
      .filter(i => i.status === CHUNK_STATUS.SUCCESS)
      .map((item) => {
        const fileId = item.fileId || item.filePath || ''
        const fileName = item.fileName || item.name || ''
        return {
          fileId,
          fileName,
          name: fileName,
          filePath: item.filePath || fileId,
          fileUrl: item.fileUrl || item.filePath || fileId,
          url: formatUrl(fileId),
        }
      })
    return limit === 1 ? (files[0] || null) : files
  }

  async function destroy() {
    clearTimeout(persistTimer)
    uploaders.forEach(u => u.abort())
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
    hasPending,
    addFiles,
    removeFile,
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
