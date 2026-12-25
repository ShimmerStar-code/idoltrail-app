// 订阅模块的 TypeScript 类型定义。
// 与后端 internal/service/subscription.go 的 VO 严格对齐。

import type { Artist } from './artist'

export type SubTargetType = 'artist' | 'event' | 'session' | 'venue'

export interface SessionSubscription {
  session_id: number
  event_id: number
  title: string
  session_name: string
  city: string
  place_name: string
  start_date?: string
  live: boolean
}

/** 订阅/退订统一返回 */
export interface SubscribeResult {
  subscribed: boolean
  already: boolean
  target_type: SubTargetType
  target_id: string
}

/** 偶像 tab 网格单元 */
export interface ArtistCardVO {
  artist: Artist
  avatar_url: string
  event_count: number
  subscribed: boolean
  subscribed_at: string
}

/** 场馆主数据（来自 places 表） */
export interface VenuePlace {
  id: string
  name: string
  country: string
  city_id: string
  type: string
  address: string
  latitude: number
  longitude: number
  /** 该场馆关联的活动数（列表接口按它排序） */
  event_count?: number
}

/** 场馆订阅卡（订阅页「场馆订阅」区） */
export interface VenueCardVO {
  place: VenuePlace
  event_count: number
  subscribed_at: string
}

/** 活动卡片的精简结构 */
export interface EventBrief {
  id: number
  title: string
  poster_url: string
  start_date: string
  end_date: string
  city: string
  genre: string
  type: string   // 活动类型：event_type_ref.type_code（CONCERT / FESTIVAL / FAN_MEETING / ANIME_EXPO / CONCERT_HALL）
  status?: string // 存储状态 DRAFT/PUBLISHED（可见性）
  /**
   * 活动有效态（服务端按场次聚合下发，2026-11-30）。
   *
   * 缺失时前端回落到旧口径（status + end_date）自行派生。
   */
  effective_status?: string
  /** 该活动总场次数（后端下发，不受列表筛选影响）。缺失时前端退回 sessions.length */
  session_count?: number
  /** 覆盖城市数，>1 表示巡演 */
  city_count?: number
  /** 最早/最晚场次日期（YYYY-MM-DD） */
  first_event_date?: string
  last_event_date?: string
  artist?: {
    id: string
    name: string
    avatar_url: string
    /**
     * 偶像主题色，空串表示运营未配置。
     * EventCard 取色需要 artist_id（哈希兜底）或 theme_color（运营配置），
     * 两者至少要有一个，否则卡片会退化成中性灰。
     */
    theme_color?: string
  } | null
}

/** 活动 tab 卡片 */
export interface EventCardVO {
  event: EventBrief
  is_new: boolean
  theme_color: 'purple' | 'green' | 'pink' | 'blue' | 'yellow'
  subscribed_at: string
}

/** 分页响应（统一形状） */
export interface PageEnvelope<T> {
  list: T[]
  total: number
  page: number
  page_size: number
}

/** GET /subscriptions/events 额外携带 status */
export interface EventListEnvelope extends PageEnvelope<EventCardVO> {
  status: 'ongoing' | 'expired'
}
