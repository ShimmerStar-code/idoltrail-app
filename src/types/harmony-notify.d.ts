/**
 * uts-harmony-notify 插件的**本地类型声明**。
 *
 * ── 为什么不用插件自带的 interface.uts ────────────────────────────────
 *
 * tsconfig 的 `exclude` 排掉了 `src/uni_modules`（插件源码按 UTS 语法写，
 * 在传统 uni-app 的 TypeScript 环境里自身就编译不过），所以业务代码 import
 * 这个插件时，TS 看不到任何类型 → 报 TS2307（找不到模块）。
 *
 * 这里手写一份声明，与
 * `src/uni_modules/uts-harmony-notify/utssdk/interface.uts` 保持一致。
 * ⚠️ 改了插件的 interface.uts 就要同步改这里，否则类型与运行时不符。
 *
 * ⚠️ 只影响**类型检查**：运行时 vite 用自己的 alias（`@` → `src`）解析，
 * 加载的仍是插件的真实源码，行为不变。
 */

/** 通知权限申请结果 */
export interface HarmonyNotifyPermissionResult {
  /** 是否已授予通知权限 */
  granted: boolean;
  /** 当前平台是否支持（false = 非鸿蒙 / 插件未生效） */
  supported: boolean;
  /** 结果码：0 已授予 / -1 调用失败 / -2 用户未授予 / -3 非鸿蒙平台 */
  code: number;
  /** 人类可读的原因 */
  message: string;
}

/**
 * 发起系统通知权限申请（鸿蒙：拉起系统「允许发送通知」弹窗）。
 *
 * ⚠️ 回调是**异步**的（系统弹窗由用户操作后才回调），
 * 调用后必须等 onDone，不能假设同步返回。
 */
export declare function requestHarmonyNotifyPermission(
  onDone: (result: HarmonyNotifyPermissionResult) => void,
): void;

/** 读取当前通知开关状态（true = 已允许发通知） */
export declare function isHarmonyNotifyEnabled(): boolean;

declare module "@/uni_modules/uts-harmony-notify" {
  export function requestHarmonyNotifyPermission(
    onDone: (result: HarmonyNotifyPermissionResult) => void,
  ): void;
  export function isHarmonyNotifyEnabled(): boolean;
  export type { HarmonyNotifyPermissionResult };
}
