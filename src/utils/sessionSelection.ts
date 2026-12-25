import type { EventSession } from '@/types/event'
import { sessionRank } from '@/utils/sessionStatus'

/** 按有效、待定、过期排序。链接指定的场次即使超出前 30 条也要可选。 */
export function selectVisibleSessions(sessions: readonly EventSession[], selectedID: number | null, today: string) {
  const sorted = [...sessions].sort((a, b) => sessionRank(a, today) - sessionRank(b, today))
  const visible = sorted.slice(0, 30)
  const selected = sorted.find(item => item.id === selectedID)
  if (selected && !visible.includes(selected)) visible[visible.length - 1] = selected
  return visible
}
