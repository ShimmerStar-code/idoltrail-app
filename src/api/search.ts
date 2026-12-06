import { request } from '@/utils/request'
import type {
  ArtistSearchHit,
  EventSearchHit,
  PlaceSearchHit,
  SearchResponse,
} from '@/types/search'

export const searchApi = {
  artists: (params: { q: string; type?: string; country?: string }) =>
    request<SearchResponse<ArtistSearchHit>>('/search/artists', {
      method: 'GET',
      data: params,
      // 三路搜索并发执行，silent 避免一路失败弹三个 toast；
      // 失败由 store 用 allSettled 逐路降级处理。
      silent: true,
    }),

  events: (params: { q: string; type?: string; status?: string; purpose?: 'add_session' }) =>
    request<SearchResponse<EventSearchHit>>('/search/events', {
      method: 'GET',
      data: params,
      silent: true,
    }),

  places: (params: { q: string; country?: string }) =>
    request<SearchResponse<PlaceSearchHit>>('/search/places', {
      method: 'GET',
      data: params,
      silent: true,
    }),
}
