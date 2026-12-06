<!--
  VenueFieldCard  场馆字段表单（由 FieldEditor 组合而成）
  ─────────────────────────────────────
  用在两处：
    1. 「新建活动 / 加场次」向导里的「本地新建一个场馆」；
    2. 整个情报就是「新建场馆」时的那一步。

  为什么不用一张整表（原来的 VenueFormCard）：
    信息修正场景要能**只改一项**（只改地址 / 只改城市），
    整表渲染会让用户以为要把所有字段重填一遍。
    ⇒ 这里用 fields 白名单控制渲染哪些字段，
       修正常用「全字段」白名单，修正只给需要的字段。

  城市**不手打**：走 CityPicker —— 它产出的是库内真实写法（英文），
  手打城市名会让后续筛选一条都筛不出来。
  顺带：Country 由 CityPicker 带出的 iso 自动填（用户不用手打两位代码）。

  props:
    modelValue  DraftVenue
    fields      要渲染的字段（默认全字段）
    title       卡片标题
    error       整体错误提示（父组件校验后传入）

  emits:
    update:modelValue
    pick-city
-->
<template>
  <view class="vf-card">
    <view v-if="title" class="vf-head">
      <text class="vf-title">{{ title }}</text>
      <text class="vf-tip">{{ t('submit.requiredVenueHint') }}</text>
    </view>

    <!--
      城市**排第一个**。

      ⚠️ 为什么：场馆的唯一键是「名称 + 城市」（uk_places_name_city），
        而城市是筛选活动的那把钥匙（event_sessions.city 用英文写法）⇒
        先定城市，用户在填名称时就知道是「哪个城市的哪个场馆」，
        也避免先写完名称再发现城市选错要回来改。
    -->
    <view v-if="has('city')" class="vf-field">
      <text class="vf-label">{{ t('submit.fieldCity') }}</text>
      <FieldEditor
        kind="city"
        :value="modelValue.city_id"
        :value-label="modelValue.city_label"
        :placeholder="t('submit.pickCity')"
        :error="fieldError.city"
        @update:value="setCityId($event)"
        @pick-city="$emit('pick-city')"
      />
    </view>

    <view v-if="has('country')" class="vf-field">
      <text class="vf-label">{{ t('submit.fieldCountry') }}</text>
      <CountryPickerField :value="modelValue.country" :placeholder="t('submit.pickCountry')" @update:value="set('country', $event)" />
    </view>

    <view v-if="has('name')" class="vf-field">
      <text class="vf-label">{{ t('submit.fieldVenueName') }}</text>
      <FieldEditor
        kind="text"
        :value="modelValue.name"
        :placeholder="t('submit.phVenueName')"
        :maxlength="60"
        :error="fieldError.name"
        @update:value="set('name', $event)"
      />
    </view>

    <!-- 地址：**必填**（城市 + 名称 + 地址齐全，运营才能核实是不是同一个场馆） -->
    <view v-if="has('address')" class="vf-field">
      <text class="vf-label">{{ t('submit.fieldAddress') }}</text>
      <FieldEditor
        kind="text"
        :value="modelValue.address"
        :placeholder="t('submit.phVenueAddress')"
        :maxlength="120"
        :error="fieldError.address"
        @update:value="set('address', $event)"
      />
    </view>

    <view v-if="has('official_url')" class="vf-field">
      <text class="vf-label">{{ t('submit.fieldUrl') }}</text>
      <FieldEditor
        kind="text"
        :value="modelValue.official_url"
        :placeholder="t('submit.phOptional')"
        :maxlength="500"
        @update:value="set('official_url', $event)"
      />
    </view>

    <view v-if="has('aliases')" class="vf-field">
      <text class="vf-label">{{ t('submit.fieldAliases') }}</text>
      <AliasFieldEditor :model-value="modelValue.aliases" :placeholder="t('submit.aliasPlaceholder')" :add-label="t('submit.aliasAdd')" @update:model-value="setAliases" />
    </view>

    <view v-if="has('type')" class="vf-field">
      <text class="vf-label">{{ t('submit.fieldTypeGeneric') }}</text>
      <FieldEditor
        kind="enum"
        :value="modelValue.type"
        :options="typeOptions"
        :placeholder="t('submit.pickType')"
        @update:value="set('type', $event)"
      />
    </view>

    <view v-if="has('latitude') || has('longitude')" class="vf-field vf-field--split">
      <view v-if="has('latitude')" class="vf-half">
        <text class="vf-label">{{ t('submit.fieldLat') }}</text>
        <FieldEditor
          kind="text"
          :value="modelValue.latitude ? String(modelValue.latitude) : ''"
          :placeholder="t('submit.phLat')"
          :maxlength="20"
          @update:value="setNumber('latitude', $event)"
        />
      </view>
      <view v-if="has('longitude')" class="vf-half">
        <text class="vf-label">{{ t('submit.fieldLng') }}</text>
        <FieldEditor
          kind="text"
          :value="modelValue.longitude ? String(modelValue.longitude) : ''"
          :placeholder="t('submit.phLng')"
          :maxlength="20"
          @update:value="setNumber('longitude', $event)"
        />
      </view>
    </view>

    <text v-if="error" class="vf-error">{{ error }}</text>
  </view>
