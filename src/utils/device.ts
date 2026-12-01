// 设备标识与系统信息。
//
// App 端没有小程序那样的 openid，登录/推送/风控都依赖一个**稳定的设备 ID**：
//   - 首次启动生成 UUID 落 storage，之后不再变
//   - 清缓存 / 换机后会重新生成，属于预期行为（后端按 device_id 建 user_devices 记录）

import type { DeviceType } from '@/types/auth'
import type { PushVendor } from '@/types/push'

const KEY_DEVICE_ID = 'fans:device:id'

function randomUUID(): string {
  // #ifdef APP-PLUS
  // plus 提供了设备级 UUID，比 JS 随机数更稳定（重装应用后不变）
  try {
    const id = plus.device.uuid as string
    if (id) return id
  } catch {
    /* fallthrough */
  }
  // #endif

  // 标准兜底：RFC4122 v4。crypto.randomUUID 在旧 WebView 上不一定有
  const c: any = globalThis.crypto
  if (c?.randomUUID) return c.randomUUID()
  return 'xxxxxxxx-xxxx-4xxx-yxxx-xxxxxxxxxxxx'.replace(/[xy]/g, (ch) => {
    const r = (Math.random() * 16) | 0
    const v = ch === 'x' ? r : (r & 0x3) | 0x8
    return v.toString(16)
  })
}

/** 读取（必要时生成）本机稳定设备 ID */
export function getDeviceId(): string {
  let id = uni.getStorageSync(KEY_DEVICE_ID) as string
  if (!id) {
    id = randomUUID()
    uni.setStorageSync(KEY_DEVICE_ID, id)
  }
  return id
}

/** 当前系统信息，失败时返回空对象而不是抛错 */
export function safeGetSystemInfo(): {
  model?: string
  system?: string
  osVersion?: string
  osName?: string
  platform?: string
  brand?: string
  version?: string
} {
  try {
    return uni.getSystemInfoSync() as any
  } catch (e) {
    console.warn('[device] getSystemInfoSync failed', e)
    return {}
  }
}

/** 归一化为后端 device_type 枚举：ios / android / other */
export function getDeviceType(): DeviceType | 'other' {
  const sys = safeGetSystemInfo()
  const os = `${sys.osName || ''} ${sys.platform || ''}`.toLowerCase()
  if (os.includes('ios') || os.includes('iphone') || os.includes('ipad')) return 'ios'
  if (os.includes('android') || os.includes('harmony')) return 'android'
  return 'other'
}

/** 推送通道对应的平台标识：ios / android / harmony */
export function getPushPlatform(): 'ios' | 'android' | 'harmony' {
  const sys = safeGetSystemInfo()
  const os = `${sys.osName || ''} ${sys.platform || ''}`.toLowerCase()
  if (os.includes('ios')) return 'ios'
  if (os.includes('harmony')) return 'harmony'
  return 'android'
}

/**
 * 读取设备厂商原始字符串（各 ROM 的取值差异很大，原样返回交给归一化）。
 *
 * 优先级：
 *   1. plus.device.vendor —— App 端最准（小米机返回 Xiaomi / 华为返回 HUAWEI）
 *   2. plus.device.brand —— 部分 ROM 的 brand 才是品牌名
 *   3. 系统信息的 brand / deviceBrand —— 无 plus 运行时（鸿蒙 / H5）兜底
 */
function readDeviceVendor(): string {
  // #ifdef APP-PLUS
  try {
    const dev = plus.device as any
    const vendor = String(dev.vendor || '').trim()
    if (vendor) return vendor
    const brand = String(dev.brand || '').trim()
    if (brand) return brand
  } catch {
    // 鸿蒙运行时没有 plus：ReferenceError 会落到这里，走下面的兜底
  }
  // #endif
  const sys = safeGetSystemInfo() as any
  return String(sys.brand || sys.deviceBrand || '').trim()
}

/**
 * 归一化厂商字符串。
 *
 * ⚠️ 判定依据必须与**实际走哪家厂商通道**一致：
 *   · 小米系：Xiaomi / Redmi / POCO → 小米通道
 *   · 华为系：HUAWEI → 华为通道；HONOR（荣耀）现在是**独立厂商**，走荣耀通道
 *   · OPPO 系：OPPO / realme / OnePlus → 走 OPPO 通道
 *   · vivo 系：vivo / iQOO → vivo 通道
 *   · 其余（iOS / 魅族 / 三星 / 未识别）→ other（= 非小米）
 *
 * ⚠️ 顺序要紧：HONOR 里含 "ONOR" 不含 "HUAWEI"，但 realme/OnePlus 要先于
 *   其它规则判断 —— 写反了会把小米以外的机器判成小米（P0 误伤会复发）。
 */
