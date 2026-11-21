/**
 * 「提示 toast → 稍后再跳转」的延迟跳转。
 *
 * 为什么需要它（而不是直接 `setTimeout(() => goBackOrTab(...), 600)`）：
 *   这些延迟跳转大多挂在 onShow 的「未登录」分支上（提示「请先登录」后回个人中心），
 *   但用户在 600ms 窗口里**自己按了返回**离开页面时，那个定时器仍会触发
 *   ⇒ 用户刚退出去又被弹回个人中心，表现为「页面自己跳回来了」。
 *   ⇒ 必须由页面在卸载时取消。
 *
 * 用法：
 *   const { schedule } = useDelayedRedirect()
 *   schedule('/pages/profile/index', 600)
 *   // 组件卸载时自动 cancel（onUnmounted）
 */
import { onUnmounted } from 'vue'
import { goBackOrTab } from '@/utils/pages'

export function useDelayedRedirect() {
  let timer: ReturnType<typeof setTimeout> | null = null

  /** 取消待执行的跳转 */
  function cancel() {
    if (timer) {
      clearTimeout(timer)
      timer = null
    }
  }

  /**
   * 延迟跳转。
   * @param url     目标页（tab 页走 goBackOrTab 的内部判定）
   * @param delayMs 延迟毫秒
   */
  function schedule(url: string, delayMs = 600) {
    cancel()
    timer = setTimeout(() => {
      timer = null
      goBackOrTab(url)
    }, delayMs)
  }

  onUnmounted(cancel)

  return { schedule, cancel }
}
