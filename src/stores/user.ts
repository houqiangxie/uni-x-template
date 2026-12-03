export interface UserInfoState {
  permissions: string[]
  token?: string
  info?: {
    username?: string
    nickName?: string
    [key: string]: any
  }
  [key: string]: any
}

export const useUserStore = defineStore('user', () => {
  const userInfo = ref<UserInfoState>({
    permissions: [],
  })

  function setUserInfo(data: UserInfoState) {
    userInfo.value = data
  }

  return {
    userInfo,
    setUserInfo,
  }
}, {
  persist: true,
})
