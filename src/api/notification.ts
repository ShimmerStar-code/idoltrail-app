// 通知模块 API 封装。
// 后端路由：/api/v1/notifications/*，全部需鉴权（request 自动注入 Bearer）。
//
// 说明：App 端**不再**消费微信订阅消息配额，所有通知走系统推送（uni-push 2.0），
// 因此这里没有 wechat_enabled / wechat-subscribe 相关的接口。

import { request } from '@/utils/request'
import type {
  NotificationListEnvelope,
  UnreadCountResponse,
  NotificationSettings,
  NotificationType,
  NotificationTypeSettings,
  TicketSale,
} from '@/types/notification'

export const notificationApi = {
  ticketAlarms: () => request<TicketSale[]>('/notifications/ticket-alarms', { silent: true }),

  /** 分页获取通知列表；type 非空时只返回该类型（消息页的类型筛选） */
  list: (page = 1, page_size = 20, type?: NotificationType | '') =>
    request<NotificationListEnvelope>('/notifications', {
      method: 'GET',
      data: { page, page_size, ...(type ? { type } : {}) },
    }),

  /** 未读通知数（首页 badge 用），同时带按类型的分组未读数 */
  unreadCount: () =>
    request<UnreadCountResponse>('/notifications/unread'),

  /** 标记单条已读 */
  markRead: (id: string) =>
    request<{ ok: boolean }>(`/notifications/${id}/read`, { method: 'PATCH' }),

  /** 全部已读 */
  markAllRead: () =>
    request<{ ok: boolean }>('/notifications/read-all', { method: 'POST' }),

  /** 清空已读通知（物理删除） */
  clearRead: () =>
    request<{ ok: boolean; deleted: number }>('/notifications/read', { method: 'DELETE' }),

  /**
   * 清空全部消息（物理删除，含未读）。
   *
   * 与 clearRead 的区别：clearRead 只删已读，未读一律保留 → 清完之后角标
   * （未读数统计所有未读）纹丝不动，用户以为功能坏了。
   * 「清空消息」的直觉语义就是这条。
   */
  clearAll: () =>
    request<{ ok: boolean; deleted: number }>('/notifications', { method: 'DELETE' }),

  /** 获取通知设置 */
  getSettings: () =>
    request<NotificationSettings>('/notifications/settings'),

  /** 更新系统推送总开关 */
  updatePushEnabled: (push_enabled: boolean) =>
    request<{ ok: boolean }>('/notifications/settings', {
      method: 'PUT',
      data: { push_enabled },
    }),

  /** 更新按通知类型细分的开关 */
  updatePushTypes: (push_types: NotificationTypeSettings) =>
    request<{ ok: boolean }>('/notifications/settings', {
      method: 'PUT',
      data: { push_types },
    }),
}

/** 通知类型 → 中文标签 */
export const notificationTypeLabel: Record<NotificationType, string> = {
  venue_change:  '场地变更',
  time_change:   '时间变更',
  artist_change: '阵容变更',
  event_cancel:  '活动取消',
  event_unpublish: '活动下架',
  event_removed: '活动移除',
  new_event:     '新活动',
  info_change:   '信息变更',
  ticket_sale_reminder: '开票提醒',
  session_change: '场次变更',
  // 历史类型（0120 旧开票提醒方案）：服务端已不再产生，仅供旧消息显示标签
  ticket_reminder: '开票提醒',
  submission_result:   '投稿结果',
  subscription_result: '订阅回执',
  announcement:        '平台公告',
  security_alert:      '账号安全',
}

/** 通知类型 → 颜色（与 messages.vue 色系保持一致） */
export const notificationTypeColor: Record<NotificationType, string> = {
  venue_change:  'rgba(151,217,216,1)',
  time_change:   'rgba(151,217,216,1)',
  artist_change: 'rgba(128,219,121,1)',
  event_cancel:  'rgba(255,156,171,1)',
  event_unpublish: 'rgba(255,156,171,1)',
  event_removed: 'rgba(255,156,171,1)',
  new_event:     'rgba(128,219,121,1)',
  info_change:   'rgba(180,162,255,1)',
  ticket_sale_reminder: 'rgba(255,196,120,1)',
  session_change: 'rgba(151,217,216,1)',
  // 历史类型（0120 旧开票提醒方案）：与现行开票提醒同色
  ticket_reminder: 'rgba(255,196,120,1)',
  submission_result:   'rgba(180,162,255,1)',
  subscription_result: 'rgba(151,217,216,1)',
  announcement:        'rgba(255,196,120,1)',
  security_alert:      'rgba(255,156,171,1)',
}

/**
 * 通知点击的跳转目标（站内消息与推送共用一套口径）。
 *
 * 口径（2026-11-27 产品决策）：**活动变更类通知一律跳活动详情页**。
 *   服务端落库的 related_type 统一为 "event" + 活动 ID，推送 payload.url
 *   也一律是 pages/event/detail?id=xxx ⇒ 站内与推送两条通路落点一致。
 *
 * 下面几个分支留给**订阅回执**（related_type=artist/place/city，
 *   只落站内不外发）—— 按订阅实体跳对应页面。
 *
 * 统一带 source=notification：活动详情页据此区分入口，
 * 站内与推送两条通路的归因口径相同。
 */
export function isEventChangeNotification(type?: string): boolean {
  return type === "time_change" || type === "venue_change" || type === "session_change"
    || type === "artist_change" || type === "info_change"
}

export function notificationTargetUrl(msg: {
  type?: string
  changeId?: string
  relatedType?: string
  relatedId?: string
}): string {
  const id = msg.relatedId
  const type = msg.relatedType || 'event'
  // 投稿审核结果（通过 / 驳回）→ 跳「我的情报」回执页。
  //
  // ⚠️ 必须放在下面的 `if (!id) return ''` **之前**：回执页是列表，
  //    不需要 relatedId 定位单条（服务端带的 submission id 只用于排查）。
  //
  // ⚠️ 不能跳 /pages/profile/index：那是 tabBar 页，调用处的 uni.navigateTo
  //    必然失败（can not navigateTo a tabbar page）且没有 fail 回调 ⇒ 点了没反应。
  //    /pages/profile/submissions 在主包、非 tab 页，navigateTo 正常。
  //
  // 早前这里返回 ''（注释写「App 没有投稿详情页，驳回原因已在消息正文里」）——
  // 那时回执页还不存在，用户收到「已收录」却看不到状态与落地记录。
  if (type === 'submission') {
    return '/pages/profile/submissions?source=notification'
  }
  // 理论上不会为空（落库统一带活动 ID）；真为空时返回空串不跳转：
  // 没有可定位的目标就留在消息中心，消息正文仍可读。
  if (!id) return ''
  switch (type) {
    case 'artist':
      return `/pages/artist/detail?id=${id}&source=notification`
    case 'place':
      return `/pages/place/detail?id=${id}&source=notification`
    case 'city':
      // 城市订阅回执：跳该城市的活动列表
      // ⚠️ 之前没有 city 分支 ⇒ 落到 default「event」，
      //   拿 region uuid 去跳活动详情（必然跳错）。
      return `/pages/subscribe/city-events?id=${id}&source=notification`
    default:
      return `/pages/event/detail?id=${id}&source=notification`
        + (msg.changeId && /^[1-9]\d*$/.test(msg.changeId) ? `&changeId=${msg.changeId}` : "")
        + (isEventChangeNotification(msg.type) ? "&focusChanges=1" : "")
  }
}
