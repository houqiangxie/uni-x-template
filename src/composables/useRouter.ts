export function closeApp() {
  if (isApp) {
    // uni-app x 不再支持 plus；蒸汽/VDOM 统一用 uni.exit
    uni.exit()
    return
  }
  if (!isH5 && !isWeb)
    return

  // #ifdef H5 || WEB
  const ua = window.navigator.userAgent.toLowerCase()
  if (ua.match(/MicroMessenger/i) == 'micromessenger') {
    WeixinJSBridge.call?.('closeWindow')
    wx.closeWindow?.()
  }
  else {
    window.opener = null
    window.open('about:blank', '_self')
    window.close()
  }
  // #endif
}

// 动态设置导航栏title
export function setNavigationBarTitle(title: string) {
  // #ifdef H5
  const pageTitle = document.getElementsByClassName('uni-page-head__title') || []
  Object.values(pageTitle).forEach((element) => {
    element.innerText = title
  })
  // #endif
  uni.setNavigationBarTitle({ title })
}
