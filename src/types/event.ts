export interface Event {
  id: number
  title: string
  type: string
  /**
   * 活动可见性状态：只有 DRAFT / PUBLISHED。
   *
   * ⚠️ 运营态（售票中/已售罄/已结束/已取消）在**场次**上，
   *    活动级只有服务端聚合出来的 effective_status。
   */
  status: string
  /**
   * 活动有效态（服务端按场次聚合下发，2026-11-30）。
   *
   * 取值：ON_SALE / SOLD_OUT / SCHEDULED / TBD / ENDED / CANCELLED。
   * 缺失时（服务端未升级 / 旧缓存）前端会回落到旧口径自行派生。
   */
  effective_status?: string
  poster_url: string
  start_date: string | null
  end_date: string | null
  organizer: string
  sessions?: {
    city: string
    place_name: string
    event_date?: string
  }[]
  /**
   * 该活动总场次数（后端下发，不受列表筛选影响）。
   *
   * ⚠️ 不能用 sessions.length 代替：后端按列表的 city/country 过滤 sessions，
   * 城市筛选下 15 场巡演只剩 1 场，用 sessions.length 会把巡演显示成单场。
   */
  session_count?: number
  /** 覆盖城市数，>1 表示巡演 */
  city_count?: number
  /** 最早/最晚场次日期（YYYY-MM-DD），比 events.start_date/end_date 可信 */
  first_event_date?: string
  last_event_date?: string
  /**
   * 首场城市（英文，如 Beijing）。
   *
   * 偶像详情接口的 events[] 不带 sessions，只能靠这个字段显示城市胶囊。
   */
  city?: string
  artists?: {
    artist_id?: string
    artist_name: string
    avatar_url?: string
    /** 偶像主题色 #RRGGBB，后台 Web 端配置；空/缺失表示未配置 */
    theme_color?: string
    /** 偶像分类（Person/Group…）与性别，用于默认头像兜底 */
    type?: string
    gender?: string
  }[]
}

export interface EventSession {
  /** 场馆当地时间，YYYY-MM-DD HH:mm */
  sale_times?: string[]
  id: number
  session_name: string
  place_name: string
  address: string
  city: string
  country: string
  /**
   * 场次运营态：TBD / SCHEDULED / ON_SALE / SOLD_OUT / ENDED / CANCELLED。
   *
   * ENDED 由服务端定时任务按举办地当地时区自动置（单向，不会自动改回 ON_SALE）；
   * CANCELLED 是人工终态。
   */
  status: string
  /** 关联场馆 ID，为 null 表示未绑定场馆，无法跳转场馆详情页 */
  place_id: string | null
  /** 场馆经纬度，null / 0 表示未知，无法调起地图 */
  latitude: number | null
  longitude: number | null
  event_date?: string
  /** 场次首日 / 末日（YYYY-MM-DD，服务端按 event_times 归集，2026-11-30） */
  start_date?: string | null
  end_date?: string | null
  /**
   * 场次的时间点。
   *
   * ⚠️ end_time 是**后端有、前端类型漏了**的字段：
   *   服务端 model.EventTime 有 EndTime，GetTimes 原样返回；
   *   但这里的类型只声明了 event_date / start_time / door_time
   *   ⇒ 读 end_time 会报 TS 2339。
   *   信息修正页要读它（改散场时间），所以补上。
   */
  times: { event_date: string; start_time: string; end_time?: string; door_time: string }[]
}

export interface EventTicket {
  id?: number
  name: string
  url: string
}

export interface EventContributor {
  user_id: number
  profile_id?: string
  nickname: string
  avatar_url?: string
}

export interface EventDetail extends Event {
  description: string
  official_url: string
  /** 活动信息来源链接（独立于官方主页和购票入口） */
  source_url?: string
  /** 历史字段：核验步骤已取消，服务端不再写入，只保留旧数据 */
  source_verified_at?: string | null
  /**
   * 首次发布时间（RFC3339）。
   *
   * 服务端只在「最近更新」里返回**发布之后**的变更，
   * 这个时间点就是那条线的基准；草稿 / 未发布活动为 null。
   */
  published_at?: string | null
  sessions: EventSession[]
  artists: { artist_id?: string; artist_name: string; role_type: string; setlist_order: number; avatar_url?: string; theme_color?: string }[]
  genres: { genre_code: string }[]
  /** 购票入口，App 上只展示 name，点击才用 url 跳出去 */
  tickets?: EventTicket[]
  publisher?: { id: string; nickname: string; avatar_url?: string }
  /** 贡献者：通过「上传情报」上报该活动、被运营核实采用的粉丝 */
  contributors?: EventContributor[]
  notice?: string
  likes_count?: number      // 真实点赞数（后端返回）
  is_liked?: boolean        // 当前用户是否已点赞
  subscribe_count?: number  // 真实订阅数（user_subscriptions 统计）
  // 以下字段已废弃，保留兼容旧缓存，勿再使用
  comments_count?: number
  collect_count?: number
}

/**
 * 活动变更历史（详情页「最近更新」）。
 *
 * 与服务端通知文案同源：服务端用同一套 ChangeNotice 生成 summary，
 * 不会出现「推送一种说法、详情页另一种说法」。
 */
export interface EventChange {
  id?: string
  session_id?: number
  /** 变更类型：time_change / venue_change / session_change / artist_change / info_change */
  type: string
  /** 动作：create / update / remove */
  action: string
  /** 变更涉及的场次城市 */
  session_city?: string
  /** 变更涉及的场馆 */
  session_place?: string
  /** 场次名（运营自定义） */
  session_name?: string
  /** 旧值 */
  old_value?: string
  /** 新值 */
  new_value?: string
  /** 变更的字段名（标题 / 主办方 …） */
  field_name?: string
  /** 补充说明 */
  detail?: string
  /** 人话摘要（服务端生成，与站内消息/推送正文同源） */
  summary?: string
  /** 变更时间 */
  created_at?: string
}
