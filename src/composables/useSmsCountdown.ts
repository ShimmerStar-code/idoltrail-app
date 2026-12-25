import { onUnmounted, ref } from 'vue'

// PageLayout 会在不同页面各挂一个登录弹窗。共用截止时间，各实例负责自己的计时器。
let expiresAt = 0

export function useSmsCountdown() {
  const countdown = ref(0)
  let timer: ReturnType<typeof setInterval> | undefined
  let disposed = false

  function pauseCountdown() {
    if (timer !== undefined) clearInterval(timer)
    timer = undefined
  }

  function tick() {
    countdown.value = Math.max(0, Math.ceil((expiresAt - Date.now()) / 1000))
    if (!countdown.value) pauseCountdown()
  }

  function restoreCountdown() {
    if (disposed) return
    tick()
    if (countdown.value && timer === undefined) timer = setInterval(tick, 1000)
  }

  function startCountdown(seconds: number) {
    expiresAt = Date.now() + seconds * 1000
    restoreCountdown()
  }

  onUnmounted(() => {
    disposed = true
    pauseCountdown()
  })
  return { countdown, startCountdown, restoreCountdown, pauseCountdown }
}
