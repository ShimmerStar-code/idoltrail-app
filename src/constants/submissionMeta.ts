// 情报（用户上报 / 信息修正）的共享契约 —— App 侧副本。
//
// ─── 为什么这份文件是「契约」而不是「随手写的常量」──────────────────
//
// 可修正字段白名单同时存在于三个地方：
//
//	1. 本文件（App）：决定 UI 上渲染哪些字段、用什么编辑器；
//	2. 服务端 internal/pkg/enum/submission_fields.go：**取值域权威**，
//	   决定 apply 时允许写哪些列 —— 这是安全边界，白名单外的字段一律拒；
//	3. admin-web：审核台按字段渲染 diff 表格。
//
// 三处任一漂移的后果：用户改了「活动状态」（发布流程的红线字段）→
// App 不渲染它还好，一旦有人直接打接口，服务端不拦 ⇒ 草稿活动被用户直接发布。
//
// ⇒ 三份必须**完全一致**，由 `npm run check:event-contract` 机器校验。
//
// ⚠️ 改这里必须同步：
//	· idoltrail-server/internal/pkg/enum/submission_fields.go
//	· idoltrail-admin-web/src/constants/index.ts
//	· 本文件

import type { SubmissionTargetType } from '@/types/submission'

/* ── 情报对象类型 ─────────────────────────────────────────────────── */

/**
 * 全部合法的 target_type。
 *
 * ⚠️ 权威在服务端 internal/pkg/enum/enum.go 的 SubmissionTargetType
 *    （同时是 DB CHECK 约束 chk_submissions_target_type 的镜像）。
 */
export const SUBMISSION_TARGET_TYPES: SubmissionTargetType[] = [
  '',
  'event',
  'event_session',
  'artist',
  'venue',
  'correction',
]

/** 情报对象类型的展示标签 */
export const SUBMISSION_TARGET_LABEL: Record<SubmissionTargetType, string> = {
  '': '快速上报',
  event: '新建活动',
  event_session: '加场次',
  artist: '新建偶像',
  venue: '新建场馆',
  correction: '信息修正',
}

/** 是否是结构化情报（走 apply 落地，而不是老的 convert 流程） */
export function isStructuredTarget(t: string): boolean {
  return t !== '' && t !== 'correction'
}

/* ── 枚举选项（上报与修正共用）───────────────────────────────────── */

/** 偶像类型（对齐服务端 enum.ArtistType） */
export const ARTIST_TYPE_OPTIONS: { value: string; labelKey: string }[] = [
  { value: 'Person', labelKey: 'submit.artistTypePerson' },
  { value: 'Group', labelKey: 'submit.artistTypeGroup' },
  { value: 'Orchestra', labelKey: 'submit.artistTypeOrchestra' },
  { value: 'Choir', labelKey: 'submit.artistTypeChoir' },
  { value: 'Character', labelKey: 'submit.artistTypeCharacter' },
  { value: 'Other', labelKey: 'submit.artistTypeOther' },
]

/** 偶像性别（对齐服务端 enum.ArtistGender） */
export const ARTIST_GENDER_OPTIONS: { value: string; labelKey: string }[] = [
  { value: 'Male', labelKey: 'submit.genderMale' },
  { value: 'Female', labelKey: 'submit.genderFemale' },
  { value: 'Non-binary', labelKey: 'submit.genderNonBinary' },
  { value: 'Not applicable', labelKey: 'submit.genderNa' },
  { value: 'Character', labelKey: 'submit.genderCharacter' },
  { value: 'Other', labelKey: 'submit.genderOther' },
]

/** 场馆类型（对齐服务端 enum.PlaceType） */
export const PLACE_TYPE_OPTIONS: { value: string; labelKey: string }[] = [
  { value: 'Indoor', labelKey: 'submit.venueTypeIndoor' },
  { value: 'Outdoor', labelKey: 'submit.venueTypeOutdoor' },
  { value: 'Livehouse', labelKey: 'submit.venueTypeLivehouse' },
  { value: 'Club', labelKey: 'submit.venueTypeClub' },
  { value: 'Park', labelKey: 'submit.venueTypePark' },
  { value: 'Stadium', labelKey: 'submit.venueTypeStadium' },
  { value: 'Arena', labelKey: 'submit.venueTypeArena' },
]

/* ── 信息修正：可修正字段白名单 ───────────────────────────────────── */

