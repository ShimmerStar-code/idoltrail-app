// 用户众包情报（演出线索）的数据契约。
//
// ─── 三种情报类型 ─────────────────────────────────────────────────────
//
//	· ''（快速上报）：只有海报图 + 文字。
//	  给「赶时间的用户」，刻意不做结构化录入 —— 截图本身承载了大部分信息，
//	  运营看图辨认的成本远低于让用户逐项填表，而填表会大幅抬高放弃率。
//	· event / event_session（结构化上报）：审核通过后由服务端落到业务表。
//	· artist / venue（直收实体）：提交后立即落库并进入搜索，无需运营审核。
//	· correction（信息修正）：**指向一条已有记录**，只提交字段级的改动。
//	  与前两类的区别不是「填多少」，而是**落地语义**：
//	    上报 = insert（这条还不存在，你帮我建）
//	    修正 = patch（这条存在但错了，你帮我改）
//
// ⚠️ 活动与快速情报需审核后才对外可见；偶像 / 场馆直收后立即进入业务表和搜索。
//
// ⚠️ 本文件只放**类型**。取值域（target_type 列表、可修正字段白名单）与
//    UI 元数据都在 `@/constants/submissionMeta.ts` —— 那是多仓共享契约的
//    App 侧副本，由 scripts/check-event-contract.mjs 锁住与服务端一致。

/**
 * 上报状态。
 *
 * ⚠️ CANCELLED（用户撤回）与 REJECTED（运营驳回）是两回事：
 *   前者是「我提错了，自己收回」，后者是「我们不采纳」——
 *   两者在「我的情报」里的文案必须不同。
 */
export type SubmissionStatus = 'PENDING' | 'CONVERTED' | 'REJECTED' | 'CANCELLED'

/**
 * 情报对象类型。
 *
 * '' = 快速上报（legacy，走 submit.vue）
 */
export type SubmissionTargetType = '' | 'event' | 'event_session' | 'artist' | 'venue' | 'correction'

/** 单条上报记录 */
export interface Submission {
  id: number
  user_id: string
  title: string
  content: string
  /** 海报图 URL 数组；快速上报最多 3 张，结构化上报最多 9 张 */
  images: string[]
  status: SubmissionStatus
  /** 转化后的活动 ID，仅 CONVERTED 状态有值 */
  event_id?: number | null
  /** 驳回原因或审核备注 */
  review_note: string
  created_at: string
  reviewed_at?: string | null
  /** 情报对象类型（空 = 快速上报） */
  target_type?: SubmissionTargetType
  /**
   * 挂靠的已有记录 id。
   *
   * event_session = events.id（活动 id，可直接跳活动详情）；
   * correction     = **被修正记录的主键** —— ⚠️ 场次级修正（target_record_type =
   *                 'event_session'）时它是**场次 id**，跳活动详情必须用 event_id，
   *                 拿它当活动 id 会打开「id 恰好撞上的另一个活动」或 404。
   */
  target_id?: string
  /** 挂靠的已有记录标题 */
  target_title?: string
  /** 被修正的记录类型（仅 correction）：event / event_session / artist / place */
  target_record_type?: string
  /** 采纳后落地的主键 */
  applied_id?: string
  applied_at?: string | null
  /**
   * 落地记录是否**已对外可见**。
   *
   * ⚠️ 新建活动落的是**草稿**（DRAFT），要运营再点一次「发布」才对用户可见
   *   ⇒ 草稿期间跳活动详情会 404 ⇒ 这里告诉客户端「还没上线」，
   *   由客户端显示「待运营发布」而不是给一个死链。
   */
  applied_visible?: boolean
  own_entry?: boolean
  topic?: string
  source_url?: string
  publication_state?: 'published' | 'pending' | 'unavailable'
  /** 结构化情报的一行摘要（服务端算的） */
  summary?: string
}

export interface SubmissionListResult {
  list: Submission[]
  total: number
  page: number
  page_size: number
}

