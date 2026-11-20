/**
 * 打开外部链接（购票、官网等）。
 *
 * 三个平台的实现各不相同（2026-11-20 统一梳理）：
 *
 *   · **安卓 / iOS**：HTML5+ 的 `plus.runtime.openURL` 交给系统处理：
 *     http(s) 会被系统浏览器或已安装的票务 App（大麦、猫眼…）接管，
 *     scheme 则直接唤起对应应用。
 *   · **鸿蒙（HarmonyOS NEXT）**：没有 `plus` 运行时，也没有 `uni.openURL`
 *     （uni-app-harmony 的 extapi 清单与运行时 HAR 里都没有它），
 *     ⇒ 走 UTS 插件 `uts-harmony-openurl`，用 ArkTS 的
 *     `abilityContext.startAbility(want)` + `ohos.want.action.viewData` 交给系统。
 *   · **H5**：只在开发调试时走到，用新窗口打开。
 *
 * ⚠️ 曾经的坑：鸿蒙编译时 `APP-PLUS` 宏不成立 ⇒ 旧的 `#ifndef APP-PLUS`
 *   分支（`window.open`）会被编译进鸿蒙产物。而鸿蒙逻辑层跑在 ArkTS JS 引擎里，
 *   **没有 `window`** ⇒ 点任何外链直接抛 `ReferenceError: window is not defined`
 *   （购票链接 / 官网 / 主页链接全部不可用）。
 *   现在 H5 分支收窄到 `#ifdef H5`，鸿蒙走自己的实现。
 */

// #ifdef APP-HARMONY
import { openHarmonyUrl } from '@/uni_modules/uts-harmony-openurl'
// #endif

export function openExternalUrl(url: string, label = '链接'): boolean {
  const target = (url || '').trim()
  if (!target) {
    uni.showToast({ title: '链接无效', icon: 'none' })
    return false
  }

  // 只放行 http/https 与常见 scheme，挡掉 javascript:、file: 这类
  // 后台误填或被篡改的地址 —— 内容来自 DB，渲染前先校验一次。
  if (!/^(https?:\/\/|[a-z][a-z0-9+.-]*:)/i.test(target)) {
    console.warn('[openExternal] 不支持的链接协议:', target)
    uni.showToast({ title: '链接无效', icon: 'none' })
    return false
  }

  // 鸿蒙：没有 plus 运行时，也没有 uni.openURL ⇒ 走 UTS 插件。
  // #ifdef APP-HARMONY
  openHarmonyUrl(target, (res) => {
    if (!res.success) {
      console.warn('[openExternal] 打开链接失败:', res.message)
      uni.showToast({ title: `无法打开${label}`, icon: 'none' })
    }
  })
  // 插件是异步回调（系统拉起目标应用后才回来），这里只能先认为「已受理」。
  return true
  // #endif

  // 安卓 / iOS
  // #ifdef APP-PLUS
  try {
    plus.runtime.openURL(target)
    return true
  } catch (e) {
    console.warn('[openExternal] openURL 失败', e)
    uni.showToast({ title: `无法打开${label}`, icon: 'none' })
    return false
  }
  // #endif

  // H5（仅开发调试）
  // #ifdef H5
  window.open(target, '_blank')
  return true
  // #endif
}
