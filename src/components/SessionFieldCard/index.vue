<!--
  SessionFieldCard  场次字段表单（由 FieldEditor 组合而成）
  ─────────────────────────────────────
  用在两处：
    1. 「新建活动 / 加场次」向导里的「加一场」；
    2. 信息修正里的场次修正（改时间 / 改场馆 / 改城市）。

  城市与场馆**不手打**：
    · 城市走 CityPicker（产出的英文写法才是库内真实写法，手打筛不出活动）；
    · 场馆从「已备场馆清单」里挑（上一���步已经把库里的 + 本地新建的都备好了），
      挑完自动带出城市与地址。

  ⚠️ 场馆这一项用本地 <picker> 而不是 FieldEditor 的 'venue'：
     修正场景的场馆是「从库里搜一个」（走 EntityPicker），
     上报场景是「从已备清单里挑一个」—— 两种交互，不是同一个编辑器。

  props:
    modelValue      DraftSession
    index           第几个场次（展示用）
    duplicateDates  string[]  目标活动已有的演出日期（重复提醒）
    venues          DraftVenueRef[]  已备场馆清单
    fields          要渲染的字段（默认全字段）

  emits:
    update:modelValue
    remove
    pick-city
-->
<template>
  <view class="sc-card" :class="{ 'sc-card--error': !!error }">
    <view class="sc-head">
      <text class="sc-title">{{ t('submit.fieldSessionName') }} {{ index + 1 }}</text>
      <text class="sc-remove" @click="$emit('remove')">{{ t('submit.removeTag') }}</text>
    </view>

    <!-- 本场次的校验错误（父组件按场次序号定位后传进来） -->
    <text v-if="error" class="sc-error">{{ error }}</text>

    <!-- 重复提醒：不硬拦，但要让用户看见 -->
    <view v-if="isDuplicate" class="sc-warn">
      <text class="sc-warn-text">{{ t('submit.duplicateHint') }}</text>
    </view>

    <view v-if="has('session_name')" class="sc-field">
      <text class="sc-label">{{ t('submit.fieldSessionName') }}</text>
      <FieldEditor
        kind="text"
        :value="modelValue.session_name"
        :placeholder="t('submit.phSessionName')"
        :maxlength="40"
        @update:value="set('session_name', $event)"
      />
      <!-- 选完场馆会自动填城市名，这里说明一下，免得以为是系统乱填的 -->
      <text class="sc-hint">{{ t('submit.sessionNameAutoHint') }}</text>
    </view>

    <view v-if="has('venue')" class="sc-field">
      <text class="sc-label">{{ t('submit.fieldPlace') }}</text>
      <picker :range="venueLabels" :value="pickerValue" @change="onVenueChange">
        <view class="sc-row">
          <text class="sc-value" :class="{ 'sc-value--ph': !currentVenueName }">
            {{ currentVenueName || t('submit.pickPlace') }}
          </text>
          <uni-icons type="right" size="8" color="#999" />
        </view>
      </picker>
      <text v-if="!venueList.length" class="sc-hint">{{ t('submit.sessionNoVenueHint') }}</text>
    </view>

    <view v-if="has('city')" class="sc-field">
      <text class="sc-label">{{ t('submit.fieldCity') }}</text>
      <!--
        已选场馆 ⇒ 城市**只读**。

        ⚠️ 为什么不让用户再选：event_sessions.city 决定这场演出出现在哪个城市的
          筛选里，而场馆（places.city_id）是另一套字段、两者不会互相纠正 ⇒
          挑完场馆又手选一个别的城市，就会出现「场馆在 A 城、场次挂在 B 城」，
          A 城的用户永远看不到这场演出（cityMismatch 那条提醒就是防这个的）。
          既然城市能从场馆带出来，就不该再给一个能改出冲突的入口。
      -->
      <view v-if="venueLocked" class="sc-row sc-row--readonly">
        <text class="sc-value">{{ modelValue.city_label || modelValue.city || '-' }}</text>
        <uni-icons type="info" size="10" color="#bbb" />
      </view>
      <FieldEditor
        v-else
        kind="city"
        :value="modelValue.city_id"
        :value-label="modelValue.city_label"
        :placeholder="t('submit.pickCity')"
        @update:value="set('city_id', $event)"
        @pick-city="$emit('pick-city')"
      />
      <text v-if="venueLocked" class="sc-hint">{{ t('submit.sessionCityFromVenue') }}</text>
      <!--
        城市与场馆不一致的提醒。
        ⚠️ 为什么要提醒：event_sessions.city 决定这场演出出现在哪个城市的筛选里。
          场馆在 A 城、场次填 B 城 ⇒ 场馆所在城市永远看不到这场演出
          （场馆和城市是两套字段，不会互相纠正）。
      -->
      <text v-if="cityMismatch" class="sc-warn-text sc-warn-text--inline">
        {{ t('submit.cityMismatch', { city: venueCityLabel, sessionCity: modelValue.city_label }) }}
      </text>
    </view>

    <view v-if="has('address')" class="sc-field">
      <text class="sc-label">{{ t('submit.fieldAddress') }}</text>
      <FieldEditor
        kind="text"
        :value="modelValue.address"
        :placeholder="t('submit.phOptional')"
        :maxlength="120"
        @update:value="set('address', $event)"
      />
    </view>

    <!--
      演出时间点：**一场可以有多个**（三晚连演 = 1 场 3 时间点）。
      ⚠️ 与数据模型一致（event_sessions 一行 + event_times 多行），
        详情页也会渲染成「一场多日期」。
    -->
    <view v-if="has('date')" class="sc-field">
      <text class="sc-label">{{ t('submit.fieldTimes') }}</text>

      <view v-for="(tm, ti) in modelValue.times" :key="ti" class="time-point">
        <view class="time-point__head">
          <text class="time-point__title">{{ t('submit.fieldTimePoint', { n: ti + 1 }) }}</text>
          <text
            v-if="modelValue.times.length > 1"
            class="time-point__del"
            @click="removeTime(ti)"
          >{{ t('submit.removeTag') }}</text>
        </view>

        <FieldEditor
          kind="date"
          :value="tm.date"
          :placeholder="t('submit.pickDate')"
          @update:value="setTime(ti, 'date', $event)"
        />

        <view class="time-point__split">
          <view v-if="has('start_time')" class="sc-half">
            <text class="sc-label">{{ t('submit.fieldStart') }}</text>
            <FieldEditor
              kind="time"
              :value="tm.start_time"
              :placeholder="t('submit.phNotSet')"
              @update:value="setTime(ti, 'start_time', $event)"
            />
          </view>
          <view v-if="has('end_time')" class="sc-half">
            <text class="sc-label">{{ t('submit.fieldEnd') }}</text>
            <FieldEditor
              kind="time"
              :value="tm.end_time"
              :placeholder="t('submit.phNotSet')"
              @update:value="setTime(ti, 'end_time', $event)"
            />
          </view>
        </view>

        <view v-if="isTimeDuplicate(tm.date)" class="sc-warn">
          <text class="sc-warn-text">{{ t('submit.duplicateHint') }}</text>
        </view>
      </view>

      <view class="btn btn--ghost btn--block sc-add-time" @click="addTime">
        <text class="btn-text">{{ t('submit.addTimePoint') }}</text>
      </view>
    </view>

    <view v-if="has('status')" class="sc-field">
      <text class="sc-label">{{ t('submit.fieldStatus') }}</text>
      <FieldEditor
        kind="enum"
        :value="modelValue.status"
        :options="statusOptions"
        :placeholder="t('submit.pickType')"
        @update:value="set('status', $event)"
      />
    </view>
  </view>
