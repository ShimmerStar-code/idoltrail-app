import { ref } from 'vue'
import { onHide, onShow, onUnload } from '@dcloudio/uni-app'

/** 一次成功只安排一次跳转。页面离开后不再操作其他页面的导航栈。 */
export function useSubmissionRedirect() {
  const submitted = ref(false)
  let timer: ReturnType<typeof setTimeout> | undefined
  let visible = true
  function leave() {
    visible = false
    if (timer !== undefined) clearTimeout(timer)
    timer = undefined
  }
  onHide(leave)
  onUnload(leave)
  onShow(() => { visible = true })

  function finishSubmission(title: string) {
    if (submitted.value) return
    submitted.value = true
    if (!visible) return
    uni.showToast({ title, icon: 'success' })
    timer = setTimeout(() => {
      timer = undefined
      uni.redirectTo({ url: '/pages/profile/submissions' })
    }, 800)
  }
  return { submitted, finishSubmission }
}
