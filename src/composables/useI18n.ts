import { locale, t } from '@/locale'

/** 轻量多语言：仅翻译 + 切换语言，兼容原 useI18n().t 用法 */
export function useI18n() {
  return {
    t,
    locale,
  }
}