</template>

<script setup lang="ts">
import { computed } from 'vue'
import { useI18n } from 'vue-i18n'
import FieldEditor from '@/components/FieldEditor/index.vue'
import { SESSION_STATUS_LABEL } from '@/constants/eventMeta'
import type { DraftSession, DraftVenueRef } from '@/types/submission'

const { t } = useI18n()

const props = withDefaults(
  defineProps<{
    modelValue: DraftSession
    index: number
    duplicateDates?: string[]
    venues?: DraftVenueRef[]
    fields?: string[]
    /** 本场次的校验错误（父组件定位到具体场次后传入） */
    error?: string
  }>(),
  { duplicateDates: () => [], venues: () => [], fields: () => [], error: '' },
)

const emit = defineEmits<{
  (e: 'update:modelValue', v: DraftSession): void
  (e: 'remove'): void
  (e: 'pick-city'): void
}>()

/** 全字段顺序 */
const ALL_FIELDS = [
  'session_name',
  'venue',
  'city',
  'address',
  'date',
  'start_time',
  'end_time',
  'status',
]

const activeFields = computed(() => (props.fields.length ? props.fields : ALL_FIELDS))

function has(field: string) {
  return activeFields.value.includes(field)
}

/** 人工可设的 5 个场次状态（ENDED 由系统按过期自动置，不给用户选） */
const STATUS_OPTIONS = ['TBD', 'SCHEDULED', 'ON_SALE', 'SOLD_OUT', 'CANCELLED']

