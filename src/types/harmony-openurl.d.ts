/**
 * uts-harmony-openurl 插件的**本地类型声明**。
 *
 * ── 为什么不用插件自带的 interface.uts ────────────────────────────────
 *
 * tsconfig 的 `exclude` 排掉了 `src/uni_modules`（插件源码按 UTS 语法写，
 * 在传统 uni-app 的 TypeScript 环境里自身就编译不过），所以业务代码 import
 * 这个插件时，TS 看不到任何类型 → 报 TS2307（找不到模块）。
 *
 * 这里手写一份声明，与
 * `src/uni_modules/uts-harmony-openurl/utssdk/interface.uts` 保持一致。
 * ⚠️ 改了插件的 interface.uts 就要同步改这里，否则类型与运行时不符。
 *
 * ⚠️ 只影响**类型检查**：运行时 vite 用自己的 alias（`@` → `src`）解析，
 * 加载的仍是插件的真实源码，行为不变。
 */

/** 打开链接的结果 */
export interface HarmonyOpenUrlResult {
  /** 是否已成功把链接交给系统 */
  success: boolean;
  /** 当前平台是否支持（false = 非鸿蒙 / 插件未生效） */
  supported: boolean;
  /** 结果码：0 成功 / -1 调用失败 / -2 链接为空 / -3 非鸿蒙平台 */
  code: number;
  /** 人类可读的原因 */
  message: string;
}

/**
 * 在系统浏览器 / 目标 App 中打开链接（鸿蒙）。
 *
 * ⚠️ 回调是**异步**的（系统拉起目标应用后才回调），
 * 调用后必须等 onDone，不能假设同步返回。
 */
export declare function openHarmonyUrl(
  url: string,
  onDone: (result: HarmonyOpenUrlResult) => void,
): void;

declare module "@/uni_modules/uts-harmony-openurl" {
  export function openHarmonyUrl(
    url: string,
    onDone: (result: HarmonyOpenUrlResult) => void,
  ): void;
  export type { HarmonyOpenUrlResult };
}
