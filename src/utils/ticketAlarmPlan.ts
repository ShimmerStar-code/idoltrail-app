import type { TicketSale } from '@/types/notification'

export function ticketAlarmPlan(rows: TicketSale[], now: number) {
  const seen = new Set<string>()
  return rows.flatMap(row => {
    // 以绝对时刻减五分钟，不能用设备时区解析运营填写的当地时间。
    const at = (row.sale_at - 5 * 60) * 1000
    if (!Number.isSafeInteger(at) || at <= now || !row.id || seen.has(row.id)) return []
    seen.add(row.id)
    const session = row.session_name || row.place_name || row.city
    return [{
      key: 'ticket-sale-' + row.id,
      at,
      title: row.title + ' · 5 分钟后开票',
      body: [session, '场馆当地时间 ' + row.local_minute + ' 开票'].filter(Boolean).join(' · '),
    }]
  }).sort((a, b) => a.at - b.at || a.key.localeCompare(b.key))
}
