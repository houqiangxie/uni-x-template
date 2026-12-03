import path from 'node:path'
import type { Plugin } from 'vite'

export interface UniSubpackagePlaceholderOptions {
  /**
   * 手动指定分包根路径；缺省时从产物 `app.json` 的 `subPackages` 自动读取
   * @example ['pages-shared-core', 'pages-shared-heavy']
   */
  include?: string[]
  /** 路径别名 @default { '@': 'src' } */
  aliasMap?: Record<string, string>
  /** 占位组件名 @default 'view' */
  placeholder?: string
  /** 生效平台 @default 全部 mp-* */
  platforms?: string[]
}

const DEFAULT_MP_PLATFORMS = [
  'mp-weixin',
  'mp-alipay',
  'mp-baidu',
  'mp-toutiao',
  'mp-qq',
  'mp-kuaishou',
  'mp-lark',
  'mp-jd',
]

function normalizeOptions(options?: string[] | UniSubpackagePlaceholderOptions) {
  if (Array.isArray(options)) {
    return {
      include: options as string[] | undefined,
      aliasMap: { '@': 'src' } as Record<string, string>,
      placeholder: 'view',
      platforms: DEFAULT_MP_PLATFORMS,
    }
  }
  return {
    include: options?.include,
    aliasMap: options?.aliasMap ?? { '@': 'src' },
    placeholder: options?.placeholder ?? 'view',
    platforms: options?.platforms ?? DEFAULT_MP_PLATFORMS,
  }
}

function isTargetPlatform(platforms: string[]) {
  const current = process.env.UNI_PLATFORM
  return typeof current === 'string' && platforms.includes(current)
}

function readSubRootsFromAppJson(bundle: Record<string, { type: string, source?: string | Uint8Array }>) {
  const appJson = bundle['app.json']
  if (!appJson || appJson.type !== 'asset' || typeof appJson.source !== 'string')
    return [] as string[]

  try {
    const json = JSON.parse(appJson.source) as {
      subPackages?: Array<{ root?: string }>
      subpackages?: Array<{ root?: string }>
    }
    const list = json.subPackages ?? json.subpackages ?? []
    return list
      .map(item => item.root?.replace(/\/$/, ''))
      .filter((root): root is string => !!root)
  }
  catch {
    return []
  }
}

/**
 * 小程序跨分包自定义组件引用时，自动注入 componentPlaceholder。
 * 分包列表默认从产物 app.json 读取；主包引用分包组件也会注入。
 */
export function uniSubpackagePlaceholder(
  options?: string[] | UniSubpackagePlaceholderOptions,
): Plugin {
  const { include, aliasMap, placeholder, platforms } = normalizeOptions(options)
  const sortedAliases = Object.keys(aliasMap).sort((a, b) => b.length - a.length)

  const resolveAlias = (inputPath: string) => {
    for (const alias of sortedAliases) {
      const prefix = alias.endsWith('/') ? alias : `${alias}/`
      if (inputPath.startsWith(prefix))
        return inputPath.replace(alias, aliasMap[alias])
    }
    return inputPath
  }

  const normalizeComponentPath = (relativePath: string, baseFile: string) => {
    const aliased = resolveAlias(relativePath)
    const fullPath = path.posix.normalize(
      path.posix.join(path.posix.dirname(baseFile), aliased),
    )
    return fullPath.replace(/\.json$/, '')
  }

  return {
    name: 'vite-plugin-uni-subpackage-placeholder',
    enforce: 'post',
    apply: (_config, { command }) => command === 'build' && isTargetPlatform(platforms),
    generateBundle(_, bundle) {
      const subRoots = (include?.length ? include : readSubRootsFromAppJson(bundle))
        .slice()
        .sort((a, b) => b.length - a.length)

      if (subRoots.length === 0)
        return

      const findSubPackage = (filePath: string) =>
        subRoots.find(root => filePath.startsWith(`${root}/`))

      for (const [fileName, file] of Object.entries(bundle)) {
        if (!fileName.endsWith('.json') || file.type !== 'asset' || typeof file.source !== 'string')
          continue

        let json: Record<string, unknown>
        try {
          json = JSON.parse(file.source)
        }
        catch {
          continue
        }

        const usingComponents = json.usingComponents
        if (!usingComponents || typeof usingComponents !== 'object')
          continue

        // 主包页面/组件没有分包 root，引用分包组件时仍需注入占位
        const currentSub = findSubPackage(fileName)
        const additions: Record<string, string> = {}
        for (const [compName, compPath] of Object.entries(usingComponents as Record<string, string>)) {
          const compSub = findSubPackage(normalizeComponentPath(compPath, fileName))
          if (compSub && compSub !== currentSub)
            additions[compName] = placeholder
        }

        if (Object.keys(additions).length === 0)
          continue

        const existing = json.componentPlaceholder
        json.componentPlaceholder = {
          ...(existing && typeof existing === 'object' ? existing as Record<string, string> : {}),
          ...additions,
        }
        file.source = JSON.stringify(json, null, 2)
      }
    },
  }
}

export default uniSubpackagePlaceholder
