/**
 * 大文件分片上传（H5 / 微信小程序 / APP 统一实现）
 * - 本地持久化（队列 + 文件本体）
 * - 分片读取与上传、断点续传、失败重试、暂停/继续
 */
import { md5, md5ArrayBuffer } from '@/utils/md5'

function toArrayBuffer(data) {
  if (!data)
    return new ArrayBuffer(0)
  if (data instanceof ArrayBuffer)
    return data
  if (ArrayBuffer.isView?.(data))
    return data.buffer.slice(data.byteOffset, data.byteOffset + data.byteLength)
  if (typeof data === 'string') {
    // #ifdef H5
    return new TextEncoder().encode(data).buffer
    // #endif
    const codes = []
    for (let i = 0; i < data.length; i++)
      codes.push(data.charCodeAt(i) & 0xff)
    return Uint8Array.from(codes).buffer
  }
  return data
}

// ---------------------------------------------------------------------------
// 本地持久化（队列 + 文件本体）
// H5：IndexedDB 存 Blob；小程序 / App：复制到用户目录
// ---------------------------------------------------------------------------

const QUEUE_SESSION_PREFIX = 'chunk_upload_session_'
const IDB_NAME = 'uni_chunk_upload'
const IDB_VERSION = 1
const IDB_STORE = 'files'

function getQueueSessionKey(sessionId) {
  return `${QUEUE_SESSION_PREFIX}${sessionId || 'default'}`
}

const QUEUE_PERSIST_KEYS = [
  'uid', 'name', 'fileName', 'size', 'path', 'persistPath', 'storeType',
  'status', 'progress', 'hash', 'uploadId', 'fileId', 'filePath', 'fileUrl', 'error',
]

function storageGet(key, fallback = null) {
  try {
    return uni.getStorageSync(key) || fallback
  }
  catch {
    return fallback
  }
}

function storageSet(key, value, label = 'storage') {
  try {
    uni.setStorageSync(key, value)
  }
  catch (e) {
    console.warn(`[chunkUpload] ${label} failed`, e)
  }
}

function storageRemove(key, label = 'storage') {
  try {
    uni.removeStorageSync(key)
  }
  catch (e) {
    console.warn(`[chunkUpload] ${label} failed`, e)
  }
}

export function saveQueueSession(sessionId, items) {
  const payload = (items || []).map((item) => {
    const row = {}
    for (const key of QUEUE_PERSIST_KEYS)
      row[key] = item[key]
    return row
  })
  storageSet(getQueueSessionKey(sessionId), { items: payload, updatedAt: Date.now() }, 'save queue')
}

export function loadQueueSession(sessionId) {
  return storageGet(getQueueSessionKey(sessionId), {})?.items || []
}

export function removeQueueSession(sessionId) {
  storageRemove(getQueueSessionKey(sessionId), 'remove queue')
}

function getUserDataDir() {
  return uni.env?.USER_DATA_PATH || '_doc'
}

