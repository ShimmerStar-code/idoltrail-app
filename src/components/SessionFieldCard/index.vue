<!--
  SessionFieldCard  场次字段表单（由 FieldEditor 组合而成）
  ─────────────────────────────────────
  用在「新建活动 / 加场次」向导的场次列表里（pages/event/submit-detail.vue）。

  ⚠️ 信息修正页**不用**这个组件：它直接用 FieldEditor 逐字段渲染
     （改时间 / 改场馆 / 改城市），两者不是同一套交互。

  城市与场馆**不手打**：
    · 城市走 CityPicker（产出的英文写法才是库内真实写法，手打筛不出活动）；
    · 场馆从库里挑（点一下打开 EntityPicker 搜索），挑完自动带出城市与地址。

  ⚠️ 场馆这一项用**可点行**（而不是 FieldEditor 的 'venue'）：
     场馆是「引用型」字段，值是 place.id、显示名要另取 ⇒
     走 FieldEditor 的 'venue' 行只是 readonly 展示 + 抛 pick-venue 事件，
     这里直接用可点行，交互更短。

  props:
    modelValue      DraftSession
    index           第几个场次（展示用）
    duplicateDates  string[]  目标活动已有的演出日期（重复提醒）
    venues          DraftVenueRef[]  已选场馆清单（场次用 venue_index 引用）
    fields          要渲染的字段（默认全字段）

  emits:
    update:modelValue
    remove
    pick-city
    pick-venue
-->
<template>
  <view class="sc-card" :class="{ 'sc-card--error': !!error }">
    <view class="sc-head">
      <!--
        卡片标题：**城市名**（不是「场次名 1」）。

        ⚠️ 为什么：用户填表时心里想的是「上海那一场」「北京那一场」，
          「场次名 1」是数据库里的自增序号，对用户毫无意义。
          城市还没选时先显示序号占位，选完立刻变成城市名。
      -->
      <text class="sc-title">{{ cityTitle }}</text>
      <text class="sc-remove" @click="$emit('remove')">{{ t('submit.removeTag') }}</text>
    </view>

    <!-- 本场次的校验错误（父组件按场次序号定位后传进来） -->
    <text v-if="error" class="sc-error">{{ error }}</text>

    <!-- 重复提醒：不硬拦，但要让用户看见 -->
    <view v-if="isDuplicate" class="sc-warn">
      <text class="sc-warn-text">{{ t('submit.duplicateHint') }}</text>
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


    <!--
      场馆：**直接在这里从库里挑**（与 admin-web 的场次弹窗一致）。
      ⚠️ 为什么不是「先备清单、再从清单里挑」：
        那样用户要先在别的步骤把场馆备好、再回来给场次挂上，
        顺序与「这场演出在哪」的自然写法相反。
        现在选中的场馆仍然收进上层的 venues 清单（按 place_id 去重），
        场次用 venue_index 引用它 —— 载荷契约与服务端保持不变。
    -->
    <view v-if="has('venue')" class="sc-field">
      <text class="sc-label">{{ t('submit.fieldPlace') }}</text>
      <view class="sc-row sc-row--tap" @tap="onPickVenue">
        <text class="sc-value" :class="{ 'sc-value--ph': !currentVenueName }">
          {{ currentVenueName || t('submit.pickPlace') }}
        </text>
        <uni-icons type="right" size="8" color="#999" />
      </view>
      <text class="sc-hint">{{ t('submit.sessionVenueHint') }}</text>
    </view>

    <view v-if="!fields.length" class="sc-field">
      <text class="sc-label">{{ t('submit.sessionTitle') }}</text>
      <FieldEditor
        kind="text" :value="modelValue.session_name || ''" :maxlength="100"
        :placeholder="modelValue.city_label || modelValue.city || t('submit.phOptional')"
        @update:value="set('session_name', $event)" />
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

      ⚠️ 时间点以**日期为主**：标题行直接写日期（没选就写「未选日期」），
        不再用「第 N 天」——「第几天」是数据库的自增序号，
        对用户没有意义（用户想的是「3 月 20 号那一场」）。
    -->
    <view v-if="has('date')" class="sc-field">
      <text class="sc-label">{{ t('submit.fieldTimes') }}</text>

      <view v-for="(tm, ti) in modelValue.times" :key="ti" class="time-point">
        <view class="time-point__head">
          <text class="time-point__title">{{ tm.date || t('submit.timePointUnset') }}</text>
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
          <view v-if="has('duration')" class="sc-half">
            <text class="sc-label">{{ t('submit.fieldDuration') }}</text>
            <!--
              时长用 picker 选，不用手打数字：
              手打要处理空串 / 非数字 / 超范围，picker 一律给合法值。
            -->
            <picker
              mode="selector"
              :range="durationLabels"
              :value="durationIndex(tm.duration)"
              @change="onDurationChange(ti, $event)"
            >
              <view class="sc-picker">
                <text class="sc-picker-value">{{ durationLabel(tm.duration) }}</text>
                <uni-icons type="right" size="8" color="#999" />
              </view>
            </picker>
          </view>
        </view>

        <view v-if="!fields.length" class="time-point__split">
          <view class="sc-half">
            <text class="sc-label">{{ t('submit.doorsOpen') }}</text>
            <FieldEditor
              kind="time" :value="tm.door_time || ''" :placeholder="t('submit.phOptional')"
              @update:value="setTime(ti, 'door_time', $event)" />
            <text v-if="tm.door_time" class="time-point__del" @tap="setTime(ti, 'door_time', '')">{{ t('submit.clearTime') }}</text>
          </view>
          <view class="sc-half">
            <text class="sc-label">{{ t('submit.endAt') }}</text>
            <FieldEditor
              kind="time" :value="tm.end_override || endTimeFromDuration(tm.start_time, tm.duration) || ''"
              :placeholder="t('submit.phOptional')" @update:value="setTime(ti, 'end_override', $event)" />
            <text v-if="tm.end_override" class="time-point__del" @tap="setTime(ti, 'end_override', '')">{{ t('submit.autoEnd') }}</text>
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

    <view v-if="!fields.length" class="sc-field">
      <SaleSlotsEditor :model-value="modelValue.sale_slots || []" @update:model-value="updateSales" />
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
import SaleSlotsEditor from '@/components/SaleSlotsEditor/index.vue'
import FieldEditor from '@/components/FieldEditor/index.vue'
import { SESSION_STATUS_LABEL } from '@/constants/eventMeta'
import {
  DEFAULT_SESSION_DURATION,
  endTimeFromDuration,
  SESSION_DURATION_OPTIONS,
} from '@/utils/sessionTime'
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
  (e: 'pick-venue'): void
}>()

