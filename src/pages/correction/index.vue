<!--
  pages/correction/index  信息修正
  ─────────────────────────────────────────────
  用户在活动 / 偶像 / 场馆 / 场次详情页看到错误 → 点「信息有误」→
  跳到这里：勾选要改的字段 → 填新值 → 写原因 → 提交审核。

  路由参数:
    type      event | event_session | artist | place
    id        被修正记录的主键（event_session 时是 **场次 id**）
    eventId   场次修正时：场次所属的活动 id（用来取到场次详情）
    field     进入时聚焦的字段（可选，默认展开全部字段）

  ─── 为什么是「字段级 diff」而不是「再填一遍整张表」─────────────────

  用户看到的是**某一处错了**（标题写错 / 时间不对 / 地址写错）。
  让他重填整张表 = 让他做运营的活 ⇒ 放弃率必然高。
  ⇒ 这里只让他**勾选要改的项**，其余不动。

  ─── old_value 从哪来 ─────────────────────────────────────────────

  本页**现取**被修正记录（GET 活动/偶像/场馆详情），
  用它的当前值当 old_value ⇒
  1. 用户看到的就是真实当前值（详情页可能有缓存）；
  2. 服务端 apply 时会再查一次权威值，两边不一致时
     审核台会提示「该字段在你提交后已被修改」。

  ⚠️ 载荷里的 old_value 只是**参考**，服务端不拿它当准。
