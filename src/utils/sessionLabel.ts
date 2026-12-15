import { formatCity } from '@/constants/cities'
import { currentAppLocale, normalizeRegionKey } from '@/utils/regionDict'

export function sessionTitle(name = '', rawCity = '', index = 0, total = 1) {
  const named = name?.trim() || ''
  const city = formatCity(rawCity)
  const base = named.replace(/[站场]$/, '').trim()
  // 仅转换城市型场次名，保留 Day 2 等运营自定义标题。
  if (named && (!city || (normalizeRegionKey(base) !== normalizeRegionKey(rawCity)
    && formatCity(base) !== city))) return named

  const n = index + 1
  switch (currentAppLocale()) {
    case 'en': return city || (total === 1 ? 'Session details' : 'Session ' + n)
    case 'ja': return city ? city + '公演' : total === 1 ? '公演情報' : '第' + n + '公演'
    case 'ko': return city ? city + ' 공연' : total === 1 ? '공연 정보' : n + '회차'
    default: return city ? city.replace(/站$/, '') + '站' : total === 1 ? '场次信息' : '场次 ' + n
  }
}
