import { Locale, type LocaleMessages } from '@wot-ui/x'
import enUS from '@wot-ui/x/locale/lang/en-US'
import type { LocaleType } from './types'

/** Wot 组件库语言包：项目 locale 与组件库语言码一致 */
const uiLocaleMessages: Partial<Record<LocaleType, LocaleMessages>> = {
  'en-US': enUS as LocaleMessages,
}

const registeredUiLocales = new Set<LocaleType>(['zh-CN'])

/**
 * 将业务语言同步到 Wot UI 内置文案。
 * 首次切到某语言时传入语言包，之后只传语言码。
 */
export function syncUiLocale(target: LocaleType): void {
  try {
    if (!registeredUiLocales.has(target)) {
      const messages = uiLocaleMessages[target]
      if (messages) {
        Locale.use(target, messages)
        registeredUiLocales.add(target)
        return
      }
    }
    Locale.use(target)
  }
  catch (e) {
    console.warn('[i18n] sync UI locale failed', target, e)
  }
}
