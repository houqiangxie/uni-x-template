<script setup lang="ts">
defineUniPage({
  style: {
    navigationStyle: 'custom',
    navigationBarTitleText: '扫码',
  },
  meta: {
    hideNavbar: true,
  },
})

import type { ScanCodeOptions } from '@/composables/useScanCode'
import { takeScanStartPayload } from '@/composables/useScanCode'
import {
  beginScanSession,
  finalizeScanUnload,
  startScanSession,
} from '@/pages-shared-heavy/composables/useScanSession'

function parseMode(raw?: string): ScanCodeOptions['mode'] {
  if (raw === 'camera' || raw === 'image' || raw === 'both')
    return raw
  return 'both'
}

onLoad((query) => {
  beginScanSession()

  const payload = takeScanStartPayload()
  if (payload) {
    startScanSession(payload)
    return
  }

  // H5 直达 / 刷新：无 opener 会话，按 URL mode 启动
  startScanSession({
    options: { mode: parseMode(query?.mode as string | undefined) },
  })
})

onUnload(() => {
  finalizeScanUnload()
})
</script>

<template>
  <ComScanCode />
</template>