-->
<template>
  <PageLayout>
    <!--
      ⚠️ 弹层打开时锁住页面滚动（与首页 / 活动列表页同一口径）：
      键盘弹起时原生 input 的 adjust-position 会滚动页面把输入框顶上来，
      而弹层是 position: fixed ⇒ 页面一滚，弹层里的原生 input 被推出可视区
      ⇒ 键盘秒收 ⇒ 页面滚回 ⇒ 死循环，表现为「点搜索框就闪退」。
    -->
    <page-meta :page-style="cityPickerVisible || pickerVisible ? 'overflow: hidden' : ''" />
    <view class="page">
      <view class="nav" :style="{ paddingTop: statusBarHeight + 'px' }">
        <uni-icons type="left" size="large" color="#333" @click="goBack" />
        <text class="nav-title">{{ t('correction.title') }}</text>
        <view class="nav-placeholder" />
      </view>

      <scroll-view scroll-y class="scroll-body">
        <!-- 加载中 / 出错 -->
        <view v-if="loading" class="state">{{ t('common.loading') }}</view>
        <view v-else-if="loadError" class="state state--error">{{ loadError }}</view>

        <template v-else>
          <!-- 被修正的记录 -->
          <view class="card">
            <view class="target-line">
              <text class="target-label">{{ scopeLabel }}</text>
              <text class="target-title">{{ displayTitle || t('correction.unknown') }}</text>
            </view>
            <text class="card-desc">{{ t('correction.intro') }}</text>
          </view>

          <!-- 字段清单 -->
          <view class="card">
            <view class="card-head">
              <text class="card-title">{{ t('correction.pickFields') }}</text>
              <text class="card-tip">{{ enabledCount }}/{{ fieldDefs.length }}</text>
            </view>

            <view v-for="def in fieldDefs" :key="def.field" class="field-row">
              <view class="field-row__head" @click="toggle(def.field)">
                <!-- 自绘勾选框（uni-app 没有原生 checkbox 样式统一） -->
                <view class="checkbox" :class="{ 'checkbox--on': enabled[def.field] }">
                  <text v-if="enabled[def.field]" class="checkbox__x">✓</text>
                </view>
                <text class="field-row__label">{{ fieldLabel(def.field) }}</text>
              </view>

              <view class="field-row__now">
                <text class="now-label">{{ t('correction.current') }}</text>
                <text class="now-value" :class="{ 'now-value--empty': !currentValue(def.field) }">
                  {{ currentLabel(def.field) || t('correction.empty') }}
                </text>
              </view>

              <!-- 勾选后才渲染编辑器 -->
              <view v-if="enabled[def.field]" class="field-row__edit">
                <!-- 图片字段：单独走图片选择 -->
                <template v-if="def.field === 'sale_times'">
                  <SaleSlotsEditor v-model="saleSlots" />
                  <text v-if="currentValue(def.field) && !saleSlots.length" class="field-hint">{{ t('submit.saleClear') }}</text>
                </template>
                <EvidenceUploader
                  v-else-if="def.kind === 'image'"
                  :model-value="values[def.field] ? [values[def.field]] : []"
                  :max="1"
                  immediate
                  :hint="t('correction.imageHint')"
                  @update:model-value="onImageChange(def.field, $event)"
                />
                <FieldEditor
                  v-else
                  :kind="def.kind === 'number' ? 'text' : def.kind"
                  :value="values[def.field] || ''"
                  :value-label="labels[def.field] || ''"
                  :options="optionsFor(def)"
                  :placeholder="placeholderFor(def)"
                  :maxlength="def.maxLength || 200"
                  @update:value="onValueChange(def.field, $event)"
                  @pick-city="openCityPicker(def.field)"
                  @pick-venue="openVenuePicker(def.field)"
                />
                <text v-if="def.field === 'date' && sessionHasMultipleDates" class="field-hint">
                  {{ t('correction.multiDateHint') }}
                </text>
              </view>
            </view>
          </view>

          <!-- 证据 -->
          <view class="card">
            <EvidenceUploader
              v-model="images"
              :max="MAX_IMAGES"
              immediate
              :title="t('correction.evidenceTitle')"
              :hint="t(isEventCorrection ? 'correction.eventEvidenceHint' : 'correction.evidenceHint')"
              @error="onEvidenceError"
            />
            <text v-if="errors.images" class="field-error">{{ errors.images }}</text>
          </view>

          <!-- 原因（必填）+ 来源链接 -->
          <view class="card">
            <ReasonCard
              v-model:reason="reason"
              v-model:source-url="sourceUrl"
              reason-required
              :title="t('correction.reasonTitle')"
              :error="errors.reason"
              :reason-placeholder="t('correction.reasonPlaceholder')"
            />
          </view>

          <view class="card">
            <text class="card-desc">{{ DISCLAIMER_SHORT }}{{ t('submit.contributorNotice') }}</text>
          </view>

          <view class="bottom-spacer" />
        </template>
      </scroll-view>

      <!-- 底部提交条 -->
      <view v-if="!loading && !loadError" class="submit-bar">
        <text v-if="errors.step" class="step-error">{{ errors.step }}</text>
        <view class="btn btn--primary btn--block" @click="submit">
          <text class="btn-text btn-text--light">
            {{ submitting ? t('submit.submitting') : t('correction.submit') }}
          </text>
        </view>
      </view>

      <!-- 城市选择器 -->
      <CityPicker
        :visible="cityPickerVisible"
        :selected-city="cityPickerSelected"
        @update:visible="cityPickerVisible = $event"
        @select="onCitySelect"
      />

      <!-- 场馆选择器（场次改场馆） -->
      <EntityPicker
        :visible="pickerVisible"
        kind="venue"
        @update:visible="pickerVisible = $event"
        @pick="onVenuePick"
      />
    </view>
  </PageLayout>
</template>

<script setup lang="ts">
import { computed, reactive, ref } from 'vue'
import { useI18n } from 'vue-i18n'
import { onLoad } from '@dcloudio/uni-app'
import PageLayout from '@/components/PageLayout/index.vue'
import SaleSlotsEditor from '@/components/SaleSlotsEditor/index.vue'
import { saleIssue, saleMinutes } from '@/utils/submissionSession'
import FieldEditor from '@/components/FieldEditor/index.vue'
import EvidenceUploader from '@/components/EvidenceUploader/index.vue'
import ReasonCard from '@/components/ReasonCard/index.vue'
import CityPicker from '@/components/CityPicker/index.vue'
import EntityPicker from '@/components/EntityPicker/index.vue'
import { sessionTitle } from '@/utils/sessionLabel'
import { eventApi } from '@/api/event'
import { artistApi } from '@/api/artist'
import { request } from '@/utils/request'
import { submissionApi } from '@/api/submission'
import { getNavBarMetrics } from '@/utils/system'
import { goBackOrTab } from '@/utils/pages'
import { DISCLAIMER_SHORT } from '@/constants/disclaimer'
import { EVENT_TYPE_LABEL, SESSION_STATUS_LABEL } from '@/constants/eventMeta'
import {
  ARTIST_GENDER_OPTIONS,
  ARTIST_TYPE_OPTIONS,
  CORRECTION_SCOPE_LABEL,
  PLACE_TYPE_OPTIONS,
  correctionFields,
} from '@/constants/submissionMeta'
import type { CorrectionFieldDef, CorrectionScope } from '@/constants/submissionMeta'
import type { EventSession } from '@/types/event'
import type { Place } from '@/types/place'
import type { SubmissionPayload } from '@/types/submission'

