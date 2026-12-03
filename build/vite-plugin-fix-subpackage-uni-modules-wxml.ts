import { existsSync, mkdirSync, readdirSync, renameSync, rmSync, statSync } from 'node:fs'
import path from 'node:path'
import type { Plugin } from 'vite'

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

export interface FixSubpackageUniModulesWxmlOptions {
  /** 生效平台 @default 全部 mp-* */
  platforms?: string[]
}

/**
 * uni-app 把分包内 uni_modules 组件的 .wxml 错误地写到产物根目录 uni_modules/，
 * 而 .js/.json/.wxss 仍在分包路径。微信会按 usingComponents 相对路径找组件，
 * 缺 wxml 就报「路径下未找到组件」。
 *
 * 本插件在 writeBundle / closeBundle：把根目录孤儿 wxml 挪到同名分包组件目录，并清掉空目录。
 */
export function fixSubpackageUniModulesWxml(
  options?: FixSubpackageUniModulesWxmlOptions,
): Plugin {
  const platforms = options?.platforms ?? DEFAULT_MP_PLATFORMS

  let outDir = ''

  function relocateOrphanWxml() {
    if (!outDir)
      return

    const rootUniModules = path.join(outDir, 'uni_modules')
    if (!existsSync(rootUniModules))
      return

    const subRoots = readdirSync(outDir, { withFileTypes: true })
      .filter(d => d.isDirectory() && d.name.startsWith('pages-'))
      .map(d => d.name)

    const orphanWxmls = listFiles(rootUniModules)
      .filter(file => file.endsWith('.wxml'))

    for (const absWxml of orphanWxmls) {
      const relFromRootUni = path.relative(rootUniModules, absWxml)

      for (const subRoot of subRoots) {
        const targetDir = path.join(outDir, subRoot, 'uni_modules', path.dirname(relFromRootUni))
        const targetJs = path.join(targetDir, `${path.basename(absWxml, '.wxml')}.js`)
        if (!existsSync(targetJs))
          continue

        mkdirSync(targetDir, { recursive: true })
        const targetWxml = path.join(targetDir, path.basename(absWxml))
        if (existsSync(targetWxml))
          rmSync(targetWxml)
        renameSync(absWxml, targetWxml)
        break
      }
    }

    pruneEmptyDirs(rootUniModules)
    if (existsSync(rootUniModules) && readdirSync(rootUniModules).length === 0)
      rmSync(rootUniModules, { recursive: true, force: true })
  }

  return {
    name: 'vite-plugin-fix-subpackage-uni-modules-wxml',
    enforce: 'post',
    apply: (_config, { command }) => {
      const current = process.env.UNI_PLATFORM
      return command === 'build'
        && typeof current === 'string'
        && platforms.includes(current)
    },
    writeBundle(outputOptions) {
      if (outputOptions.dir)
        outDir = outputOptions.dir
      // uni 可能在其它插件 closeBundle 才写完 wxml，这里先尝试一次
      relocateOrphanWxml()
    },
    closeBundle() {
      relocateOrphanWxml()
    },
  }
}

function listFiles(dir: string): string[] {
  const result: string[] = []
  if (!existsSync(dir))
    return result

  for (const entry of readdirSync(dir, { withFileTypes: true })) {
    const full = path.join(dir, entry.name)
    if (entry.isDirectory())
      result.push(...listFiles(full))
    else
      result.push(full)
  }
  return result
}

function pruneEmptyDirs(dir: string) {
  if (!existsSync(dir) || !statSync(dir).isDirectory())
    return

  for (const entry of readdirSync(dir, { withFileTypes: true })) {
    if (entry.isDirectory())
      pruneEmptyDirs(path.join(dir, entry.name))
  }

  if (readdirSync(dir).length === 0)
    rmSync(dir, { recursive: true, force: true })
}

export default fixSubpackageUniModulesWxml