function normalizePushVendor(raw: string): PushVendor {
  const v = raw.toLowerCase()
  if (v.includes('xiaomi') || v.includes('miui') || v.includes('redmi') || v.includes('poco')) {
    return 'xiaomi'
  }
  if (v.includes('honor')) return 'honor'
  if (v.includes('huawei')) return 'huawei'
  if (v.includes('oppo') || v.includes('realme') || v.includes('oneplus')) return 'oppo'
  if (v.includes('vivo') || v.includes('iqoo')) return 'vivo'
  if (v.includes('apple') || v.includes('iphone')) return 'apple'
  return 'other'
}

/**
 * 设备厂商标识（推送用，与后端 push_vendor 对齐）。
 *
 * 为什么必须上报：
 *   小米订阅类消息只允许下发给**已授权的小米设备**，服务端要先判断厂商；
 *   而平台标识只有 ios/android/harmony，分不出厂商。
 *   ⇒ 不上报时服务端只能把 Android 一律当小米，
 *   华为/荣耀/vivo/OPPO 的安卓用户会**每一条**系统推送都被丢弃
 *   （站内通知照常落库 ⇒ 表现为「消息中心有、通知栏永远空」）。
 *
 * ⚠️ 取不到厂商时返回 'other'（= 非小米），不是空串：
 *   'other' 表示「知道不是小米」；空串在协议里表示「不知道/旧版 App」。
 *   两者后端处理一致，但 'other' 语义更准确。
 */
export function getPushVendor(): PushVendor {
  const raw = readDeviceVendor()
  if (!raw) return 'other'
  return normalizePushVendor(raw)
}

/**
 * App 版本号（取自 manifest versionName）。
 *
 * ⚠️ 三个平台的取值路径不同（2026-11-20 统一）：
 *   · 安卓 / iOS：`plus.runtime.version` 最准。
 *   · 鸿蒙：**没有 plus 运行时**，且鸿蒙 `uni.getSystemInfoSync()` 的
 *     `version` 字段取不到（运行时内部只暴露 platform/pixelRatio/windowWidth），
 *     ⇒ 版本号会恒为空，「关于我们」页显示不出版本。
 *     正确路径是 `uni.getAppBaseInfo().version`（鸿蒙侧 ArkTS 已返回该字段，
 *     同结构里还有 appVersion / appVersionCode）。
 *   · 兜底：`uni.getSystemInfoSync().appVersion`。
 */
export function getAppVersion(): string {
  // #ifdef APP-PLUS
  try {
    const v = plus.runtime.version
    if (v) return v as string
  } catch {
    /* 落到下面的兜底 */
  }
  // #endif

  // 鸿蒙 / 通用兜底：getAppBaseInfo 在三个平台都可用，version 即 App 版本号
  try {
    const base = uni.getAppBaseInfo?.() as any
    if (base?.version) return String(base.version)
    if (base?.appVersion) return String(base.appVersion)
  } catch {
    /* 落到下面的兜底 */
  }
  try {
    const sys = uni.getSystemInfoSync?.() as any
    if (sys?.appVersion) return String(sys.appVersion)
  } catch {
    /* ignore */
  }
  return ''
}

/**
 * 机型，如 "iPhone 15" / "Pixel 8"
 *
 * ⚠️ 鸿蒙上 `getSystemInfoSync().model` 取不到（鸿蒙运行时的系统信息里
 *   只暴露 platform / pixelRatio / windowWidth 等少数字段）⇒ 原样返回空串，
 *   服务端「同设备指纹去重」就少了一个维度。
 *   这里用「品牌 + 系统版本」兜底，保证指纹不是空串，
 *   同型号同系统的两台机器仍会撞指纹 —— 那由服务端的活跃窗口兜底。
 */
export function getDeviceModel(): string {
  const sys = safeGetSystemInfo()
  const model = (sys.model as string) || ''
  if (model) return model
  const brand = (sys.brand as string) || ''
  const os = getOsVersion()
  if (brand && os) return `${brand}/${os}`
  return brand || ''
}

/**
 * 系统版本，如 "17.0" / "Android 13"
 *
 * ⚠️ 鸿蒙上 `getSystemInfoSync().system` 同样取不到 ⇒ 改用 `osVersion` 兜底
 *   （鸿蒙上形如 "OpenHarmony-7.0.0.105"），保证指纹里至少有一个可区分维度。
 */
export function getOsVersion(): string {
  const sys = safeGetSystemInfo()
  return (sys.system as string) || (sys.osVersion as string) || ''
}
