// 星火录按当前公开、由用户原投稿创建的活动统计，每个活动只计一次。
export type RankingPeriod = 'all' | 'month' | 'week'

/** 榜单行 */
export interface RankingItem {
  published_count: number
  latest_event_id: number
  latest_event_title: string
  /** 名次，从 1 开始，连续无空洞 */
  rank: number
  /**
   * 内部用户主键。
   *
   * 点这一行要打开「贡献者卡片」，那边需要一个指向具体用户的 key。
   * 它不是敏感信息（App 从不展示，也拿不到手机号等身份标识）。
   *
   * 字符串类型：用户 id 超过 Number.MAX_SAFE_INTEGER，当数字用会丢精度，
   * 查用户会得到「用户不存在或已不可见」。
   */
  user_id: string
  nickname: string
  avatar_url: string
  gender: 0 | 1 | 2
  /** 兼容字段，同 published_count */
  adopted_count: number
  /** 本期记入的星币（每条 10 星币，仅用于排名） */
  star_coins: number
  /** 这一行是不是当前登录用户 */
  is_me: boolean
}

/** 我的榜况 */
export interface RankingMe {
  published_count: number
  /** 本期名次；0 = 未上榜（本期还没有情报被收录） */
  rank: number
  /** 兼容字段，同 published_count */
  adopted_count: number
  /** 本期记入的星币（仅用于排名） */
  star_coins: number
  /** 上一名（我上面那一位）的收录条数 */
  prev_adopted_count: number
  /** 再收录几条就能超过上一名；已是第一名为 0 */
  gap_to_next: number
  /** 本期上榜人数 */
  total_participants: number
}

export interface RankingResult {
  period: RankingPeriod
  list: RankingItem[]
  /** 本期上榜总人数 */
  total: number
  page: number
  page_size: number
  /** 未登录时后端不返回这一段 */
  me?: RankingMe
}
