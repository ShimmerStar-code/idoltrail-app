// 场次「过期 / 待定」判定的唯一实现（P1-3）。
//
// detail.vue 里原先有三套判定（场次级 isSessionExpired、排序 sessionRank、
// 逐条时间行 expired），口径相同但各写一份；现在收敛到本文件，
// 页面只保留「今天」的响应式接线（跨零点回到前台重算）。
//
// 口径与后端 repository.SessionOrderBy 一致：有效(0) → 待定(1) → 过期(2)。
//
// ⚠️ idoltrail-app 与 idoltrail-wechat 的这份文件必须逐字节一致，
//    由 scripts/check-event-contract.mjs 锁住。
import type { EventSession } from "@/types/event";

/** 日期源：场次的 event_date + 全部 times 的 event_date */
type SessionDates = Pick<EventSession, "event_date" | "times">;

/**
 * 场次的过期判定用**最晚**一天：一场跨多天的演出（11-08~11-10），
 * 到 11-09 还没演完，不算过期。后端 session 排序用的是同一个口径。
 */
export function sessionLastDate(session: SessionDates): string {
  return [session.event_date, ...(session.times ?? []).map((t) => t.event_date)]
    .filter((d): d is string => !!d)
    .reduce((latest, d) => {
      const v = d.slice(0, 10);
      return v > latest ? v : latest;
    }, "");
}

/** 待定：连一天具体时间都没有 */
export function isSessionPending(session: SessionDates): boolean {
  return !sessionLastDate(session);
}

/**
 * 场次是否已过期。
 *
 * CANCELLED 与 ENDED 同样按「终态」处理（红色、排序沉底）；
 * 其余按最晚日期早于今天判定。today 为 YYYY-MM-DD。
 */
export function isSessionExpired(
  session: SessionDates & { status?: string },
  today: string,
): boolean {
  const endDate = sessionLastDate(session);
  return (
    session.status === "CANCELLED" ||
    session.status === "ENDED" ||
    (!!endDate && endDate < today)
  );
}

/**
 * 场次档位：0 有效 / 1 待定 / 2 过期。
 *
 * 待定**不算过期活动**，排在有效之后、过期之前（与后端 SessionOrderBy 同口径）。
 */
export function sessionRank(
  session: SessionDates & { status?: string },
  today: string,
): number {
  if (isSessionExpired(session, today)) return 2;
  if (isSessionPending(session)) return 1;
  return 0;
}

/**
 * 单条时间行的过期判定（**逐条**，不是场次级）。
 *
 * 与 isSessionExpired 同源，但逐条判定 —— 跨多天的演出（11-08~11-10）里
 * 11-08 那条已经过了，该红；场次整体未过期不代表每一条都没过期。
 */
export function isTimeRowExpired(
  sessionStatus: string | undefined,
  datePart: string,
  today: string,
): boolean {
  return (
    sessionStatus === "CANCELLED" ||
    sessionStatus === "ENDED" ||
    (!!datePart && datePart < today)
  );
}