/**
 * 全字段顺序。
 *
 * ⚠️ 与 admin-web 的场次弹窗对齐、也符合「这场演出在哪、什么时候」的自然写法：
 *    城市 → 场馆 → 演出日期时间 → 地址 → 状态。
 *
 * 可选场次名默认使用城市，结束时间默认按时长推算。
 */
const ALL_FIELDS = [
  'city',
  'venue',
  'date',
  'start_time',
  'duration',
  'address',
  'status',
]

const activeFields = computed(() => (props.fields.length ? props.fields : ALL_FIELDS))

function has(field: string) {
  return activeFields.value.includes(field)
}

/**
 * 卡片标题：**城市名**。
 *
 * ⚠️ 城市还没选时显示「请选择城市」——
 *   不退回「场次名 1 / 场次 2」这种编号（用户对不上号），
 *   也不显示「场次名」这个词（它已经不是一个独立字段了）。
 */
const cityTitle = computed(() => {
  return props.modelValue.city_label || props.modelValue.city || t('submit.pickCity')
})

/* ── 时长 ───────────────────────────────────────────────────────────── */

/** picker 的显示文案：例如「120 分钟」 */
const durationLabels = computed(() =>
  SESSION_DURATION_OPTIONS.map((m) => t('submit.durationValue', { n: m })),
)

/** 当前时长在选项里的下标；不在选项里（老草稿的怪值）时兜到默认值 */
function durationIndex(duration: number): number {
  const idx = SESSION_DURATION_OPTIONS.indexOf(duration)
  return idx < 0 ? SESSION_DURATION_OPTIONS.indexOf(DEFAULT_SESSION_DURATION) : idx
}

/** 当前时长的显示文案 */
function durationLabel(duration: number): string {
  return t('submit.durationValue', { n: duration })
}

/** 选了某个时长 */
function onDurationChange(index: number, e: { detail: { value: string | number } }) {
  const minutes = SESSION_DURATION_OPTIONS[Number(e.detail.value)]
  if (minutes === undefined) return
  setTime(index, 'duration', minutes)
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

/**
 * 本场次当前选中的场馆下标；-1 = 还没选。
 *
 * ⚠️ 清单可能已经被上层改过（删掉一个场馆后下标要整体前移），
 *    所以这里要再兜一次越界判断，不能直接拿 modelValue.venue_index 用。
 */
const venueIndex = computed(() => {
  const idx = props.modelValue.venue_index
  return idx >= 0 && idx < venueList.value.length ? idx : -1
})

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
  key: 'city_id' | 'address' | 'status' | 'session_name',
  value: string,
) {
  emit('update:modelValue', { ...props.modelValue, [key]: value })
}

/** 改某一个时间点的字段 */
function setTime(
  index: number,
  key: 'date' | 'start_time' | 'duration' | 'end_override' | 'door_time',
  value: string | number,
) {
  const times = props.modelValue.times.map((tm, i) =>
    i === index ? { ...tm, [key]: value } : tm,
  )
  emit('update:modelValue', { ...props.modelValue, times })
}

function updateSales(sale_slots: DraftSession['sale_slots']) {
  emit('update:modelValue', { ...props.modelValue, sale_slots })
}

/** 加一个时间点（同一场馆的连演日期） */
function addTime() {
  const times = [
    ...props.modelValue.times,
    { date: '', start_time: '', duration: DEFAULT_SESSION_DURATION },
  ]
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
 * 点场馆行：让上层打开 EntityPicker 去库里挑。
 *
 * ⚠️ 选完之后的「带出城市 / 地址 / 场次名」由上层做
 *    （上层才知道 venues 清单该放哪一条、索引是多少）。
 */
function onPickVenue() {
  emit('pick-venue')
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

/* 时长选择行（picker 的自定义内容，样式对齐 FieldEditor 的 fe-row） */
.sc-picker {
  display: flex;
  align-items: center;
  justify-content: space-between;
  min-height: 76rpx;
  padding: 0 20rpx;
  background: #f7f7f7;
  border-radius: 16rpx;
}

.sc-picker-value {
  flex: 1;
  font-size: 26rpx;
  color: #333;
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

/* 可点行（场馆：点开去库里挑） */
.sc-row--tap:active {
  background: #efefef;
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
