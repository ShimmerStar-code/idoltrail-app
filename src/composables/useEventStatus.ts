// useEventStatus 活动有效态徽章逻辑收敛（P1-3）。
//
// EventCard 与 event/detail 详情页原先各抄一份徽章逻辑：
//   「售票中不显示徽章（常态，不需要特别提醒）」
//   「徽章文案 = EVENT_STATUS_CODE_OPTIONS 查表」
//   「徽章配色 = STATUS_BADGE_STYLE」
//   「终态（已结束/已取消）不可订阅」
// 四处规则只在这里写一次；组件只管渲染。
//
// ⚠️ 跨端约束：composable 间只能静态 import（禁 await import()）。
// ⚠️ idoltrail-app 与 idoltrail-wechat 的这份文件必须逐字节一致，
//    由 scripts/check-event-contract.mjs 锁住。
import { computed, unref } from "vue";
import type { Ref } from "vue";
import {
  EVENT_STATUS_CODE_OPTIONS,
  STATUS_BADGE_STYLE,
  effectiveEventStatus,
  isSubscribableStatus,
} from "@/constants/eventMeta";
import type { EventLike } from "@/constants/eventMeta";

/** 未知/兜底状态的默认配色（与两组件原来的硬编码兜底一致） */
const DEFAULT_BADGE_STYLE = { bg: "rgba(150,150,150,1)", fg: "#fff" };

/**
 * 活动有效态徽章：code / label / show / style / subscribable 一次给齐。
 *
 * event 可以是 ref（详情页）也可以是普通对象（列表卡片）。
 */
export function useEventStatus(event: Ref<EventLike | null | undefined> | EventLike | null | undefined) {
  /** 有效态码：优先服务端 effective_status，老缓存兜底旧口径（见 eventMeta.ts） */
  const code = computed(() => {
    const e = unref(event as Ref<EventLike | null | undefined>);
    return e ? effectiveEventStatus(e) : "";
  });

  /**
   * 徽章文案。
   *
   * 售票中刻意不显示徽章 —— 它是常态，标了反而像异常；
   * 空串（可见性态/未知态）也不渲染（见 eventMeta.ts A1 的说明）。
   */
  const label = computed(() => {
    if (!code.value || code.value === "ON_SALE") return "";
    return (
      EVENT_STATUS_CODE_OPTIONS.find((o) => o.code === code.value)?.label ||
      code.value
    );
  });

  /** 是否渲染徽章 */
  const show = computed(() => label.value !== "");

  /** 徽章配色（bg 底 + fg 字成对） */
  const style = computed(() => STATUS_BADGE_STYLE[code.value] || DEFAULT_BADGE_STYLE);

  /** 是否还可订阅：终态（已结束/已取消）不可订阅 */
  const subscribable = computed(() => isSubscribableStatus(code.value));

  return { code, label, show, style, subscribable };
}
