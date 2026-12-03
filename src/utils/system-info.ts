type SystemInfo = UniApp.GetSystemInfoResult

let cached: SystemInfo | null = null

/** 启动后缓存系统信息，避免热路径反复 getSystemInfoSync */
export function getCachedSystemInfo(): SystemInfo {
  if (cached)
    return cached
  try {
    cached = uni.getSystemInfoSync()
  }
  catch {
    cached = {} as SystemInfo
  }
  return cached
}

export function getStatusBarHeight(): number {
  return getCachedSystemInfo().statusBarHeight ?? 0
}

/** 主题切换等场景下主动刷新缓存 */
export function refreshSystemInfoCache(): SystemInfo {
  cached = null
  return getCachedSystemInfo()
}
