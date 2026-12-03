/**
 * 大文件分片上传（H5 / 微信小程序 / APP 统一实现）
 * - 跨平台文件系统
 * - 本地持久化（队列 + 文件本体）
 * - 分片读取与上传、断点续传、失败重试、暂停/继续
 */
import { md5, md5ArrayBuffer } from '@/utils/md5'

// ---------------------------------------------------------------------------
// 跨平台文件系统
// uni-app x / 小程序统一走 getFileSystemManager（不再使用 plus.io）
// ---------------------------------------------------------------------------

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

function getNativeFileSystemManager() {
  try {
    // #ifdef MP-WEIXIN
    if (typeof wx !== 'undefined' && typeof wx.getFileSystemManager === 'function')
      return wx.getFileSystemManager()
    // #endif
    // #ifdef MP-ALIPAY
    if (typeof my !== 'undefined' && typeof my.getFileSystemManager === 'function')
      return my.getFileSystemManager()
    // #endif
    // #ifdef MP-BAIDU
    if (typeof swan !== 'undefined' && typeof swan.getFileSystemManager === 'function')
      return swan.getFileSystemManager()
    // #endif
    // #ifdef MP-TOUTIAO
    if (typeof tt !== 'undefined' && typeof tt.getFileSystemManager === 'function')
      return tt.getFileSystemManager()
    // #endif
    // #ifdef MP-QQ
    if (typeof qq !== 'undefined' && typeof qq.getFileSystemManager === 'function')
      return qq.getFileSystemManager()
    // #endif
  }
  catch {
    // 原生 API 异常时回退 uni
  }

  // App / uni-app x，以及小程序原生 API 不可用时的兜底
  try {
    if (typeof uni !== 'undefined' && typeof uni.getFileSystemManager === 'function')
      return uni.getFileSystemManager()
  }
  catch {
    return null
  }
  return null
}

function getFileSystemManager() {
  return getNativeFileSystemManager()
}

// ---------------------------------------------------------------------------
// 本地持久化（队列 + 文件本体）
// H5：IndexedDB 存 Blob；小程序 / App：复制到用户目录
// ---------------------------------------------------------------------------

export const QUEUE_SESSION_PREFIX = 'chunk_upload_session_'

const IDB_NAME = 'uni_chunk_upload'
const IDB_VERSION = 1
const IDB_STORE = 'files'

function getQueueSessionKey(sessionId) {
  return `${QUEUE_SESSION_PREFIX}${sessionId || 'default'}`
}

export function saveQueueSession(sessionId, items) {
  try {
    const payload = (items || []).map(item => ({
      uid: item.uid,
      name: item.name,
      fileName: item.fileName,
      size: item.size,
      path: item.path,
      persistPath: item.persistPath,
      storeType: item.storeType,
      status: item.status,
      progress: item.progress,
      hash: item.hash,
      uploadId: item.uploadId,
      fileId: item.fileId,
      filePath: item.filePath,
      fileUrl: item.fileUrl,
      error: item.error,
    }))
    uni.setStorageSync(getQueueSessionKey(sessionId), {
      items: payload,
      updatedAt: Date.now(),
    })
  }
  catch (e) {
    console.warn('[chunkUpload] save queue failed', e)
  }
}

export function loadQueueSession(sessionId) {
  try {
    return uni.getStorageSync(getQueueSessionKey(sessionId))?.items || []
  }
  catch (e) {
    return []
  }
}

export function removeQueueSession(sessionId) {
  try {
    uni.removeStorageSync(getQueueSessionKey(sessionId))
  }
  catch (e) {
    console.warn('[chunkUpload] remove queue failed', e)
  }
}

