// 活动类型 / 状态 / 短缩写 的共享常量
//
// ⚠️ 2026-11-30：运营态**下沉到场次**之后，活动级不再有「售票中 / 已结束 /
//   已取消」这些状态 —— 它们是**服务端按场次聚合出来的有效态**
//   （接口字段 effective_status）。
//
//   · events.status          = DRAFT（草稿）/ PUBLISHED（已发布）—— 只有可见性
//   · event_sessions.status  = TBD/SCHEDULED/ON_SALE/SOLD_OUT/ENDED/CANCELLED
//   · 活动有效态（effective_status）= 由场次聚合派生
//
// ⇒ 客户端**不要再用 events.status / end_date 自己推导**「售票中 / 已结束」，
//   直接用服务端下发的 effective_status（否则两端口径必然漂移）。
//   保留旧派生逻辑作为**兼容兜底**（服务端还没上线新字段时）。

import type { Event } from "@/types/event"

/**
 * 活动类型下拉项 —— code 必须与后端 `event_type_ref.type_code` 完全一致
 * （migration 0051 起为全大写下划线）。
 *
 * ⚠️ 历史包袱：0051 之前后端存的是「type_name 空格换下划线」（Concert / Music_Festival /
 * Fan_Meeting / Anime_Expo / Concert_Hall），与参照表的 type_code 并存。
 * DB 已统一为 type_code，但客户端与服务端缓存里仍可能残留旧值，
 * 故 EVENT_TYPE_LEGACY_LABEL 保留旧值映射兜底，避免旧缓存渲染出空白标签。
 * 新增代码请勿再写入旧值。
 */
export const EVENT_TYPE_OPTIONS: { code: Event["type"]; label: string }[] = [
  { code: "CONCERT",       label: "演唱会" },
  { code: "FESTIVAL",      label: "音乐节" },
  { code: "FAN_MEETING",   label: "粉丝见面会" },
  { code: "ANIME_EXPO",    label: "漫展" },
  { code: "CONCERT_HALL",  label: "音乐会" },
]

/** 旧 code → 中文，仅用于兜底渲染 0051 之前的残留数据 */
const EVENT_TYPE_LEGACY_LABEL: Record<string, string> = {
  Concert:        "演唱会",
  Music_Festival: "音乐节",
  Fan_Meeting:    "粉丝见面会",
  Anime_Expo:     "漫展",
  Concert_Hall:   "音乐会",
}

/**
 * 活动类型 code → URL slug（首页分类入口 / 活动列表路由参数用）
 *
 * URL 里一律用小写下划线 slug，内部仍用后端 type_code。
 * 此前首页硬编码了一份 slug、event/list.vue 又抄了一份反向表，
 * 两份都要手工同步；现在两处都从这里派生，只剩这一处要维护。
 */
export const EVENT_TYPE_SLUG: Record<string, string> = {
  CONCERT:       "concert",
  FESTIVAL:      "festival",
  FAN_MEETING:   "fan_meeting",
  ANIME_EXPO:    "anime_expo",
  CONCERT_HALL:  "concert_hall",
}

/**
 * slug → code 的反向表，供活动列表页解析路由参数。
 * 额外保留 music_festival → FESTIVAL：历史链接用这个词指代音乐节。
 */
export const EVENT_TYPE_SLUG_TO_CODE: Record<string, string> = {
  ...Object.fromEntries(
    Object.entries(EVENT_TYPE_SLUG).map(([code, slug]) => [slug, code]),
  ),
  music_festival: "FESTIVAL",
}

/** 活动类型 → 中文标签（卡片 tag 和详情页统一用此） */
export const EVENT_TYPE_LABEL: Record<string, string> = {
  ...EVENT_TYPE_LEGACY_LABEL,
  ...Object.fromEntries(EVENT_TYPE_OPTIONS.map((o) => [o.code, o.label])),
}

