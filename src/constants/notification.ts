import type { NotificationType } from '@/types/notification'

// 消息筛选与通知设置使用相同的显示顺序。
export const NOTIFICATION_TYPES: Array<{ value: NotificationType }> = [
  { value: 'new_event' },
  { value: 'time_change' },
  { value: 'ticket_sale_reminder' },
  { value: 'venue_change' },
  { value: 'artist_change' },
  { value: 'session_change' },
  { value: 'info_change' },
  { value: 'event_cancel' },
  { value: 'event_unpublish' },
  { value: 'event_removed' },
  { value: 'submission_result' },
  { value: 'subscription_result' },
  { value: 'announcement' },
  { value: 'security_alert' },
]
