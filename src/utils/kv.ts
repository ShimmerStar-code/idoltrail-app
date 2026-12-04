// 通用异步 KV 存储（草稿、临时状态等）。
//
// ⚠️ **App 端红线**：uni.getStorageSync / uni.setStorageSync 在 App 端落到
//    plus.storage —— 同步桥接会占住 JS 线程，JS 线程被占住期间收到原生回调
//    （网络响应、push、存储回执…）派发就会炸：
//
//      [JS Framework] Failed to execute the callback function:
//      TypeError: Cannot read property 'meta' of undefined
//
//    实测（Redmi K40）：两个 /events 请求并发时，第二个请求在组 header 时做
//    getStorageSync 读 token，恰好撞上第一个请求的响应回调派发 ⇒ 冷启动后首页
//    直接报 JS Framework 错（同 utils/storage.ts 头注释的记录）。
//
// ⇒ 本模块一律用**异步** uni.getStorage / uni.setStorage / uni.removeStorage。
//
// key 统一加 fans: 前缀，方便 grep 清理。

const PREFIX = 'fans:'

function fullKey(key: string) {
  return key.startsWith(PREFIX) ? key : PREFIX + key
}

/** 读一个值；不存在或读失败都返回 null（不抛） */
export function getKv<T>(key: string): Promise<T | null> {
  return new Promise((resolve) => {
    uni.getStorage({
      key: fullKey(key),
      success: (res) => {
        const data = (res as { data?: unknown })?.data
        resolve((data === undefined || data === null ? null : data) as T | null)
      },
      fail: () => resolve(null),
    })
  })
}

/** 写一个值；失败静默（草稿丢失不该打断用户） */
export function setKv(key: string, value: unknown): Promise<void> {
  return new Promise((resolve) => {
    uni.setStorage({
      key: fullKey(key),
      data: value,
      success: () => resolve(),
      fail: () => resolve(),
    })
  })
}

/** 删一个值；失败静默 */
export function removeKv(key: string): Promise<void> {
  return new Promise((resolve) => {
    uni.removeStorage({
      key: fullKey(key),
      success: () => resolve(),
      fail: () => resolve(),
    })
  })
}
