import { syncTicketAlarms } from '@/utils/ticketAlarms'
// 订阅 Pinia store。
// 后端 P0 已上线，去掉所有 mock；按"id 集合 + 富列表"双轨：
//
// 1) subscribedArtistIds / subscribedCityIds / subscribedEventIds：Set 集合，
//    给 artist/list / event/list / detail 页判断"是否已订阅"按钮反显用，O(1)。
//
// 2) myArtists / myCities / myEventsOngoing / myEventsExpired / artistRelatedEvents：
//    完整 VO 列表，给订阅页 3 个 tab 直接渲染。
//
// 写操作（toggle*/updateCityExtra）走真实 API；成功后同时更新两轨。
// userStore.clear() 仍会调本 store 的 reset()，登出后状态干净。

import { defineStore } from 'pinia'
import { ref, shallowRef, type Ref } from 'vue'
import { subscriptionApi } from '@/api/subscription'
import { track } from '@/utils/analytics'
import { ANALYTICS_EVENTS } from '@/constants/analytics'
import {
  isXiaomiSubscribeConfigured,
  isXiaomiSubscribeSupported,
  requestXiaomiSubscribeWithConfirm,
} from '@/utils/xiaomiSubscribe'
import type {
  ArtistCardVO,
  CityCardVO,
  EventCardVO,
  VenueCardVO,
} from '@/types/subscription'

/**
 * 订阅埋点。
 *
 * 订阅是 App 最核心的转化动作（「订阅了才会收到通知，才会回访」），
 * 统一在 store 的 toggle 里记 —— 页面层有多处入口（首页个人订阅条、
 * 活动详情页、订阅页、偶像/城市卡片），在页面记会漏。
 *
 * @param target 订阅对象类型
 * @param id     对象 id
 * @param action subscribe（新增）/ unsubscribe（取消）
 * @param ok     接口是否成功
 */
function trackSubscribe(
  target: 'artist' | 'city' | 'event' | 'venue',
  id: string,
  action: 'subscribe' | 'unsubscribe',
  ok: boolean,
) {
  track(ANALYTICS_EVENTS.SUBSCRIBE_CLICK, {
    target,
    id,
    action,
    ok: ok ? 1 : 0,
  })
}

/**
 * 新增订阅成功后，申请小米推送的订阅授权。
 *
 * ⚠️ 为什么在「用户点了订阅」这一刻申请：
 *   小米 2026 消息分类新规要求订阅类消息**必须由用户主动订阅后才可下发**，
 *   而「在 App 内点了订阅某个偶像/城市/场馆/活动」是**最明确的主动订阅意图** ——
 *   此刻弹授权窗转化最高，也不会被当成无缘无故的打扰。
 *
 * ⚠️ 为什么只在**新增**订阅时调、取消订阅时不调：
 *   取消是我们不希望他收通知，此时再问「要不要授权推送」是自相矛盾。
 *
 * ⚠️ 为什么走 requestXiaomiSubscribeWithConfirm（带**授权前预告**的 modal）：
 *   小米的授权额度**每月只有 2 次**，且「用户在系统弹窗里点拒绝/取消」
 *   也会消耗一次，小米不提供恢复接口。
 *   直接弹系统授权框 ⇒ 用户不明所以点拒绝 = 白烧一次机会。
 *   先用人话讲清「接下来系统会弹什么、为什么要允许」，用户点「去授权」才真正发起。
 *   （早期实现走的是不带预告的 requestXiaomiSubscribe，
 *     会与安卓通知权限框连着弹两个系统框，用户在第二个框随手点拒绝。）
 *
 * ⚠️ 为什么全程静默（不弹 toast）：
 *   小米的授权窗是**系统弹窗**，我们的 App 会退到后台，
 *   此时弹 uni.showToast 在部分 ROM 上根本显示不出来；
 *   而且失败不影响「订阅」本身已经成功，没有理由打断用户。
 */
function promptXiaomiSubscribe(): void {
  // ⚠️ 非小米设备（OPPO/vivo/华为）早退：它们没有「小米订阅授权」这个概念，
  //   设备门控必须发生在任何弹窗之前（2026-11-24 真机日志：ColorOS 上
  //   弹出了「开启订阅提醒」预告 modal）。
  if (!isXiaomiSubscribeConfigured() || !isXiaomiSubscribeSupported()) return
  try {
    requestXiaomiSubscribeWithConfirm((outcome) => {
      if (!outcome.ok) {
        console.warn(
          '[subscribe] 小米订阅授权未生效',
          outcome.code,
          outcome.message,
        )
      }
    })
  } catch (e) {
    console.warn('[subscribe] 发起小米订阅授权失败', e)
  }
}

