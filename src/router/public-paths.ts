/** 无需登录可访问的页面路径片段（请求层 / 路由守卫共用；独立文件避免循环依赖） */
export const PUBLIC_PATHS = [
  '/pages/login/index',
  '/pages/index',
  '/pages-test/',
] as const

export function isPublicPath(path?: string): boolean {
  if (!path)
    return false
  return PUBLIC_PATHS.some(fragment => path.includes(fragment))
}
