import { createReadStream, existsSync, promises as fsPromises, readFileSync, writeFileSync } from 'node:fs'
import { createRequire } from 'node:module'
import { basename, dirname, join, resolve } from 'node:path'
import type { Plugin } from 'vite'
import { defineConfig, loadEnv } from 'vite'
import uni from '@dcloudio/vite-plugin-uni'
import { generateUni } from '@meng-xi/vite-plugin'
import uniSubpackagePlaceholder from './build/vite-plugin-uni-subpackage-placeholder'
import fixSubpackageUniModulesWxml from './build/vite-plugin-fix-subpackage-uni-modules-wxml'
import wotUiXEasycomFix from './build/vite-plugin-wot-ui-x-easycom-fix'

/**
 * @meng-xi/vite-plugin 的 writeFileContent 直接用 writeFile 落盘（先截断再写），
 * 生成 pages.json 时用「临时文件 + rename」原子写入，避免并发读到空文件。
 */
const pluginFs = createRequire(resolve(__dirname, 'package.json'))('@meng-xi/vite-plugin/common/fs') as {
  writeFileContent: (filePath: string, content: string) => Promise<void>
}
pluginFs.writeFileContent = async (filePath, content) => {
  const dir = dirname(filePath)
  const tmpPath = join(dir, `.${basename(filePath)}.${process.pid}.${Date.now()}.tmp`)
  try {
    await fsPromises.mkdir(dir, { recursive: true })
    await fsPromises.writeFile(tmpPath, content, 'utf-8')
    await fsPromises.rename(tmpPath, filePath)
  }
  catch (error) {
    await fsPromises.unlink(tmpPath).catch(() => {})
    throw error
  }
}

/** 开发环境：将 locale-remote/ 映射到 /wxStaticFile/static/locale/，与线上静态资源路径一致 */
function localeRemoteDevPlugin(): Plugin {
  const localeDir = resolve(__dirname, 'src/locale-remote')
  return {
    name: 'locale-remote-dev',
    configureServer(server) {
      server.middlewares.use((req, res, next) => {
        const pathname = req.url?.split('?')[0] ?? ''
        const match = pathname.match(/^\/wxStaticFile\/static\/locale\/([\w-]+)\.json$/)
        if (!match)
          return next()

        const filePath = resolve(localeDir, `${match[1]}.json`)
        if (!existsSync(filePath))
          return next()

        res.setHeader('Content-Type', 'application/json; charset=utf-8')
        createReadStream(filePath).pipe(res)
      })
    },
  }
}

/**
 * 构建时把高德 Key / 可选微信 appid 写入 manifest，结束后还原，避免密钥进仓库。
 */
function injectManifestEnvPlugin(env: Record<string, string>): Plugin {
  const manifestPath = resolve(__dirname, 'src/manifest.json')
  let original = ''

  function replaceKeyField(source: string, field: string, value: string): string {
    const escaped = JSON.stringify(value)
    return source.replace(
      new RegExp(`("${field}"\\s*:\\s*)"[^"]*"`, 'g'),
      `$1${escaped}`,
    )
  }

  function replaceMpWeixinAppid(source: string, appid: string): string {
    return source.replace(
      /("mp-weixin"\s*:\s*\{[\s\S]*?"appid"\s*:\s*)"[^"]*"/,
      `$1${JSON.stringify(appid)}`,
    )
  }

  function restoreManifest() {
    if (!original)
      return
    try {
      writeFileSync(manifestPath, original, 'utf-8')
    }
    finally {
      original = ''
    }
  }

  return {
    name: 'inject-manifest-env',
    buildStart() {
      const key = env.VITE_AMAP_KEY || ''
      const security = env.VITE_AMAP_SECURITY_JS_CODE || ''
      const mpAppid = env.VITE_MP_WEIXIN_APPID || ''
      if (!key && !security && !mpAppid)
        return
      original = readFileSync(manifestPath, 'utf-8')
      let next = original
      if (key)
        next = replaceKeyField(next, 'key', key)
      if (security)
        next = replaceKeyField(next, 'securityJsCode', security)
      if (mpAppid)
        next = replaceMpWeixinAppid(next, mpAppid)
      writeFileSync(manifestPath, next, 'utf-8')
    },
    // build 失败时 buildEnd 不一定触发，closeBundle 再兜底还原，避免密钥留在 manifest
    buildEnd: restoreManifest,
    closeBundle: restoreManifest,
  }
}

function resolveEnvBase(env: Record<string, string>): string {
  return (env.VITE_BASE_URL || '').replace(/\/$/, '')
}

function resolvePublicBase(env: Record<string, string>): string {
  const basePath = (env.VITE_BASE_PATH || '/').trim()
  if (!basePath || basePath === '/')
    return '/'
  const normalized = basePath.startsWith('/') ? basePath : `/${basePath}`
  return normalized.endsWith('/') ? normalized : `${normalized}/`
}

