import type { PageParams, PageResult } from '@/types'
import { request } from '@/utils/request'
import type { Artist, ArtistDetail, ArtistMember } from '@/types/artist'

/** 按地区偶像列表页支持的排序字段 */
export type ArtistSort = 'event_count' | 'subscriber_count'
export type ArtistOrder = 'asc' | 'desc'

/** 分组列表的组内取数口径 */
export type ArtistGroupedSort = 'event_count' | 'subscriber_count'

/**
 * 分组列表的响应结构。
 *
 * ⚠️ 两个端点的形状**不同**，不能共用一个 `{ list }` 声明：
 *   · /artists/grouped/main → { list, country_total }（主分组）
 *   · /artists/grouped      → { list, country_total, has_more }（旧分组，有翻页）
 *   早期前端只声明 { list }，后端多返回的字段被静默丢弃。
 */
export interface ArtistGroupedResult {
  list: Artist[]
  /** 国家分组总数 */
  country_total?: number
  /** 是否还有更多（仅旧分组端点返回） */
  has_more?: boolean
}

export const artistApi = {
  catalog: (after = '') => request<{ list: Artist[]; next_cursor: string }>('/artists/catalog', {
    method: 'GET',
    data: after ? { after } : undefined,
    silent: true,
  }),

  list: (params: PageParams & {
    type?: string
    genre?: string
    country?: string
    sort?: ArtistSort
    order?: ArtistOrder
  }) => request<PageResult<Artist>>('/artists', {
    method: 'GET',
    data: params,
    // ⚠️ silent：调用方（artist/by-country.vue）自己弹 toast 并给出更具体的原因。
    //   早期两边都弹 ⇒ 断网时用户连续看到两个 toast。
    silent: true,
  }),

  /**
   * 偶像页分组列表：每个国家取一组偶像（默认 9 个）。
   * sort 决定"取哪 per 个"和"组内怎么排"，不是先取完再重排：
   * 后端 ROW_NUMBER 的 ORDER BY 与输出 ORDER BY 用同一列，所以
   * sort=event_count 取到的就是活动最多的那批人（默认是订阅数最多的）。
   *
   * main：偶像页专用，国家白名单由后端持有（service.KnownCountries），
   * 客户端不传 countries。好处是 cache key 与客户端入参无关，
   * 后端部署时预热的 key 就是线上真实请求的 key，缓存 24h 命中。
   * 旧的 countries/exclude 组合保留给小程序与后台使用。
   */
  grouped: (per = 9, options?: { countries?: string[]; exclude?: string[]; sort?: ArtistGroupedSort; main?: boolean }) =>
    request<ArtistGroupedResult>(options?.main ? '/artists/grouped/main' : '/artists/grouped', {
      method: 'GET',
      data: {
        per,
        ...(options?.sort ? { sort: options.sort } : {}),
        ...(options?.countries?.length ? { countries: options.countries.join(',') } : {}),
        ...(options?.exclude?.length  ? { exclude:   options.exclude.join(',')   } : {}),
      },
    }),

  /**
   * 偶像详情。
   *
   * relations=none：跳过全量 relations（组合偶像能到几百条 ≈ 90KB），
   * 成员改走 members 接口分页拉。后端未支持该参数时会忽略它（照旧返回 relations），
   * 前端据此回退，功能不会因此坏掉。
   */
  detail: (id: string, options?: { relations?: 'none' }) =>
    request<ArtistDetail>(`/artists/${id}`, {
      method: 'GET',
      data: options?.relations ? { relations: options.relations } : undefined,
    }),

  /**
   * 组合成员分页。
   *
   * silent: true —— 后端还没上这个接口时是 404，属于「预期内的不可用」，
   * 不该弹全局 toast（弹窗遮罩会挡住正在操作的界面）。
   * 页面自己回退到详情里的 relations。
   */
  members: (id: string, params: { page?: number; pageSize?: number } = {}) =>
    request<PageResult<ArtistMember>>(`/artists/${id}/members`, {
      method: 'GET',
      data: {
        page: params.page ?? 1,
        page_size: params.pageSize ?? 20,
      },
      silent: true,
    }),
}
