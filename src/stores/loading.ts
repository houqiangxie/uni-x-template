export const useLoadingStore = defineStore('loading', () => {
  const loading = ref(false)
  const uploadLoading = ref(false)
  const open = () => {
    loading.value = true
  }
  const close = () => {
    loading.value = false
  }
  return { loading, uploadLoading, open, close }
})