const statusOptions = computed(() =>
  STATUS_OPTIONS.map((s) => ({ label: SESSION_STATUS_LABEL[s] || s, value: s })),
)

const isDuplicate = computed(() =>
  props.modelValue.times.some((tm) => !!tm.date && props.duplicateDates.includes(tm.date)),
)

const venueList = computed(() => props.venues || [])

/** 场馆下拉的显示文案：本地新建的标一个「新建」角标 */
const venueLabels = computed(() =>
  venueList.value.map((v) => (v.is_new ? `${v.name}（${t('submit.chipNew')}）` : v.name)),
)

/**
 * 本场次当前选中的场馆下标；-1 = 还没选。
 *
 * ⚠️ 显示与「picker 的 value」要分开：picker 的 value 不能是 -1，
 * 但「没选场馆」时又不能显示成清单里的第一个（会让人以为已经选了）。
 */
const venueIndex = computed(() => {
  const idx = props.modelValue.venue_index
  return idx >= 0 && idx < venueList.value.length ? idx : -1
})

const pickerValue = computed(() => (venueIndex.value < 0 ? 0 : venueIndex.value))

const currentVenueName = computed(() => {
  const v = venueIndex.value >= 0 ? venueList.value[venueIndex.value] : null
  return v?.name || ''
})

/** 选中的场馆所在城市（展示用） */
const venueCityLabel = computed(() => {
  const v = venueIndex.value >= 0 ? venueList.value[venueIndex.value] : null
  if (!v) return ''
  return v.city_label || v.city || ''
})

/**
 * 是否已锁定城市（已选场馆 ⇒ 城市由场馆带出，不再让用户改）。
 *
 * ⚠️ 这是「场馆对城市错」那个坑的根治点：
 *    挑完场馆就自动带出城市，但用户随后可以改城市 ⇒ 改错了要提醒，
 *    与其提醒不如**不给改的机会**（场次城市必须等于场馆城市）。
 */
const venueLocked = computed(() => venueIndex.value >= 0)

/**
 * 场次城市与场馆城市是否不一致。
 *
 * ⚠️ 这是「场馆对城市错」那个坑的最后一层防线：
 *    event_sessions.city 决定这场演出出现在哪个城市的筛选里，
 *    而场馆（places.city_id）是另一套字段，两者不会互相纠正。
 *    挑完场馆会自动带出城市，但用户随后可以改城市 ⇒ 改错了要提醒。
 */
const cityMismatch = computed(() => {
  const venueCity = venueCityLabel.value
  const sessionCity = props.modelValue.city_label || props.modelValue.city || ''
  if (!venueCity || !sessionCity) return false
  return venueCity.toLowerCase() !== sessionCity.toLowerCase()
})

function set(
  key: 'session_name' | 'city_id' | 'address' | 'status',
  value: string,
) {
  emit('update:modelValue', { ...props.modelValue, [key]: value })
}

/** 改某一个时间点的字段 */
function setTime(index: number, key: 'date' | 'start_time' | 'end_time', value: string) {
  const times = props.modelValue.times.map((tm, i) =>
    i === index ? { ...tm, [key]: value } : tm,
  )
  emit('update:modelValue', { ...props.modelValue, times })
}

/** 加一个时间点（同一场馆的连演日期） */
function addTime() {
  const times = [...props.modelValue.times, { date: '', start_time: '', end_time: '' }]
  emit('update:modelValue', { ...props.modelValue, times })
}

/** 删一个时间点（至少留一个） */
function removeTime(index: number) {
  if (props.modelValue.times.length <= 1) return
  const times = props.modelValue.times.filter((_, i) => i !== index)
  emit('update:modelValue', { ...props.modelValue, times })
}

/** 该日期与目标活动已有场次重复 */
function isTimeDuplicate(date: string) {
  if (!date) return false
  return props.duplicateDates.includes(date)
}