/** 提交上报的入参 */
export interface CreateSubmissionPayload {
  title?: string
  content: string
  images: string[]
  /** 情报对象类型；不传 = 快速上报 */
  target_type?: SubmissionTargetType
  /** 挂靠的已有记录 id */
  target_id?: string
  /** 结构化载荷 */
  payload?: SubmissionPayload
}

/* ── 结构化载荷（与服务端 internal/model/submission_payload.go 一一对应）── */

/** 一个演出时间点 */
export interface SubmissionTime {
  event_date: string
  start_time?: string
  end_time?: string
  door_time?: string
}

/**
 * 场馆资料。
 *
 * 同时用于两种场景：
 *   · payload.venues[] 里的一条（place_id 非空 = 库里已有的；空 = 用户本地新建的）；
 *   · payload.venue（整个情报就是「新建一个场馆」时的单独一份）。
 */
export interface SubmissionVenue {
  /** 库里已有的场馆 id；为空 = 用户本地新建的，审核通过时建档 */
  place_id?: string
  name: string
  city_id?: string
  city?: string
  country?: string
  type?: string
  address?: string
  official_url?: string
  latitude?: number
  longitude?: number
  aliases?: string[]
}

/** 一个场次 */
export interface SubmissionSession {
  sale_times?: string[]
  session_name: string
  address?: string
  city: string
  country: string
  latitude?: number
  longitude?: number
  status?: string
  times: SubmissionTime[]
  /**
   * 指向 payload.venues 的下标。
   *
   * ⚠️ 场馆**不**写在场次里：一场演出可能涉及多个场馆（也可能是同一个场馆多场），
   * 场馆清单单独一份、场次按下标引用 —— 这样「用户在两个场次里填了同一个新场馆」
   * 只会建一次档，不会撞 uk_places_name_city。
   */
  venue_index: number
}

/**
 * 一个购票入口（**活动级**）。
 *
 * ⚠️ 挂在活动上而不是场次上：服务端 `event_tickets` 是一活动多行
 *    （大麦 / 猫眼 / 主办方小程序同时开票），App 端只展示 name、点击才跳 url。
 *    巡演多城各用各的链接时，把场次名写进 name 即可（「北京站 · 大麦」）。
 */
export interface SubmissionTicket {
  /** 用户在 App 上看到的**全部**文案（平台名 / 渠道名） */
  name: string
  /** 点击后才跳转的链接（必须以 http:// 或 https:// 开头） */
  url: string
}

/** 新建偶像的资料 */
export interface SubmissionArtist {
  name: string
  sort_name?: string
  country?: string
  type?: string
  gender?: string
  last_activity_year?: number
  avatar_url?: string
  description?: string
  aliases?: string[]
  member_ids?: string[]
  /** 主题色 #RRGGBB；空 = 不指定，服务端按 artist_id 自动分配浅色板 */
  theme_color?: string
  /** 风格（tag）code 列表，落 artist_genres 表 */
  genres?: string[]
}

/** 参演偶像（已有偶像 or 用户要新建的偶像） */
export interface SubmissionArtistRef {
  artist_id?: string
  artist_name: string
  role_type?: string
  is_new?: boolean
  new_artist?: SubmissionArtist
}

/** 新建活动的主体字段 */
export interface SubmissionEvent {
  title: string
  type: string
  description: string
  organizer: string
  official_url: string
  poster_url: string
  artists: SubmissionArtistRef[]
}

/** 挂靠的已有记录 */
export interface SubmissionTargetRef {
  type: string
  id: string
  title: string
}

/**
 * 一处字段改动（信息修正专用）。
 *
 * ⚠️ `old_value` **只是用户提交时看到的值**，不是权威值：
 *   用户可能在详情页缓存上看到的，提交前后台已经改过别的。
 *   服务端 apply 时一律以**自己查到的当前值**为准，
 *   两者不一致 ⇒ 审核台要提示运营「该字段在你提交后已被修改」。
 *   字段白名单见 `@/constants/submissionMeta.ts`。
 */
