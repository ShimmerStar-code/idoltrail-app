import { ref, shallowRef } from 'vue'
import { eventApi, type EventListParams } from '@/api/event'
import type { Event } from '@/types/event'
import type { PageResult } from '@/types'

type Page = PageResult<Event>
const ttl = 5 * 60 * 1000
const empty = (): Page => ({ list: [], total: 0, page: 1, page_size: 20 })

/** 首页和列表各自创建实例。只复用网络结果，每次选择都重新决定谁可以写入。 */
export function useEventFeed(limit: number, cacheLimit: number, cachePages = false) {
  const list = shallowRef<Page>(empty())
  const loading = ref(false)
  const loadingMore = ref(false)
  const hasMore = ref(false)
  const error = ref('')
  const cache = new Map<string, { page: Page; time: number }>()
  const pending = new Map<string, Promise<Page>>()
  let version = 0
  let key = ''

  function remember(id: string, page: Page, time = Date.now()) {
    cache.delete(id)
    cache.set(id, { page, time })
    if (cache.size > cacheLimit) {
      const first = cache.keys().next()
      if (!first.done) cache.delete(first.value)
    }
  }

  async function fetchList(params: EventListParams = {}, force = false) {
    const seq = ++version
    const id = JSON.stringify(params)
    key = id
    loadingMore.value = false
    error.value = ''
    const hit = cache.get(id)
    if (!force && hit && Date.now() - hit.time < ttl) {
      list.value = hit.page
      hasMore.value = hit.page.list.length < Math.min(hit.page.total, limit)
      loading.value = false
      return
    }

    if (force) cache.delete(id)
    loading.value = true
    hasMore.value = false
    try {
      const task = pending.get(id) ?? eventApi.list(params)
      pending.set(id, task)
      let page: Page
      try {
        page = await task
      } finally {
        if (pending.get(id) === task) pending.delete(id)
      }
      if (seq !== version) return
      if (!Array.isArray(page?.list)) throw new Error('活动数据格式异常')
      list.value = page
      hasMore.value = page.list.length < Math.min(page.total, limit)
      remember(id, page)
    } catch {
      if (seq !== version) return
      list.value = empty()
      error.value = '加载失败，请检查网络后重试'
    } finally {
      if (seq === version) loading.value = false
    }
  }

  async function loadMore(params: EventListParams = {}) {
    if (loading.value || loadingMore.value || !hasMore.value || JSON.stringify(params) !== key) return
    const seq = version
    loadingMore.value = true
    try {
      const page = await eventApi.list({ ...params, page: (list.value.page || 1) + 1 })
      if (seq !== version || !Array.isArray(page?.list)) return
      const merged = [...list.value.list]
      const seen = new Set(merged.map(item => item.id))
      for (const item of page.list) {
        if (!seen.has(item.id)) {
          seen.add(item.id)
          merged.push(item)
        }
      }
      list.value = { ...page, list: merged.slice(0, limit) }
      if (cachePages) remember(key, list.value, cache.get(key)?.time)
      hasMore.value = page.list.length > 0 && merged.length < Math.min(page.total, limit)
    } catch (err) {
      if (seq === version) console.warn('[eventFeed] 翻页失败', err)
    } finally {
      if (seq === version) loadingMore.value = false
    }
  }

  function invalidate() {
    version++
    cache.clear()
    pending.clear()
    list.value = empty()
    hasMore.value = loading.value = loadingMore.value = false
    error.value = ''
  }

  return {
    list, loading, loadingMore, hasMore, error, fetchList, loadMore, invalidate,
    invalidateListCache: () => cache.clear(),
  }
}
