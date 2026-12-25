// 订阅模块 API 封装。
// 后端路由：/api/v1/subscriptions/*，全部需鉴权（request 自动注入 Bearer）。

import { request } from '@/utils/request'
import type {
  ArtistCardVO,
  EventCardVO,
  EventListEnvelope,
  PageEnvelope,
  SessionSubscription,
  SubscribeResult,
  VenueCardVO,
} from '@/types/subscription'

export const subscriptionApi = {
  // ── 偶像 ──
  /** 只取已订阅偶像 id 数组（最快路径，给「按钮反显」用） */
  myArtistIds: () => request<{ ids: string[] }>('/subscriptions/artists?ids_only=true'),
  /** 完整卡片列表（偶像 tab 主数据） */
  myArtists: () => request<{ list: ArtistCardVO[] }>('/subscriptions/artists'),
  subscribeArtist: (artist_id: string) =>
    request<SubscribeResult>('/subscriptions/artists', { method: 'POST', data: { artist_id } }),
  unsubscribeArtist: (id: string) =>
    request<SubscribeResult>(`/subscriptions/artists/${id}`, { method: 'DELETE' }),
  /** 偶像 tab "已关联的活动" */
  artistRelatedEvents: (page = 1, page_size = 20) =>
    request<PageEnvelope<EventCardVO>>('/subscriptions/artists/related-events', {
      method: 'GET', data: { page, page_size },
    }),

  // ── 活动 ──
  /** 只取已订阅活动 id 数组（最快路径，给全站星标反显用）。
   *  与偶像/城市同一套 ids_only 约定；后端不区分 ongoing/expired，反显也不需要。 */
  myEventIds: () => request<{ ids: string[] }>('/subscriptions/events?ids_only=true'),
  myEvents: (status: 'ongoing' | 'expired', page = 1, page_size = 20) =>
    request<EventListEnvelope>('/subscriptions/events', {
      method: 'GET', data: { status, page, page_size },
    }),
  subscribeEvent: (event_id: number) =>
    request<SubscribeResult>('/subscriptions/events', { method: 'POST', data: { event_id } }),
  unsubscribeEvent: (id: number) =>
    request<SubscribeResult>(`/subscriptions/events/${id}`, { method: 'DELETE' }),

  mySessionIds: () => request<{ ids: string[] }>('/subscriptions/sessions?ids_only=true'),
  mySessions: (page = 1, page_size = 20) =>
    request<PageEnvelope<SessionSubscription>>('/subscriptions/sessions', {
      method: 'GET', data: { page, page_size },
    }),
  subscribeSession: (session_id: number) =>
    request<SubscribeResult>('/subscriptions/sessions', { method: 'POST', data: { session_id } }),
  unsubscribeSession: (id: number) =>
    request<SubscribeResult>(`/subscriptions/sessions/${id}`, { method: 'DELETE' }),

  // ── 场馆 ──
  /** 只取已订阅场馆 id 数组（给场馆详情页的订阅按钮反显） */
  myVenueIds: () => request<{ ids: string[] }>('/subscriptions/venues?ids_only=true'),
  /** 已订阅场馆卡列表（订阅页「场馆订阅」区） */
  myVenues: () => request<{ list: VenueCardVO[] }>('/subscriptions/venues'),
  subscribeVenue: (venue_id: string) =>
    request<SubscribeResult>('/subscriptions/venues', { method: 'POST', data: { venue_id } }),
  unsubscribeVenue: (id: string) =>
    request<SubscribeResult>(`/subscriptions/venues/${id}`, { method: 'DELETE' }),
}
