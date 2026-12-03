/**
 * 平台判断常量（条件编译生成，各端打包后只保留对应赋值）
 *
 * 用法：`if (isH5)` / `v-if="isMpWeixin"`，少写 `#ifdef`
 *
 * 注意：仅适合运行时分支。端上根本不存在的 API / 组件 / 语法仍需 `#ifdef` 裁剪。
 */

export let isH5 = false
export let isWeb = false
export let isApp = false
export let isMp = false
export let isMpWeixin = false
export let isMpAlipay = false
export let isMpBaidu = false
export let isMpToutiao = false
export let isMpQq = false
export let isMpKuaishou = false
export let isMpLark = false
export let isMpJd = false
export let isQuickApp = false
export let uniPlatform = ''

// #ifdef H5 || WEB
isH5 = true
isWeb = true
uniPlatform = 'h5'
// #endif

// #ifdef APP
isApp = true
uniPlatform = 'app'
// #endif

// #ifdef MP
isMp = true
// #endif

// #ifdef MP-WEIXIN
isMpWeixin = true
uniPlatform = 'mp-weixin'
// #endif

// #ifdef MP-ALIPAY
isMpAlipay = true
uniPlatform = 'mp-alipay'
// #endif

// #ifdef MP-BAIDU
isMpBaidu = true
uniPlatform = 'mp-baidu'
// #endif

// #ifdef MP-TOUTIAO
isMpToutiao = true
uniPlatform = 'mp-toutiao'
// #endif

// #ifdef MP-QQ
isMpQq = true
uniPlatform = 'mp-qq'
// #endif

// #ifdef MP-KUAISHOU
isMpKuaishou = true
uniPlatform = 'mp-kuaishou'
// #endif

// #ifdef MP-LARK
isMpLark = true
uniPlatform = 'mp-lark'
// #endif

// #ifdef MP-JD
isMpJd = true
uniPlatform = 'mp-jd'
// #endif

// #ifdef QUICKAPP-WEBVIEW || QUICKAPP-WEBVIEW-HUAWEI || QUICKAPP-WEBVIEW-UNION
isQuickApp = true
uniPlatform = 'quickapp'
// #endif
