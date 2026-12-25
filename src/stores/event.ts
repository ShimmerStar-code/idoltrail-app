import { defineStore } from 'pinia'
import { ref } from 'vue'
import { eventApi } from '@/api/event'
import type { EventDetail } from '@/types/event'
import { useEventFeed } from '@/composables/useEventFeed'
import { GENERIC_AUDIENCE_NOTICE } from '@/constants/eventMeta'

const DEFAULT_AUDIENCE_NOTICE = [
  GENERIC_AUDIENCE_NOTICE,
  '• 交通与天气\n开演前和散场后，场馆周边容易拥堵。建议优先乘坐公共交通，提前查好返程末班车。出发前查看场馆所在地的天气预报，户外演出留意临时调整。',
].join('\n')

const CONCERT_AUDIENCE_NOTICE = DEFAULT_AUDIENCE_NOTICE.replace(
  /^• 演出时长\n[^\n]*/,
  '• 演出时长\n演唱会通常约 2 小时，实际时长以现场安排为准。',
)

const DETAIL_CACHE_TTL = 3 * 60 * 1000
const DETAIL_CACHE_MAX = 50

export const useEventStore = defineStore('event', () => {
  const feed = useEventFeed(200, 30)
  const detail = ref<EventDetail | null>(null)
  const loading = ref(false)
  const _detailCache = new Map<number, { data: EventDetail; ts: number }>()
  const pending = new Map<number, Promise<EventDetail>>()
  let detailSeq = 0
  let owner = 0

  // ── 点赞本地状态（乐观更新 + 服务端修正）──
  // 以 eventId 为 key，缓存当前会话内的点赞状态和计数
  const likedMap = ref<Record<number, boolean>>({})
  const likesCountMap = ref<Record<number, number>>({})
  async function fetchDetail(id: number) {
    // 即使缓存命中或复用已有请求，旧页面的响应也不能写回当前详情。
    const seq = ++detailSeq
    const cached = _detailCache.get(id)
    if (cached && Date.now() - cached.ts < DETAIL_CACHE_TTL) {
      detail.value = cached.data
      _syncLikeState(cached.data)
      loading.value = false
      return
    }
    detail.value = null
    loading.value = true
    const task = pending.get(id) ?? eventApi.detail(id)
    pending.set(id, task)
    try {
      const res = await task
      if (seq !== detailSeq || !res) return
      const data: EventDetail = {
        ...res,
        likes_count: res.likes_count ?? 0,
        is_liked: res.is_liked ?? false,
        subscribe_count: res.subscribe_count ?? 0,
        // 恒给空数组而不是留 undefined：详情页直接遍历它，
        // 旧缓存对象（3 分钟 TTL 内）可能压根没这个键
        contributors: res.contributors ?? [],
        // 未配置专属须知的活动使用默认观演须知。
        notice: res.notice ?? (res.type?.toUpperCase() === 'CONCERT'
          ? CONCERT_AUDIENCE_NOTICE
          : DEFAULT_AUDIENCE_NOTICE),
      }
      detail.value = data
      _detailCache.delete(id)
      _detailCache.set(id, { data, ts: Date.now() })
      if (_detailCache.size > DETAIL_CACHE_MAX) {
        const first = _detailCache.keys().next()
        if (!first.done) _detailCache.delete(first.value)
      }
      _syncLikeState(data)
    } catch (err) {
      if (seq === detailSeq) console.warn('[eventStore.fetchDetail]', id, err)
    } finally {
      if (pending.get(id) === task) pending.delete(id)
      if (seq === detailSeq) loading.value = false
    }
  }

  /** 从 EventDetail 初始化本地点赞状态 */
  function _syncLikeState(data: EventDetail) {
    likedMap.value[data.id] = data.is_liked ?? false
    likesCountMap.value[data.id] = data.likes_count ?? 0
  }

  // in-flight 锁：正在请求中的 eventId 集合，防止用户快速重复点击发出并发请求
  const _likingInFlight = new Set<number>()

  /**
   * 切换活动点赞状态（需已登录）。
   * - 乐观更新：立即反映到 UI，请求完成后用服务端真值修正
   * - in-flight 锁：同一活动请求未完成时忽略后续点击
   * 调用方需自行处理 requireLogin 鉴权，本函数不做登录拦截。
   */
  async function toggleLike(eventId: number) {
    // 防抖：上一次请求还未返回时直接忽略
    if (_likingInFlight.has(eventId)) return

    const version = owner
    _likingInFlight.add(eventId)

    const prevLiked = likedMap.value[eventId] ?? false
    const prevCount = likesCountMap.value[eventId] ?? 0

    // 乐观更新
    likedMap.value[eventId] = !prevLiked
    likesCountMap.value[eventId] = prevLiked ? Math.max(0, prevCount - 1) : prevCount + 1

    try {
      const res = await eventApi.toggleLike(eventId)
      if (version !== owner) return
      // 服务端修正（防止乐观更新与真实计数的偏差）
      likedMap.value[eventId] = res.liked
      likesCountMap.value[eventId] = res.likes_count
      // 同步写回缓存，下次缓存命中时 is_liked / likes_count 保持最新
      const cached = _detailCache.get(eventId)
      if (cached) {
        cached.data.is_liked = res.liked
        cached.data.likes_count = res.likes_count
      }
    } catch (e) {
      if (version !== owner) return
      // 网络失败：回滚本地状态
      likedMap.value[eventId] = prevLiked
      likesCountMap.value[eventId] = prevCount
      throw e
    } finally {
      if (version === owner) _likingInFlight.delete(eventId)
    }
  }

  /**
   * 订阅 / 退订成功后本地修正订阅数（后端不会实时回填）。
   *
   * 同时作用于「当前详情」与「详情缓存」：
   * fetchDetail 里 `detail.value = data` 与 `_detailCache.set(id, { data, ts })`
   * 存的是同一个对象引用，ref 的 reactive 代理写操作直接落到原始对象上，
   * 所以改 detail.value 就等于同步修正了缓存基线 —— 3 分钟内再次进入本页
   * 命中缓存时，订阅数仍是最新值，不会退回订阅前的旧数。
   */
  function adjustSubscribeCount(eventId: number, delta: number) {
    const cur = detail.value
    if (cur && cur.id === eventId) {
      cur.subscribe_count = Math.max(0, (cur.subscribe_count ?? 0) + delta)
      return
    }
    const cached = _detailCache.get(eventId)
    if (cached) {
      cached.data.subscribe_count = Math.max(0, (cached.data.subscribe_count ?? 0) + delta)
    }
  }

  function invalidateUserScopedCache() {
    owner++
    detailSeq++
    _detailCache.clear()
    pending.clear()
    _likingInFlight.clear()
    likedMap.value = {}
    likesCountMap.value = {}
    detail.value = null
    loading.value = false
    feed.invalidate()
  }

  return {
    ...feed, listLoading: feed.loading, detail, loading, likedMap, likesCountMap,
    fetchDetail, toggleLike, adjustSubscribeCount, invalidateUserScopedCache,
  }
})
