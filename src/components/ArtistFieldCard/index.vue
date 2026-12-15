<template>
  <view class="artist-fields">
    <view class="field">
      <text class="field-label">{{ t('submit.fieldName') }}</text>
      <FieldEditor
        kind="text"
        :value="modelValue.name"
        :placeholder="t('submit.phArtistName')"
        :maxlength="60"
        :error="nameError"
        @update:value="update('name', $event)"
      />
    </view>
    <view class="field">
      <text class="field-label">{{ t('submit.fieldAvatar') }}</text>
      <view class="avatar-item">
        <template v-if="modelValue.avatar_url">
          <image class="avatar-preview" :src="modelValue.avatar_url" mode="aspectFill" />
          <view class="avatar-remove" @tap="update('avatar_url', '')">
            <uni-icons type="closeempty" size="15" color="#fff" />
          </view>
        </template>
        <view v-else class="avatar-add" @tap="emit('pick-avatar')">
          <uni-icons type="plusempty" size="20" color="#888" />
          <text>{{ avatarUploading ? t('submit.uploading') : t('submit.uploadAvatar') }}</text>
        </view>
      </view>
      <text v-if="avatarError" class="field-error">{{ avatarError }}</text>
    </view>
    <view class="field">
      <text class="field-label">{{ t('submit.fieldCountry') }}</text>
      <CountryPickerField :value="modelValue.country" :placeholder="t('submit.pickCountry')" @update:value="update('country', $event)" />
      <text v-if="countryError" class="field-error">{{ countryError }}</text>
    </view>
    <view v-for="field in textFields" :key="field.key" class="field">
      <text class="field-label">{{ t(field.label) }}</text>
      <FieldEditor
        :kind="field.kind"
        :value="modelValue[field.key]"
        :placeholder="t(field.placeholder)"
        :maxlength="field.maxLength"
        :options="field.options"
        :error="field.error"
        @update:value="update(field.key, $event)"
      />
    </view>
    <!-- 主题色：空串 = 不指定，App 端按 artist_id 哈希自动分配浅色板 -->
    <view class="field">
      <text class="field-label">{{ t('submit.fieldThemeColor') }}</text>
      <view class="color-swatches">
        <view
          v-for="p in themePalette"
          :key="p.base"
          class="color-swatch"
          :class="{ 'color-swatch--active': modelValue.theme_color === p.base }"
          :style="{ background: p.base }"
          @tap="update('theme_color', p.base)"
        >
          <uni-icons v-if="modelValue.theme_color === p.base" type="checkmarkempty" size="14" color="#fff" />
        </view>
        <view
          class="color-swatch color-swatch--auto"
          :class="{ 'color-swatch--active': !modelValue.theme_color }"
          @tap="update('theme_color', '')"
        >
          <text class="color-auto-text">{{ t('submit.themeColorAuto') }}</text>
        </view>
      </view>
      <view class="custom-color">
        <view class="color-swatch" :style="{ background: customColor || '#eee' }" />
        <input v-model="colorInput" :maxlength="7" :placeholder="t('submit.hexHint')" />
      </view>
      <text v-if="modelValue.theme_color && !customColor" class="field-hint" style="color:#bf354d">{{ t('submit.hexError') }}</text>
      <text class="field-hint">{{ t('submit.themeColorHint') }}</text>
    </view>
    <!-- 风格标签（tag）：与活动的风格同一套 code -->
    <view class="field">
      <text class="field-label">{{ t('submit.fieldGenres') }}</text>
      <view class="genre-list">
        <view
          v-for="g in genreOptions"
          :key="g.code"
          class="genre-chip"
          :class="{ 'genre-chip--active': modelValue.genres.includes(g.code) }"
          @tap="toggleGenre(g.code)"
        >
          <text class="genre-chip-text">{{ g.label }}</text>
        </view>
      </view>
      <text class="field-hint">{{ t('submit.genresHint') }}</text>
    </view>
    <view class="field">
      <text class="field-label">{{ t('submit.fieldDesc') }}</text>
      <FieldEditor
        kind="textarea"
        :value="modelValue.description"
        :placeholder="t('submit.phOptional')"
        :maxlength="300"
        @update:value="update('description', $event)"
      />
    </view>
    <view class="field">
      <text class="field-label">{{ t('submit.fieldAliases') }}</text>
      <AliasFieldEditor :model-value="modelValue.aliases" :placeholder="t('submit.aliasPlaceholder')" :add-label="t('submit.aliasAdd')" @update:model-value="updateAliases" />
    </view>
    <view v-if="modelValue.type === 'Group'" class="field">
      <text class="field-label">{{ t('submit.groupMembers') }}</text>
      <view class="member-list">
        <view v-for="(name, index) in modelValue.member_names" :key="`${name}-${index}`" class="member-chip">
          <text>{{ name }}</text><text class="member-remove" @tap="removeMember(index)">×</text>
        </view>
        <view class="member-add" @tap="emit('pick-member')">{{ t('submit.pickGroupMembers') }}</view>
      </view>
    </view>
  </view>
