import type { Preset, SourceCodeTransformer } from 'unocss'
import { presetWot } from '@wot-ui/unocss-preset'
import {
  defineConfig,
  presetAttributify,
  presetIcons,
  transformerDirectives,
  transformerVariantGroup,
} from 'unocss'
import {
  presetApplet,
  presetRemRpx,
} from 'unocss-applet'

// 判断是否是小程序
const isApplet = process.env?.UNI_PLATFORM?.startsWith('mp-') ?? false

const presets: Preset[] = []
const transformers: SourceCodeTransformer[] = []

if (isApplet) {
  // 小程序：presetApplet 自动注入 transformerApplet，处理非法 class 字符
  presets.push(presetApplet())
  presets.push(presetRemRpx())
}
else {
  // H5：共用 presetApplet，rem/rpx 反向转换
  presets.push(presetApplet())
  presets.push(presetRemRpx({ mode: 'rpx2rem' }))
  presets.push(
    presetAttributify({
      prefixedOnly: true,
      prefix: 'ul',
    }),
  )
  transformers.push(
    transformerDirectives(),
    transformerVariantGroup(),
  )
}

export default defineConfig({
  // uni-app x 页面/组件是 .uvue；默认 pipeline 只认 .vue，不扫会丢工具类
  // 同时让 @apply 能扫描独立 scss/css（主要 H5 生效）
  content: {
    pipeline: {
      // 不扫独立 scss/css：无 @apply，且会把 border-bottom-color / 30px 等误当成工具类
      include: [
        /\.(vue|uvue|svelte|[jt]sx|mdx?|astro|elm|php|phtml|html)($|\?)/,
      ],
    },
  },
  // 拦截误扫出的非法规则（如 30:00），避免 css minify 告警
  blocklist: [
    /^\d+:/,
  ],
  presets: [
    presetWot(),
    presetIcons({
      scale: 1.2,
      warn: true,
      extraProperties: {
        'display': 'inline-block',
        'vertical-align': 'middle',
      },
    }),
    ...presets,
  ],
  transformers: [
    ...transformers,
  ],
  shortcuts: [
    { 'flex-center': 'flex justify-center items-center' },
    { 'flex-col-center': 'flex justify-center items-center flex-col' },
    // custom-class 等属性位置不会被 transformerApplet 改写，! 前缀会失效，统一用 imp-* 代替 !*
    // 注意：不支持任意值写法（如 imp-bg-[#xxx]，[]/# 同样会被改写导致失配）
    [/^imp-(.+)$/, ([, c]) => `!${c}`],
  ],
  rules: [
    [
      'p-safe',
      {
        padding:
          'env(safe-area-inset-top) env(safe-area-inset-right) env(safe-area-inset-bottom) env(safe-area-inset-left)',
      },
    ],
    ['pt-safe', { 'padding-top': 'env(safe-area-inset-top)' }],
    ['pb-safe', { 'padding-bottom': 'env(safe-area-inset-bottom)' }],
    [
      'ptb-safe',
      {
        'padding-top': 'env(safe-area-inset-top)',
        'padding-bottom': 'env(safe-area-inset-bottom)',
      },
    ],
  ],
})