function getPersistentFilePath(uid, fileName) {
  const safeName = (fileName || 'file').replace(/[/\\?%*:|"<>]/g, '_')
  return `${getUserDataDir()}/chunk_upload_${uid}_${safeName}`
}

function openIndexedDB() {
  return new Promise((resolve, reject) => {
    // #ifdef H5
    if (typeof indexedDB === 'undefined') {
      reject(new Error('IndexedDB unavailable'))
      return
    }
    const request = indexedDB.open(IDB_NAME, IDB_VERSION)
    request.onupgradeneeded = () => {
      const db = request.result
      if (!db.objectStoreNames.contains(IDB_STORE))
        db.createObjectStore(IDB_STORE)
    }
    request.onsuccess = () => resolve(request.result)
    request.onerror = () => reject(request.error)
    // #endif
    // #ifndef H5
    reject(new Error('IndexedDB only on H5'))
    // #endif
  })
}

async function idbRun(mode, run) {
  const db = await openIndexedDB()
  return new Promise((resolve, reject) => {
    const tx = db.transaction(IDB_STORE, mode)
    let result = null
    try {
      const req = run(tx.objectStore(IDB_STORE))
      if (req && 'onsuccess' in req)
        req.onsuccess = () => { result = req.result ?? null }
    }
    catch (e) {
      db.close()
      reject(e)
      return
    }
    tx.oncomplete = () => {
      db.close()
      resolve(result)
    }
    tx.onerror = () => {
      db.close()
      reject(tx.error)
    }
  })
}

function idbPut(uid, value) {
  return idbRun('readwrite', store => store.put(value, uid))
}

function idbGet(uid) {
  return idbRun('readonly', store => store.get(uid))
}

function idbDelete(uid) {
  return idbRun('readwrite', store => store.delete(uid))
}

async function resolveBlob(raw) {
  if (raw?.file instanceof Blob)
    return raw.file
  const path = raw?.path || raw?.url || raw?.tempFilePath
  if (path) {
    // #ifdef H5
    const resp = await fetch(path)
    return resp.blob()
    // #endif
  }
  throw new Error('无法读取文件')
}

export async function persistFile(uid, raw) {
  const fileName = raw?.name || raw?.fileName || 'file'

  // #ifdef H5
  try {
    const blob = await resolveBlob(raw)
    await idbPut(uid, { blob, name: fileName, size: raw?.size || blob.size || 0, type: blob.type })
    return { storeType: 'idb', persistPath: uid }
  }
  catch (e) {
    console.warn('[chunkUpload] H5 persist failed', e)
    throw e
  }
  // #endif

  // #ifndef H5
  const srcPath = raw?.path || raw?.url || raw?.tempFilePath
  if (!srcPath)
    throw new Error('缺少文件路径')

  const destPath = getPersistentFilePath(uid, fileName)
  return new Promise((resolve, reject) => {
    const fallbackSave = () => {
      uni.saveFile({
        tempFilePath: srcPath,
        success: res => resolve({ storeType: 'path', persistPath: res.savedFilePath }),
        fail: err => reject(err),
      })
    }
    uni.getFileSystemManager().copyFile({
      srcPath,
      destPath,
      success: () => resolve({ storeType: 'path', persistPath: destPath }),
      fail: fallbackSave,
    })
  })
  // #endif
}

export async function hydrateFileItem(item) {
  if (!item?.uid)
    return item

  // #ifdef H5
  if (item.storeType === 'idb' || (!item.storeType && item.persistPath && item.persistPath === item.uid)) {
    item.storeType = 'idb'
    try {
      const stored = await idbGet(item.uid)
      if (stored?.blob) {
        item.file = { file: stored.blob }
        item.path = item.path || URL.createObjectURL(stored.blob)
        item.name = item.name || stored.name
        item.size = item.size || stored.size
        return item
      }
    }
    catch (e) {
      console.warn('[chunkUpload] hydrate idb failed', e)
    }
  }
  // #endif

  if (item.storeType === 'path' && item.persistPath) {
    item.path = item.persistPath
    return item
  }

  return item
}

export async function verifyFileAccessible(item) {
  if (!item)
    return false

  // #ifdef H5
  if (item.storeType === 'idb') {
    try {
      const stored = await idbGet(item.uid)
      return !!stored?.blob
    }
    catch (e) {
      return false
    }
  }
  return !!(item.file || item.path)
  // #endif

  // #ifndef H5
  if (item.persistPath || item.path) {
    const path = item.persistPath || item.path
    return new Promise((resolve) => {
      uni.getFileSystemManager().access({
        path,
        success: () => resolve(true),
        fail: () => resolve(false),
      })
    })
  }

  return !!(item.file || item.path)
  // #endif
}

export async function removePersistedFile(item) {
  if (!item?.uid)
    return

  // #ifdef H5
  if (item.storeType === 'idb') {
    try {
      await idbDelete(item.uid)
    }
    catch (e) {
      console.warn('[chunkUpload] remove idb failed', e)
    }
    if (item.path?.startsWith('blob:'))
      URL.revokeObjectURL(item.path)
    return
  }
  // #endif

  // #ifndef H5
  if (item.persistPath) {
    return new Promise((resolve) => {
      uni.getFileSystemManager().unlink({
        filePath: item.persistPath,
        success: resolve,
        fail: resolve,
      })
    })
  }
  // #endif
}

export function computeProgressFromCache(cache, chunkSize) {
  if (!cache?.fileSize || !chunkSize)
    return 0
  const totalChunks = Math.ceil(cache.fileSize / chunkSize)
  if (!totalChunks)
    return 0
  const uploaded = (cache.uploadedChunks || []).length
  return Math.min(100, Math.floor((uploaded / totalChunks) * 100))
}

// ---------------------------------------------------------------------------
// 分片上传引擎
// ---------------------------------------------------------------------------

export const CHUNK_STATUS = {
  WAITING: 'waiting',
  HASHING: 'hashing',
  UPLOADING: 'uploading',
  PAUSED: 'paused',
  SUCCESS: 'success',
  ERROR: 'error',
}

const CACHE_PREFIX = 'chunk_upload_'
const SAMPLE_SIZE = 2 * 1024 * 1024

function sleep(ms) {
  return new Promise(resolve => setTimeout(resolve, ms))
}

export function createFileUid() {
  return `f_${Date.now()}_${Math.random().toString(36).slice(2, 10)}`
}

export function getChunkApiBase() {
  let url = `${apiPrefix}/system/sys/file/chunk`
  // #ifndef H5
  url = baseUrl + url
  // #endif
  return url
}

export function getCacheKey(hash) {
  return `${CACHE_PREFIX}${hash}`
}

export function saveUploadCache(hash, data) {
  storageSet(getCacheKey(hash), { ...data, updatedAt: Date.now() }, 'save cache')
}

export function loadUploadCache(hash) {
  return storageGet(getCacheKey(hash))
}

export function removeUploadCache(hash) {
  storageRemove(getCacheKey(hash), 'remove cache')
}

export function listUploadCaches() {
  try {
    return (uni.getStorageInfoSync().keys || [])
      // QUEUE_SESSION_PREFIX 也以 CACHE_PREFIX 开头，必须排除
      .filter(key => key.startsWith(CACHE_PREFIX) && !key.startsWith(QUEUE_SESSION_PREFIX))
      .map((key) => {
        const data = storageGet(key)
        return data?.hash ? { key, ...data } : null
      })
      .filter(Boolean)
  }
  catch {
    return []
  }
}

/**
 * 采样哈希：文件名 + 大小 + 首尾各 2MB，避免大文件全量读取
 */
export async function computeSampleHash({ file, filePath, persistPath, fileName, fileSize }) {
  const parts = [fileName || '', String(fileSize || 0)]
  const headEnd = Math.min(SAMPLE_SIZE, fileSize || 0)
  if (headEnd > 0) {
    const head = await readFileChunk({ file, filePath, persistPath, start: 0, end: headEnd })
    parts.push(md5ArrayBuffer(head))
  }
  if ((fileSize || 0) > SAMPLE_SIZE) {
    const tailStart = Math.max(0, fileSize - SAMPLE_SIZE)
    const tail = await readFileChunk({ file, filePath, persistPath, start: tailStart, end: fileSize })
    parts.push(md5ArrayBuffer(tail))
  }
  return md5(parts.join('|'))
}

/**
 * 跨平台读取文件分片
 */
export function readFileChunk({ file, filePath, persistPath, start, end }) {
  const length = end - start
  if (length <= 0)
    return Promise.resolve(new ArrayBuffer(0))

  const resolvedPath = persistPath || filePath

  // #ifdef H5
  if (file?.file instanceof Blob)
    return file.file.slice(start, end).arrayBuffer()
  if (resolvedPath) {
    return fetch(resolvedPath)
      .then(resp => resp.blob())
      .then(blob => blob.slice(start, end).arrayBuffer())
  }
  return Promise.reject(new Error('H5: 无法读取文件分片'))
  // #endif

  // #ifndef H5
  return new Promise((resolve, reject) => {
    uni.getFileSystemManager().readFile({
      filePath: resolvedPath || file?.url || file?.path,
      position: start,
      length,
      success(res) {
        // 部分端上可能返回 string；统一成 ArrayBuffer，避免 MD5/写临时文件损坏
        resolve(toArrayBuffer(res.data))
      },
      fail: reject,
    })
  })
  // #endif
}

/** 将分片写入临时文件（小程序 / APP 上传用） */
function writeTempChunkFile(tempPath, data) {
  return new Promise((resolve, reject) => {
    uni.getFileSystemManager().writeFile({
      filePath: tempPath,
      data: toArrayBuffer(data),
      success: resolve,
      fail: reject,
    })
  })
}

function removeTempChunkFile(tempPath) {
  if (!tempPath)
    return Promise.resolve()
  return new Promise((resolve) => {
    uni.getFileSystemManager().unlink({
      filePath: tempPath,
      success: resolve,
      fail: resolve,
    })
  })
}

function getTempChunkPath(uploadId, chunkIndex) {
  // 加随机后缀，避免并发重试时旧临时文件尚未 unlink 完发生冲突
  const nonce = Math.random().toString(36).slice(2, 8)
  return `${getUserDataDir()}/chunk_${uploadId}_${chunkIndex}_${nonce}.tmp`
}

const INTERRUPTED_MESSAGE = 'UPLOAD_INTERRUPTED'

function createInterruptedError() {
  return new Error(INTERRUPTED_MESSAGE)
}

function isInterruptedError(error) {
  const msg = error?.errMsg || error?.message || String(error || '')
  return msg === INTERRUPTED_MESSAGE
    || /abort/i.test(msg)
    || /interrupt/i.test(msg)
}

function isOkCode(code) {
  return code === 0 || code === 200
}

function parseResponse(res) {
  let body = res?.data
  if (typeof body === 'string') {
    try {
      body = JSON.parse(body)
    }
    catch {
      body = { code: res?.statusCode, message: body }
    }
  }
  const code = body?.code === 200 ? 0 : body?.code
  return { body, code, raw: res }
}

function requestJson(url, { method = 'GET', data, headers = {}, timeout = 60000 } = {}) {
  return new Promise((resolve, reject) => {
    uni.request({
      url,
      method,
      data,
      header: headers,
      timeout,
      success(res) {
        const parsed = parseResponse(res)
        if (res.statusCode >= 200 && res.statusCode < 300 && isOkCode(parsed.code))
          resolve(parsed.body?.data ?? parsed.body)
        else
          reject(new Error(parsed.body?.message || '请求失败'))
      },
      fail: reject,
    })
  })
}

async function withRetry(fn, maxRetry = 3, delay = 1000, shouldAbort) {
  let lastError
  for (let i = 0; i < maxRetry; i++) {
    if (shouldAbort?.())
      throw createInterruptedError()
    try {
      return await fn()
    }
    catch (e) {
      lastError = e
      if (isInterruptedError(e) || shouldAbort?.())
        throw isInterruptedError(e) ? e : createInterruptedError()
      if (i < maxRetry - 1)
        await sleep(delay * (i + 1))
    }
  }
  throw lastError
}

function collectRemoteChunks(data) {
  return data?.uploadedChunks || data?.chunks || []
}

export class ChunkUploader {
  constructor(options) {
    this.options = options
    this.status = CHUNK_STATUS.WAITING
    this.progress = 0
    this.uploadedChunks = new Set()
    this.uploadId = ''
    this.fileHash = ''
    this.totalChunks = 0
    this.aborted = false
    this.paused = false
    this.activeTasks = new Set()
    this.error = null
  }

  get isRunning() {
    return this.status === CHUNK_STATUS.HASHING || this.status === CHUNK_STATUS.UPLOADING
  }

  pause() {
    this.paused = true
    this.status = CHUNK_STATUS.PAUSED
    this._abortActiveTasks()
  }

  resume() {
    if (this.status !== CHUNK_STATUS.PAUSED && this.status !== CHUNK_STATUS.ERROR)
      return
    this.paused = false
    this.aborted = false
    return this.start()
  }

  abort() {
    this.aborted = true
    this.paused = false
    this._abortActiveTasks()
  }

  _abortActiveTasks() {
    this.activeTasks.forEach((task) => {
      try {
        task?.abort?.()
      }
      catch { /* ignore */ }
    })
    this.activeTasks.clear()
  }

  _trackTask(task) {
    if (!task)
      return () => {}
    this.activeTasks.add(task)
    return () => this.activeTasks.delete(task)
  }

  _getHeaders() {
    const headers = this.options.headers
    if (typeof headers === 'function')
      return headers() || {}
    return headers || {}
  }

  _isInterrupted() {
    return this.aborted || this.paused
  }

  _emit(event, payload) {
    this.options.onEvent?.(event, payload, this)
  }

  _updateProgress() {
    const percent = this.totalChunks
      ? Math.floor((this.uploadedChunks.size / this.totalChunks) * 100)
      : 0
    this.progress = percent
    this._emit('progress', { progress: percent, uploaded: this.uploadedChunks.size, total: this.totalChunks })
  }

  _persistCache() {
    const { file, filePath, fileName, fileSize } = this.options
    saveUploadCache(this.fileHash, {
      hash: this.fileHash,
      fileName,
      fileSize,
      filePath: filePath || file?.url || file?.path,
      persistPath: this.options.persistPath,
      storeType: this.options.storeType,
      persistUid: this.options.persistUid,
      uploadId: this.uploadId,
      uploadedChunks: [...this.uploadedChunks],
    })
  }

  async start() {
    const {
      file,
      filePath,
      fileName,
      fileSize,
      chunkSize,
      apiBase,
      endpoints,
      maxRetry,
    } = this.options
    const chunkConcurrent = Math.max(1, Number(this.options.chunkConcurrent) || 1)

    try {
      this.error = null
      this.aborted = false
      this.paused = false

      this.status = CHUNK_STATUS.HASHING
      this._emit('status', { status: this.status })

      this.fileHash = await computeSampleHash({
        file,
        filePath,
        persistPath: this.options.persistPath,
        fileName,
        fileSize,
      })
      if (this._isInterrupted())
        return

      this.totalChunks = Math.ceil(fileSize / chunkSize)

      const cache = loadUploadCache(this.fileHash)
      if (cache?.uploadId) {
        this.uploadId = cache.uploadId
        ;(cache.uploadedChunks || []).forEach(i => this.uploadedChunks.add(i))
      }

      if (!this.uploadId) {
        const initData = await requestJson(`${apiBase}${endpoints.init}`, {
          method: 'POST',
          data: {
            fileName,
            fileSize,
            fileHash: this.fileHash,
            chunkSize,
            totalChunks: this.totalChunks,
          },
          headers: this._getHeaders(),
        })
        this.uploadId = initData.uploadId || initData.id
        collectRemoteChunks(initData).forEach(i => this.uploadedChunks.add(Number(i)))
      }
      else {
        try {
          const checkData = await requestJson(`${apiBase}${endpoints.check}`, {
            method: 'GET',
            data: { uploadId: this.uploadId, fileHash: this.fileHash },
            headers: this._getHeaders(),
          })
          collectRemoteChunks(checkData).forEach(i => this.uploadedChunks.add(Number(i)))
        }
        catch { /* keep local cache */ }
      }

      if (this._isInterrupted())
        return

      this._persistCache()
      this._emit('hash', { hash: this.fileHash, progress: this.progress })
      this._updateProgress()
      this.status = CHUNK_STATUS.UPLOADING
      this._emit('status', { status: this.status })

      const pending = Array.from({ length: this.totalChunks }, (_, i) => i)
        .filter(i => !this.uploadedChunks.has(i))
      await this._uploadChunksPool(pending, maxRetry, chunkConcurrent)

      if (this._isInterrupted())
        return

      const mergeData = await requestJson(`${apiBase}${endpoints.merge}`, {
        method: 'POST',
        data: {
          uploadId: this.uploadId,
          fileName,
          fileHash: this.fileHash,
          totalChunks: this.totalChunks,
          fileSize,
        },
        headers: this._getHeaders(),
      })

      removeUploadCache(this.fileHash)
      this.status = CHUNK_STATUS.SUCCESS
      this.progress = 100
      this._emit('success', mergeData)
      this._emit('progress', { progress: 100, uploaded: this.totalChunks, total: this.totalChunks })
    }
    catch (e) {
      if (this._isInterrupted() || isInterruptedError(e)) {
        if (this.aborted && this.status !== CHUNK_STATUS.PAUSED)
          this.status = CHUNK_STATUS.WAITING
        return
      }
      this.error = e?.message || String(e)
      this.status = CHUNK_STATUS.ERROR
      this._emit('error', { error: this.error })
      this._emit('status', { status: this.status })
      throw e
    }
  }

  async _uploadChunksPool(pending, maxRetry, concurrency) {
    if (!pending.length)
      return

    let cursor = 0
    let fatalError = null
    const runWorker = async () => {
      while (!fatalError && !this._isInterrupted()) {
        const next = cursor++
        if (next >= pending.length)
          return
        const chunkIndex = pending[next]
        try {
          await withRetry(
            () => this._uploadSingleChunk(chunkIndex),
            maxRetry,
            1000,
            () => this._isInterrupted() || !!fatalError,
          )
          if (this._isInterrupted() || fatalError)
            return
          this.uploadedChunks.add(chunkIndex)
          this._persistCache()
          this._updateProgress()
        }
        catch (e) {
          if (this._isInterrupted() || isInterruptedError(e))
            return
          fatalError = e
          this._abortActiveTasks()
          throw e
        }
      }
    }

    const results = await Promise.allSettled(
      Array.from({ length: Math.min(concurrency, pending.length) }, () => runWorker()),
    )
    if (this._isInterrupted())
      return
    const rejected = results.find(result => result.status === 'rejected')
    if (rejected)
      throw rejected.reason
    if (fatalError)
      throw fatalError
  }

  async _uploadSingleChunk(index) {
    if (this._isInterrupted())
      throw createInterruptedError()

    const {
      file,
      filePath,
      fileName,
      fileSize,
      chunkSize,
      apiBase,
      endpoints,
    } = this.options
    const headers = this._getHeaders()

    const start = index * chunkSize
    const end = Math.min(start + chunkSize, fileSize)
    const chunkBuffer = await readFileChunk({
      file,
      filePath,
      persistPath: this.options.persistPath,
      start,
      end,
    })

    if (this._isInterrupted())
      throw createInterruptedError()

    const url = `${apiBase}${endpoints.chunk}`
    const formFields = {
      uploadId: this.uploadId,
      chunkIndex: String(index),
      fileHash: this.fileHash,
      fileName,
      totalChunks: String(this.totalChunks),
    }

    const onceSettle = (untrackRef) => {
      let settled = false
      return (handler, value) => {
        if (settled)
          return
        settled = true
        untrackRef?.()
        handler(value)
      }
    }

    // #ifdef H5
    return new Promise((resolve, reject) => {
      const xhr = new XMLHttpRequest()
      xhr.open('POST', url, true)
      Object.entries(headers).forEach(([k, v]) => {
        if (v != null && k.toLowerCase() !== 'content-type')
          xhr.setRequestHeader(k, v)
      })
      const form = new FormData()
      Object.entries(formFields).forEach(([k, v]) => form.append(k, v))
      form.append('chunk', new Blob([chunkBuffer]), `chunk_${index}`)

      const untrack = this._trackTask({ abort: () => xhr.abort() })
      const settle = onceSettle(untrack)
      xhr.onreadystatechange = () => {
        if (xhr.readyState !== 4)
          return
        if (xhr.status >= 200 && xhr.status < 300) {
          try {
            const body = JSON.parse(xhr.responseText || '{}')
            if (isOkCode(body.code === 200 ? 0 : body.code))
              settle(resolve, body.data ?? body)
            else
              settle(reject, new Error(body.message || '分片上传失败'))
          }
          catch {
            settle(resolve, {})
          }
        }
        else if (xhr.status === 0) {
          settle(reject, this._isInterrupted() ? createInterruptedError() : new Error('网络错误'))
        }
        else {
          settle(reject, new Error('分片上传失败'))
        }
      }
      xhr.onerror = () => settle(reject, new Error('网络错误'))
      xhr.onabort = () => settle(reject, createInterruptedError())
      xhr.send(form)
    })
    // #endif

    // #ifndef H5
    const tempPath = getTempChunkPath(this.uploadId, index)
    await writeTempChunkFile(tempPath, chunkBuffer)
    try {
      if (this._isInterrupted())
        throw createInterruptedError()
      await new Promise((resolve, reject) => {
        let untrack = () => {}
        const finish = onceSettle(() => untrack())
        const uploadTask = uni.uploadFile({
          url,
          filePath: tempPath,
          name: 'chunk',
          formData: formFields,
          header: headers,
          success(res) {
            const statusCode = res?.statusCode
            if (statusCode != null && (statusCode < 200 || statusCode >= 300)) {
              finish(reject, new Error(`分片上传失败 HTTP ${statusCode}`))
              return
            }
            const parsed = parseResponse(res)
            if (isOkCode(parsed.code))
              finish(resolve, parsed.body?.data ?? parsed.body)
            else
              finish(reject, new Error(parsed.body?.message || '分片上传失败'))
          },
          fail(err) {
            finish(reject, isInterruptedError(err) ? createInterruptedError() : err)
          },
        })
        untrack = this._trackTask(uploadTask)
      })
    }
    finally {
      await removeTempChunkFile(tempPath)
    }
    // #endif
  }
}