</template>

<script setup lang="ts">
import { computed } from 'vue'
import { useI18n } from 'vue-i18n'
import FieldEditor, { type FieldEditorOption } from '@/components/FieldEditor/index.vue'
import CountryPickerField from '@/components/CountryPickerField/index.vue'
import AliasFieldEditor from '@/components/AliasFieldEditor/index.vue'
import { ARTIST_GENDER_OPTIONS, ARTIST_TYPE_OPTIONS } from '@/constants/submissionMeta'
import { ARTIST_THEME_PALETTE } from '@/constants/artistTheme'
import { GENRES } from '@/constants/genres'
import type { DraftArtist } from '@/types/submission'

const props = defineProps<{
  modelValue: DraftArtist
  nameError?: string
  avatarError?: string
  avatarUploading?: boolean
  countryError?: string
  typeError?: string
  genderError?: string
}>()
const emit = defineEmits<{
  (e: 'update:modelValue', value: DraftArtist): void
  (e: 'pick-avatar'): void
  (e: 'pick-member'): void
}>()
const { t } = useI18n()

interface ArtistField {
  key: 'sort_name' | 'type' | 'gender'
  label: string
  kind: 'text' | 'enum' | 'textarea'
  placeholder: string
  maxLength?: number
  options?: FieldEditorOption[]
  error?: string
}

const textFields = computed<ArtistField[]>(() => [
  {
    key: 'sort_name', label: 'submit.fieldSortName', kind: 'text',
    placeholder: 'submit.phSortName', maxLength: 60,
  },
  {
    key: 'type', label: 'submit.fieldTypeGeneric', kind: 'enum',
    placeholder: 'submit.pickType', options: ARTIST_TYPE_OPTIONS.map(option => ({ value: option.value, label: t(option.labelKey) })),
    error: props.typeError,
  },
  {
    key: 'gender', label: 'submit.fieldGender', kind: 'enum',
    placeholder: 'submit.pickType', options: ARTIST_GENDER_OPTIONS.map(option => ({ value: option.value, label: t(option.labelKey) })),
    error: props.genderError,
  },
])

