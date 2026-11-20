// 推送 token 上报 / 解绑。
//
// 后端契约：
//   POST   /api/v1/user/devices/push-token
//          { device_id, push_token, push_platform, push_vendor, push_provider,
//            device_type, device_model, os_version, app_version }
//   DELETE /api/v1/user/devices/push-token?device_id=xxx
//
// ⚠️ push_vendor 必须上报：
//   小米订阅类消息只允许下发给已授权的**小米**设备，服务端要先判断厂商；
//   只报 platform（ios/android/harmony）分不出厂商 ⇒ 服务端只能把 Android
//   一律当小米 ⇒ 华为/荣耀/vivo/OPPO 的安卓用户每一条系统推送都被丢弃。
//
// ⚠️ 设备指纹字段（device_type/device_model/os_version/app_version）也必须上报：
//   鸿蒙上 device_id 每次冷启动都可能变（旧 cid 堆积、每次下发都带一串废 cid），
//   服务端靠这组指纹识别「同一台设备的旧 cid」并及时作废。

import { request } from '@/utils/request'
import {
  getAppVersion,
  getDeviceId,
  getDeviceModel,
  getDeviceType,
  getOsVersion,
  getPushPlatform,
  getPushVendor,
} from '@/utils/device'

export const pushApi = {
  /**
   * 上报（覆盖式 upsert）本机的 uni-push cid。
   *
   * ⚠️ 设备指纹字段（device_type/device_model/os_version/app_version）**必须一起报**：
   *   服务端靠它们识别「同一台设备的旧 cid」并及时作废
   *   （鸿蒙上 device_id 每次冷启动都可能变 ⇒ 旧 cid 会一直留在库里被反复下发）。
   *   缺失时服务端只能按 device_id 判重 ⇒ 旧 cid 清理不掉。
   */
  reportPushToken(
    pushToken: string,
    deviceId = getDeviceId(),
    platform = getPushPlatform(),
    vendor = getPushVendor(),
  ): Promise<{ ok: boolean }> {
    return request<{ ok: boolean }>('/user/devices/push-token', {
      method: 'POST',
      data: {
        device_id: deviceId,
        push_token: pushToken,
        push_platform: platform,
        push_vendor: vendor,
        push_provider: 'unipush',
        // ── 设备指纹：服务端用于「同设备只保留最新 cid」──
        device_type: getDeviceType(),
        device_model: getDeviceModel(),
        os_version: getOsVersion(),
        app_version: getAppVersion(),
      },
    })
  },

  /** 解绑（登出 / 切换账号时调用，避免把 A 账号的通知推给 B 用户） */
  unbindPushToken(deviceId = getDeviceId()): Promise<{ ok: boolean }> {
    return request<{ ok: boolean }>('/user/devices/push-token', {
      method: 'DELETE',
      data: { device_id: deviceId },
    })
  },

  /**
   * 上报本机的小米订阅授权状态。
   *
   * 后端契约：
   *   POST /api/v1/user/devices/xiaomi-subscribe  { device_id, subscribed }
   *
   * 为什么必须上报：
   *   小米的订阅类消息（本 App 为「资讯订阅」）只允许下发给**已订阅**的用户，
   *   而订阅开关在系统里（MIUI channel 开关），服务端无从得知。
   *   没有这一步 ⇒ 服务端会对未订阅设备下发订阅类消息，
   *   小米侧直接拒收，表现为「日志全绿但设备收不到」，极难排查。
   *
   * ⚠️ 失败不阻塞主流程：订阅本身已经在系统里生效了，
   *   只是服务端暂时不知道（下次 App 启动会再上报一次）。
   */
  reportXiaomiSubscribe(
    subscribed: boolean,
    deviceId = getDeviceId(),
  ): Promise<{ ok: boolean }> {
    return request<{ ok: boolean }>('/user/devices/xiaomi-subscribe', {
      method: 'POST',
      data: {
        device_id: deviceId,
        subscribed,
      },
    })
  },
}
