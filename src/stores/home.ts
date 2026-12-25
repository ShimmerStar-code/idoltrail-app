import { defineStore } from 'pinia'
import { useEventFeed } from '@/composables/useEventFeed'
import type { EventListParams } from '@/api/event'

export const useHomeStore = defineStore('home', () => {
  const { list: feed, loading, loadingMore, hasMore, error, fetchList, loadMore, invalidate } =
    useEventFeed(60, 20, true)
  const refreshFeed = (params: EventListParams = {}) => fetchList(params, true)
  return { feed, loading, loadingMore, hasMore, error, fetchFeed: fetchList, loadMore, refreshFeed, invalidate }
})
