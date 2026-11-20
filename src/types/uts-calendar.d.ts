/**
 * uts-calendar 插件的**本地类型声明**。
 *
 * tsconfig 的 `exclude` 排掉了 `src/uni_modules`（插件源码按 UTS 语法写，
 * 在传统 uni-app 的 TypeScript 环境里自身就编译不过），所以业务代码 import
 * 这个插件时 TS 看不到任何类型 → 报 TS2307（找不到模块）。
 *
 * 这里手写一份声明，与
 * `src/uni_modules/uts-calendar/utssdk/interface.uts` 保持一致。
 * ⚠️ 改了插件的 interface.uts 就要同步改这里，否则类型与运行时不符。
 *
 * ⚠️ 只影响**类型检查**：运行时 vite 用自己的 alias（@ → src）解析，
 * 加载的仍是插件的真实源码，行为不变。
 */

/** 待写入的日历事件 */
export interface CalendarEventOptions {
  /** 标题（演出名称） */
  title: string;
  /** 开始时间（毫秒时间戳） */
  startTime: number;
  /** 结束时间（毫秒时间戳） */
  endTime: number;
  /** 是否全天事件 */
  allDay: boolean;
  /** 地点 */
  location?: string;
  /** 备注 */
  description?: string;
}

/** 写入结果 */
export interface CalendarWriteResult {
  /** 用户是否已在系统日历里保存了这条事件 */
  saved: boolean;
  /** 结果码：0 已保存 / 1 用户取消 / -1 调用失败 / -3 非鸿蒙平台 */
  code: number;
  /** 人类可读的原因 */
  message: string;
}

/**
 * 拉起系统日历写入一条事件（鸿蒙）。
 *
 * ⚠️ 回调是**异步**的（系统表单由用户操作后才回调），
 * 调用后必须等 onDone，不能假设同步返回。
 */
export declare function writeSystemCalendar(
  options: CalendarEventOptions,
  onDone: (result: CalendarWriteResult) => void,
): void;

declare module '@/uni_modules/uts-calendar' {
  export function writeSystemCalendar(
    options: CalendarEventOptions,
    onDone: (result: CalendarWriteResult) => void,
  ): void;
  export type { CalendarEventOptions, CalendarWriteResult };
}