const { t } = useI18n()
const { statusBarHeight } = getNavBarMetrics()

const MAX_IMAGES = 3

/* ── 路由参数 ──────────────────────────────────────────────────────── */

const recordType = ref<CorrectionScope>('event')
const recordId = ref('')
const eventId = ref('')
const sessionId = ref(0)
const focusField = ref('')

/* ── 状态 ──────────────────────────────────────────────────────────── */

const loading = ref(true)
const loadError = ref('')
const recordTitle = ref('')
const targetSession = ref<EventSession>()
const saleSlots = ref<Array<{ date: string; time: string }>>([])
const eventTitle = ref('')
const displayTitle = computed(() => {
  const sess = targetSession.value
  if (!sess) return recordTitle.value
  const label = sess.session_name || sess.city
    ? sessionTitle(sess.session_name, sess.city)
    : sess.place_name
  return [eventTitle.value, label].filter(Boolean).join(' · ')
})
const submitting = ref(false)

/** 当前值：字段 → { value, label } */
const current = reactive<Record<string, { value: string; label: string }>>({})
/** 用户勾选了要改哪些字段 */
const enabled = reactive<Record<string, boolean>>({})
/** 新值 */
const values = reactive<Record<string, string>>({})
/** 新值的显示名（引用型字段用） */
const labels = reactive<Record<string, string>>({})

const images = ref<string[]>([])
const reason = ref('')
const sourceUrl = ref('')

const errors = reactive<Record<string, string>>({})

const cityPickerVisible = ref(false)
const cityPickerSelected = ref('')
/** 正在选城市的字段 */
const cityField = ref('')

const pickerVisible = ref(false)
/** 正在选场馆的字段 */
const venueField = ref('')

/* ── 计算属性 ──────────────────────────────────────────────────────── */

const fieldDefs = computed<CorrectionFieldDef[]>(() => correctionFields(recordType.value))

const scopeLabel = computed(() => {
  const base = CORRECTION_SCOPE_LABEL[recordType.value] || ''
  return recordType.value === 'event_session' ? `${base}` : base
})

const isEventCorrection = computed(() => recordType.value === 'event' || recordType.value === 'event_session')

const enabledCount = computed(() => Object.keys(enabled).filter((k) => enabled[k]).length)

/**
 * 目标场次是否有多个演出日期。
 *
 * ⚠️ 服务端的日期修正只改**首个**时间点 ⇒ 多日期时必须告诉用户，
 *    否则他会以为「日期改了这场就都改了」。
 */
const sessionHasMultipleDates = computed(() => sessionTimesCount.value > 1)
const sessionTimesCount = ref(0)

/* ── 生命周期 ──────────────────────────────────────────────────────── */

onLoad(async (query) => {
  const type = String(query?.type || 'event') as CorrectionScope
  recordType.value = type
  recordId.value = String(query?.id || '')
  eventId.value = String(query?.eventId || '')
  sessionId.value = Number(query?.sessionId || 0)
  focusField.value = String(query?.field || '')

  await loadRecord()

  // 进入时聚焦的字段默认勾选并展开
  if (focusField.value && fieldDefs.value.some((f) => f.field === focusField.value)) {
    enable(focusField.value)
  }
})

/* ── 取当前记录 ────────────────────────────────────────────────────── */

