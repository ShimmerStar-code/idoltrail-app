import { onUnmounted, type Ref } from 'vue'

/** 两个搜索入口共用防抖和取消逻辑，历史记录与结果类型由各自页面决定。 */
export function useSearchInput(keyword: Ref<string>, search: (value: string) => void, clear: () => void) {
  let timer: ReturnType<typeof setTimeout> | undefined
  function clearSearchTimer() {
    if (timer !== undefined) clearTimeout(timer)
    timer = undefined
  }
  function onSearchInput() {
    clearSearchTimer()
    const query = keyword.value.trim()
    if (!query) return clear()
    timer = setTimeout(() => {
      timer = undefined
      search(query)
    }, 500)
  }
  onUnmounted(clearSearchTimer)
  return { clearSearchTimer, onSearchInput }
}