function getUserDataDir() {
  try {
    if (typeof wx !== 'undefined' && wx.env?.USER_DATA_PATH)
      return wx.env.USER_DATA_PATH
    if (typeof my !== 'undefined' && my.env?.USER_DATA_PATH)
      return my.env.USER_DATA_PATH
    if (typeof swan !== 'undefined' && swan.env?.USER_DATA_PATH)
      return swan.env.USER_DATA_PATH
    if (typeof tt !== 'undefined' && tt.env?.USER_DATA_PATH)
      return tt.env.USER_DATA_PATH
    if (typeof qq !== 'undefined' && qq.env?.USER_DATA_PATH)
      return qq.env.USER_DATA_PATH
    if (typeof uni !== 'undefined' && uni.env?.USER_DATA_PATH)
      return uni.env.USER_DATA_PATH
  }
  catch { /* ignore */ }
  return '_doc'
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

async function idbPut(uid, value) {
  const db = await openIndexedDB()
  return new Promise((resolve, reject) => {
    const tx = db.transaction(IDB_STORE, 'readwrite')
    tx.objectStore(IDB_STORE).put(value, uid)
    tx.oncomplete = () => {
      db.close()
      resolve()
    }
    tx.onerror = () => {
      db.close()
      reject(tx.error)
    }
  })
}

async function idbGet(uid) {
  const db = await openIndexedDB()
  return new Promise((resolve, reject) => {
    const tx = db.transaction(IDB_STORE, 'readonly')
    const req = tx.objectStore(IDB_STORE).get(uid)
    req.onsuccess = () => {
      db.close()
      resolve(req.result || null)
    }
    req.onerror = () => {
      db.close()
      reject(req.error)
    }
  })
}

async function idbDelete(uid) {
  const db = await openIndexedDB()
  return new Promise((resolve, reject) => {
    const tx = db.transaction(IDB_STORE, 'readwrite')
    tx.objectStore(IDB_STORE).delete(uid)
    tx.oncomplete = () => {
      db.close()
      resolve()
    }
    tx.onerror = () => {
      db.close()
      reject(tx.error)
    }
  })
}

async function resolveBlob(raw) {
  if (raw?.file instanceof Blob)
    return raw.file
  if (raw?.file instanceof File)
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
  const size = raw?.size || 0

  // #ifdef H5
  try {
    const blob = await resolveBlob(raw)
    await idbPut(uid, { blob, name: fileName, size, type: blob.type })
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
    const fs = getFileSystemManager()
    const fallbackSave = () => {
      uni.saveFile({
        tempFilePath: srcPath,
        success: res => resolve({ storeType: 'path', persistPath: res.savedFilePath }),
        fail: err => reject(err),
      })
    }
    if (!fs?.copyFile) {
      fallbackSave()
      return
    }
    fs.copyFile({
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
    const fs = getFileSystemManager()
    if (!fs?.access)
      return !!(item.file || item.path)
    const path = item.persistPath || item.path
    return new Promise((resolve) => {
      fs.access({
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

  if (item.persistPath) {
    const fs = getFileSystemManager()
    if (!fs?.unlink)
      return
    return new Promise((resolve) => {
      fs.unlink({
        filePath: item.persistPath,
        success: resolve,
        fail: resolve,
      })
    })
  }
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

export const CACHE_PREFIX = 'chunk_upload_'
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
  try {
    uni.setStorageSync(getCacheKey(hash), {
      ...data,
      updatedAt: Date.now(),
    })
  }
  catch (e) {
    console.warn('[chunkUpload] save cache failed', e)
  }
}

export function loadUploadCache(hash) {
  try {
    return uni.getStorageSync(getCacheKey(hash)) || null
  }
  catch (e) {
    return null
  }
}

export function removeUploadCache(hash) {
  try {
    uni.removeStorageSync(getCacheKey(hash))
  }
  catch (e) {
    console.warn('[chunkUpload] remove cache failed', e)
  }
}

export function listUploadCaches() {
  try {
    const info = uni.getStorageInfoSync()
    return (info.keys || [])
      // QUEUE_SESSION_PREFIX 也以 CACHE_PREFIX 开头，必须排除，否则会把队列会话当成分片缓存
      .filter(key => key.startsWith(CACHE_PREFIX) && !key.startsWith(QUEUE_SESSION_PREFIX))
      .map((key) => {
        const data = uni.getStorageSync(key)
        if (!data || !data.hash)
          return null
        return { key, ...data }
      })
      .filter(Boolean)
  }
  catch (e) {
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
  if (file?.file instanceof Blob) {
    return file.file.slice(start, end).arrayBuffer()
  }
  if (file?.file instanceof File) {
    return file.file.slice(start, end).arrayBuffer()
  }
  if (resolvedPath) {
    return fetch(resolvedPath)
      .then(resp => resp.blob())
      .then(blob => blob.slice(start, end).arrayBuffer())
  }
  return Promise.reject(new Error('H5: 无法读取文件分片'))
  // #endif

  // #ifndef H5
  return new Promise((resolve, reject) => {
    const fs = getFileSystemManager()
    if (!fs?.readFile) {
      reject(new Error('当前平台不支持读取文件分片'))
      return
    }
    fs.readFile({
      filePath: resolvedPath || file?.url || file?.path,
      position: start,
      length,
      success(res) {
        // 部分端上可能返回 string；统一成 ArrayBuffer，避免 MD5/写临时文件损坏
        resolve(toArrayBuffer(res.data))
      },
      fail(err) {
        reject(err)
      },
    })
  })
  // #endif
}

/**
 * 将分片写入临时文件（小程序 / APP 上传用）
 */
export function writeTempChunkFile(tempPath, data) {
  return new Promise((resolve, reject) => {
    const fs = getFileSystemManager()
    if (!fs?.writeFile) {
      reject(new Error('当前平台不支持写入临时分片'))
      return
    }
    fs.writeFile({
      filePath: tempPath,
      data: toArrayBuffer(data),
      success: resolve,
      fail: reject,
    })
  })
}

export function removeTempChunkFile(tempPath) {
  if (!tempPath)
    return Promise.resolve()
  const fs = getFileSystemManager()
  if (!fs?.unlink)
    return Promise.resolve()
  return new Promise((resolve) => {
    fs.unlink({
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

function parseResponse(res) {
  let body = res?.data
  if (typeof body === 'string') {
    try {
      body = JSON.parse(body)
    }
    catch (e) {
      body = { code: res?.statusCode, message: body }
    }
  }
  const code = body?.code
  const normalizedCode = code === 200 ? 0 : code
  return { body, code: normalizedCode, raw: res }
}

async function requestJson(url, { method = 'GET', data, headers = {}, timeout = 60000 } = {}) {
  return new Promise((resolve, reject) => {
    uni.request({
      url,
      method,
      data,
      header: headers,
      timeout,
      success(res) {
        const parsed = parseResponse(res)
        if (res.statusCode >= 200 && res.statusCode < 300 && (parsed.code === 0 || parsed.code === 200)) {
          resolve(parsed.body?.data ?? parsed.body)
        }
        else {
          reject(new Error(parsed.body?.message || '请求失败'))
        }
      },
      fail(err) {
        reject(err)
      },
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
        const remoteChunks = initData.uploadedChunks || initData.chunks || []
        remoteChunks.forEach(i => this.uploadedChunks.add(Number(i)))
      }
      else {
        try {
          const checkData = await requestJson(`${apiBase}${endpoints.check}`, {
            method: 'GET',
            data: { uploadId: this.uploadId, fileHash: this.fileHash },
            headers: this._getHeaders(),
          })
          ;(checkData.uploadedChunks || checkData.chunks || []).forEach(i => this.uploadedChunks.add(Number(i)))
        }
        catch (e) {
          // 检查失败时沿用本地缓存
        }
      }

      if (this._isInterrupted())
        return

      this._persistCache()
      this._emit('hash', { hash: this.fileHash, progress: this.progress })
      this._updateProgress()
      this.status = CHUNK_STATUS.UPLOADING
      this._emit('status', { status: this.status })

      const pending = []
      for (let i = 0; i < this.totalChunks; i++) {
        if (!this.uploadedChunks.has(i))
          pending.push(i)
      }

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
    const workerCount = Math.min(concurrency, pending.length)

    const runWorker = async () => {
      while (true) {
        if (fatalError || this._isInterrupted())
          return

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

    const workers = []
    for (let i = 0; i < workerCount; i++)
      workers.push(runWorker())

    const results = await Promise.allSettled(workers)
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

    // #ifdef H5
    return new Promise((resolve, reject) => {
      const xhr = new XMLHttpRequest()
      xhr.open('POST', url, true)
      Object.entries(headers).forEach(([k, v]) => {
        if (v == null || k.toLowerCase() === 'content-type')
          return
        xhr.setRequestHeader(k, v)
      })
      const form = new FormData()
      Object.entries(formFields).forEach(([k, v]) => form.append(k, v))
      form.append('chunk', new Blob([chunkBuffer]), `chunk_${index}`)

      let settled = false
      const untrack = this._trackTask({ abort: () => xhr.abort() })
      const settle = (handler, value) => {
        if (settled)
          return
        settled = true
        untrack()
        handler(value)
      }

      xhr.onreadystatechange = () => {
        if (xhr.readyState !== 4)
          return
        if (xhr.status >= 200 && xhr.status < 300) {
          try {
            const body = JSON.parse(xhr.responseText || '{}')
            const code = body.code === 200 ? 0 : body.code
            if (code === 0 || code === 200)
              settle(resolve, body.data ?? body)
            else
              settle(reject, new Error(body.message || '分片上传失败'))
          }
          catch (e) {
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
        let settled = false
        let untrack = () => {}
        const finish = (handler, value) => {
          if (settled)
            return
          settled = true
          untrack()
          handler(value)
        }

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
            if (parsed.code === 0 || parsed.code === 200)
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