async function loadRecord() {
  loading.value = true
  loadError.value = ''
  try {
    if (recordType.value === 'event') {
      const d = await eventApi.detail(Number(recordId.value))
      recordTitle.value = d.title
      set('title', d.title || '')
      set('type', d.type || '', EVENT_TYPE_LABEL[d.type] || d.type)
      set('description', d.description || '')
      set('organizer', d.organizer || '')
      set('official_url', d.official_url || '')
      set('source_url', d.source_url || '')
      set('poster_url', d.poster_url || '')
    } else if (recordType.value === 'event_session') {
      const d = await eventApi.detail(Number(eventId.value || recordId.value))
      recordTitle.value = d.title
      const sess = (d.sessions || []).find((s) => String(s.id) === String(recordId.value))
      if (!sess) {
        loadError.value = t('correction.sessionNotFound')
        return
      }
      eventTitle.value = d.title
      targetSession.value = sess
      const sessionLabel = sess.session_name || sess.city || sess.place_name
      if (sessionLabel) recordTitle.value = `${d.title} · ${sessionLabel}`
      fillSession(sess)
    } else if (recordType.value === 'artist') {
      const d = await artistApi.detail(recordId.value)
      recordTitle.value = d.name
      set('name', d.name || '')
      set('sort_name', d.sort_name || '')
      set('type', d.type || '', artistTypeLabel(d.type))
      set('gender', d.gender || '', artistGenderLabel(d.gender))
      set('country', d.country || '')
      set('description', d.detail?.description || '')
      set('avatar_url', d.avatar_url || '')
    } else {
      const d = await request<Place>(`/places/${recordId.value}`, { method: 'GET' })
      recordTitle.value = d.name
      set('name', d.name || '')
      // city：新值是 **region.id**（places.city_id 存的是 region 主键）
      const region = pickCityRegion(d)
      set('city', region?.id || '', region?.name || d.city || '')
      set('type', d.type || '', placeTypeLabel(d.type))
      set('address', d.address || '')
      set('latitude', d.latitude ? String(d.latitude) : '')
      set('longitude', d.longitude ? String(d.longitude) : '')
    }
  } catch (e: any) {
    loadError.value = e?.message || t('correction.loadFailed')
  } finally {
    loading.value = false
  }
}

/** 场次修正：把场次的当前值填进字段表 */
function fillSession(sess: EventSession) {
  const t0 = sess.times?.[0]
  set('session_name', sess.session_name || '')
  set('sale_times', (sess.sale_times || []).join(','))
  saleSlots.value = (sess.sale_times || []).map(minute => ({ date: minute.slice(0, 10), time: minute.slice(11) }))
  set('date', t0?.event_date || '')
  set('start_time', t0?.start_time || '')
  set('end_time', t0?.end_time || '')
  set('venue', sess.place_id || '', sess.place_name || '')
  set('city', sess.city || '')
  set('address', sess.address || '')
  set('status', sess.status || '', SESSION_STATUS_LABEL[sess.status] || sess.status)
  sessionTimesCount.value = sess.times?.length || 0
}

/** 从场馆的 regions 里挑出「城市」那一层（与服务端推导口径一致：3 → 2 → 1） */
function pickCityRegion(p: Place) {
  const list = p.regions || []
  for (const level of [3, 2, 1]) {
    const hit = list.find((r) => r.level === level)
    if (hit) return hit
  }
  return list[0]
}

/** 记录当前值 */
function set(field: string, value: string, label = '') {
  current[field] = { value, label: label || value }
}

/* ── 字段标签 ──────────────────────────────────────────────────────── */

/** 字段的当前值（raw） */
function currentValue(field: string) {
  return current[field]?.value || ''
}

/**
 * 字段的当前值（展示用）。
 *
 * 枚举 / 引用型字段用 label（中文名 / 场馆名），
 * 普通文本直接用值本身。
 */
function currentLabel(field: string) {
  const c = current[field]
  if (!c) return ''
  return c.label || c.value
}

/**
 * 字段的中文名。
 *
 * ⚠️ 键是 **scope + field** 两级（submit.correctionField.<scope>.<field>）：
 *    同一个字段键在不同记录类型里含义不同 ——
 *    「type」在活动里是「活动类型」、在偶像里是「偶像类型」；
 *    「city」在场次里是「演出城市」、在场馆里是「场馆城市」。
 */
function fieldLabel(field: string) {
  const key = `submit.correctionField.${recordType.value}.${field}`
  const localized = t(key)
  if (localized && localized !== key) return localized
  return field
}

/* ── 勾选 / 编辑 ───────────────────────────────────────────────────── */

