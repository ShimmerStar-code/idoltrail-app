import { keywordHistory, recentHistory, type KeywordItem } from '@/utils/recentHistory'

export type ArtistSearchHistoryItem = KeywordItem
const history = keywordHistory('fans:search:artist:history', 20)
export const getArtistSearchHistory = history.read
export const addArtistSearchHistory = history.add
export const clearArtistSearchHistory = history.clear

export interface RecentArtistPick {
  id: string;
  name: string;
  /** 副标题（国别 · 类型），展示用 */
  subtitle?: string;
  at: number;
}

const picks = recentHistory<RecentArtistPick>(
  'fans:pick:artist:recent', 20,
  row => typeof row.id === 'string' ? {
    id: row.id, name: typeof row.name === 'string' ? row.name : '',
    subtitle: typeof row.subtitle === 'string' ? row.subtitle : '', at: Number(row.at) || 0,
  } : null,
  row => row.id,
)
export const getRecentArtistPicks = picks.read
export function addRecentArtistPick(pick: { id: string; name: string; subtitle?: string }) {
  if (!pick.id || !pick.name) return
  picks.add({ id: pick.id, name: pick.name, subtitle: pick.subtitle || '', at: Date.now() })
}