export const useSubscribeStore = defineStore('subscribe', () => {
  // ── id 集合（轻量，用于按钮反显） ──
  //
  // 必须保持「响应式 Set + 原地增删」，不能整体替换，也不能用 shallowRef + triggerRef。
  //
  // 原因：isXxxSubscribed(id) 在每张卡片里各调一次 .has(id)。
  //   - 普通 ref + 整体替换 Set → 所有 .has() 依赖一次性全失效，
  //     点一次订阅 = 整页（含视口外）所有卡片重渲染。
  //   - shallowRef + triggerRef 同样是一次性全失效，并不能按 ID 精确通知，
  //     只是把失效推迟到 triggerRef 那一刻，行为没有变好。
  //   - Vue 的 reactive collection 代理会按 key 记录依赖：
  //     .add(k)/.delete(k) 只通知依赖 k 的那些 .has(k)。
  //     因此只要原地增删，只有真正变化的那个 id 的卡片会重渲染。
  const subscribedArtistIds = ref<Set<string>>(new Set())
  const subscribedCityIds = ref<Set<string>>(new Set())
  const subscribedEventIds = ref<Set<number>>(new Set())
  /** 已订阅场馆 id（places.id，UUID 字符串） */
  const subscribedVenueIds = ref<Set<string>>(new Set())

  /**
   * 用「原地增删」把 current 同步成 next，保留按 ID 的精确失效粒度。
   *
   * 不能写成 target.value = next：整体替换会让所有 .has(id) 的依赖全部失效。
   * 也不能写成 clear() 再 add：clear() 触发的是 ITERATE_KEY，
   * 而迭代方（subscribe/index.vue 的 [...subscribedCityIds]）依赖的正是它，
   * 那样仍然会整页失效；逐 key delete 则不会误伤未变化的 id。
   */
  function applyIdSetDiff<T>(target: Ref<Set<T>>, next: Set<T>): void {
    const cur = target.value
    // 先删：只删 next 里没有的。快照一份避免边遍历边改。
    for (const id of Array.from(cur)) {
      if (!next.has(id)) cur.delete(id)
    }
    // 后加：只加 cur 里没有的，避免把已订阅的 id 无谓地重新 notify 一遍。
    for (const id of next) {
      if (!cur.has(id)) cur.add(id)
    }
  }

  // ── 富列表（订阅页使用） ──
  //
  // myCities 必须保持 ref：updateCityExtra() 会就地写 c.extra 做乐观更新与回滚
  // （L301/L307），shallowRef 下这类嵌套写入不会触发更新。
  // 其余四个是纯只读消费（页面只渲染，不改元素），用 shallowRef 省掉几百个 VO
  // 及其嵌套 artist/event 子对象的 Proxy 开销 —— 翻页时整份数组重建不再需要
  // 把所有字段重新代理一遍。数组整体的替换（赋值 new Array）照常触发响应式。
  const myArtists = shallowRef<ArtistCardVO[]>([])
  const myCities = ref<CityCardVO[]>([])
  /** 已订阅场馆（订阅页「场馆订阅」区） */
  const myVenues = shallowRef<VenueCardVO[]>([])
  const myEventsOngoing = shallowRef<EventCardVO[]>([])
  const myEventsExpired = shallowRef<EventCardVO[]>([])
  const artistRelatedEvents = shallowRef<EventCardVO[]>([])

  // myEventsOngoing / myEventsExpired 各自的服务端 total，用于触底加载的终止判断。
  // 没有它的话页面只能靠"返回条数 < pageSize"猜，容易多打一次空请求或提前停止。
  const myEventsTotalOngoing = ref(0)
  const myEventsTotalExpired = ref(0)

  const loading = ref({
    artists: false,
    cities: false,
    eventsOngoing: false,
    eventsExpired: false,
    related: false,
    venues: false,
  })

  // 防并发：onMounted + onShow 在首次加载时都会触发，用此标记避免重复请求
  const _fetchingIds = ref(false)

  // ─────────────────────── 读 ───────────────────────

  /**
   * 拉所有 type 的 id 集合，给 artist/list 等列表页判断订阅态用。
   * 四路并发（活动含 ongoing + expired，否则已结束/已取消订阅的 id 缺失，
   * 已结束卡片上的书签退订会被误隐藏）；任一类失败不影响其他。
   */
  /**
   * 全局读序号。
   *
   * 每个读方法发出请求前 ++，响应回来后先校验 seq 是否仍是最新。
   * reset() 也必须全部 ++（登出 / 切号），否则**登出前发出、登出后返回**的响应
   * 会把 A 账号的订阅列表写回 store —— 用户切号后直接看到上一个账号的关注清单。
   * fetchMyEvents 早就有自己的 _eventsSeq，这里补的是其余 4 个读方法。
   *
   * ⚠️ 必须每个数据域一个独立计数器，早前共用单个 _readSeq 会导致：
   * 订阅页 loadAllTabs() 用 Promise.all 并发拉取，seq 被连续 +3，
   * 于是除最后一个外全部 `seq !== _readSeq` 而被丢弃 —— myArtists / myCities
   * 永远写不进 store（对应 tab 恒空白），且 loading 也永远不复位。
   * 序号的意义是"同一数据域内后发先到"的防护，跨域并发不应互相作废。
   */
  let _idsSeq = 0
  let _artistsSeq = 0
  let _citiesSeq = 0
  let _relatedSeq = 0
  let _venuesSeq = 0

  /**
   * 归一化 ids_only 响应。
   *
   * 契约是 { ids: string[] }，但这里必须做防御：三路是 allSettled 并发，
   * 任一路的 ids 缺失 / 为 null（后端某版本未识别 ids_only 会退回 {list,total}，
   * 或 Go 的 nil slice 序列化成 null）都会抛 "xxx.ids is not iterable"，
   * 而这个异常发生在 applyIdSetDiff 之前 —— 三个 id 集合一个都写不进去，
   * 全 App 的订阅态反显（星标、已关注按钮）静默停更，只能靠重新登录恢复。
   *
   * 降级为空集合并打印原始响应：功能可用（最坏是星标全灭），
   * 且下一次启动就能从日志里看到后端到底返回了什么形状。
   */
  function readIdSet(res: { ids?: string[] } | undefined): Set<string> {
    if (res && Array.isArray(res.ids)) return new Set(res.ids)
    console.warn('[subscribe] ids_only 响应结构异常，按空集合处理', JSON.stringify(res))
    return new Set<string>()
  }

  async function fetchMySubscribedIds(): Promise<void> {
    if (_fetchingIds.value) return
    _fetchingIds.value = true
    const seq = ++_idsSeq
    try {
      // 三个都是 ids_only：只取 id 数组，不拉任何卡片 VO。
      // 早前活动侧为了拿 id 集合，拉的是 ongoing + expired 各 100 条完整
      // EventCardVO（每条都带偶像/场次/时间等嵌套结构），为了几十个 id 传回
      // 几百 KB JSON —— 这是订阅态反显最大的开销来源，且在 App 端表现为进页卡顿。
      const [a, c, e, v] = await Promise.allSettled([
        subscriptionApi.myArtistIds(),
        subscriptionApi.myCityIds(),
        subscriptionApi.myEventIds(),
        subscriptionApi.myVenueIds(),
      ])
      // 已登出 / 已有更新的请求 → 丢弃本次响应
      if (seq !== _idsSeq) return
      if (a.status === 'fulfilled') applyIdSetDiff(subscribedArtistIds, readIdSet(a.value))
      if (c.status === 'fulfilled') applyIdSetDiff(subscribedCityIds, readIdSet(c.value))
      if (v.status === 'fulfilled') applyIdSetDiff(subscribedVenueIds, readIdSet(v.value))
      if (e.status === 'fulfilled') {
        // 后端 user_subscriptions.target_id 是字符串列（artist/city 用 uuid），
        // 活动 id 存进去也是字符串；而 subscribedEventIds 全 App 按 number 查
        // （isEventSubscribed(ev.id) 传的是 number），所以这里必须转。
        // Number('') === 0，脏数据会静默变成 id 0，用 isSafeInteger 挡掉。
        const ids = new Set<number>()
        for (const raw of readIdSet(e.value)) {
          const n = Number(raw)
          if (Number.isSafeInteger(n) && n > 0) ids.add(n)
        }
        applyIdSetDiff(subscribedEventIds, ids)
      }
    } finally {
      // 无条件解锁：本方法是 _fetchingIds 的唯一持有者，
      // 若也加 seq 判断，一次跨域 bump 就会让这把锁永久卡住 true，
      // 此后全 App 的订阅反显都停止更新，且只有 reset() 能救。
      _fetchingIds.value = false
    }
  }

  async function fetchMyArtists(): Promise<void> {
    const seq = ++_artistsSeq
    loading.value.artists = true
    try {
      const r = await subscriptionApi.myArtists()
      if (seq !== _artistsSeq) return
      myArtists.value = r.list
      applyIdSetDiff(subscribedArtistIds, new Set(r.list.map((x) => x.artist.id)))
    } finally {
      if (seq === _artistsSeq) loading.value.artists = false
    }
  }

  async function fetchMyCities(): Promise<void> {
    const seq = ++_citiesSeq
    loading.value.cities = true
    try {
      const r = await subscriptionApi.myCities()
      if (seq !== _citiesSeq) return
      myCities.value = r.list
      applyIdSetDiff(subscribedCityIds, new Set(r.list.map((x) => x.city.id)))
    } finally {
      if (seq === _citiesSeq) loading.value.cities = false
    }
  }

  /** 拉取已订阅场馆（订阅页「场馆订阅」区）。 */
  async function fetchMyVenues(): Promise<void> {
    const seq = ++_venuesSeq
    loading.value.venues = true
    try {
      const r = await subscriptionApi.myVenues()
      if (seq !== _venuesSeq) return
      myVenues.value = r.list ?? []
      applyIdSetDiff(subscribedVenueIds, new Set(myVenues.value.map((x) => x.place.id)))
    } finally {
      if (seq === _venuesSeq) loading.value.venues = false
    }
  }

  // 每个 status 一份请求序号：并发请求（onMounted + onShow）时只有最后一次能写入，
  // 避免慢响应覆盖新响应。reset() 里同样要递增。
  const _eventsSeq = { ongoing: 0, expired: 0 }

  /**
   * 拉取「我的订阅活动」。
   * - page === 1 → 整体替换（首屏 / onShow 刷新语义，保持原行为）
   * - page > 1   → 追加到已有列表（触底加载语义），并按 event.id 去重
   *
   * ⚠️ 这里必须保留「page>1 追加」语义：页面用 `floor(len/pageSize)+1` 算 nextPage，
   *   若这里无论第几页都整体替换，长度会恒等于一页 ⇒ nextPage 恒为 2 ⇒
   *   第 2 页永远加载不出来。
   */
  async function fetchMyEvents(status: 'ongoing' | 'expired', page = 1, pageSize = 20): Promise<void> {
    const lk = status === 'ongoing' ? 'eventsOngoing' : 'eventsExpired'
    const seq = ++_eventsSeq[status]
    loading.value[lk] = true
    try {
      const r = await subscriptionApi.myEvents(status, page, pageSize)
      // 已有更新的请求发出 → 丢弃本次响应
      if (seq !== _eventsSeq[status]) return

      const target = status === 'ongoing' ? myEventsOngoing : myEventsExpired
      if (page <= 1) {
        target.value = r.list
      } else {
        // 追加；按 event.id 去重，避免翻页边界重复导致 key 重复
        const seen = new Set(target.value.map((x) => x.event.id))
        const merged = [...target.value]
        for (const v of r.list) {
          if (!seen.has(v.event.id)) {
            seen.add(v.event.id)
            merged.push(v)
          }
        }
        target.value = merged
      }
      if (status === 'ongoing') myEventsTotalOngoing.value = r.total ?? target.value.length
      else myEventsTotalExpired.value = r.total ?? target.value.length

      // 顺手同步 id 集合（只追加，不覆盖另一个 status 的）
      const next = new Set(subscribedEventIds.value)
      for (const v of r.list) next.add(v.event.id)
      applyIdSetDiff(subscribedEventIds, next)
    } finally {
      // 只有最新那次请求负责关闭 loading，避免旧请求提前把 loading 置 false
      if (seq === _eventsSeq[status]) loading.value[lk] = false
    }
  }

  async function fetchArtistRelatedEvents(page = 1, pageSize = 20): Promise<void> {
    const seq = ++_relatedSeq
    loading.value.related = true
    try {
      const r = await subscriptionApi.artistRelatedEvents(page, pageSize)
      if (seq !== _relatedSeq) return
      artistRelatedEvents.value = r.list
    } finally {
      if (seq === _relatedSeq) loading.value.related = false
    }
  }

  // ─────────────────────── 判定 ───────────────────────

  const isArtistSubscribed = (id: string): boolean => subscribedArtistIds.value.has(id)
  const isCitySubscribed = (id: string): boolean => subscribedCityIds.value.has(id)
  const isEventSubscribed = (id: number): boolean => subscribedEventIds.value.has(id)
  const isVenueSubscribed = (id: string): boolean => subscribedVenueIds.value.has(id)

  // ─────────────────────── 写 ───────────────────────

  /**
   * 切换偶像订阅状态：
   * - 乐观更新 + 失败回滚
   * - 成功后同时同步 myArtists 列表（如果当前已加载）
   */
  async function toggleArtist(id: string): Promise<boolean> {
    const had = subscribedArtistIds.value.has(id)
    // 乐观更新
    const next = new Set(subscribedArtistIds.value)
    if (had) next.delete(id); else next.add(id)
    applyIdSetDiff(subscribedArtistIds, next)

    try {
      if (had) {
        await subscriptionApi.unsubscribeArtist(id)
        // 同步移除 myArtists 项
        myArtists.value = myArtists.value.filter((x) => x.artist.id !== id)
      } else {
        await subscriptionApi.subscribeArtist(id)
        promptXiaomiSubscribe()
      }
      void syncTicketAlarms()
      trackSubscribe('artist', id, had ? 'unsubscribe' : 'subscribe', true)
      return !had
    } catch (e) {
      // 回滚
      const rollback = new Set(subscribedArtistIds.value)
      if (had) rollback.add(id); else rollback.delete(id)
      applyIdSetDiff(subscribedArtistIds, rollback)
      trackSubscribe('artist', id, had ? 'unsubscribe' : 'subscribe', false)
      throw e
    }
  }

  async function toggleCity(id: string, extra?: Record<string, any>): Promise<boolean> {
    const had = subscribedCityIds.value.has(id)
    const next = new Set(subscribedCityIds.value)
    if (had) next.delete(id); else next.add(id)
    applyIdSetDiff(subscribedCityIds, next)

    try {
      if (had) {
        await subscriptionApi.unsubscribeCity(id)
        myCities.value = myCities.value.filter((x) => x.city.id !== id)
      } else {
        await subscriptionApi.subscribeCity(id, extra)
        promptXiaomiSubscribe()
      }
      trackSubscribe('city', id, had ? 'unsubscribe' : 'subscribe', true)
      return !had
    } catch (e) {
      const rollback = new Set(subscribedCityIds.value)
      if (had) rollback.add(id); else rollback.delete(id)
      applyIdSetDiff(subscribedCityIds, rollback)
      trackSubscribe('city', id, had ? 'unsubscribe' : 'subscribe', false)
      throw e
    }
  }

  async function toggleEvent(id: number): Promise<boolean> {
    const had = subscribedEventIds.value.has(id)
    const next = new Set(subscribedEventIds.value)
    if (had) next.delete(id); else next.add(id)
    applyIdSetDiff(subscribedEventIds, next)

    try {
      if (had) {
        await subscriptionApi.unsubscribeEvent(id)
        myEventsOngoing.value = myEventsOngoing.value.filter((x) => x.event.id !== id)
        myEventsExpired.value = myEventsExpired.value.filter((x) => x.event.id !== id)
      } else {
        await subscriptionApi.subscribeEvent(id)
        promptXiaomiSubscribe()
      }
      void syncTicketAlarms()
      trackSubscribe('event', String(id), had ? 'unsubscribe' : 'subscribe', true)
      return !had
    } catch (e) {
      const rollback = new Set(subscribedEventIds.value)
      if (had) rollback.add(id); else rollback.delete(id)
      applyIdSetDiff(subscribedEventIds, rollback)
      trackSubscribe('event', String(id), had ? 'unsubscribe' : 'subscribe', false)
      throw e
    }
  }

  /**
   * 切换场馆订阅状态（乐观更新 + 失败回滚，与偶像/城市/活动同一套）。
   *
   * 场馆订阅 = 「我盯的这个场馆有新活动时通知我」。
   */
  async function toggleVenue(id: string): Promise<boolean> {
    const had = subscribedVenueIds.value.has(id)
    const next = new Set(subscribedVenueIds.value)
    if (had) next.delete(id); else next.add(id)
    applyIdSetDiff(subscribedVenueIds, next)

    try {
      if (had) {
        await subscriptionApi.unsubscribeVenue(id)
      } else {
        await subscriptionApi.subscribeVenue(id)
        promptXiaomiSubscribe()
      }
      void syncTicketAlarms()
      trackSubscribe('venue', id, had ? 'unsubscribe' : 'subscribe', true)
      return !had
    } catch (e) {
      const rollback = new Set(subscribedVenueIds.value)
      if (had) rollback.add(id); else rollback.delete(id)
      applyIdSetDiff(subscribedVenueIds, rollback)
      trackSubscribe('venue', id, had ? 'unsubscribe' : 'subscribe', false)
      throw e
    }
  }

  /** 城市卡的"类型/标签"筛选偏好；本地+远端同步
   *  乐观更新：先写本地状态让 UI 立即响应，API 失败则回滚。
   *  避免"选全部后立即点已关联活动"时读到旧 extra 的竞态问题。
   */
  async function updateCityExtra(id: string, extra: Record<string, any>): Promise<void> {
    const c = myCities.value.find((x) => x.city.id === id)
    const prevExtra = c ? { ...c.extra } : null

    // 乐观更新本地状态
    if (c) c.extra = { ...c.extra, ...extra }

    try {
      await subscriptionApi.updateCityExtra(id, extra)
    } catch (e) {
      // API 失败回滚
      if (c && prevExtra !== null) c.extra = prevExtra
      throw e
    }
  }

  // ─────────────────────── 重置 ───────────────────────

  function reset(): void {
    // 先让所有在途响应失效，再清 state —— 顺序不能反，
    // 否则登出/切号前发出的请求回来后会重新写回上一个账号的数据。
    // 4 个独立计数器必须全部 ++，漏掉任何一个都会留下串号窗口
    _idsSeq++
    _artistsSeq++
    _citiesSeq++
    _relatedSeq++
    _venuesSeq++
    _eventsSeq.ongoing++
    _eventsSeq.expired++
    _fetchingIds.value = false

    applyIdSetDiff(subscribedArtistIds, new Set())
    applyIdSetDiff(subscribedCityIds, new Set())
    applyIdSetDiff(subscribedEventIds, new Set())
    applyIdSetDiff(subscribedVenueIds, new Set())
    myArtists.value = []
    myCities.value = []
    myVenues.value = []
    myEventsOngoing.value = []
    myEventsExpired.value = []
    myEventsTotalOngoing.value = 0
    myEventsTotalExpired.value = 0
    artistRelatedEvents.value = []
    // loading 不复位会让登出后的页面永远停在骨架屏
    loading.value = {
      artists: false,
      cities: false,
      eventsOngoing: false,
      eventsExpired: false,
      related: false,
      venues: false,
    }
  }

  /** 活动 tab 是否还有下一页（触底加载的终止条件） */
  function hasMoreEvents(status: 'ongoing' | 'expired'): boolean {
    const list = status === 'ongoing' ? myEventsOngoing.value : myEventsExpired.value
    const total = status === 'ongoing' ? myEventsTotalOngoing.value : myEventsTotalExpired.value
    return list.length < total
  }

  return {
    // id 集合
    subscribedArtistIds,
    subscribedCityIds,
    subscribedEventIds,
    subscribedVenueIds,
    // 富列表
    myArtists,
    myCities,
    myVenues,
    myEventsOngoing,
    myEventsExpired,
    myEventsTotalOngoing,
    myEventsTotalExpired,
    artistRelatedEvents,
    loading,
    // 判定
    isArtistSubscribed,
    isCitySubscribed,
    isEventSubscribed,
    isVenueSubscribed,
    // 读
    fetchMySubscribedIds,
    fetchMyArtists,
    fetchMyCities,
    fetchMyVenues,
    fetchMyEvents,
    fetchArtistRelatedEvents,
    hasMoreEvents,
    // 写
    toggleArtist,
    toggleCity,
    toggleEvent,
    toggleVenue,
    updateCityExtra,
    // 重置
    reset,
  }
})
