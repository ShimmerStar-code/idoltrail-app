// 上报向导的「预览」：把本地草稿映射成活动详情页的数据结构
//
// ─── 为什么这么做 ─────────────────────────────────────────────────────
//
// 预览要用**活动详情页本体**渲染（所见即所得），而不是另写一个长得像的卡片：
//   · 另写一份 → 预览和真实详情页长得不一样，用户看到的不是提交后的效果；
//   · 把详情页拆成组件 → 要动 2300+ 行的核心页面，回归风险大。
//
// 所以走「详情页加预览模式」这条路：
//   详情页 onLoad 看到 `?preview=1` ⇒ 从本地快照取草稿 ⇒ 映射成 EventDetail
//   ⇒ **不请求服务端**、不埋点、不拉订阅状态。
//
// 快照用 storage 传（路由参数带不了大对象）：
//   写入方：pages/event/submit-detail.vue 的预览步骤
//   读取方：pages/event/detail.vue
import { getKv, setKv, removeKv } from '@/utils/kv'
import { endTimeFromDuration } from '@/utils/sessionTime'
import type { EventDetail, EventSession } from '@/types/event'
import type { DraftSubmission } from '@/types/submission'

/** 预览快照的 storage key（草稿 key 是 fans:submission:draft:v1） */
export const PREVIEW_KEY = 'fans:submission:preview:v1'

/**
 * 草稿 → 活动详情数据。
 *
 * 场次结构差异（必须在这里抹平）：
 *   · 草稿的场次是**扁平**的：{ date, start_time } 一个场次只有一个时间点；
 *   · 详情页的场次是 `times: [...]`，一个场次可以有多个演出时间点。
 *   ⇒ 草稿的每个场次映射成「只有一个 times 的详情页场次」。
 */
export function buildPreviewDetail(draft: DraftSubmission): EventDetail {
  const isAddSession = draft.target_type === 'event_session'
  const title = isAddSession
    ? draft.target.title
    : draft.target_type === 'artist'
      ? draft.artist.name
      : draft.target_type === 'venue'
        ? draft.venue.name
        : draft.event.title

  const sessions: EventSession[] = draft.sessions.map((s, i) => {
    const venue = draft.venues[s.venue_index]
    return {
      id: i,
      // ⚠️ 场次名由城市名推导（表单里不再单独填）。
      session_name: s.city_label || s.city,
      place_name: venue?.name || '',
      place_id: venue?.place_id || null,
      address: s.address || venue?.address || '',
      city: s.city,
      country: s.country || '',
      status: s.status || 'ON_SALE',
      latitude: venue?.latitude || null,
      longitude: venue?.longitude || null,
      // ⚠️ 一个场次可以有多个时间点（三晚连演）⇒ 全部映射，
      //    详情页会渲染成「一场多日期」（detail.vue 走 times.length > 1 分支）。
      times: s.times
        .filter((tm) => !!tm.date)
        .map((tm) => ({
          event_date: tm.date,
          start_time: tm.start_time || '',
          // 结束时间由「开始时间 + 时长」推算（与服务端收到的载荷一致）。
          end_time: endTimeFromDuration(tm.start_time, tm.duration),
          door_time: '',
        })),
    }
  })

  const dates = sessions
    .flatMap((s) => s.times.map((t) => t.event_date))
    .filter(Boolean)
    .sort()

  const artists = draft.event.artists.map((a, i) => ({
    artist_id: a.artist_id || undefined,
    artist_name: a.artist_name,
    role_type: a.role_type || 'PERFORMER',
    setlist_order: i,
    avatar_url: a.is_new ? a.new_artist?.avatar_url || undefined : undefined,
  }))

  return {
    id: 0,
    title,
    type: draft.event.type,
    status: 'DRAFT',
    poster_url: draft.event.poster_url || '',
    start_date: dates[0] || null,
    end_date: dates[dates.length - 1] || null,
    organizer: draft.event.organizer || '',
    description: draft.event.description || '',
    official_url: draft.event.official_url || '',
    sessions,
    artists,
    // 风格标签：与服务端 / admin-web 同一套 code（event_genres）
    genres: (draft.event.genres || []).map((code) => ({ genre_code: code })),
    // 购票入口（活动级）：只带填全了的
    tickets: (draft.tickets || [])
      .filter((tk) => tk.name?.trim() && tk.url?.trim())
      .map((tk) => ({ name: tk.name.trim(), url: tk.url.trim() })),
    likes_count: 0,
    is_liked: false,
    subscribe_count: 0,
  }
}

/** 写预览快照（进入详情页预览前调用） */
export async function savePreviewSnapshot(draft: DraftSubmission): Promise<void> {
  await setKv(PREVIEW_KEY, JSON.parse(JSON.stringify(draft)))
}

/** 读预览快照 */
export async function readPreviewSnapshot(): Promise<DraftSubmission | null> {
  return getKv<DraftSubmission>(PREVIEW_KEY)
}

/** 清预览快照（离开预览后调用，避免下次误用旧数据） */
export async function clearPreviewSnapshot(): Promise<void> {
  await removeKv(PREVIEW_KEY)
}