/* ── 活动有效态（服务端聚合下发，2026-11-30）──────────────────────────── */

/**
 * 活动有效态的展示集合（= 接口字段 effective_status 的取值）。
 *
 * ⚠️ 不含 DRAFT：草稿是对外不可见的，客户端不会拿到。
 * ⚠️ 不含 POSTPONED（延期）：延期 = 改日期，运营态里没有「延期」。
 * ⚠️ SCHEDULED 的文案是「已排期」（**活动级**），场次级文案是「定档」
 *    （见 SESSION_STATUS_LABEL）——两个词是有意的层级区分，不是漂移；
 *    改其中一个必须同步 6 处（server×2 / admin-web×2 / app+wechat×2），
 *    由 scripts/check-event-contract.mjs 锁住。
 */
export const EVENT_STATUS_CODE_OPTIONS: { code: string; label: string }[] = [
  { code: "ON_SALE",    label: "售票中" },
  { code: "SOLD_OUT",   label: "已售罄" },
  { code: "SCHEDULED",  label: "已排期" },
  { code: "TBD",        label: "待定" },
  { code: "ENDED",      label: "已结束" },
  { code: "CANCELLED",  label: "已取消" },
]

/**
 * 状态筛选下拉项。
 *
 * ⚠️ **值是服务端的「桶名」，不是状态码**：
 *   live / on_sale / sold_out / ended / cancelled / all
 *   （服务端按**有效场次**过滤，见 repository.EventBucketWhere）
 */
export const EVENT_BUCKET_OPTIONS: { code: string; label: string }[] = [
  { code: "live",       label: "进行中" },
  { code: "on_sale",    label: "售票中" },
  { code: "sold_out",   label: "已售罄" },
  { code: "ended",      label: "已结束" },
  { code: "cancelled",  label: "已取消" },
  { code: "all",        label: "全部" },
]

/**
 * 活动状态 → 徽章配色（卡片角标与详情页状态胶囊共用同一份）
 *
 * bg/fg 成对给出：
 * - 进行中/异常态（售票中、已售罄、已结束、已取消）用实心底 + 白字，保持醒目；
 * - 终态（已结束）用「淡灰底 + 深灰字」弱化表达。它是既成事实、不需要再提醒，
 *   实心灰块压在偶像主题色卡片上很脏、也抢主体内容的注意力。
 */
export const STATUS_BADGE_STYLE: Record<string, { bg: string; fg: string }> = {
  TBD:       { bg: "rgba(150,150,150,1)", fg: "#fff" },
  SCHEDULED: { bg: "rgba(150,150,150,1)", fg: "#fff" },
  ON_SALE:   { bg: "rgba(254,165,0,1)", fg: "#fff" },
  SOLD_OUT:  { bg: "rgba(245,200,80,1)", fg: "#fff" },
  ENDED:     { bg: "rgba(118,118,128,0.14)", fg: "rgba(60,60,67,0.9)" },
  CANCELLED: { bg: "rgba(220,80,80,1)", fg: "#fff" },
}

/** 场次状态 → 中文（详情页场次行用） */
export const SESSION_STATUS_LABEL: Record<string, string> = {
  TBD:       "待定",
  SCHEDULED: "定档",
  ON_SALE:   "售票中",
  SOLD_OUT:  "已售罄",
  ENDED:     "已结束",
  CANCELLED: "已取消",
}

/** 场次状态 → 徽章配色（场次行用；比活动徽章更轻，不抢主体） */
export const SESSION_BADGE_STYLE: Record<string, { bg: string; fg: string }> = {
  TBD:       { bg: "rgba(150,150,150,0.16)", fg: "rgba(60,60,67,0.75)" },
  SCHEDULED: { bg: "rgba(150,150,150,0.16)", fg: "rgba(60,60,67,0.75)" },
  ON_SALE:   { bg: "rgba(254,165,0,0.14)", fg: "rgba(190,110,0,1)" },
  SOLD_OUT:  { bg: "rgba(245,200,80,0.2)", fg: "rgba(150,115,0,1)" },
  ENDED:     { bg: "rgba(118,118,128,0.14)", fg: "rgba(60,60,67,0.9)" },
  CANCELLED: { bg: "rgba(220,80,80,0.14)", fg: "rgba(200,60,60,1)" },
}

