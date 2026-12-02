// 封装 token 在本地的存取。
// 小程序用 uni.setStorageSync / uni.getStorageSync（同步、跨页面、关闭进程后还在）
// key 加 fans: 前缀，方便后面 grep 清理
//
// ⚠️ App 端（Weex）红线：**请求/回调链路里禁止同步原生调用**。
//   uni.getStorageSync / setStorageSync 在 App 端落到 plus.storage —— 同步桥接，
//   会占住 JS 线程；App 运行时（uni-jsframework）在 JS 线程被占住期间收到
//   原生回调（网络响应、push、存储回执…）派发就会炸：
//
//     [JS Framework] Failed to execute the callback function:
//     TypeError: Cannot read property 'meta' of undefined
//
//   实测（Redmi K40 / HBuilder 调试基座）：两个 /events 请求并发时，
//   第二个请求在组 header 时做 getStorageSync 读 token，恰好撞上第一个请求的
//   响应回调派发 ⇒ 冷启动后首页直接报 JS Framework 错。
//   （apiBase.ts 红线二记录过同一崩溃在 onLaunch 窗口的复现。）
//
// ⇒ 本模块在 App 端改为「**内存镜像 + 异步落盘**」：
//   · 所有 getter 只读内存（纯 JS，不碰原生桥）；
//   · 首次使用前由 ensureAuthStorageReady() 用**异步** uni.getStorage 灌一次；
//   · 写操作先更新内存、再异步串行落盘（uni.setStorage，不阻塞 JS 线程）。
//   小程序端 storage 本来就是 JS 内存实现，这套包装对它同样成立、零代价。

const KEY_ACCESS = 'fans:auth:access'
const KEY_REFRESH = 'fans:auth:refresh'
/**
 * token 的本地到期时间戳（ms，Date.now() 基准）。
 *
 * 服务端在登录 / refresh 响应里下发 access_expires_in / refresh_expires_in，
 * 落盘后客户端才能做「主动滑动续期」：在 token 真的过期前先换新，
 * 既避免第一个请求吃 401，也能把 refresh 的有效期不断往后推。
 */
const KEY_ACCESS_EXP = 'fans:auth:access_exp'
const KEY_REFRESH_EXP = 'fans:auth:refresh_exp'
/**
 * 上次拿到新 refresh token 的时间戳（ms）。
 *
 * 滑动续期的判定基准：距上次续期超过阈值（24 小时）就主动换一次，
 * 把 refresh 的有效期重置为「当天 + 60 天」。
 * 只看「剩余有效期」不够 —— 那种判定下用户明明还在正常使用 App，
 * 却可能因为没触达阈值而错过续期。
 */
const KEY_REFRESH_AT = 'fans:auth:refresh_at'

const KEY_USER = 'fans:auth:user'

// 401 回跳：登录成功后想把用户带回原页面，先把 pageSnapshot 存这里
const KEY_RETURN_TO = 'fans:auth:returnTo'

// ─── 内存镜像 ───

interface AuthMirror {
  access: string
  refresh: string
  accessExp: number
  refreshExp: number
  refreshAt: number
  user: any | null
  returnTo: any | null
}

let mirror: AuthMirror = {
  access: '',
  refresh: '',
  accessExp: 0,
  refreshExp: 0,
  refreshAt: 0,
  user: null,
  returnTo: null,
}

let loaded = false
let loadPromise: Promise<void> | null = null

/**
 * 首次使用前把 storage 里的认证数据异步灌进内存镜像（只灌一次，幂等）。
 *
 * ⚠️ 必须用**异步** uni.getStorage，且**不要在模块求值 / onLaunch 顶层主动调**：
 *   同步读或启动窗口内的读取都复现过上面的 JS Framework 崩溃（见文件头注释）。
 *   由 request.ts 在首个请求前 await 触发，App.vue 在隐私同意后再 await 一次
 *   （幂等）把登录态同步进 store。
 */
export function ensureAuthStorageReady(): Promise<void> {
  if (loaded) return Promise.resolve()
  if (loadPromise) return loadPromise
  const keys = [KEY_ACCESS, KEY_REFRESH, KEY_ACCESS_EXP, KEY_REFRESH_EXP, KEY_REFRESH_AT, KEY_USER, KEY_RETURN_TO]
  loadPromise = new Promise<void>((resolve) => {
    const out: Record<string, any> = {}
    let left = keys.length
    for (const key of keys) {
      uni.getStorage({
        key,
        success: (res) => {
          out[key] = (res as { data?: unknown })?.data
        },
        fail: () => {
          // key 不存在走 fail —— 正常（未登录用户），按空值处理
        },
        complete: () => {
          if (--left === 0) {
            mirror = {
              access: String(out[KEY_ACCESS] || ''),
              refresh: String(out[KEY_REFRESH] || ''),
              accessExp: Number(out[KEY_ACCESS_EXP]) || 0,
              refreshExp: Number(out[KEY_REFRESH_EXP]) || 0,
              refreshAt: Number(out[KEY_REFRESH_AT]) || 0,
              user: out[KEY_USER] || null,
              returnTo: out[KEY_RETURN_TO] || null,
            }
            loaded = true
            resolve()
          }
        },
      })
    }
  })
  return loadPromise
}

