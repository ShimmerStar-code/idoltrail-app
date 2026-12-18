// 星火录公开可读，登录时额外返回本人的发布统计。
import { request } from '@/utils/request'
import type { RankingPeriod, RankingResult } from '@/types/rank'

export const rankApi = {
  list(params: {
    period?: RankingPeriod
    page?: number
    page_size?: number
  } = {}) {
    return request<RankingResult>('/public/rankings', { method: 'GET', data: params })
  },
}
