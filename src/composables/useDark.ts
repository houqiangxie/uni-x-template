import { getCachedSystemInfo, refreshSystemInfoCache } from '@/utils/system-info'

export const isDark = useDark()
export const toggleDark = () => isDark.value = !isDark.value

/**
 * 获取当前系统是否为深色模式
 * @returns 是否为深色模式
 */
function useDark() {
  const darkMode = ref(false)
  try {
    darkMode.value = getCachedSystemInfo()?.theme === 'dark'
  }
  catch { /* ignore */ }
  if (typeof uni.onThemeChange === 'function') {
    uni.onThemeChange((res) => {
      refreshSystemInfoCache()
      darkMode.value = res.theme === 'dark'
    })
  }
  return darkMode
}
