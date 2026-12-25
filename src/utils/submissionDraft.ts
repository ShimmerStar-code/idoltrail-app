import type { DraftSubmission, DraftArtist, SubmissionPayload } from '@/types/submission'
import { saleIssue, toPayloadSession } from '@/utils/submissionSession'

export function hasDraftContent(draft: DraftSubmission) {
  return Boolean(
    draft.event.title ||
    draft.event.artists.length ||
    draft.event.genres.length ||
    draft.venues.length ||
    draft.sessions.length ||
    draft.tickets.length ||
    draft.artist.name ||
    draft.venue.name ||
    draft.venue.city ||
    draft.venue.type ||
    draft.venue.address ||
    draft.note ||
    draft.source_url ||
    draft.images.length,
  )
}

export function hasUnlinkedEntities(draft: DraftSubmission) {
  return draft.target_type === 'event' && draft.event.artists.some((artist) => !artist.artist_id)
}

export function validateSubmissionStep(
  draft: DraftSubmission,
  step: string,
  errors: Record<string, string>,
  t: (key: string, args?: Record<string, number>) => string,
  state: {
    targetLoading: boolean
    targetReady: boolean
    entryEventId: string
    avatarUploading: boolean
    evidenceUploading: boolean
  },
): boolean {
  switch (step) {
    case 'event':
      if (!draft.event.title.trim()) {
        errors.title = t('submit.requiredTitle')
        errors.step = t('submit.requiredTitle')
      }
      if (!draft.event.type) {
        errors.eventType = t('submit.requiredEventType')
        errors.step = errors.eventType
      }
      // 偶像必须是库里的记录（否则运营无从核对）
      if (hasUnlinkedEntities(draft)) {
        errors.artists = t('submit.chooseExistingEntities')
        errors.step = errors.artists
      }
      break
    case 'target':
      if (state.targetLoading) {
        errors.target = t('submit.loadingTarget')
      } else if (!state.targetReady) {
        errors.target = t(draft.target.id || state.entryEventId ? 'submit.targetLoadFailed' : 'submit.requiredTarget')
      }
      if (errors.target) errors.step = errors.target
      break
    case 'sessions': {
      if (!draft.sessions.length) {
        errors.sessions = t('submit.requiredSessions')
        errors.step = errors.sessions
        break
      }
      // ⚠️ 逐场定位：多场时只说「场次缺少城市」用户根本不知道是哪一场
      //    ⇒ 带上场次序号，并在那张卡片上标红。
      for (let i = 0; i < draft.sessions.length; i++) {
        const s = draft.sessions[i]
        const no = i + 1
        if (!s.city) {
          errors.sessions = t('submit.sessionCityMissing', { n: no })
          errors.step = errors.sessions
          errors.sessionIndex = String(i)
          break
        }
        // ⚠️ 每个时间点都要有日期（一个场次可以多个时间点，但每个都得填日期）
        if (!s.times.length || s.times.some((tm) => !tm.date)) {
          errors.sessions = t('submit.sessionDateMissing', { n: no })
          errors.step = errors.sessions
          errors.sessionIndex = String(i)
          break
        }
        const issue = saleIssue(s)
        if (issue) {
          errors.sessions = t('submit.' + issue, { n: no })
          errors.step = errors.sessions
          errors.sessionIndex = String(i)
          break
        }
        if (s.venue_index < 0 || s.venue_index >= draft.venues.length) {
          errors.sessions = t('submit.sessionVenueMissing', { n: no })
          errors.step = errors.sessions
          errors.sessionIndex = String(i)
          break
        }
      }
      // 购票入口（选填，但填了就要成对且合法）
      for (let i = 0; i < draft.tickets.length; i++) {
        const tk = draft.tickets[i]
        const no = i + 1
        const name = tk.name.trim()
        const url = tk.url.trim()
        if (!name && !url) continue
        if (!name || !url) {
          errors.tickets = t('submit.ticketIncomplete', { n: no })
          errors.step = errors.tickets
          errors.ticketIndex = String(i)
          break
        }
        if (!/^https?:\/\//i.test(url)) {
          errors.tickets = t('submit.ticketUrlInvalid', { n: no })
          errors.step = errors.tickets
          errors.ticketIndex = String(i)
          break
        }
      }
      break
    }
    case 'artist':
      // ⚠️ 校验顺序与表单顺序一致（名称 → 国籍 → 类型 → 性别），
      //    否则用户填完性别被拦在「名称没填」上。
      if (state.avatarUploading) {
        errors.step = t('submit.uploading')
      } else if (draft.artist.theme_color && !/^#?[0-9a-f]{6}$/i.test(draft.artist.theme_color)) {
        errors.step = t('submit.hexError')
      } else if (!draft.artist.name.trim()) {
        errors.artistName = t('submit.requiredArtistName')
        errors.step = errors.artistName
      } else if (!draft.artist.country.trim()) {
        errors.artistCountry = t('submit.requiredArtistCountry')
        errors.step = errors.artistCountry
      } else if (!draft.artist.type) {
        errors.artistType = t('submit.requiredArtistType')
        errors.step = errors.artistType
      } else if (!draft.artist.gender) {
        errors.artistGender = t('submit.requiredArtistGender')
        errors.step = errors.artistGender
      }
      break
    case 'venue':
      // ⚠️ 校验顺序与表单顺序一致（城市 → 名称 → 地址），
      //    否则用户填完地址被拦在「城市没选」上，会不知道下一步该动哪个。
      if (!draft.venue.city) {
        errors.venueCity = t('submit.requiredVenueCity')
        errors.step = errors.venueCity
      } else if (!draft.venue.name.trim()) {
        errors.venueName = t('submit.requiredVenueName')
        errors.step = errors.venueName
      } else if (!draft.venue.address.trim()) {
        errors.venueAddress = t('submit.requiredVenueAddress')
        errors.step = errors.venueAddress
      }
      break
    case 'preview':
      // 详细表单已经包含情报，图片和链接可以按手头资料补充。
      if (state.evidenceUploading) errors.step = t('submit.uploading')
      break
    default:
      break
  }
  return Object.keys(errors).length === 0
}

