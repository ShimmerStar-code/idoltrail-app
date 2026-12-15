// 演出时间的换算（开始时间 + 时长 ⇒ 结束时间）
//
// ─── 为什么单独一个文件 ─────────────────────────────────────────────
//
// 现在的场次表单只让用户填「开始时间」和「时长（分钟）」，
// 结束时间由两者推算（默认 2 小时）。
//
// ⚠️ 为什么不让用户直接填结束时间：
//   结束时���几乎总是「开演 + 2 小时」这个常识值，让用户手填两次
//   既费事又容易填错（写成 20:30 而实际是 21:30）。
//   时长只有一个自由度，且默认值 120 分钟对绝大多数演出都成立。
//
// ⚠️ 服务端契约没变：载荷里仍然只送 start_time / end_time（HH:mm），
//   推算放在客户端做，服务端不需要知道「时长」这个概念。

/** 默认时长（分钟）：绝大多数演出都是两小时左右 */
export const DEFAULT_SESSION_DURATION = 120

/** 常见时长选项（分钟）—— 表单里用 picker 选，不让用户手打数字 */
export const SESSION_DURATION_OPTIONS = [60, 90, 120, 150, 180, 240]

/** 把 "HH:mm" 解析成当天分钟数；解析不了返回 null */
export function parseClock(value: string | undefined | null): number | null {
  if (!value) return null
  const m = /^(\d{1,2}):(\d{2})$/.exec(value.trim())
  if (!m) return null
  const h = Number(m[1])
  const min = Number(m[2])
  if (h < 0 || h > 23 || min < 0 || min > 59) return null
  return h * 60 + min
}

/** 分钟数 → "HH:mm"（超过一天取模，跨零点也只留时分） */
export function formatClock(totalMinutes: number): string {
  const m = ((totalMinutes % 1440) + 1440) % 1440
  const h = Math.floor(m / 60)
  const min = m % 60
  return `${String(h).padStart(2, '0')}:${String(min).padStart(2, '0')}`
}

/**
 * 结束时间 = 开始时间 + 时长。
 *
 * ⚠️ 开始时间没填时返回空串 —— 载荷里就不带 end_time
 *   （服务端把 start_time / end_time 都当可选）。
 */
export function endTimeFromDuration(
  startTime: string | undefined | null,
  durationMinutes: number | undefined | null,
): string {
  const start = parseClock(startTime)
  if (start === null) return ''
  const dur = Number(durationMinutes)
  if (!Number.isFinite(dur) || dur <= 0) return ''
  return formatClock(start + Math.round(dur))
}

/**
 * 由旧的「开始 + 结束」反推时长（分钟）。
 *
 * ⚠️ 只用于**兼容老草稿**：老版本的场次时间点存的是 end_time，
 *   新版本存 duration，恢复老草稿时用它换算。
 *   结束时间早于开始时间（跨零点）时算不出来 ⇒ 返回 null，交给调用方兜默认值。
 */
export function durationFromTimes(
  startTime: string | undefined | null,
  endTime: string | undefined | null,
): number | null {
  const start = parseClock(startTime)
  const end = parseClock(endTime)
  if (start === null || end === null) return null
  const diff = end - start
  if (diff <= 0) return null
  return diff
}
