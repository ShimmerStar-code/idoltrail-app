// 通知模块类型定义
export interface Notification {
  id: string
  type: NotificationType
  title: string
  content: string
  relatedType: string
  relatedId: string
  changeId?: string
  isRead: boolean
  createdAt: string
  /**
   * 外发通道（服务端 notifications.channel）：
   * none=未外发（纯站内）｜wechat=微信订阅消息｜unipush=App 系统推送。
   * ⚠️ 后端一直是返回的，但前端一直没声明 → 字段被静默丢弃。
   */
  channel?: NotificationChannel
  /** 外发投递状态：sent=成功｜failed=失败｜skipped=未投递（开关关闭/额度用尽） */
  pushStatus?: NotificationPushStatus
  /** 投递成功时间（ISO），仅 pushStatus=sent 时有值 */
  deliveredAt?: string
  /**
   * 送达结论（服务端 notifications.push_delivery_status）：
   * delivered=已送达｜ignored=按规则跳过（无 cid / 开关关闭）｜failed=失败｜unknown=未知。
   * ⚠️ 后端一直在返回，前端一直没声明 → 字段被静默丢弃。
   */
  pushDeliveryStatus?: NotificationPushDeliveryStatus
}

/** 通知外发通道 */
export type NotificationChannel = 'none' | 'wechat' | 'unipush'

/** 外发投递状态 */
export type NotificationPushStatus = 'sent' | 'failed' | 'skipped'

/** 送达结论 */
export type NotificationPushDeliveryStatus = 'delivered' | 'ignored' | 'failed' | 'unknown'

export interface TicketSale {
  id: string
  event_id: number
  session_id: number
  title: string
  session_name: string
  place_name: string
  city: string
  local_minute: string
  sale_at: number // Unix 秒，与设备时区无关
}

export type NotificationType =
  | 'venue_change'   // 场地变更
  | 'ticket_sale_reminder' // 开票提醒
  | 'time_change'    // 时间变更
  | 'artist_change'  // 阵容变更
  | 'event_cancel'   // 活动取消（活动仍可见，详情页标记「已取消」）
  | 'event_unpublish' // 活动下架（回到草稿，用户不可见，通知跳首页）
  | 'event_removed'  // 活动移除（记录已删除，用户不可见，通知跳首页）
  | 'new_event'      // 新活动
  | 'info_change'    // 活动信息变更
  | 'session_change' // 场次变更（新增/取消场次或演出时间点）
  // ── 历史类型（只读兼容）─────────────────────────────────────────
  // ⚠️ 'ticket_reminder' 是服务端 0120 旧开票提醒方案（单开票时刻 + 60/30 分钟）
  //    留下的历史通知类型。新方案用 'ticket_sale_reminder'（多轮 + 24h/1h），
  //    服务端已删除旧类型登记，**不会再产生**该类型的通知。
  //    这里保留仅为让库里已存在的旧消息在消息中心显示正常标签（而不是空白）。
  | 'ticket_reminder'
  // ── 用户自身行为产生的消息（2026-11 新增）────────────────────
  | 'submission_result'   // 投稿审核结果
  | 'subscription_result' // 订阅 / 退订回执（**仅站内**，不外发）
  | 'announcement'        // 平台公告 / 广播
  | 'security_alert'      // 账号安全提醒

export interface NotificationListEnvelope {
  total: number
  page: number
  page_size: number
  list: Notification[]
}

export interface UnreadCountResponse {
  count: number
  /**
   * 按消息类型分组的未读数（后端 P1-10 新增）。
   * 没有未读的类型不出现在 map 里；缺失时按空对象处理。
   */
  byType?: Partial<Record<NotificationType, number>>
}

/** 按通知类型细分的开关集合（值为该类型是否接收系统推送） */
export type NotificationTypeSettings = Record<NotificationType, boolean>

export interface NotificationSettings {
  /** App 系统推送总开关 */
  pushEnabled: boolean
  /** 按类型细分开关 */
  pushTypes: NotificationTypeSettings
}

/** 服务端 `push_types` 字段缺失时的兜底值：默认全部开启 */
export const DEFAULT_NOTIFICATION_TYPES: NotificationTypeSettings = {
  venue_change: true,
  ticket_sale_reminder: true,
  time_change: true,
  artist_change: true,
  event_cancel: true,
  event_unpublish: true,
  event_removed: true,
  new_event: true,
  info_change: true,
  session_change: true,
  submission_result: true,
  // 仅站内类型：保留键位以满足 Record 全量，但服务端不会拿它做外发过滤。
  subscription_result: true,
  announcement: true,
  security_alert: true,
  // 历史类型：仅占位满足 Record 全量，**不在通知设置页展示、也不会上行**
  //（提交开关时按 pages/profile/notifications.vue 的 TYPE_LIST 白名单构造）。
  ticket_reminder: true,
}
