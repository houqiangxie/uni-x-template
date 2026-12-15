/**
 * 主包扫码入口：跳转分包页，经 globalThis 会话桥回传结果。
 * （interceptUniApi 会丢弃 navigateTo 的 events，故不用 eventChannel）
 */

import router from '@/router'

export type ScanType = 'barCode' | 'qrCode' | 'datamatrix' | 'pdf417'
export type ScanMode = 'camera' | 'image' | 'both'

export interface ScanCodeOptions {
  mode?: ScanMode
  /** @deprecated 等价于 mode: 'camera' */
  onlyFromCamera?: boolean
  scanType?: ScanType[]
  strictCameraOnly?: boolean
}

export interface ScanCodeResult {
  result: string
  scanType: string
  charSet?: string
  path?: string
}

export interface ScanStartPayload {
  options: ScanCodeOptions
  path?: string
  file?: File
}

const SCAN_PAGE = '/pages-shared-heavy/pages/scan/index'
const BRIDGE_KEY = '__uni_template_scan_bridge__'
/** push 成功后若长时间未进入扫码页，视为打开失败并复位 bridge */
const OPEN_WATCHDOG_MS = 8000

type ScanBridge = {
  scanning: boolean
  resolve: ((r: ScanCodeResult) => void) | null
  reject: ((e: Error) => void) | null
  payload: ScanStartPayload | null
  watchdogTimer: ReturnType<typeof setTimeout> | null
}

function getBridge(): ScanBridge {
  const g = globalThis as typeof globalThis & { [BRIDGE_KEY]?: ScanBridge }
  return (g[BRIDGE_KEY] ??= {
    scanning: false,
    resolve: null,
    reject: null,
    payload: null,
    watchdogTimer: null,
  })
}

function clearWatchdog() {
  const bridge = getBridge()
  if (bridge.watchdogTimer) {
    clearTimeout(bridge.watchdogTimer)
    bridge.watchdogTimer = null
  }
}

function resetBridge() {
  clearWatchdog()
  Object.assign(getBridge(), {
    scanning: false,
    resolve: null,
    reject: null,
    payload: null,
    watchdogTimer: null,
  })
}

function isOnScanPage() {
  try {
    const pages = getCurrentPages()
    return pages.some((page) => {
      const route = (page as { route?: string }).route || ''
      return route.includes('pages-shared-heavy/pages/scan')
    })
  }
  catch {
    return false
  }
}

function armOpenWatchdog() {
  const bridge = getBridge()
  clearWatchdog()
  bridge.watchdogTimer = setTimeout(() => {
    bridge.watchdogTimer = null
    if (!bridge.scanning)
      return
    if (isOnScanPage())
      return
    rejectScanBridge('打开扫码页超时')
  }, OPEN_WATCHDOG_MS)
}

function normalizeOptions(options: ScanCodeOptions = {}): ScanCodeOptions {
  if (options.onlyFromCamera)
    return { ...options, mode: 'camera' }
  return { mode: 'both', ...options }
}

/** H5 须同步拉起选图以保留用户手势 */
function pickImageFile(): Promise<File | null> {
  // #ifdef H5
  return new Promise((resolve) => {
    const input = document.createElement('input')
    input.type = 'file'
    input.accept = 'image/*'
    input.hidden = true
    let settled = false
    const done = (file: File | null) => {
      if (settled)
        return
      settled = true
      window.removeEventListener('focus', onWindowFocus)
      input.removeEventListener('cancel', onCancel)
      input.remove()
      resolve(file)
    }
    const onCancel = () => done(null)
    const onWindowFocus = () => {
      // 取消选图时多数浏览器不触发 change，借 focus 兜底
      setTimeout(() => {
        if (!settled)
          done(input.files?.[0] ?? null)
      }, 300)
    }
    input.onchange = () => {
      if (input.files?.[0])
        return done(input.files[0])
      // 部分浏览器 change 时 files 尚未就绪
      setTimeout(() => done(input.files?.[0] ?? null), 100)
    }
    input.addEventListener('cancel', onCancel)
    document.body.appendChild(input)
    input.click()
    // 延后挂 focus，避免弹窗打开瞬间误触发取消
    setTimeout(() => {
      if (!settled)
        window.addEventListener('focus', onWindowFocus)
    }, 400)
  })
  // #endif
  // #ifndef H5
  return Promise.resolve(null)
  // #endif
}

export function takeScanStartPayload(): ScanStartPayload | null {
  const bridge = getBridge()
  const payload = bridge.payload
  bridge.payload = null
  clearWatchdog()
  return payload
}

export function resolveScanBridge(result: ScanCodeResult): boolean {
  const { resolve } = getBridge()
  if (!resolve)
    return false
  resetBridge()
  resolve(result)
  return true
}

export function rejectScanBridge(message = '扫码失败'): boolean {
  const { reject } = getBridge()
  if (!reject)
    return false
  resetBridge()
  reject(new Error(message))
  return true
}

function openScanPage(payload: ScanStartPayload): Promise<ScanCodeResult> {
  const bridge = getBridge()
  // 残留 scanning 且已不在扫码页时先复位，避免永久卡死
  if (bridge.scanning && !bridge.resolve && !isOnScanPage())
    resetBridge()
  if (bridge.scanning)
    return Promise.reject(new Error('扫码进行中，请稍后再试'))

  bridge.scanning = true
  bridge.payload = payload
  armOpenWatchdog()

  return new Promise((resolve, reject) => {
    bridge.resolve = resolve
    bridge.reject = reject
    void router.push({
      path: SCAN_PAGE,
      query: { mode: payload.options.mode || 'both' },
    }).catch((err: unknown) => {
      const msg = err instanceof Error
        ? err.message
        : (err as { message?: string })?.message || '打开扫码页失败'
      rejectScanBridge(msg)
    })
  })
}

export async function scanCodeFromImage(
  options: Pick<ScanCodeOptions, 'scanType'> = {},
): Promise<ScanCodeResult> {
  const scanOptions: ScanCodeOptions = { mode: 'image', scanType: options.scanType }

  // #ifdef H5
  const file = await pickImageFile()
  if (!file)
    throw new Error('用户取消选图')
  return openScanPage({ options: scanOptions, file })
  // #endif

  // #ifndef H5
  return openScanPage({ options: scanOptions })
  // #endif
}

export function decodeQrImage(path: string): Promise<ScanCodeResult> {
  if (!path)
    return Promise.reject(new Error('图片路径为空'))
  return openScanPage({ options: { mode: 'image' }, path })
}

export function scanCode(options: ScanCodeOptions = {}): Promise<ScanCodeResult> {
  const normalized = normalizeOptions(options)
  if (normalized.mode === 'image')
    return scanCodeFromImage({ scanType: normalized.scanType })
  return openScanPage({ options: normalized })
}