/** 主题色板（与后台 Web 同一组预设色，选中后 App 展示完全一致） */
const themePalette = ARTIST_THEME_PALETTE
const colorInput = computed({
  get: () => props.modelValue.theme_color || '',
  set: (value: string) => update('theme_color', value.trim().toUpperCase()),
})
const customColor = computed(() => {
  const hex = (props.modelValue.theme_color || '').replace(/^#/, '')
  return /^[a-f0-9]{6}$/i.test(hex) ? '#' + hex : ''
})

/** 风格（tag）选项：与活动的风格同一套 code */
const genreOptions = GENRES

function update(field: 'name' | 'sort_name' | 'type' | 'gender' | 'description' | 'country' | 'avatar_url' | 'theme_color', value: string) {
  emit('update:modelValue', { ...props.modelValue, [field]: value })
}

function toggleGenre(code: string) {
  const current = Array.isArray(props.modelValue.genres) ? props.modelValue.genres : []
  const next = current.includes(code)
    ? current.filter((item) => item !== code)
    : [...current, code]
  emit('update:modelValue', { ...props.modelValue, genres: next })
}

function updateAliases(aliases: string[]) {
  emit('update:modelValue', { ...props.modelValue, aliases })
}

function removeMember(index: number) {
  const member_ids = [...props.modelValue.member_ids]
  const member_names = [...props.modelValue.member_names]
  member_ids.splice(index, 1)
  member_names.splice(index, 1)
  emit('update:modelValue', { ...props.modelValue, member_ids, member_names })
}
</script>

<style scoped>
.custom-color { display:flex; align-items:center; gap:18rpx; margin:18rpx 0; font-size:26rpx; }
.custom-color input { flex:1; padding:14rpx; border:1px solid #dedee5; border-radius:12rpx; }
.field {
  margin-top: 20rpx;
}
.field-label {
  display: block;
  margin-bottom: 10rpx;
  color: #333;
  font-size: 25rpx;
  font-weight: 500;
}
.field-hint {
  display: block;
  margin-top: 8rpx;
  color: #999;
  font-size: 21rpx;
  line-height: 1.5;
}
.field-error {
  display: block;
  margin-top: 8rpx;
  color: #c33;
  font-size: 23rpx;
}
.avatar-item {
  position: relative;
  width: 144rpx;
  height: 144rpx;
}
.avatar-preview,
.avatar-add {
  width: 100%;
  height: 100%;
  border-radius: 12rpx;
}
.avatar-add {
  display: flex;
  flex-direction: column;
  justify-content: center;
  align-items: center;
  gap: 8rpx;
  box-sizing: border-box;
  border: 1rpx dashed #ccc;
  color: #666;
  font-size: 21rpx;
}
.avatar-remove {
  position: absolute;
  top: 0;
  right: 0;
  padding: 6rpx;
  border-radius: 0 12rpx 0 12rpx;
  background: rgba(0, 0, 0, 0.6);
}
.color-swatches {
  display: flex;
  flex-wrap: wrap;
  gap: 14rpx;
}
.color-swatch {
  width: 60rpx;
  height: 60rpx;
  border-radius: 30rpx;
  display: flex;
  align-items: center;
  justify-content: center;
  box-sizing: border-box;
  border: 2rpx solid transparent;
}
.color-swatch--active {
  border-color: #333;
}
.color-swatch--auto {
  width: auto;
  min-width: 100rpx;
  height: 60rpx;
  padding: 0 16rpx;
  border-radius: 30rpx;
  background: #f5f5f5;
}
.color-auto-text {
  color: #666;
  font-size: 21rpx;
}
.genre-list {
  display: flex;
  flex-wrap: wrap;
  gap: 14rpx;
}
.genre-chip {
  padding: 10rpx 20rpx;
  border-radius: 26rpx;
  background: #f5f5f5;
  border: 1rpx solid #eee;
}
.genre-chip--active {
  background: #fff0cc;
  border-color: #f0c674;
}
.genre-chip-text {
  color: #555;
  font-size: 23rpx;
}
.genre-chip--active .genre-chip-text {
  color: #8b5a00;
}
.member-list { display: flex; flex-wrap: wrap; gap: 12rpx; }
.member-chip, .member-add { display: flex; align-items: center; gap: 10rpx; padding: 10rpx 16rpx; border-radius: 24rpx; background: #f5f5f5; color: #555; font-size: 23rpx; }
.member-add { background: #fff0cc; color: #8b5a00; }
.member-remove { color: #999; font-size: 28rpx; }
</style>
