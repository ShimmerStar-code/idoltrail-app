/**
 * uts-xiaomi-subscribe 插件的**本地类型声明**。
 *
 * ── 为什么不用插件自带的 interface.uts ────────────────────────────────
 *
 * tsconfig 的 `exclude` 排掉了 `src/uni_modules`（插件源码按 UTS 语法写，
 * 在传统 uni-app 的 TypeScript 环境里自身就编译不过），所以业务代码 import
 * 这个插件时，TS 看不到任何类型 → 报 TS2307（找不到模块）。
 *
 * 这里手写一份声明，与 `src/uni_modules/uts-xiaomi-subscribe/utssdk/interface.uts`
 * 保持一致。⚠️ 改了插件的 interface.uts 就要同步改这里，否则类型与运行时不符。
 *
 * ⚠️ 只影响**类型检查**：运行时 vite 用自己的 alias（`@` → `src`）解析，
 * 加载的仍是插件的真实源码，行为不变。
 */

/** 单个 channel 的订阅结果 */
export interface XiaomiSubscribeChannelResult {
  channelId: string;
  /** 100 创建成功 / -100 创建失败 / -200 用户拒绝 / -300 已开 / -400 已关 / -500 无效 */
  code: number;
}

/** 订阅请求的整体结果 */
export interface XiaomiSubscribeResult {
  /** 小米弹窗结果码；-20001~-20004 为插件自定义码 */
  code: number;
  /** 逐 channel 的结果（code=0 时才有意义） */
  channels: XiaomiSubscribeChannelResult[];
  /** 本地是否已是「开关为开」的状态 */
  alreadySubscribed: boolean;
  /** 人类可读的原因 */
  message: string;
}

/**
 * 发起小米订阅请求。
 *
 * ⚠️ 回调是**异步**的（小米弹窗由用户在系统界面操作后才回调），
 * 调用后必须等 onDone，不能假设同步返回。
 */
export declare function requestSubscribeChannel(
  channelIds: string[],
  onDone: (result: XiaomiSubscribeResult) => void,
): void;

/** 当前安装包是否具备调用小米订阅 API 的能力（xmp ≥ 3.3.7） */
export declare function hasSubscribeChannelSupport(): boolean;

export type XiaomiSubscribeChannelState =
  "enabled" | "disabled" | "unsupported" | "unknown";

/** 读取系统真实状态；unknown 不得覆盖已有状态。 */
export declare function getSubscribeChannelState(
  channelId: string,
): XiaomiSubscribeChannelState;

/** 打开系统 channel 设置，返回是否成功拉起。 */
export declare function openSubscribeChannelSettings(
  channelId: string,
): boolean;

declare module "@/uni_modules/uts-xiaomi-subscribe" {
  export function requestSubscribeChannel(
    channelIds: string[],
    onDone: (result: XiaomiSubscribeResult) => void,
  ): void;
  export function hasSubscribeChannelSupport(): boolean;
  export function getSubscribeChannelState(
    channelId: string,
  ): XiaomiSubscribeChannelState;
  export function openSubscribeChannelSettings(channelId: string): boolean;
  export type { XiaomiSubscribeResult, XiaomiSubscribeChannelResult };
}
