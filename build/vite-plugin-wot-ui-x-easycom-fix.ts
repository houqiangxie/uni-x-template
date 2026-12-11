import { existsSync, readdirSync, readFileSync } from 'node:fs'
import { join, resolve } from 'node:path'
import type { Plugin } from 'vite'

/**
 * npm 安装 @wot-ui/x 时，pages.json 的 easycom 规则
 *   ^wd-(.*) -> @wot-ui/x/components/wd-$1/wd-$1.vue
 * 会把库内部嵌套子组件（如 wd-table-header、wd-rich-text-node）解析到不存在的顶层路径。
 * 本插件在该路径不存在时，按组件 name / 文件名回退到真实文件。
 */
export default function wotUiXEasycomFix(): Plugin {
  const componentsRoot = resolve(process.cwd(), 'node_modules/@wot-ui/x/components')
  const easycomRe = /^@wot-ui\/x\/components\/(wd-[^/]+)\/\1\.vue$/
  let nameToFile: Map<string, string> | null = null

  function walkVueFiles(dir: string, out: string[] = []): string[] {
    if (!existsSync(dir))
      return out
    for (const entry of readdirSync(dir, { withFileTypes: true })) {
      const full = join(dir, entry.name)
      if (entry.isDirectory())
        walkVueFiles(full, out)
      else if (entry.isFile() && entry.name.endsWith('.vue'))
        out.push(full)
    }
    return out
  }

  function buildIndex(): Map<string, string> {
    const map = new Map<string, string>()
    for (const file of walkVueFiles(componentsRoot)) {
      const rel = file.slice(componentsRoot.length + 1).replace(/\\/g, '/')
      const base = rel.split('/').pop()!.replace(/\.vue$/, '')
      const expected = `${base}/${base}.vue`
      // 已符合 easycom 约定的顶层组件无需登记
      if (rel === expected)
        continue

      map.set(base, file)
      try {
        const source = readFileSync(file, 'utf-8')
        const match = source.match(/name:\s*['"](wd-[a-z0-9-]+)['"]/)
        if (match?.[1])
          map.set(match[1], file)
      }
      catch {
        // ignore unreadable files
      }
    }
    return map
  }

  return {
    name: 'wot-ui-x-easycom-fix',
    enforce: 'pre',
    resolveId(id) {
      const match = id.match(easycomRe)
      if (!match)
        return null

      const tag = match[1]
      const conventional = join(componentsRoot, tag, `${tag}.vue`)
      if (existsSync(conventional))
        return null

      if (!nameToFile)
        nameToFile = buildIndex()

      const real = nameToFile.get(tag)
      return real ?? null
    },
  }
}
