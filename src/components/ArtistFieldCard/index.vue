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
    </view>
    <view v-for="field in textFields" :key="field.key" class="field">
      <text class="field-label">{{ t(field.label) }}</text>
      <FieldEditor
        :kind="field.kind"
        :value="modelValue[field.key]"
        :placeholder="t(field.placeholder)"
        :maxlength="field.maxLength"
        :options="field.options"
        @update:value="update(field.key, $event)"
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
import type { DraftArtist } from '@/types/submission'

const props = defineProps<{
  modelValue: DraftArtist
  nameError?: string
  avatarError?: string
  avatarUploading?: boolean
}>()
const emit = defineEmits<{
  (e: 'update:modelValue', value: DraftArtist): void
  (e: 'pick-avatar'): void
  (e: 'pick-member'): void
}>()
const { t } = useI18n()

interface ArtistField {
  key: 'sort_name' | 'type' | 'gender' | 'description'
  label: string
  kind: 'text' | 'enum' | 'textarea'
  placeholder: string
  maxLength?: number
  options?: FieldEditorOption[]
}

const textFields = computed<ArtistField[]>(() => [
  {
    key: 'sort_name', label: 'submit.fieldSortName', kind: 'text',
    placeholder: 'submit.phSortName', maxLength: 60,
  },
  {
    key: 'type', label: 'submit.fieldTypeGeneric', kind: 'enum',
    placeholder: 'submit.pickType', options: ARTIST_TYPE_OPTIONS.map(option => ({ value: option.value, label: t(option.labelKey) })),
  },
  {
    key: 'gender', label: 'submit.fieldGender', kind: 'enum',
    placeholder: 'submit.pickType', options: ARTIST_GENDER_OPTIONS.map(option => ({ value: option.value, label: t(option.labelKey) })),
  },
  {
    key: 'description', label: 'submit.fieldDesc', kind: 'textarea',
    placeholder: 'submit.phOptional', maxLength: 300,
  },
])

function update(field: 'name' | 'sort_name' | 'type' | 'gender' | 'description' | 'country' | 'avatar_url', value: string) {
  emit('update:modelValue', { ...props.modelValue, [field]: value })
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
.member-list { display: flex; flex-wrap: wrap; gap: 12rpx; }
.member-chip, .member-add { display: flex; align-items: center; gap: 10rpx; padding: 10rpx 16rpx; border-radius: 24rpx; background: #f5f5f5; color: #555; font-size: 23rpx; }
.member-add { background: #fff0cc; color: #8b5a00; }
.member-remove { color: #999; font-size: 28rpx; }
.field-error {
  display: block;
  margin-top: 8rpx;
  color: #c33;
  font-size: 23rpx;
}
</style>
