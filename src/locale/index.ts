import { ref, shallowRef } from 'vue'
import { enableI18n } from '@/utils/config'
import { isApp, isMp } from '@/utils/platform'
import { getCachedSystemInfo } from '@/utils/system-info'
import { fetchAllLocaleMessages } from './load-messages'
import { syncUiLocale } from './sync-ui-locale'
import enUS from './en-US'
import zhCN from './zh-CN'
import {
  DEFAULT_LOCALE,
  LOCALE_STORAGE_KEY,
  type LocaleType,
  SUPPORTED_LOCALES,
  isSupportedLocale,
} from './types'

type MessageTree = Record<string, unknown>
type NamedParams = Record<string, unknown>

/** 已加载的语言包 */
const loadedLocales = new Set<LocaleType>()

const builtinMessages: Record<LocaleType, MessageTree> = {
  'zh-CN': zhCN as unknown as MessageTree,
  'en-US': enUS as unknown as MessageTree,
}

const locale = ref<LocaleType>(DEFAULT_LOCALE)
const messagesMap = shallowRef<Partial<Record<LocaleType, MessageTree>>>({
  [DEFAULT_LOCALE]: builtinMessages[DEFAULT_LOCALE],
})

loadedLocales.add(DEFAULT_LOCALE)

/** 远程语言包覆盖内置文案，缺失 key 保留 fallback，避免显示原始 key */
function deepMergeMessages(
  base: Record<string, unknown>,
  override: Record<string, unknown>,
): Record<string, unknown> {
  const result: Record<string, unknown> = { ...base }
  for (const key of Object.keys(override)) {
    const baseVal = base[key]
    const overrideVal = override[key]
    if (
      baseVal
      && overrideVal
      && typeof baseVal === 'object'
      && typeof overrideVal === 'object'
      && !Array.isArray(baseVal)
      && !Array.isArray(overrideVal)
    ) {
      result[key] = deepMergeMessages(
        baseVal as Record<string, unknown>,
        overrideVal as Record<string, unknown>,
      )
    }
    else {
      result[key] = overrideVal
    }
  }
  return result
}

function getByPath(tree: MessageTree | undefined, path: string): string | undefined {
  if (!tree)
    return undefined
  const parts = path.split('.')
  let cur: unknown = tree
  for (const part of parts) {
    if (cur == null || typeof cur !== 'object')
      return undefined
    cur = (cur as Record<string, unknown>)[part]
  }
  return typeof cur === 'string' ? cur : undefined
}

function interpolate(template: string, params?: NamedParams): string {
  if (!params)
    return template
  return template.replace(/\{(\w+)\}/g, (_match, key: string) => {
    const value = params[key]
    return value == null ? `{${key}}` : String(value)
  })
}

/** 翻译：按当前语言取值，缺省回退默认语言；支持 `{name}` 简单插值 */
export function t(key: string, params?: NamedParams): string {
  const active = locale.value
  const text = getByPath(messagesMap.value[active], key)
    ?? getByPath(messagesMap.value[DEFAULT_LOCALE], key)
    ?? key
  return interpolate(text, params)
}

function registerLocaleMessages(target: LocaleType, messages: object): void {
  messagesMap.value = {
    ...messagesMap.value,
    [target]: messages as MessageTree,
  }
  loadedLocales.add(target)
}

/** 将 uni-app 系统语言映射为项目语言 */
export function mapSystemLocale(lang?: string): LocaleType {
  if (!lang)
    return DEFAULT_LOCALE
  const normalized = lang.toLowerCase().replace('_', '-')
  if (normalized.startsWith('en'))
    return 'en-US'
  return 'zh-CN'
}

/** 解析 pinia persist 持久化的 locale 值（支持 JSON 字符串 / 对象 / 纯 locale） */
function parsePersistedLocale(stored: unknown): LocaleType | null {
  if (!stored)
    return null
  if (isSupportedLocale(stored))
    return stored
  if (typeof stored === 'string') {
    if (isSupportedLocale(stored))
      return stored
    try {
      return parsePersistedLocale(JSON.parse(stored))
    }
    catch {
      return null
    }
  }
  if (typeof stored === 'object') {
    const localeValue = (stored as { locale?: unknown }).locale
    if (isSupportedLocale(localeValue))
      return localeValue
  }
  return null
}

/** 从本地存储读取用户上次选择的语言（pinia persist 格式） */
export function getStoredLocale(): LocaleType | null {
  try {
    return parsePersistedLocale(uni.getStorageSync(LOCALE_STORAGE_KEY))
  }
  catch {}
  return null
}

/** 获取初始语言：优先读取本地缓存，其次系统语言 */
export function getInitialLocale(): LocaleType {
  const stored = getStoredLocale()
  if (stored)
    return stored

  try {
    if (isApp || isMp) {
      const uniLocale = uni.getLocale?.()
      if (uniLocale)
        return mapSystemLocale(uniLocale)
    }

    return mapSystemLocale(getCachedSystemInfo().language)
  }
  catch {
    return DEFAULT_LOCALE
  }
}

/** 切换语言（启动时已加载全部语言包，同步切换；同时对齐 Wot UI 文案） */
export function switchLocale(target: LocaleType): boolean {
  if (!loadedLocales.has(target))
    return false
  locale.value = target
  syncUiLocale(target)
  return true
}

/** 启动时从静态服务器加载全部语言包（内置语言包作为 fallback） */
async function initLocaleMessages(): Promise<void> {
  if (!enableI18n)
    return

  registerLocaleMessages('en-US', enUS)

  const remoteMessages = await fetchAllLocaleMessages(SUPPORTED_LOCALES)
  for (const item of SUPPORTED_LOCALES) {
    const remote = remoteMessages[item]
    const builtin = builtinMessages[item]
    if (remote) {
      registerLocaleMessages(
        item,
        deepMergeMessages(
          builtin,
          remote as Record<string, unknown>,
        ),
      )
    }
    else if (!loadedLocales.has(item)) {
      registerLocaleMessages(item, builtin)
    }
  }
}

/**
 * 应用启动时初始化 i18n
 * - 未开启多语言：仅使用内置中文
 * - 开启多语言：启动时从 staticBaseUrl/locale/*.json 拉取全部语言包
 */
export async function setupI18n(): Promise<LocaleType> {
  await initLocaleMessages()

  const preferred = enableI18n ? getInitialLocale() : DEFAULT_LOCALE
  const ok = switchLocale(preferred)
  const active = ok ? preferred : DEFAULT_LOCALE

  if (!ok && preferred !== DEFAULT_LOCALE) {
    switchLocale(DEFAULT_LOCALE)
    try {
      uni.removeStorageSync(LOCALE_STORAGE_KEY)
    }
    catch {}
  }

  return active
}

export function isLocaleLoaded(target: LocaleType): boolean {
  return loadedLocales.has(target)
}

export { locale, SUPPORTED_LOCALES }
export default { t, locale, switchLocale }