// ── 过期 / 已结束派生（每次渲染按“今天”判定，前端唯一口径；后端不改库） ──

export type EventLike = { status?: string | null; end_date?: string | null; effective_status?: string | null }

export function todayYMD(now: Date = new Date()): string {
  const y = now.getFullYear()
  const m = String(now.getMonth() + 1).padStart(2, "0")
  const d = String(now.getDate()).padStart(2, "0")
  return `${y}-${m}-${d}`
}

/**
 * 派生后的展示状态。
 *
 * ⚠️ 2026-11-30：优先用服务端下发的 **effective_status**（按场次 + 举办地时区聚合）；
 *    没有该字段时（服务端未升级 / 老缓存）回落到旧口径
 *    （PUBLISHED 且 end_date 已过 ⇒ ENDED）。
 *
 * end_date 为空 → 永不过期；ENDED/CANCELLED 一律原样返回。
 */
export function effectiveEventStatus(e: EventLike, now: Date = new Date()): string {
  const raw = e.effective_status
  if (raw) return String(raw)
  const s = e.status || ""
  // 老口径兜底：PUBLISHED 且 end_date 已过 ⇒ 已结束（服务端未下发时的降级）
  const end = e.end_date ? String(e.end_date).slice(0, 10) : ""
  if (s === "PUBLISHED" && end && end < todayYMD(now)) return "ENDED"
  // 场次级状态码（老缓存/老接口可能直接给）原样放行
  if (["TBD", "SCHEDULED", "ON_SALE", "SOLD_OUT", "ENDED", "CANCELLED"].includes(s)) return s
  // ⚠️ 未知/可见性态（PUBLISHED / DRAFT / 空串）一律返回空串 ⇒ 不渲染徽章。
  // 不要回落到原始 status：PUBLISHED 是可见性不是运营态，
  // 渲染出来就是字面量 bug（见 docs/event-lifecycle-architecture.md A1）。
  return ""
}

/** 活动是否还「可订阅」（终态不可订阅） */
export function isSubscribableStatus(status: string): boolean {
  return status !== "ENDED" && status !== "CANCELLED"
}

// ── 观演须知兜底 ──

/**
 * 活动未配置 notice 时使用的**通用**观演提示。
 *
 * ⚠️ 这不是主办方的公告，只是全行业通用的入场规则。展示时必须标注来源
 * （见 pages/event/detail.vue 的 noticeIsGeneric），否则运营漏配时用户会误以为是
 * 主办方发布的正式须知。
 *
 * 格式约定与后台配置一致：每块以「• 标题」起头，正文另起一行。
 *
 * 「入场时间」不再写死「开演前 120 分钟」：不同场馆的开场时间差异极大
 * （有的是开演前 30 分钟放行，有的是提前 120 分钟排队安检），
 * 写死一个数字会被当成主办方的承诺，观众按 120 分钟到场却进不去场。
 * 改成「以主办方与场馆公告为准」最稳妥。
 */
export const GENERIC_AUDIENCE_NOTICE =
  "• 演出时长\n以现场为准\n• 入场时间\n开演前陆续开放入场，具体入场时间以主办方与场馆公告为准\n• 禁止携带物品\n大多数演出、展览及比赛场所禁止携带食品、饮料、专业摄录设备、打火机等物品，请注意现场工作人员和广播的提示，予以配合。\n• 出境观演风险提示\n前往柬埔寨、泰国、缅甸等风险地区观演，请提前关注当地安全形势、出行政策与领事提醒，妥善安排行程，注意人身与财物安全。"
