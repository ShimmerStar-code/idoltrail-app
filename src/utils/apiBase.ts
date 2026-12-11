// 后端地址的**运行期**解析：构建期地址（env.ts）+ 调试覆盖。
//
// 为什么单独抽这个模块：
//   env.ts 的 API_BASE_URL 是**构建期常量**（import.meta.env.VITE_API_BASE_URL），
//   request.ts 早期直接 `const BASE_URL = API_BASE_URL` 一次性捕获 —— 运行期改不动。
//   调试页要能在真机上把接口地址切到测试服务器，就必须改成「每次请求时读一次」。
//
// ⚠️ 红线一：覆盖值**在所有构建里都生效**（调试包与发布包都一样）。
//   「关于我们」页连点 5 次版本号 → 调试面板 → 切后端地址，
//   调试版与发布版都能切，不依赖 DEBUG_BUILD。
//
//   覆盖值存在 storage 里（同一个 appid ⇒ 调试包与发布包共用一份），
//   所以升级后仍会保留上次的选择 —— 这是**期望行为**（用户自己选的服务器）。
//   不会「静默」：当前地址指向非正式环境时，「关于我们」页的版本标签
//   会显示「测试版」（见 utils/versionChannel.ts），用户能一眼看出连的是哪套数据。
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

import { API_BASE_URL } from '@/utils/env'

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
 *
 * ⚠️ 所有构建都要读（调试版与发布版的切换能力一致），
 * 所以这里**不能**按 DEBUG_BUILD 跳过 —— 否则发布版切了地址却读不回来。
 */
export function loadApiBaseOverride(): Promise<void> {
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
 * 有覆盖值时用覆盖值（调试版与发布版都一样生效），
 * 否则用构建期地址。**纯内存读**，不会触发同步原生调用。
 */
export function getApiBaseUrl(): string {
  if (overrideCache) return overrideCache
  return API_BASE_URL
}

/** 当前覆盖值（空串 = 未覆盖，用的是构建期地址）。调试面板用 */
export function getApiBaseUrlOverride(): string {
  return overrideCache
}

/**
 * 写入覆盖值。
 *
 * 调试版与发布版都生效 —— 「切换后端地址」不依赖构建模式。
 *
 * 传空串等同于「恢复默认」。
 */
export function setApiBaseUrl(url: string): void {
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

/** 清掉覆盖值，恢复到构建期地址 */
export function clearApiBaseUrl(): void {
  setApiBaseUrl('')
}

/**
 * 从接口地址里取出 host（小写，不含端口）。
 *
 * ⚠️ **不能用 URL 构造器**：鸿蒙逻辑层没有全局 URL
 *   （`ReferenceError: URL is not defined` 会让整个 App 卡死，
 *   见 CLAUDE.md「逻辑层禁止动态 import」那一节），
 *   且 vite.config.ts 的 verifyHarmonyOutputPlugin() 会在逻辑层产物里
 *   发现这个调用就直接 fail build。
 * ⇒ 只能自己用正则取。
 */
function extractHost(url: string): string {
  const matched = /^[a-z][a-z0-9+.-]*:\/\/([^/?#:]+)/i.exec(url.trim())
  return matched ? matched[1].toLowerCase() : ''
}

/** 正式环境的后端域名（生产 v2 隔离栈 api.idoltrail.com 等） */
const PRODUCTION_DOMAIN = 'idoltrail.com'

/**
 * 当前生效的接口地址是否指向**正式环境**。
 *
 * 判定：host 等于 idoltrail.com，或以 .idoltrail.com 结尾。
 * 其余一律视为非正式环境（测试环境 api.idolact.cn、本机 localhost、自建域名）。
 *
 * 用途：「关于我们」页的版本渠道标签（正式版 / 测试版），
 * 见 utils/versionChannel.ts。
 */
export function isProductionApiBase(url?: string): boolean {
  const raw = String(url ?? getApiBaseUrl()).trim()
  if (!raw) return false
  const host = extractHost(raw)
  if (!host) return false
  return host === PRODUCTION_DOMAIN || host.endsWith(`.${PRODUCTION_DOMAIN}`)
}