// ─── 异步串行落盘 ───
// 串行链：clearTokens 之后紧跟 setTokens（重登录）时，若并发 flush，
// remove 与 set 的完成顺序不保证，可能把刚写的新 token 又删掉。
// 串成一条链后顺序与调用顺序一致。

let flushChain: Promise<void> = Promise.resolve()

function flushSet(key: string, value: unknown) {
  flushChain = flushChain.then(
    () =>
      new Promise<void>((resolve) => {
        const finish = () => resolve()
        try {
          uni.setStorage({ key, data: value, success: finish, fail: finish })
        } catch {
          finish()
        }
      }),
  )
}

function flushRemove(key: string) {
  flushChain = flushChain.then(
    () =>
      new Promise<void>((resolve) => {
        const finish = () => resolve()
        try {
          uni.removeStorage({ key, success: finish, fail: finish })
        } catch {
          finish()
        }
      }),
  )
}

// ─── getter：只读内存镜像 ───
// 首个请求前 request.ts 会 await ensureAuthStorageReady()，之后镜像就是准的。

export function getAccessToken(): string {
  return mirror.access
}
export function getRefreshToken(): string {
  return mirror.refresh
}

/** access token 到期时间戳（ms）。0 = 未知（老版本客户端没写过这个值） */
export function getAccessExpiresAt(): number {
  return mirror.accessExp
}

/** refresh token 到期时间戳（ms）。0 = 未知（老版本客户端没写过这个值） */
export function getRefreshExpiresAt(): number {
  return mirror.refreshExp
}

/** 上次续期（登录或 refresh 成功）的时间戳（ms）。0 = 从未续期过 */
export function getRefreshedAt(): number {
  return mirror.refreshAt
}

/**
 * 写入 token。
 *
 * accessExpiresIn / refreshExpiresIn 为服务端下发的剩余秒数（可选）：
 * 传了就刷新本地到期时间，不传则沿用旧值 —— 避免「只拿到 token 字符串
 * 却把已知的到期时间抹掉」。
 *
 * 先更新内存镜像（立即生效），再异步串行落盘（不占 JS 线程）。
 * 已知取舍：进程在落盘完成前被杀，下次启动拿到的是旧 token ——
 * 旧 access 过期走 401 → refresh 即可恢复；refresh 被轮转的极端情况
 * 才会落到重新登录，概率极低且可恢复，换回调链路的稳定性值得。
 */
export function setTokens(
  access: string,
  refresh: string,
  accessExpiresIn?: number,
  refreshExpiresIn?: number,
) {
  mirror.access = access
  mirror.refresh = refresh
  flushSet(KEY_ACCESS, access)
  flushSet(KEY_REFRESH, refresh)
  const now = Date.now()
  if (typeof accessExpiresIn === 'number' && accessExpiresIn > 0) {
    mirror.accessExp = now + accessExpiresIn * 1000
    flushSet(KEY_ACCESS_EXP, mirror.accessExp)
  }
  if (typeof refreshExpiresIn === 'number' && refreshExpiresIn > 0) {
    mirror.refreshExp = now + refreshExpiresIn * 1000
    // 本次登录 / 续期的时间点，作为下一次滑动续期的基准
    mirror.refreshAt = now
    flushSet(KEY_REFRESH_EXP, mirror.refreshExp)
    flushSet(KEY_REFRESH_AT, now)
  }
}
export function clearTokens() {
  mirror.access = ''
  mirror.refresh = ''
  mirror.accessExp = 0
  mirror.refreshExp = 0
  mirror.refreshAt = 0
  flushRemove(KEY_ACCESS)
  flushRemove(KEY_REFRESH)
  flushRemove(KEY_ACCESS_EXP)
  flushRemove(KEY_REFRESH_EXP)
  flushRemove(KEY_REFRESH_AT)
}

export function getCachedUser(): any | null {
  return mirror.user
}
export function setCachedUser(u: any) {
  mirror.user = u
  flushSet(KEY_USER, u)
}
export function clearCachedUser() {
  mirror.user = null
  flushRemove(KEY_USER)
}

export function setReturnTo(snapshot: object) {
  mirror.returnTo = snapshot
  flushSet(KEY_RETURN_TO, snapshot)
}
export function getReturnTo<T = any>(): T | null {
  return (mirror.returnTo as T) || null
}
export function clearReturnTo() {
  mirror.returnTo = null
  flushRemove(KEY_RETURN_TO)
}
