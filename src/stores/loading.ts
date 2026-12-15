export const useLoadingStore = defineStore('loading', () => {
  const loading = ref(false)
  const uploadLoadingCount = ref(0)
  const uploadLoading = computed(() => uploadLoadingCount.value > 0)

  const open = () => {
    loading.value = true
  }
  const close = () => {
    loading.value = false
  }

  const beginUpload = () => {
    uploadLoadingCount.value += 1
  }

  const endUpload = () => {
    uploadLoadingCount.value = Math.max(0, uploadLoadingCount.value - 1)
  }

  return { loading, uploadLoading, uploadLoadingCount, open, close, beginUpload, endUpload }
})
