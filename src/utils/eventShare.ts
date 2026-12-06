import { getApiBaseUrl } from '@/utils/apiBase'

export function positiveRouteID(value: unknown): number | null {
  const raw = String(value ?? '')
  if (!/^[1-9]\d*$/.test(raw)) return null
  const id = Number(raw)
  return Number.isSafeInteger(id) ? id : null
}

export function eventShareURL(eventID: number, sessionID?: number | null): string {
  const base = getApiBaseUrl().replace(/\/+$/, '')
  return `${base}/share/events/${eventID}${sessionID ? `?sessionId=${sessionID}` : ''}`
}

export function eventPageFromShareURL(raw: string): string | null {
  const match = /^idoltrail:\/\/event\/([1-9]\d*)(?:\?sessionId=([1-9]\d*))?$/.exec(raw)
  if (!match) return null
  const eventID = positiveRouteID(match[1])
  const sessionID = positiveRouteID(match[2])
  if (!eventID || (match[2] && !sessionID)) return null
  return `/pages/event/detail?id=${eventID}${sessionID ? `&sessionId=${sessionID}` : ''}&source=share`
}
