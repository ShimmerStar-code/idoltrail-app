<template>
  <view>
      <text class="sc-label">{{ t('submit.saleTimes') }}</text>
      <text class="sc-hint">{{ t('submit.saleTimesHelp') }}</text>
      <view v-for="(slot, i) in modelValue" :key="rowUids[i]" class="time-point">
        <view class="time-point__head">
          <text class="time-point__title">{{ t('submit.saleRound', { n: i + 1 }) }}</text>
          <text class="time-point__del" @tap="removeSale(i)">{{ t('submit.removeTag') }}</text>
        </view>
        <view class="time-point__split">
          <view class="sc-half">
            <FieldEditor kind="date" :value="slot.date" :placeholder="t('submit.pickDate')" @update:value="editSale(i, 'date', $event)" />
          </view>
          <view class="sc-half">
            <FieldEditor kind="time" :value="slot.time" :placeholder="t('submit.timePlaceholder')" @update:value="editSale(i, 'time', $event)" />
          </view>
        </view>
      </view>
      <view class="btn btn--ghost btn--block sc-add-time" @tap="addSale">
        <text class="btn-text">{{ t('submit.addSale') }}</text>
      </view>
  </view>
</template>

<script setup lang="ts">
import { ref, watch } from 'vue'
import { useI18n } from 'vue-i18n'
import FieldEditor from '@/components/FieldEditor/index.vue'
import type { DraftSession } from '@/types/submission'

type Slots = NonNullable<DraftSession['sale_slots']>
const props = defineProps<{ modelValue: Slots }>()
const emit = defineEmits<{ (e: 'update:modelValue', value: Slots): void }>()
const { t } = useI18n()

/**
 * 每行的稳定 key。
 *
 * ⚠️ 不能用数组下标当 key：删掉中间一行后，Vue 会复用组件实例，
 *    内部状态（如 picker 当前选中值）会串到别的行上。
 *    这里给每一行发一个自增 uid，并让它跟着「增/删」同步，
 *    而不是跟着「长度」同步 —— 后者在删除中间行时会让 uid 与行错位。
 */
const rowUids = ref<number[]>([])
let seq = 0

watch(
  () => props.modelValue.length,
  (n) => {
    // 外部（父组件）改动 modelValue 时至少保证 uid 够用。
    while (rowUids.value.length < n) rowUids.value.push(++seq)
  },
  { immediate: true },
)

function addSale() {
  // 先发 uid 再 emit：emit 是同步的，父组件更新后 watch 会立刻检查长度，
  // 顺序反了会多出一个 uid。
  rowUids.value = [...rowUids.value, ++seq]
  emit('update:modelValue', [...props.modelValue, { date: '', time: '' }])
}

function editSale(index: number, field: 'date' | 'time', value: string) {
  emit('update:modelValue', props.modelValue.map((slot, i) => (i === index ? { ...slot, [field]: value } : slot)))
}

function removeSale(index: number) {
  rowUids.value = rowUids.value.filter((_, i) => i !== index)
  emit('update:modelValue', props.modelValue.filter((_, i) => i !== index))
}
</script>

<style scoped>
.sc-label { display: block; font-size: 27rpx; font-weight: 600; }
.sc-hint { display: block; margin: 12rpx 0; font-size: 23rpx; color: #76695f; line-height: 1.5; }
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

</style>