/**
 * 挑场馆：顺手把城市 / 地址 / 国家带过来（场馆定了，城市通常也就定了）。
 *
 * ⚠️ 场馆清单为空时 picker 没法选，页面会提示「先回上一步备好场馆」。
 *
 * 顺带把**场次名**默认填成城市名（用户没自己起名时才填）：
 * 多数场次就叫「XX 站」，城市名就是最常见的场次名 ⇒ 少填一项、少想一次。
 * 已经改过的名字不动（用户填过就以用户为准）。
 */
function onVenueChange(e: { detail: { value: string | number } }) {
  const idx = Number(e.detail.value)
  const v = venueList.value[idx]
  if (!v) {
    emit('update:modelValue', { ...props.modelValue, venue_index: -1 })
    return
  }
  const cityName = v.city_label || v.city || ''
  emit('update:modelValue', {
    ...props.modelValue,
    venue_index: idx,
    city: v.city || props.modelValue.city,
    city_id: v.city_id || props.modelValue.city_id,
    city_label: v.city_label || props.modelValue.city_label,
    country: v.country || props.modelValue.country,
    address: v.address || props.modelValue.address,
    session_name: props.modelValue.session_name || cityName,
  })
}
</script>

<style scoped>
.sc-card {
  background: #fff;
  border-radius: 24rpx;
  border: 1rpx solid rgba(236, 236, 236, 1);
  box-shadow: 0 6rpx 20rpx rgba(0, 0, 0, 0.04);
  padding: 24rpx 26rpx;
  margin-bottom: 20rpx;
}

.sc-head {
  display: flex;
  align-items: center;
  justify-content: space-between;
  margin-bottom: 12rpx;
}

.sc-title {
  font-size: 28rpx;
  font-weight: 600;
  color: #333;
}

.sc-remove {
  font-size: 24rpx;
  color: #f36c6c;
  padding: 6rpx 10rpx;
}

.sc-warn {
  background: rgba(254, 165, 0, 0.1);
  border-radius: 12rpx;
  padding: 14rpx 16rpx;
  margin-bottom: 16rpx;
}

.sc-warn-text {
  font-size: 22rpx;
  color: #b8791a;
  line-height: 1.5;
}

/* 城市不一致提醒（行内，紧跟在城市字段后面） */
.sc-warn-text--inline {
  display: block;
  margin-top: 8rpx;
}

/* 整张卡片标红（本场次校验不过） */
.sc-card--error {
  border-color: rgba(243, 108, 108, 0.5);
}

.sc-error {
  display: block;
  margin-bottom: 12rpx;
  font-size: 23rpx;
  color: #f36c6c;
  line-height: 1.5;
}

.sc-hint {
  display: block;
  margin: -6rpx 0 18rpx;
  font-size: 22rpx;
  color: #b8791a;
  line-height: 1.5;
}

.sc-field {
  margin-bottom: 18rpx;
}

.sc-field:last-child {
  margin-bottom: 0;
}

.sc-field--split {
  display: flex;
  gap: 20rpx;
}

/* 演出时间点（一块 = 一个日期） */
.time-point {
  padding: 18rpx;
  margin-bottom: 16rpx;
  border-radius: 16rpx;
  background: #fafafa;
  border: 1rpx solid #f0f0f0;
}
.time-point__head {
  display: flex;
  align-items: center;
  justify-content: space-between;
  margin-bottom: 12rpx;
}
.time-point__title {
  font-size: 24rpx;
  color: #888;
  font-weight: 600;
}
.time-point__del {
  font-size: 23rpx;
  color: #f36c6c;
  padding: 4rpx 10rpx;
}
.time-point__split {
  display: flex;
  gap: 16rpx;
  margin-top: 14rpx;
}
.sc-add-time {
  margin-top: 4rpx;
  height: 76rpx;
  border-radius: 38rpx;
}

.sc-half {
  flex: 1;
}

.sc-label {
  display: block;
  font-size: 26rpx;
  color: #333;
  margin-bottom: 12rpx;
}

.sc-row {
  display: flex;
  align-items: center;
  justify-content: space-between;
  min-height: 76rpx;
  padding: 0 20rpx;
  background: #f7f7f7;
  border-radius: 16rpx;
}

/* 只读行（城市由场馆带出时）：底色更浅 + 不可点 */
.sc-row--readonly {
  background: #fafafa;
  color: #999;
}

.sc-value {
  flex: 1;
  font-size: 26rpx;
  color: #333;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.sc-value--ph {
  color: #bbb;
}
</style>