export interface SubmissionFieldChange {
  /** 字段键（白名单内） */
  field: string
  /** 用户提交时看到的旧值（仅供运营参考，不作准） */
  old_value: string
  /** 新值（服务端按字段语义解析后写库） */
  new_value: string
  /** 新值的显示名（引用型字段用：场馆 id → 场馆名） */
  new_label?: string
  /** 场次级修正时指明改的是哪一场 */
  session_id?: number
}

/**
 * 信息修正载荷。
 *
 * `record_type` + `record_id` 指向被修正的那条记录，
 * `changes[]` 是这次要改的字段清单（一次可改多处）。
 */
export interface SubmissionCorrection {
  record_type: string
  record_id: string
  changes: SubmissionFieldChange[]
}

/** 结构化载荷 v1 */
export interface SubmissionPayload {
  topic?: string
  version: number
  type: SubmissionTargetType
  event?: SubmissionEvent
  target?: SubmissionTargetRef
  /** 已备好的场馆（库里的 + 用户本地新建的），场次按 venue_index 引用 */
  venues?: SubmissionVenue[]
  sessions?: SubmissionSession[]
  artist?: SubmissionArtist
  venue?: SubmissionVenue
  /** 信息修正：字段级改动清单 */
  correction?: SubmissionCorrection
  note?: string
  /** 来源链接（官方公告 / 大麦 / 微博 / 公众号） */
  source_url?: string
  genre_codes?: string[]
  /** 购票入口（活动级） */
  tickets?: SubmissionTicket[]
}

/* ── 本地草稿（UI 层，提交前转成 SubmissionPayload）────────────────── */

/** 偶像草稿 */
export interface DraftArtist {
  name: string
  sort_name: string
  type: string
  gender: string
  country: string
  description: string
  /** 头像 URL（选完即上传，草稿里存 URL，重进页面不用重传） */
  avatar_url: string
  aliases: string[]
  member_ids: string[]
  member_names: string[]
  /** 主题色 #RRGGBB；空串 = 不指定，App 端按 artist_id 哈希自动分配浅色板 */
  theme_color: string
  /** 风格（tag）code 列表，落 artist_genres 表（与活动的风格同一套 code） */
  genres: string[]
}

/** 参演偶像草稿：已有偶像（artist_id 有值）或用户要新建的偶像 */
export interface DraftArtistRef {
  artist_id: string
  artist_name: string
  role_type: string
  is_new: boolean
  new_artist: DraftArtist
}

/** 场馆草稿（整个情报就是「新建一个场馆」时用） */
export interface DraftVenue {
  name: string
  /** region.id（regions 表主键） */
  city_id: string
  /** 城市英文写法（库内真实写法，如 "Hong Kong"） */
  city: string
  /** 城市中文名（展示用，来自 CityPicker） */
  city_label: string
  /** 国家两位代码（由 CityPicker 自动带出，用户不用手打） */
  country: string
  type: string
  address: string
  official_url: string
  latitude: number
  longitude: number
  aliases: string[]
}

/**
 * 已备场馆草稿：库里的（place_id 有值）或用户本地新建的。
 *
 * 「已备场馆」是这个向导的中枢：先在这里把偶像 / 场馆准备好（搜库里的或本地新建），
 * 场次再从这份清单里挑 —— 避免同一批情报里重复建同一个场馆。
 */
export interface DraftVenueRef {
  /** 库里已有的场馆 id；为空 = 本地新建 */
  place_id: string
  name: string
  /** 城市英文写法；空 = 用户还没选（库内场馆也可能是空的） */
  city: string
  /** region.id */
  city_id: string
  /** 城市中文名（展示用） */
  city_label: string
  country: string
  type: string
  address: string
  latitude: number
  longitude: number
  /** 是否是用户本地新建的（审核通过后才建档） */
  is_new: boolean
}

/**
 * 场次下的一个演出时间点。
 *
 * ⚠️ 一场可以有多个时间点（三晚连演 = 1 个场次 + 3 个时间点），
 *    这与数据模型一致（event_sessions 一行 + event_times 多行），
 *    也是详情页「一场多日期」的渲染方式（detail.vue 渲染 times.length > 1）。
 *
 *    早期版本一个场次只能填一个日期 ⇒ 三晚连演会被拆成 3 条 event_sessions，
 *    C 端变成 3 个同名场次 tab —— 语义错了。
 */
