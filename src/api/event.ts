import type { PageParams, PageResult } from '@/types'
import { request } from '@/utils/request'
import type { Event, EventChange, EventDetail } from '@/types/event'

/**
 * 活动排序语义 key。
 *
 * 必须与后端 `repository.EventOrder*` 常量一一对应
 * （internal/repository/event.go）。后端在 repository 层做白名单收敛，
 * 传未知值会回落到默认排序，不会报错、也不会把外部字符串拼进 ORDER BY。
 *
 * - date_ASC     即将开始：按**最早场次日期**升序（用户装 App 最想要的口径）
 * - created_DESC 最新上架：按录入时间倒序（历史默认口径）
 * - date_DESC    场次倒序：看历史演出
 * - hot          热度：点赞 + 订阅
 * - global_hot   著名城市优先：香港/东京/新加坡/纽约等城市有场次的活动排前面
 *                （「全球」tab 专用）
 */
export type EventSort = 'date_ASC' | 'created_DESC' | 'date_DESC' | 'hot' | 'global_hot'

/**
 * 排序选项（首页与活动列表页共用同一份，避免两处文案漂移）。
 * label 是 i18n key（src/locale 的 sort.*），由页面在渲染时 t() 解析。
 */
export const EVENT_SORT_OPTIONS: { code: EventSort; labelKey: string }[] = [
  { code: 'date_ASC', labelKey: 'sort.dateAsc' },
  { code: 'created_DESC', labelKey: 'sort.createdDesc' },
  { code: 'hot', labelKey: 'sort.hot' },
]

/**
 * 活动状态筛选「桶名」（2026-11-30 起筛选值是桶名，不是状态码）。
 *
 * 与服务端 repository.NormalizeBucket 的规范值一致
 * （internal/repository/event_status.go），由契约脚本 check-event-contract.mjs 锁住。
 */
export type EventBucket = 'live' | 'on_sale' | 'sold_out' | 'ended' | 'cancelled' | 'all'

/** GET /events 的列表筛选参数 */
export interface EventListParams extends PageParams {
  status?: EventBucket
  genre?: string
  type?: string
  country?: string
  city?: string
  date?: string
  /**
   * scope='global' → 「全球」视图（境外 + 港澳台）。
   * 与 country 不是一回事：country 是精确匹配单个国家，
   * 表达不了「除中国大陆以外」。
   */
  scope?: string
  order?: EventSort
}

export const eventApi = {
  list: (params: EventListParams) =>
    request<PageResult<Event>>('/events', { method: 'GET', data: params }),

  listCities: (params?: { status?: EventBucket; genre?: string; type?: string }) =>
    request<{ list: string[] }>('/events/cities', { method: 'GET', data: params }),

  /** 某月每天的活动场数（key = YYYY-MM-DD，仅含有活动的天），供日历直接展示 */
  calendarCounts: (params?: {
    month?: string
    status?: EventBucket
    genre?: string
    type?: string
    city?: string
  }) =>
    request<{ month: string; counts: Record<string, number> }>(
      '/events/calendar-counts',
      { method: 'GET', data: params },
    ),

  detail: (id: number) =>
    request<EventDetail>(`/events/${id}`, { method: 'GET' }),

  /** 切换点赞状态（需登录）。返回操作后的最新状态和点赞总数。 */
  toggleLike: (id: number) =>
    request<{ liked: boolean; likes_count: number }>(`/events/${id}/like`, { method: 'POST' }),

  /**
   * 活动最近的变更（详情页「最近更新」）。
   *
   * 推送正文只说「活动时间变了」，用户点进详情页仍不知道改了哪一场、
   * 旧值是什么 ⇒ 这里给出可读的变更清单（与通知文案同源）。
   */
  changes: (id: number, limit = 10, changeId?: string) =>
    request<{ list: EventChange[] }>(`/events/${id}/changes`, {
      method: 'GET',
      data: { limit, ...(changeId ? { change_id: changeId } : {}) },
    }),
}
