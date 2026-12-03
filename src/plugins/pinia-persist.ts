import type { PiniaPluginContext, StateTree } from 'pinia'

export interface PersistStorage {
  getItem: (key: string) => string | null
  setItem: (key: string, value: string) => void
  removeItem?: (key: string) => void
}

export interface PersistSerializer {
  serialize: (value: StateTree) => string
  deserialize: (value: string) => StateTree
}

export interface PersistOptions {
  /** 存储 key，默认 store.$id */
  key?: string
  /** 指定字段（支持 a.b 路径）；不传则持久化整个 state */
  paths?: string[]
  /** 写入防抖毫秒，默认 300；设为 0 立即写入 */
  debounce?: number
  /** 是否在 store 创建时自动从 storage 恢复，默认 true */
  restore?: boolean
  storage?: PersistStorage
  serializer?: PersistSerializer
  debug?: boolean
}

export type PersistConfig = boolean | PersistOptions

declare module 'pinia' {
  export interface DefineStoreOptionsBase<S extends StateTree, Store> {
    /** 开启后按配置自动恢复，并在 state 变更时防抖写入 uni.storage */
    persist?: PersistConfig
  }

  export interface PiniaCustomProperties {
    /** 立即将当前 state 写入 storage（跳过防抖） */
    $persist: () => void
    /** 从 storage 重新水合到当前 store */
    $hydrate: () => void
  }
}

const DEFAULT_DEBOUNCE = 300

const uniStorage: PersistStorage = {
  getItem(key) {
    const value = uni.getStorageSync(key)
    if (value === '' || value == null)
      return null
    return typeof value === 'string' ? value : JSON.stringify(value)
  },
  setItem(key, value) {
    uni.setStorageSync(key, value)
  },
  removeItem(key) {
    uni.removeStorageSync(key)
  },
}

const defaultSerializer: PersistSerializer = {
  serialize: JSON.stringify,
  deserialize: JSON.parse,
}

function isPlainObject(value: unknown): value is Record<string, unknown> {
  return Object.prototype.toString.call(value) === '[object Object]'
}

function getByPath(source: Record<string, unknown>, path: string): unknown {
  const segments = path.split('.')
  let current: unknown = source
  for (let i = 0; i < segments.length; i++) {
    if (current == null || typeof current !== 'object')
      return undefined
    current = (current as Record<string, unknown>)[segments[i]]
  }
  return current
}

function setByPath(target: Record<string, unknown>, path: string, value: unknown): void {
  const segments = path.split('.')
  let current = target
  for (let i = 0; i < segments.length - 1; i++) {
    const key = segments[i]
    const next = current[key]
    if (!isPlainObject(next))
      current[key] = {}
    current = current[key] as Record<string, unknown>
  }
  current[segments[segments.length - 1]] = value
}

function pickPaths(state: StateTree, paths: string[]): StateTree {
  const result: Record<string, unknown> = {}
  for (let i = 0; i < paths.length; i++) {
    const path = paths[i]
    const value = getByPath(state as Record<string, unknown>, path)
    if (value !== undefined)
      setByPath(result, path, value)
  }
  return result
}

function resolveOptions(config: PersistConfig, storeId: string, factory?: PersistOptions): Required<
  Pick<PersistOptions, 'key' | 'debounce' | 'restore' | 'storage' | 'serializer' | 'debug'>
> & Pick<PersistOptions, 'paths'> {
  const local = config === true ? {} : config
  return {
    key: local.key ?? factory?.key ?? storeId,
    paths: local.paths ?? factory?.paths,
    debounce: local.debounce ?? factory?.debounce ?? DEFAULT_DEBOUNCE,
    restore: local.restore ?? factory?.restore ?? true,
    storage: local.storage ?? factory?.storage ?? uniStorage,
    serializer: local.serializer ?? factory?.serializer ?? defaultSerializer,
    debug: local.debug ?? factory?.debug ?? false,
  }
}

function createDebounced(fn: () => void, wait: number): { run: () => void, flush: () => void, cancel: () => void } {
  let timer: ReturnType<typeof setTimeout> | null = null

  const cancel = () => {
    if (timer != null) {
      clearTimeout(timer)
      timer = null
    }
  }

  const flush = () => {
    cancel()
    fn()
  }

  const run = () => {
    if (wait <= 0) {
      flush()
      return
    }
    cancel()
    timer = setTimeout(() => {
      timer = null
      fn()
    }, wait)
  }

  return { run, flush, cancel }
}

export interface CreatePersistOptions extends PersistOptions {
  /** 未单独配置 persist 的 store 是否默认开启 */
  auto?: boolean
}

/**
 * uni-app / uni-app x 可用的 Pinia 持久化垫片。
 * 使用 uni.storage，无 Proxy，支持整包 / paths / 防抖写入 / 自动恢复。
 */
export function createPersist(factoryOptions: CreatePersistOptions = {}) {
  const { auto = false, ...factoryPersist } = factoryOptions

  return (ctx: PiniaPluginContext) => {
    const { store, options } = ctx
    const config = (options.persist ?? auto) as PersistConfig | false
    if (!config)
      return

    const resolved = resolveOptions(config, store.$id, factoryPersist)
    const { key, paths, debounce, restore, storage, serializer, debug } = resolved

    const readState = (): StateTree | null => {
      try {
        const raw = storage.getItem(key)
        if (raw == null)
          return null
        return serializer.deserialize(raw)
      }
      catch (error) {
        if (debug)
          console.error(`[pinia-persist] hydrate failed: ${key}`, error)
        return null
      }
    }

    const writeState = (state: StateTree) => {
      try {
        const payload = Array.isArray(paths) ? pickPaths(state, paths) : state
        storage.setItem(key, serializer.serialize(payload))
      }
      catch (error) {
        if (debug)
          console.error(`[pinia-persist] persist failed: ${key}`, error)
      }
    }

    const hydrate = () => {
      const data = readState()
      if (data)
        store.$patch(data)
    }

    const debounced = createDebounced(() => writeState(store.$state), debounce)

    store.$persist = () => {
      debounced.flush()
    }

    store.$hydrate = () => {
      hydrate()
    }

    if (restore)
      hydrate()

    store.$subscribe(() => {
      debounced.run()
    }, { detached: true })
  }
}