function enable(field: string) {
  enabled[field] = true
  // 新值默认取当前值 ⇒ 用户只改要改的那几处
  if (values[field] === undefined) {
    values[field] = current[field]?.value || ''
    labels[field] = current[field]?.label || ''
  }
}

function toggle(field: string) {
  if (enabled[field]) {
    enabled[field] = false
    return
  }
  enable(field)
}

function onValueChange(field: string, value: string) {
  values[field] = value
  // 文本类字段改了值，显示名也跟着变（否则「现在/改为」两处对不上）
  if (!labels[field] || !current[field] || labels[field] === current[field].label) {
    labels[field] = value
  }
}

function onImageChange(field: string, list: string[]) {
  values[field] = list[0] || ''
}

/* ── 选项 / 占位 ───────────────────────────────────────────────────── */

function optionsFor(def: CorrectionFieldDef) {
  switch (def.optionsKey) {
    case 'eventType':
      return Object.entries(EVENT_TYPE_LABEL).map(([value, label]) => ({ value, label }))
    case 'artistType':
      return ARTIST_TYPE_OPTIONS.map((o) => ({ label: t(o.labelKey), value: o.value }))
    case 'artistGender':
      return ARTIST_GENDER_OPTIONS.map((o) => ({ label: t(o.labelKey), value: o.value }))
    case 'placeType':
      return PLACE_TYPE_OPTIONS.map((o) => ({ label: t(o.labelKey), value: o.value }))
    case 'sessionStatus':
      return Object.entries(SESSION_STATUS_LABEL).map(([value, label]) => ({ value, label }))
    default:
      return []
  }
}

function placeholderFor(def: CorrectionFieldDef) {
  if (def.kind === 'city') return t('submit.pickCity')
  if (def.kind === 'venue') return t('submit.pickPlace')
  if (def.kind === 'date') return t('submit.pickDate')
  if (def.kind === 'enum') return t('submit.pickType')
  return t('submit.phOptional')
}

/* ── 城市 / 场馆选择 ───────────────────────────────────────────────── */

function openCityPicker(field: string) {
  cityField.value = field
  cityPickerSelected.value = current[field]?.label || ''
  cityPickerVisible.value = true
}

function onCitySelect(payload: { name: string; id: string; code: string; iso: string }) {
  const field = cityField.value
  if (!field) return
  if (recordType.value === 'place') {
    // 场馆：新值是 region.id（places.city_id）
    values[field] = payload.id || ''
  } else {
    // 场次：新值是英文城市名（event_sessions.city）
    values[field] = payload.code || payload.name
  }
  labels[field] = payload.name
}

function openVenuePicker(field: string) {
  venueField.value = field
  pickerVisible.value = true
}

function onVenuePick(payload: { id: string; name: string; subtitle: string; raw: any }) {
  const field = venueField.value
  if (!field) return
  values[field] = payload.id
  labels[field] = payload.name

  // ⚠️ 场次改了场馆，城市要跟着改 —— 否则会出现「场馆在 A 城、场次挂在 B 城」，
  //    该城市筛选里永远查不到这场演出（这正是修正通道要根治的老问题）。
  //    搜索命中现在带城市（places 索引文档有 city_id / city）⇒ 不用让用户手选。
  if (recordType.value === 'event_session') {
    const raw = payload.raw || {}
    const cityEN = raw.city || ''
    if (cityEN) {
      if (enabled['city']) {
        values['city'] = cityEN
        labels['city'] = cityEN
      } else if (enabled[field]) {
        // 城市没被勾选也要提示：否则用户以为改了场馆就够了
        errors.step = t('correction.venueImpliesCity')
      }
    }
  }
}

/* ── 提交 ──────────────────────────────────────────────────────────── */

function clearErrors() {
  for (const k of Object.keys(errors)) delete errors[k]
}

function onEvidenceError(msg: string) {
  errors.images = msg
}