function toPayloadVenues(draft: DraftSubmission) {
  return draft.venues.map((v) => ({
    place_id: v.place_id || undefined,
    name: v.name.trim(),
    city_id: v.city_id || undefined,
    city: v.city || undefined,
    country: v.country || undefined,
    type: v.type || undefined,
    address: v.address || undefined,
    latitude: v.latitude || undefined,
    longitude: v.longitude || undefined,
  }))
}

function toArtistPayload(artist: DraftArtist) {
  return {
    name: artist.name.trim(),
    sort_name: artist.sort_name.trim(),
    type: artist.type,
    gender: artist.gender,
    country: artist.country.trim().toUpperCase(),
    description: artist.description.trim(),
    avatar_url: artist.avatar_url,
    aliases: artist.aliases.map((alias) => alias.trim()).filter(Boolean),
    member_ids: artist.type === 'Group' ? artist.member_ids : [],
    // 主题色：空串 = 不指定，服务端按 artist_id 自动分配浅色板
    theme_color: artist.theme_color ? '#' + artist.theme_color.replace(/^#/, '').toUpperCase() : '',
    // 风格（tag）：与活动的风格同一套 code
    genres: (artist.genres || []).map((code) => code.trim().toUpperCase()).filter(Boolean),
  }
}

export function buildPayload(draft: DraftSubmission): SubmissionPayload {
  const payload: SubmissionPayload = { version: 1, type: draft.target_type }

  if (draft.target_type === 'event') {
    payload.event = {
      title: draft.event.title.trim(),
      type: draft.event.type,
      description: draft.event.description.trim(),
      organizer: draft.event.organizer.trim(),
      official_url: draft.event.official_url.trim(),
      poster_url: draft.event.poster_url,
      artists: draft.event.artists.map((a) => ({
        artist_id: a.artist_id || undefined,
        artist_name: a.artist_name,
        role_type: a.role_type || 'PERFORMER',
      })),
    }
    payload.venues = toPayloadVenues(draft)
    payload.sessions = draft.sessions.map(toPayloadSession)
    // 风格标签：与服务端 admin-web 的「流派标签」同一套 code（event_genres）
    // 手选标签可留空，服务端创建时统一合并参演偶像的标签。
    payload.genre_codes = draft.event.genres.map((code) => code.trim().toUpperCase()).filter(Boolean)
    // 购票入口（活动级）：只送填全了的（名称 + 链接都要有）
    payload.tickets = draft.tickets
      .filter((tk) => tk.name.trim() && tk.url.trim())
      .map((tk) => ({ name: tk.name.trim(), url: tk.url.trim() }))
  } else if (draft.target_type === 'event_session') {
    payload.target = { type: 'event', id: draft.target.id, title: draft.target.title }
    payload.venues = toPayloadVenues(draft)
    payload.sessions = draft.sessions.map(toPayloadSession)
  } else if (draft.target_type === 'artist') {
    payload.artist = toArtistPayload(draft.artist)
  } else if (draft.target_type === 'venue') {
    payload.venue = {
      name: draft.venue.name.trim(),
      city_id: draft.venue.city_id,
      city: draft.venue.city,
      country: draft.venue.country.trim().toUpperCase(),
      type: draft.venue.type,
      address: draft.venue.address.trim(),
      official_url: draft.venue.official_url.trim(),
      latitude: draft.venue.latitude || 0,
      longitude: draft.venue.longitude || 0,
      aliases: draft.venue.aliases.map((alias) => alias.trim()).filter(Boolean),
    }
  }
  payload.note = draft.note.trim()
  payload.source_url = draft.source_url.trim()
  return payload
}
