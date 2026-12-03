/*
 * @Descripttion: uni-app x entry
 */
import { createSSRApp } from 'vue'
import * as Pinia from 'pinia'
import { createPersist } from '@/plugins/pinia-persist'
import App from './App.uvue'
import 'uno.css'
import router from './router'
import { setupI18n, switchLocale } from './locale'
import { DEFAULT_LOCALE } from './locale/types'

// uni-app 要求 createApp 同步返回，语言包在模块加载时尽早开始从静态服务器拉取
const i18nReady = setupI18n()

export function createApp() {
  const app = createSSRApp(App)
  const store = Pinia.createPinia()
  store.use(createPersist())
  app.use(store)
  app.use(router)

  const localeStore = useLocaleStore(store)
  i18nReady
    .then(locale => localeStore.markReady(locale))
    .catch(() => {
      switchLocale(DEFAULT_LOCALE)
      localeStore.markReady(DEFAULT_LOCALE)
    })

  return {
    app,
    Pinia,
  }
}