export interface DraftSessionTime {
  door_time?: string
  end_override?: string
  /** YYYY-MM-DD */
  date: string
  /** HH:mm，开演时间 */
  start_time: string
  /**
   * 时长（分钟），默认 120。
   *
   * ⚠️ 结束时间**不**让用户填：由「开始时间 + 时长」推算（见 utils/sessionTime.ts）。
   *   载荷里仍然送 start_time / end_time，服务端契约不变。
   */
  duration: number
  /**
   * 旧草稿里的散场时间（只在恢复老草稿时读一次，用完即弃）。
   *
   * ⚠️ 老版本存的是 start_time + end_time，新版本存 duration。
   *   恢复时用 durationFromTimes() 换算成 duration，读完删掉这个字段。
   */
  end_time?: string
}

/** 场次草稿 */
export interface DraftSession {
  session_name?: string
  sale_slots?: Array<{ date: string; time: string }>
  /** 城市英文写法 */
  city: string
  /** region.id */
  city_id: string
  /** 城市中文名（展示用） */
  city_label: string
  country: string
  /** 指向 draft.venues 的下标；-1 = 未选场馆 */
  venue_index: number
  address: string
  status: string
  /** 演出时间点（可多个） */
  times: DraftSessionTime[]
}

/**
 * 购票入口草稿（活动级）。
 *
 * 与服务端 `SubmissionTicket` 同形，只是还没做校验（name/url 可能只填了一半）。
 */
export interface DraftTicket {
  /** 用户在 App 上看到的名称（如「猫眼」「北京站 · 大麦」） */
  name: string
  /** 点击后跳转的链接 */
  url: string
}

/** 活动草稿 */
export interface DraftEvent {
  title: string
  type: string
  description: string
  organizer: string
  official_url: string
  poster_url: string
  artists: DraftArtistRef[]
  /**
   * 风格标签（code 列表），落 `event_genres` 表。
   *
   * ⚠️ 与偶像的 `genres` 同一套 code（`constants/genres.ts` 的 GENRES）。
   * 留空时服务端按参演偶像的风格自动推导。
   */
  genres: string[]
}

/** 整个向导的草稿（本地保存，退出后可恢复） */
export interface DraftSubmission {
  target_type: SubmissionTargetType
  step: number
  event: DraftEvent
  target: { id: string; title: string }
  /** 已备好的场馆清单（库里的 + 本地新建的） */
  venues: DraftVenueRef[]
  sessions: DraftSession[]
  artist: DraftArtist
  venue: DraftVenue
  /** 补充说明 / 修改原因 */
  note: string
  /** 来源链接（选填） */
  source_url: string
  /** 证据图 URL（存 URL 而不是本地路径，重进页面不用重传） */
  images: string[]
  /** 购票入口（活动级；只有「新建活动」用得上） */
  tickets: DraftTicket[]
}

/**
 * 信息修正的草稿（修正页专用）。
 *
 * 与上报草稿**分开存**：两者的字段结构完全不同，混在一份草稿里
 * 会出现「用户上次在修活动、这次要上报活动，结果互相污染」。
 */
export interface DraftCorrection {
  /** 被修正的记录类型 */
  record_type: string
  /** 被修正的记录 id */
  record_id: string
  /** 被修正记录的标题（列表与提交标题用） */
  record_title: string
  /** 场次级修正时锁定的那一场 */
  session_id?: number
  /** 已改动的字段：field → { old_value, new_value, new_label } */
  changes: Record<string, DraftFieldChange>
  /** 修正原因（必填） */
  reason: string
  /** 来源链接（选填） */
  source_url: string
  /** 证据图 URL */
  images: string[]
  /** 记录快照：提交时带 old_value 用 */
  snapshot: Record<string, string>
}

/** 单个字段的改动（本地态） */
export interface DraftFieldChange {
  old_value: string
  new_value: string
  new_label?: string
}
