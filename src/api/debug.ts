// 调试页专用的后端探测。
//
// 为什么不用 utils/request.ts：
//   request.ts 打的是「当前生效的地址」，而调试页要测的是**用户刚填的地址**
//   （可能还没保存到覆盖里）。所以这里直接发一个不带 token 的裸请求。
//
// 探测路径选 /events/cities：公开、只读、无必填参数、返回体小，
// 能验证「域名对不对 + 服务端活着没 + 数据库通没通」。

export interface ProbeResult {
  /** 是否连通（HTTP 2xx/3xx） */
  ok: boolean
  /** HTTP 状态码；网络层失败时为 0 */
  status: number
  /** 耗时（ms） */
  ms: number
  /** 给人看的结果描述 */
  message: string
}

/** 探测用的路径 */
const PROBE_PATH = '/events/cities'

/** 探测超时（ms）：比业务请求短，避免调试页干等 */
const PROBE_TIMEOUT = 8000

/**
 * 探测一个后端地址是否可用。
 *
 * 不 reject：失败也是有效结论（ok=false + message），调试页直接展示即可。
 */
export function probeApi(baseUrl: string): Promise<ProbeResult> {
  const url = String(baseUrl || '').trim().replace(/\/+$/, '') + PROBE_PATH
  const startedAt = Date.now()
  return new Promise((resolve) => {
    uni.request({
      url,
      method: 'GET',
      timeout: PROBE_TIMEOUT,
      success: (res) => {
        const ms = Date.now() - startedAt
        const status = res.statusCode
        const ok = status >= 200 && status < 400
        resolve({
          ok,
          status,
          ms,
          message: ok
            ? `连通正常（HTTP ${status}，${ms}ms）`
            : `服务返回 HTTP ${status}（${ms}ms）`,
        })
      },
      fail: (err) => {
        resolve({
          ok: false,
          status: 0,
          ms: Date.now() - startedAt,
          message: `请求失败：${String(err?.errMsg || '未知错误')}`,
        })
      },
    })
  })
}
