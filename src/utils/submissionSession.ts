import type { DraftSession, SubmissionSession } from '@/types/submission'
import { endTimeFromDuration } from '@/utils/sessionTime'

// 预览与提交共用场馆当地时间。保留字符串，不经设备时区转换。
export function saleMinutes(session: Pick<DraftSession, 'sale_slots'>): string[] {
  return (session.sale_slots || []).map(slot => slot.date + ' ' + slot.time).sort()
}

export function saleIssue(session: Pick<DraftSession, 'sale_slots'>) {
  const values = saleMinutes(session)
  if (values.some(value => !/^\d{4}-\d{2}-\d{2} ([01]\d|2[0-3]):[0-5]\d$/.test(value))) return 'saleIncomplete'
  if (new Set(values).size !== values.length) return 'saleDuplicate'
  return ''
}

export function toPayloadSession(s: DraftSession): SubmissionSession {
  return {
    session_name: s.session_name?.trim() || (s.city_label || s.city || '').trim(),
    sale_times: saleMinutes(s),
    address: s.address.trim() || undefined,
    city: s.city,
    country: s.country || '',
    status: s.status || 'TBD',
    venue_index: s.venue_index,
    times: s.times.filter(tm => !!tm.date).map(tm => ({
      event_date: tm.date,
      door_time: tm.door_time || undefined,
      start_time: tm.start_time || undefined,
      end_time: tm.end_override || endTimeFromDuration(tm.start_time, tm.duration) || undefined,
    })),
  }
}
