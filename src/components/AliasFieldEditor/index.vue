<template>
  <view class="alias-editor">
    <view class="alias-input-row">
      <input v-model="draft" class="alias-input" :placeholder="placeholder" confirm-type="done" @confirm="addAlias" />
      <view class="alias-add" @tap="addAlias">{{ addLabel }}</view>
    </view>
    <view v-if="modelValue.length" class="alias-tags">
      <view v-for="(alias, index) in modelValue" :key="index" class="alias-tag">
        <text class="alias-name">{{ alias }}</text>
        <text class="alias-remove" @tap="removeAlias(index)">×</text>
      </view>
    </view>
  </view>
</template>
<script setup lang="ts">
import { ref } from 'vue'
const props = withDefaults(defineProps<{ modelValue: string[]; placeholder?: string; addLabel?: string }>(), { modelValue: () => [], placeholder: '', addLabel: '添加' })
const emit = defineEmits<{ (e: 'update:modelValue', value: string[]): void }>()
const draft = ref('')
function addAlias() {
  const name = draft.value.trim()
  if (!name || props.modelValue.some((alias) => alias.toLowerCase() === name.toLowerCase())) return
  emit('update:modelValue', [...props.modelValue, name])
  draft.value = ''
}
function removeAlias(index: number) {
  emit('update:modelValue', props.modelValue.filter((_, itemIndex) => itemIndex !== index))
}
</script>
<style scoped>
.alias-editor { width: 100%; }
.alias-input-row { display: flex; gap: 12rpx; align-items: center; }
/* ⚠️ 禁止给 input 设 box-sizing: border-box（H5 端会导致无法聚焦、无法输入，见 CLAUDE.md）。
   上下 padding 为 0，所以去掉 border-box 不影响高度；宽度由 flex 布局决定，也不受影响。 */
.alias-input { flex: 1; min-width: 0; height: 76rpx; padding: 0 20rpx; border: 1rpx solid #e8e8e8; border-radius: 12rpx; background: #fff; font-size: 25rpx; }
.alias-add { flex-shrink: 0; padding: 18rpx 22rpx; border-radius: 12rpx; background: #fff0cc; color: #8b5a00; font-size: 24rpx; }
.alias-tags { display: flex; flex-wrap: wrap; gap: 12rpx; margin-top: 14rpx; }
.alias-tag { display: flex; align-items: center; gap: 12rpx; max-width: 100%; padding: 8rpx 16rpx; border-radius: 28rpx; background: #f5f5f5; color: #555; font-size: 23rpx; }
.alias-name { max-width: 520rpx; word-break: break-all; }
.alias-remove { color: #999; font-size: 30rpx; line-height: 1; }
</style>
