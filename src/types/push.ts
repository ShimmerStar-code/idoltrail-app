// 推送通道相关类型。
//
// ⚠️ PushVendor 与后端 `user_devices.push_vendor` 必须**逐字对齐**
// （后端 internal/handler/user.go 的 normalizePushVendor 白名单）：
//   xiaomi / huawei / honor / oppo / vivo / apple / other
//
// 为什么需要厂商标识：
//   小米 2026 消息分类新规要求「订阅类消息只下发给已授权的小米设备」，
//   服务端必须先判断设备厂商才能决定：
//     · 该不该下发（小米未授权 → 跳过）
//     · 要不要带小米专属字段（/extra.channel_id、模板 id、模板参数）
//   而平台标识只有 ios/android/harmony，**分不出厂商** ——
//   分不出厂商时只能把 Android 一律当小米，
//   结果华为/荣耀/vivo/OPPO 的安卓用户每一条系统推送都被服务端丢弃。
//
// ⚠️ 'other' 与 '' 的区别：
//   ''（空）= 未知，客户端没有这个能力（旧版 App 不上报）；
//   'other' = 知道不是小米（三星 / 模拟器等）。
//   后端对两者**一视同仁**（按非小米处理），空值只是额外不覆盖已有记录。
//
// ⚠️ 'apple'（2026-12-01 新增）：iOS 显式上报自己，
//   避免 iOS 混在 'other' 里（后台「按品牌」分布看不出 iOS 占比）。

/** 设备厂商标识 */
export type PushVendor =
  | 'xiaomi'
  | 'huawei'
  | 'honor'
  | 'oppo'
  | 'vivo'
  | 'apple'
  | 'other'

/** 后端接受的厂商白名单（与 PushVendor 一致，导出便于校验与测试） */
export const PUSH_VENDORS: readonly PushVendor[] = [
  'xiaomi',
  'huawei',
  'honor',
  'oppo',
  'vivo',
  'apple',
  'other',
]
