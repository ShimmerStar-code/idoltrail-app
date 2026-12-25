<template>
  <view class="venue-row" hover-class="venue-row--hover" @click="$emit('open', venue)">
    <view class="venue-main">
      <text class="venue-name">{{ venue.name }}</text>
      <text class="venue-meta">
        <text v-if="count" class="venue-count">{{ count }} 场活动</text>
        <text v-if="venue.address" class="venue-addr">{{ venue.address }}</text>
      </text>
    </view>
    <slot />
  </view>
</template>

<script setup lang="ts">
import type { VenuePlace } from '@/types/subscription'

defineProps<{ venue: VenuePlace; count?: number }>()
defineEmits<{ (e: 'open', venue: VenuePlace): void }>()
</script>

<style scoped>
.venue-row {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 16rpx;
  padding: 20rpx 0;
  border-bottom: 1rpx solid rgba(240, 240, 240, 1);
}
.venue-row:last-child {
  border-bottom: none;
}
.venue-row--hover {
  background: rgba(254, 165, 0, 0.04);
}
.venue-main {
  flex: 1;
  min-width: 0;
}
.venue-name {
  font-size: 28rpx;
  color: #222;
  font-weight: 500;
  display: block;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}
.venue-meta {
  font-size: 22rpx;
  color: #aaa;
  margin-top: 6rpx;
  display: flex;
  gap: 12rpx;
}
.venue-count {
  color: #8A5600;
  flex-shrink: 0;
}
.venue-addr {
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}

/* 订阅按钮：带文字 + 图标，一眼能看出是「订阅场馆」 */
</style>