// https://vitejs.dev/config/
export default defineConfig(async ({ command, mode }) => {
  // unocss / unplugin 新版本为纯 ESM，Vite 5 打包 config 时不能 static require
  const Unocss = (await import('unocss/vite')).default
  const AutoImport = (await import('unplugin-auto-import/vite')).default
  const Components = (await import('unplugin-vue-components/vite')).default

  const env = loadEnv(mode, process.cwd(), '')
  const envBase = resolveEnvBase(env)
  const publicBase = resolvePublicBase(env)
  const apiPrefix = (env.VITE_API_PREFIX || '/api').replace(/\/$/, '') || '/api'

  const staticPrefix = (env.VITE_STATIC_PREFIX || '/wxStaticFile/static').replace(/\/$/, '') || '/wxStaticFile/static'

  function resolveSassBaseUrl(): string {
    const platform = process.env.UNI_PLATFORM || ''
    if (platform === 'h5' || platform === 'web' || !envBase)
      return `${staticPrefix}/`
    return `${envBase}${staticPrefix}/`
  }

  const sassBaseUrl = resolveSassBaseUrl()
  const generateUniPlugin = generateUni({
    pagesJsonPath: 'src/pages.json',
    pages: {
      pagesDir: 'src/pages',
      subPackages: [
        { root: 'pages-shared-core', dir: 'src/pages-shared-core' },
        { root: 'pages-shared-heavy', dir: 'src/pages-shared-heavy' },
        { root: 'pages-test', dir: 'src/pages-test' },
      ],
      entryPage: 'pages/index',
      routeConfigBlock: 'route-config',
      titleFallback: 'none',
      // uni-app x 页面用 .uvue；保留 .vue 兼容过渡期残留页
      includeExtensions: ['.uvue', '.vue'],
      excludePatterns: ['node_modules', 'components', 'uni_modules', '_legacy'],
    },
    router: {
      outputPath: 'src/router/config.ts',
      dts: false,
      includeSubPackages: true,
      outputFormat: 'ts',
      exportTypes: true,
      metaMapping: { navigationBarTitleText: 'title', requireAuth: 'requireAuth' },
    },
    verbose: false,
  })

  // defineUniPage：兼容 .vue / .uvue 在 uni-app x / CLI 下可能不走 SFC 拆分的情况
  const _origTransform = generateUniPlugin.transform
  if (typeof _origTransform === 'function') {
    generateUniPlugin.transform = function (code: string, id: string) {
      if (/\.(?:vue|uvue)(?:\?|$)/i.test(id) && !/[?&]type=/.test(id)) {
        const scriptId = `${id}${id.includes('?') ? '&' : '?'}vue&type=script`
        return _origTransform.call(this, code, scriptId)
      }
      return _origTransform.call(this, code, id)
    }
  }
  else {
    throw new Error('generateUniPlugin.transform not found, cannot monkeypatch defineUniPage macro transform')
  }

  return {
    resolve: {
      alias: {
        '@/': `${resolve(__dirname, 'src')}/`,
      },
    },
    plugins: [
      command === 'serve' ? localeRemoteDevPlugin() : null,
      injectManifestEnvPlugin(env),
      generateUniPlugin,
      Unocss(),
      AutoImport({
        imports: [
          'vue',
          'uni-app',
          'pinia',
          {
            from: '@meng-xi/uni-router',
            imports: ['createRouter', 'useRouter', 'useRoute'],
          },
        ],
        dts: 'src/auto-imports.d.ts',
        // 默认只匹配 .vue；uni-app x 需显式纳入 .uvue
        include: [
          /\.[jt]sx?$/,
          /\.vue$/,
          /\.vue\?vue/,
          /\.uvue$/,
          /\.uvue\?vue/,
        ],
        dirs: [
          'src/**/composables',
          'src/**/service',
          // 不扫 pages-shared-core / pages-shared-heavy 的 utils，分包内自行显式 import
          'src/utils',
          'src/**/enum',
          'src/**/stores',
        ],
        vueTemplate: true,
      }),
      Components({
        dts: 'src/components.d.ts',
        dirs: [
          './src/pages-shared-core/components',
          './src/pages-shared-heavy/components',
          './src/components',
        ],
        extensions: ['vue', 'uvue'],
        // 默认只匹配 .vue；模板里自动注册组件需扫 .uvue
        include: [/\.vue$/, /\.vue\?vue/, /\.vue\?v=/, /\.uvue$/, /\.uvue\?vue/, /\.uvue\?v=/],
        exclude: [/[\\/]lime-echart[\\/]/],
      }),
      wotUiXEasycomFix(),
      uni(),
      uniSubpackagePlaceholder(),
      fixSubpackageUniModulesWxml(),
    ].filter(Boolean),
    define: {
      __VUE_I18N_FULL_INSTALL__: true,
      __VUE_I18N_LEGACY_API__: false,
      __VUE_I18N_PROD_DEVTOOLS__: false,
    },
    css: {
      preprocessorOptions: {
        scss: {
          // uni-cli-shared 自带的 css 插件仍走 sass.render（legacy），忽略 Vite 的 api 选项；
          // modern-compiler 对 mp 构建无效，只能先静默该弃用提示。
          api: 'modern-compiler',
          silenceDeprecations: ['legacy-js-api'],
          additionalData: `$base-url: '${sassBaseUrl}';\n`,
        },
      },
    },
    server: {
      port: 88,
      host: '0.0.0.0',
      open: true,
      hmr: {
        overlay: false,
      },
      proxy: {
        '/amap': {
          target: 'https://restapi.amap.com',
          changeOrigin: true,
          rewrite: p => p.replace(/^\/amap/, ''),
        },
        ...(envBase
          ? {
              [apiPrefix]: {
                target: envBase,
                changeOrigin: true,
              },
              '/wxStaticFile': {
                target: envBase,
                changeOrigin: true,
              },
            }
          : {}),
      },
    },
    optimizeDeps: {
      exclude: ['@wot-ui/x'],
    },
    build: {
      target: 'es2019',
    },
    base: publicBase,
  }
})
