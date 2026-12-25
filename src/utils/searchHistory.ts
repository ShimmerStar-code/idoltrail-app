import { keywordHistory, type KeywordItem } from '@/utils/recentHistory'

export type SearchHistoryItem = KeywordItem
const history = keywordHistory('fans:search:history', 10)
export const getSearchHistory = history.read
export const addSearchHistory = history.add
export const clearSearchHistory = history.clear
