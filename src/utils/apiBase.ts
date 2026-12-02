// 后端地址的**运行期**解析：构建期地址（env.ts）+ 调试覆盖。
//
// 为什么单独抽这个模块：
//   env.ts 的 API_BASE_URL 是**构建期常量**（import.meta.env.VITE_API_BASE_URL），
//   request.ts 早期直接 `const BASE_URL = API_BASE_URL` 一次性捕获 —— 运行期改不动。
//   调试页要能在真机上把接口地址切到测试服务器，就必须改成「每次请求时读一次」。
//
// ⚠️ 红线一：覆盖**只在调试构建里生效**。
//   调试包与发布包是同一个 appid ⇒ 覆盖值会留在同一份 storage 里；
//   用户从调试包升级到发布包时，storage 不会自动清空。
//   所以发布构建（DEBUG_BUILD=false）必须完全无视这个覆盖，
//   否则「装过调试包的用户」升级后会被静默指到测试服务器 ——
//   表现为「数据都是测试数据」且极难联想到本地残留。
//
// ⚠️ 红线二：**请求路径里不许做同步原生调用**（2026-12-02 修掉的崩溃）。
//   uni.getStorageSync 在 App 端落到 `plus.storage.getItem` —— 一个**同步**原生调用，
//   它会**阻塞 JS 线程**；而 App 运行时（uni-jsframework.js）的回调派发
//   （__WEEX_CALL_JAVASCRIPT__）在 JS 线程被阻塞期间收到原生回调就会炸：
//
//     [JS Framework] Failed to execute the callback function:
//     TypeError: Cannot read property 'meta' of undefined
//
//   实测（Redmi K40 / HBuilder 调试基座 / Android 14）：
//     · 在 App.vue 的 onLaunch 里调一次 uni.getStorageSync ⇒ 冷启动必崩；
//     · 同一个读取改成异步的 uni.getStorage ⇒ 崩溃消失。
//   ⇒ 覆盖值一律**异步**读取（uni.getStorage），并让请求层在首个请求前等它读完。
//   ⚠️ 后续：请求链路里的 token getStorageSync 也被证实会触发同一崩溃
//      （2026-12-02 真机日志：两个 /events 并发时，组 header 的同步读撞上
//      响应回调派发）。已由 utils/storage.ts 的内存镜像统一修掉。

import { API_BASE_URL, DEBUG_BUILD } from '@/utils/env'

/** 调试覆盖的 storage key（与 token 等业务数据分开，便于单独清理） */
const KEY_API_BASE_OVERRIDE = 'fans:debug:api_base_url'

/** 去掉首尾空白与结尾多余的 `/` */
function normalizeBaseUrl(url: unknown): string {
  return String(url ?? '').trim().replace(/\/+$/, '')
}

/**
 * 内存里的覆盖值（空串 = 未覆盖，用构建期地址）。
 *
 * 只在两处被写：启动时 loadApiBaseOverride() 从 storage 读一次，
 * 调试页 setApiBaseUrl() / clearApiBaseUrl() 改它。请求路径**只读**这里。
 */
let overrideCache = ''

/** 读取中的 Promise（同一个 Promise 被复用，避免重复发起读取） */
let loadPromise: Promise<void> | null = null

/**
 * 启动时**异步**读取调试覆盖值，灌进内存缓存。
 *
 * 由 App.vue 的 onLaunch 调用（不 await）。请求层在首个请求前会
 * `await ensureApiBaseReady()` 等它读完 ⇒ 首个请求也能用对地址。
 */
export function loadApiBaseOverride(): Promise<void> {
  if (!DEBUG_BUILD) return Promise.resolve()
  if (loadPromise) return loadPromise
  loadPromise = new Promise<void>((resolve) => {
    try {
      uni.getStorage({
        key: KEY_API_BASE_OVERRIDE,
        success: (res) => {
          overrideCache = normalizeBaseUrl((res as { data?: unknown })?.data)
        },
        fail: () => {
          overrideCache = ''
        },
        complete: () => {
          resolve()
        },
      })
    } catch {
      overrideCache = ''
      resolve()
    }
  })
  return loadPromise
}

/**
 * 确保覆盖值已读完（首个请求前调用）。
 *
 * ⚠️ 读取的**触发时机**很讲究（2026-12-02 真机实测，Redmi K40 / HBuilder 调试基座）：
 *   · 在 **onLaunch / 模块求值**阶段读 storage ⇒ 冷启动必崩：
 *     [JS Framework] Failed to execute the callback function:
 *     TypeError: Cannot read property 'meta' of undefined
 *     （那段时间 App 运行时正在派发原生回调，存储读取会打断派发）
 *   · 改成**首个请求时**读 ⇒ 不崩。
 *   ⇒ 所以这里**不在启动阶段主动读**，而是等请求层来触发；
 *     请求层在发第一个请求前 await 本函数 ⇒ 首个请求也能用对地址。
 */
export function ensureApiBaseReady(): Promise<void> {
  return loadApiBaseOverride()
}

/** 构建期写入的默认接口地址（调试页「恢复默认」用） */
export function getDefaultApiBaseUrl(): string {
  return API_BASE_URL
}

/**
 * 当前生效的接口地址。
 *
 * 调试构建下可能是调试页写入的覆盖值；发布构建恒为构建期地址。
 * **纯内存读**，不会触发同步原生调用。
 */
export function getApiBaseUrl(): string {
  if (DEBUG_BUILD && overrideCache) return overrideCache
  return API_BASE_URL
}

/** 当前覆盖值（空串 = 未覆盖，用的是构建期地址）。仅调试页用 */
export function getApiBaseUrlOverride(): string {
  return overrideCache
}

/**
 * 写入覆盖值（仅调试构建生效）。
 *
 * 传空串等同于「恢复默认」。
 */
export function setApiBaseUrl(url: string): void {
  if (!DEBUG_BUILD) return
  overrideCache = normalizeBaseUrl(url)
  try {
    if (overrideCache) {
      uni.setStorageSync(KEY_API_BASE_OVERRIDE, overrideCache)
    } else {
      uni.removeStorageSync(KEY_API_BASE_OVERRIDE)
    }
  } catch {
    /* storage 不可用时只保留内存值 */
  }
}

/** 清掉覆盖值，恢复到构建期地址（仅调试构建生效） */
export function clearApiBaseUrl(): void {
  setApiBaseUrl('')
}