</template>

<script setup lang="ts">
import { computed } from 'vue'
import { useI18n } from 'vue-i18n'
import FieldEditor from '@/components/FieldEditor/index.vue'
import CountryPickerField from '@/components/CountryPickerField/index.vue'
import AliasFieldEditor from '@/components/AliasFieldEditor/index.vue'
import { PLACE_TYPE_OPTIONS } from '@/constants/submissionMeta'
import type { DraftVenue } from '@/types/submission'

const { t } = useI18n()

const props = withDefaults(
  defineProps<{
    modelValue: DraftVenue
    /** 要渲染的字段（默认全字段） */
    fields?: string[]
    title?: string
    error?: string
    /** 字段级错误（键 = 字段名） */
    fieldErrors?: Record<string, string>
  }>(),
  { fields: () => [], title: '', error: '', fieldErrors: () => ({}) },
)

const emit = defineEmits<{
  (e: 'update:modelValue', v: DraftVenue): void
  (e: 'pick-city'): void
}>()

/**
 * 全字段顺序（与 constants/submissionMeta.ts 的 CORRECTION_FIELDS.place 对齐）。
 *
 * ⚠️ 城市排在最前（渲染顺序由模板决定，这个数组只决定「默认全字段时显示哪些」）：
 *    场馆的唯一键是「名称 + 城市」，先定城市再填名称，认知顺序更顺。
 */
const ALL_FIELDS = ['city', 'country', 'name', 'address', 'official_url', 'aliases', 'type', 'latitude', 'longitude']

const activeFields = computed(() => (props.fields.length ? props.fields : ALL_FIELDS))

function has(field: string) {
  return activeFields.value.includes(field)
}

const fieldError = computed(() => props.fieldErrors)

const typeOptions = computed(() =>
  PLACE_TYPE_OPTIONS.map((o) => ({ label: t(o.labelKey), value: o.value })),
)

function patch(next: Partial<DraftVenue>) {
  emit('update:modelValue', { ...props.modelValue, ...next })
}

function set(key: 'name' | 'type' | 'address' | 'country' | 'official_url', value: string) {
  patch({ [key]: value } as Partial<DraftVenue>)
}

function setAliases(aliases: string[]) {
  patch({ aliases })
}

function setNumber(key: 'latitude' | 'longitude', value: string) {
  patch({ [key]: Number(value) || 0 } as Partial<DraftVenue>)
}

/** 城市：value 是 region.id；显示名与英文写法由上层在 pick-city 后回填。 */
function setCityId(regionId: string) {
  patch({ city_id: regionId })
}
</script>

<style scoped>
.vf-card {
  background: #fff;
  border-radius: 24rpx;
  border: 1rpx solid rgba(236, 236, 236, 1);
  box-shadow: 0 6rpx 20rpx rgba(0, 0, 0, 0.04);
  padding: 24rpx 26rpx;
}

.vf-head {
  display: flex;
  align-items: baseline;
  justify-content: space-between;
  margin-bottom: 16rpx;
}

.vf-title {
  font-size: 28rpx;
  font-weight: 600;
  color: #333;
}

.vf-tip {
  font-size: 22rpx;
  color: #aaa;
}

.vf-field {
  margin-bottom: 18rpx;
}

.vf-field:last-child {
  margin-bottom: 0;
}

.vf-field--split {
  display: flex;
  gap: 20rpx;
}

.vf-half {
  flex: 1;
}

.vf-label {
  display: block;
  font-size: 26rpx;
  color: #333;
  margin-bottom: 12rpx;
}

.vf-error {
  display: block;
  margin-top: 14rpx;
  font-size: 24rpx;
  color: #f36c6c;
}
</style>
