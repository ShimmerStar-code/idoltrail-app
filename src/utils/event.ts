// 事件工具：补回 uni-app App 端丢掉的事件修饰符语义
//
// ─── 为什么需要这个文件 ─────────────────────────────────────────────
//
// **uni-app 的 App 端（app-vue / webview 目标）不支持 Vue 的事件修饰符**
// （`.stop` / `.prevent` / `.self` / `.capture` 全部无效）。
//
// 证据（编译产物 `dist/build/app/app-service.js`）：
//   · `withModifiers` 出现 **0** 次
//   · `preventDefault`  出现 **0** 次
//   · 模板里的 `@click.stop` 编译成 `onClick: () => {}`（修饰符被丢弃）
//   · 模板里的 `@click.stop="fn"` 编译成 `onClick: e => fn(e)`（fn 保留，stop 丢失）
//
// 真实后果（真机实测：Redmi Note 12 Pro / Android 14 / uni-app App 端）：
//   弹层的通用结构是「遮罩 `@click="close"` + 内容 `@click.stop"`，
//   而 `.stop` 失效 ⇒ 点内容里的 input 时 click 一路冒泡到遮罩 ⇒
//   弹层被关掉、刚聚焦的 input 立刻失焦 ⇒ 用户看到「点搜索框就闪退」。
//
// CDP 抓到的真实事件顺序（修复前）：
//   focus(input) → click@document → click@mask(capture) → click@input(target)
//   → click@popup(bubble) → click@mask(bubble) ← 这里触发了 close() → blur
//
// ⚠️ 这**不是**鸿蒙特有、也**不是**某个新功能特有：全 App 所有用了
//   `@click.stop` 的地方（弹层遮罩、列表项里的收藏/订阅按钮、日历翻页…）
//   修饰符语义都是丢的，只是「弹层误关」最容易被用户感知成「闪退」。
//
// ─── ⚠️ 另一个坑：事件对象里的 currentTarget 不可用 ─────────────────
//
// `uni-view` 的 onClick 收到的包装事件里 **`currentTarget` 是 undefined**
// （用 DOM 层 addEventListener 探针能拿到，但 Vue handler 里拿不到）。
// ⇒ **不能用 `e.target === e.currentTarget` 判断「点的是不是遮罩自己」**，
//   那样会导致「点遮罩空白处也关不掉弹层」。
// ⇒ 一律改用 **`e.target`**（它是真实点击目标，已实测可靠）。
//
// ─── 两种修法 ─────────────────────────────────────────────────────
//
// 1. 「点子元素不要触发父元素」→ 用 stopProp(fn) 在 script 里包一层：
//      const onBookmarkTap = stopProp((_event: unknown, vo: Vo) => emit('bookmark', vo))
//      // 模板：<view @click="onBookmarkTap($event, vo)">
//    ⚠️ 不要在模板里写内联箭头函数（每次渲染都产生新函数）。
//
// 2. 「只有点遮罩空白处才关弹层」→ 遮罩上用 onMaskClick + isInsidePopup(e, sel)：
//      @click="onMaskClick"
//    点在弹层内部 ⇒ 不关；点在遮罩空白处 ⇒ 关。

/** 阻止事件继续冒泡（App 端没有 .stop 修饰符可用）。 */
export function stopPropagation(e: unknown): void {
  const ev = e as { stopPropagation?: () => void } | null
  ev?.stopPropagation?.()
}

/**
 * 包装 handler：先阻止冒泡，再执行原逻辑。
 *
 * @param fn 原 handler
 * @returns 可直接绑到模板上的 handler（类型与 fn 一致）
 */
export function stopProp<T extends (...args: any[]) => void>(fn: T): T {
  return ((e: any, ...rest: any[]) => {
    stopPropagation(e)
    return fn(e, ...rest)
  }) as T
}

/**
 * 判断点击/拖动的目标是否落在某个容器内部。
 *
 * ⚠️ **只依赖 `target`**：`currentTarget` 在 uni-app App 端不可用。
 *
 * @param e        事件对象
 * @param selector 容器选择器（如 '.ep-popup'）
 */
export function isInsidePopup(e: unknown, selector: string): boolean {
  const ev = e as { target?: { closest?: (s: string) => unknown } | null } | null
  const t = ev?.target
  if (!t || typeof t.closest !== 'function') return false
  return !!t.closest(selector)
}

/**
 * 遮罩上的 touchmove：拖动时阻止默认行为（= 原来的 `.prevent`），
 * 避免背景跟着一起滚。
 *
 * ⚠️ **弹层内部不能阻止默认行为**：H5 端的 scroll-view 是普通 div 滚动，
 *   preventDefault 会让它滚不动（App 端 scroll-view 是原生控件，不受影响）。
 *
 * @param e        事件对象
 * @param selector 弹层容器选择器；**省略**表示「遮罩上没有弹层内容，拖哪都阻止」
 */
export function preventOutsidePopup(e: unknown, selector?: string): void {
  const ev = e as { preventDefault?: () => void } | null
  if (!ev) return
  if (selector && isInsidePopup(ev, selector)) return
  ev.preventDefault?.()
}
