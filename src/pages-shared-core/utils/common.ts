export type RemoteRequestPayload = Record<string, unknown>

export type UploadFileLike = Record<string, any>

/** 统一上传/签名文件字段（name/fileName、fileId/filePath/fileUrl） */
export function normalizeFileValue(
  item: UploadFileLike,
  options: {
    urlFormatter?: (fileId: string) => string
    defaults?: Partial<UploadFileLike>
  } = {},
): UploadFileLike {
  const fileId = item.fileId || item.filePath || item.fileUrl || item.url || item.id || ''
  const fileName = item.fileName || item.name || ''
  const name = item.name || fileName
  const filePath = item.filePath || fileId || item.fileUrl || ''
  const fileUrl = item.fileUrl || filePath || fileId
  const { urlFormatter, defaults = {} } = options

  return {
    ...item,
    ...defaults,
    name,
    fileName: fileName || name,
    fileId,
    filePath,
    fileUrl,
    url: urlFormatter ? urlFormatter(fileId) : (item.url || fileId),
    status: item.status ?? defaults.status,
    percent: item.percent ?? defaults.percent,
  }
}

export function isUsableUploadFile(item: UploadFileLike | null | undefined): boolean {
  return !item?.status || item.status !== 'fail'
}

export function shallowEqualObjects(
  a: Record<string, unknown> | null | undefined,
  b: Record<string, unknown> | null | undefined,
): boolean {
  if (a === b)
    return true
  if (!a || !b)
    return false

  const keysA = Object.keys(a)
  const keysB = Object.keys(b)
  if (keysA.length !== keysB.length)
    return false

  return keysA.every(key => a[key] === b[key])
}

/** Build a stable signature for remote request deduplication. */
export function buildRemoteRequestSignature(payload: RemoteRequestPayload): string {
  return JSON.stringify(payload)
}

/**
 * Coordinates overlapping remote requests:
 * - stale response detection via sequence id
 * - merge rapid triggers into one follow-up run
 */
export function createRemoteRequestCoordinator() {
  let seq = 0
  let pending = false

  return {
    next() {
      return ++seq
    },
    isStale(id: number) {
      return id !== seq
    },
    markPending() {
      pending = true
      seq++
    },
    consumePending() {
      const value = pending
      pending = false
      return value
    },
  }
}