/**
 * 被修正的记录类型。
 *
 * ⚠️ event_session 是**场次**（event_sessions 的一行），不是活动。
 *   场次级修正必须额外带 session_id 指明改的是哪一场。
 */
export type CorrectionScope = 'event' | 'event_session' | 'artist' | 'place'

/** 字段的编辑器类型 —— 决定 UI 用哪种控件渲染 */
export type CorrectionFieldKind =
  | 'text'
  | 'textarea'
  | 'enum'
  | 'city'
  | 'date'
  | 'time'
  | 'venue'
  | 'image'
  | 'number'

/** 枚举字段的选项来源 */
export type CorrectionOptionsKey =
  | 'eventType'
  | 'artistType'
  | 'artistGender'
  | 'placeType'
  | 'sessionStatus'

export interface CorrectionFieldDef {
  /** 字段键（载荷里的键名，服务端按它定位列） */
  field: string
  /** 编辑器类型 */
  kind: CorrectionFieldKind
  /** 枚举字段的选项来源 */
  optionsKey?: CorrectionOptionsKey
  /** 文本最大长度（与服务端校验一致） */
  maxLength?: number
  /**
   * 新值是否必填。
   *
   * true  = 新值不能为空（用户必须给出新内容）
   * false = 允许清空（用户就是想说"这个字段不该有值"）
   */
  allowEmpty?: boolean
}

/**
 * 可修正字段白名单。
 *
 * ⚠️ **刻意不含**的字段（安全边界，改动前先想清楚）：
 *   · events.status（DRAFT/PUBLISHED）—— 发布是运营流程的红线
 *   · events.id / sort_score / created_at
 *   · event_sessions.id / event_id
 *   · artists.id / sort_score
 *   · places.id
 *   · 参演偶像列表（event_artists 的增删）——
 *     列表型改动要 diff 出增删，复杂度与风险都高；
 *     走「新建活动 / 加场次」通道更合适。
 */
export const CORRECTION_FIELDS: Record<CorrectionScope, CorrectionFieldDef[]> = {
  event: [
    { field: 'title', kind: 'text', maxLength: 128 },
    { field: 'type', kind: 'enum', optionsKey: 'eventType' },
    { field: 'description', kind: 'textarea', maxLength: 2000 },
    { field: 'organizer', kind: 'text', maxLength: 128 },
    { field: 'official_url', kind: 'text', maxLength: 255 },
    { field: 'source_url', kind: 'text', maxLength: 500 },
    { field: 'poster_url', kind: 'image' },
  ],
  event_session: [
    { field: 'session_name', kind: 'text', maxLength: 100 },
    { field: 'sale_times', kind: 'text' },
    { field: 'date', kind: 'date' },
    { field: 'start_time', kind: 'time' },
    { field: 'end_time', kind: 'time' },
    { field: 'venue', kind: 'venue' },
    { field: 'city', kind: 'city' },
    { field: 'address', kind: 'text', maxLength: 255 },
    { field: 'status', kind: 'enum', optionsKey: 'sessionStatus' },
  ],
  artist: [
    { field: 'name', kind: 'text', maxLength: 128 },
    { field: 'sort_name', kind: 'text', maxLength: 128 },
    { field: 'type', kind: 'enum', optionsKey: 'artistType' },
    { field: 'gender', kind: 'enum', optionsKey: 'artistGender' },
    { field: 'country', kind: 'text', maxLength: 2 },
    { field: 'description', kind: 'textarea', maxLength: 2000 },
    { field: 'avatar_url', kind: 'image' },
  ],
  place: [
    { field: 'name', kind: 'text', maxLength: 255 },
    { field: 'city', kind: 'city' },
    { field: 'type', kind: 'enum', optionsKey: 'placeType' },
    { field: 'address', kind: 'text', maxLength: 255 },
    { field: 'latitude', kind: 'number' },
    { field: 'longitude', kind: 'number' },
  ],
}

/** 记录类型的展示标签 */
export const CORRECTION_SCOPE_LABEL: Record<CorrectionScope, string> = {
  event: '活动',
  event_session: '场次',
  artist: '偶像',
  place: '场馆',
}

/** 取某记录类型的字段定义 */
export function correctionFields(scope: string): CorrectionFieldDef[] {
  return CORRECTION_FIELDS[scope as CorrectionScope] || []
}

/** 取某个字段的定义 */
export function correctionField(scope: string, field: string): CorrectionFieldDef | undefined {
  return correctionFields(scope).find((f) => f.field === field)
}
