// 按本地年月日构造日期，跨越夏令时也不会重复或漏掉一天。
export function monthDays(year: number, month: number, fixedWeeks = false) {
  const offset = new Date(year, month - 1, 1).getDay()
  const count = new Date(year, month, 0).getDate()
  const length = fixedWeeks ? 42 : Math.ceil((count + offset) / 7) * 7
  return Array.from({ length }, (_, i) => new Date(year, month - 1, 1 + i - offset))
}

export function moveMonth(year: number, month: number, delta: number) {
  return new Date(year, month - 1 + delta, 1)
}