async function submit() {
  if (submitting.value) return
  clearErrors()

  if (enabled.sale_times) {
    const session = { sale_slots: saleSlots.value }
    const issue = saleIssue(session)
    if (issue) {
      errors.step = t('submit.' + issue, { n: 1 })
      return
    }
    values.sale_times = saleMinutes(session).join(',')
    labels.sale_times = ''
  }
  const changed = fieldDefs.value.filter(f => enabled[f.field] &&
    (f.field !== 'sale_times' || values.sale_times !== currentValue(f.field)))
  if (!changed.length) {
    errors.step = t('correction.needOneField')
    return
  }
  if (!reason.value.trim()) {
    errors.reason = t('correction.needReason')
    errors.step = errors.reason
    return
  }
  const newSource = changed.some((f) => f.field === 'source_url') ? String(values.source_url ?? '').trim() : ''
  const evidenceURL = sourceUrl.value.trim() || newSource
  if (!images.value.length && !(isEventCorrection.value && evidenceURL)) {
    errors.images = t(isEventCorrection.value ? 'correction.needEventEvidence' : 'correction.needEvidence')
    errors.step = errors.images
    return
  }

  submitting.value = true
  try {
    const payload: SubmissionPayload = {
      version: 1,
      type: 'correction',
      correction: {
        record_type: recordType.value,
        record_id: recordId.value,
        changes: changed.map((f) => ({
          field: f.field,
          old_value: current[f.field]?.value || '',
          new_value: values[f.field] ?? '',
          new_label: labels[f.field] && labels[f.field] !== values[f.field] ? labels[f.field] : undefined,
          session_id: recordType.value === 'event_session' ? sessionId.value || Number(recordId.value) : undefined,
        })),
      },
      note: reason.value.trim(),
      source_url: evidenceURL,
    }

    await submissionApi.create({
      target_type: 'correction',
      target_id: recordId.value,
      title: recordTitle.value,
      content: reason.value.trim(),
      images: images.value.slice(),
      payload,
    })

    uni.showToast({ title: t('correction.submitSuccess'), icon: 'success' })
    setTimeout(() => {
      // ⚠️ 必须 redirectTo 到回执页，**不能**用 goBackOrTab：它的语义是
      //    「页面栈 >1 就 navigateBack」，而用户总是从活动 / 偶像 / 场馆详情页
      //    navigateTo 进来的（栈 ≥2）⇒ 提交后只会退回详情页，永远看不到回执。
      uni.redirectTo({ url: '/pages/profile/submissions' })
    }, 800)
  } catch (e: any) {
    errors.step = e?.message || t('submit.submitFailed')
  } finally {
    submitting.value = false
  }
}

/* ── 导航 ──────────────────────────────────────────────────────────── */

function goBack() {
  goBackOrTab('/pages/profile/index')
}

/* ── 枚举标签（当前值展示用）────────────────────────────────────────── */

function artistTypeLabel(v: string) {
  const hit = ARTIST_TYPE_OPTIONS.find((o) => o.value === v)
  return hit ? t(hit.labelKey) : v
}

function artistGenderLabel(v: string) {
  const hit = ARTIST_GENDER_OPTIONS.find((o) => o.value === v)
  return hit ? t(hit.labelKey) : v
}

function placeTypeLabel(v: string) {
  const hit = PLACE_TYPE_OPTIONS.find((o) => o.value === v)
  return hit ? t(hit.labelKey) : v
}
</script>

<style scoped>
.page {
  /*
    页面**锁定为视口高**，滚动只发生在内部 scroll-view 里。
    ⚠️ 为什么不能是 `min-height: 100vh`：
      那样页面本身也能滚（内容超出视口时），内层 scroll-view 又是一个滚动容器
      ⇒ 「页面 + scroll-view」双滚动，触摸手势被两套容器抢走
      ⇒ 表现为「偶尔上下滑动失效、卡在半路」。
      同款修法见 event/list.vue、home/index.vue、pages/event/submit-detail.vue。
    ⚠️ border-box 只针对 view，不影响 input / textarea（本项目的禁令只在那两类）。
  */
  height: 100vh;
  box-sizing: border-box;
  overflow: hidden;
  background: #f5f5f5;
  display: flex;
  flex-direction: column;
}

.nav {
  flex-shrink: 0;
  display: flex;
  align-items: center;
  justify-content: space-between;
  padding: 18rpx 30rpx 20rpx;
  background: #fff;
  border-bottom: 1rpx solid rgba(236, 236, 236, 1);
}

