/**
 * 扫码页会话（仅分包内使用）
 * - 承接 ComScanCode 状态
 * - 通过主包 scan bridge 回传 Promise（兼容 router 拦截导致 eventChannel 失效）
 */

import type { ScanCodeOptions, ScanCodeResult } from '@/composables/useScanCode'
import {
  rejectScanBridge,
  resolveScanBridge,
} from '@/composables/useScanCode'
import type { DetectedQr } from '@/pages-shared-heavy/utils/qrDecode'

export interface ScanMultiPickState {
  imageUrl: string
  codes: DetectedQr[]
  imageWidth: number
  imageHeight: number
}

/** 扫码页状态，供 ComScanCode 消费 */
export const scanState = reactive({
  visible: false,
  options: {} as ScanCodeOptions,
  multiPick: null as ScanMultiPickState | null,
  pendingAlbumFile: null as File | null,
  pendingAlbumPath: null as string | null,
})

let settled = false

function clearPendingAlbum() {
  scanState.pendingAlbumFile = null
  scanState.pendingAlbumPath = null
}

function cleanupState() {
  scanState.visible = false
  scanState.multiPick = null
  clearPendingAlbum()
  scanState.options = {}
}

export function beginScanSession() {
  settled = false
}

export function startScanSession(payload: {
  options?: ScanCodeOptions
  path?: string
  file?: File
}) {
  scanState.options = { ...(payload.options ?? {}), mode: payload.options?.mode ?? 'both' }
  scanState.multiPick = null
  clearPendingAlbum()
  if (payload.path)
    scanState.pendingAlbumPath = payload.path
  // #ifdef H5
  if (payload.file)
    scanState.pendingAlbumFile = payload.file
  // #endif
  scanState.visible = true
}

function finish(result?: ScanCodeResult, error?: Error) {
  if (settled)
    return
  settled = true

  if (result)
    resolveScanBridge(result)
  else
    rejectScanBridge(error?.message || '扫码失败')

  cleanupState()

  const pages = getCurrentPages()
  if (pages.length > 1) {
    uni.navigateBack({
      fail: () => {
        uni.reLaunch({ url: '/pages/index' })
      },
    })
    return
  }
  // 直达扫码页时栈底只有本页，关闭后回首页，避免 visible=false 留下白屏
  uni.reLaunch({ url: '/pages/index' })
}

export function resolveScan(result: ScanCodeResult) {
  finish(result)
}

export function rejectScan(error: Error) {
  finish(undefined, error)
}

export function resetScan() {
  if (!settled) {
    settled = true
    rejectScanBridge('扫码已取消')
  }
  cleanupState()
}

/** 页面卸载且尚未回传时视为取消 */
export function finalizeScanUnload() {
  if (settled)
    return
  settled = true
  rejectScanBridge('用户取消扫码')
  cleanupState()
}
