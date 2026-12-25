import { setKv, removeKv } from '@/utils/kv'

export interface KeywordItem { q: string; at: number }

/** 只有首次展开历史时需要同步拿到数据。之后以内存为准，按操作顺序异步持久化。 */
export function recentHistory<T extends { at: number }>(
  key: string,
  limit: number,
  decode: (value: Record<string, unknown>) => T | null,
  identity: (item: T) => string,
) {
  let items: T[] | undefined
  let queue = Promise.resolve()
  function read() {
    if (!items) {
      try {
        const value: unknown = uni.getStorageSync(key)
        items = Array.isArray(value) ? value
          .map((row: unknown) => row && typeof row === 'object' ? decode(row as Record<string, unknown>) : null)
          .filter((row): row is T => row !== null)
          .sort((a, b) => b.at - a.at).slice(0, limit) : []
      } catch {
        items = []
      }
    }
    return items.slice()
  }
  function save(next: T[]) {
    items = next
    queue = queue.then(() => next.length ? setKv(key, next) : removeKv(key)).catch(() => {})
  }
  function add(item: T) {
    const id = identity(item)
    save([item, ...read().filter(row => identity(row) !== id)].slice(0, limit))
  }
  return { read, add, clear: () => save([]) }
}

export function keywordHistory(key: string, limit: number) {
  const history = recentHistory<KeywordItem>(
    key, limit,
    row => typeof row.q === 'string' ? { q: row.q, at: Number(row.at) || 0 } : null,
    row => row.q.trim().toLowerCase(),
  )
  // 仅在确认搜索或点击结果时写入，不保存输入法中间态。
  function add(keyword: string) {
    const q = keyword.trim()
    if (q) history.add({ q, at: Date.now() })
  }
  return { ...history, add }
}