.nav-title {
  font-size: 34rpx;
  font-weight: 600;
  color: #333;
}

.nav-placeholder {
  width: 40rpx;
}

.scroll-body {
  /*
    唯一的滚动容器。
    ⚠️ min-height:0 让 flex 子项能收缩到内容高度以下（否则 scroll-view 撑破视口）。
  */
  flex: 1;
  min-height: 0;
  overflow: hidden;
  padding: 20rpx 24rpx 0;
  box-sizing: border-box;
}

.card {
  background: #fff;
  border-radius: 30rpx;
  padding: 28rpx;
  margin-bottom: 20rpx;
  border: 1rpx solid rgba(236, 236, 236, 1);
  box-shadow: 0 10rpx 30rpx rgba(0, 0, 0, 0.05);
}

.card-head {
  display: flex;
  align-items: baseline;
  justify-content: space-between;
  margin-bottom: 16rpx;
}

.card-title {
  font-size: 28rpx;
  font-weight: 600;
  color: #333;
}

.card-tip {
  font-size: 22rpx;
  color: #aaa;
}

.card-desc {
  display: block;
  font-size: 24rpx;
  color: #888;
  line-height: 1.6;
}

.target-line {
  display: flex;
  align-items: center;
  gap: 12rpx;
  margin-bottom: 12rpx;
}

.target-label {
  font-size: 22rpx;
  color: #999;
  background: #f5f5f5;
  padding: 6rpx 14rpx;
  border-radius: 20rpx;
  flex-shrink: 0;
}

.target-title {
  flex: 1;
  font-size: 28rpx;
  font-weight: 600;
  color: #333;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.state {
  text-align: center;
  color: #aaa;
  font-size: 26rpx;
  padding: 60rpx 0;
}

.state--error {
  color: #f36c6c;
}

/* ── 字段行 ── */
.field-row {
  padding: 22rpx 0;
  border-top: 1rpx solid #f4f4f4;
}

.field-row:first-of-type {
  border-top: none;
}

.field-row__head {
  display: flex;
  align-items: center;
  gap: 14rpx;
}

.checkbox {
  width: 36rpx;
  height: 36rpx;
  border-radius: 8rpx;
  border: 2rpx solid #ddd;
  display: flex;
  align-items: center;
  justify-content: center;
  flex-shrink: 0;
}

.checkbox--on {
  background: #fea500;
  border-color: #fea500;
}

.checkbox__x {
  color: #fff;
  font-size: 24rpx;
  line-height: 1;
}

.field-row__label {
  flex: 1;
  font-size: 27rpx;
  color: #333;
  font-weight: 500;
}

.field-row__now {
  display: flex;
  align-items: baseline;
  gap: 12rpx;
  margin: 10rpx 0 4rpx 50rpx;
}

.now-label {
  font-size: 22rpx;
  color: #bbb;
  flex-shrink: 0;
}

.now-value {
  flex: 1;
  font-size: 24rpx;
  color: #888;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.now-value--empty {
  color: #ccc;
}

.field-row__edit {
  margin: 16rpx 0 4rpx 50rpx;
}

.field-error {
  display: block;
  margin-top: 14rpx;
  font-size: 24rpx;
  color: #f36c6c;
}
.field-hint {
  display: block;
  margin-top: 10rpx;
  font-size: 22rpx;
  color: #b8791a;
  line-height: 1.5;
}

.bottom-spacer {
  height: 60rpx;
}

.submit-bar {
  padding: 18rpx 24rpx calc(18rpx + env(safe-area-inset-bottom));
  background: #fff;
  box-shadow: 0 -8rpx 24rpx rgba(0, 0, 0, 0.06);
}

.step-error {
  display: block;
  margin-bottom: 12rpx;
  font-size: 24rpx;
  color: #f36c6c;
}

.btn {
  height: 92rpx;
  border-radius: 46rpx;
  display: flex;
  align-items: center;
  justify-content: center;
}

.btn--block {
  width: 100%;
}

.btn--primary {
  background: linear-gradient(135deg, #fea500 0%, #ffd200 100%);
}

.btn-text {
  font-size: 30rpx;
  color: #555;
}

.btn-text--light {
  color: #fff;
  font-weight: 600;
}
</style>
