<!--
  SubmitSteps  详细上报表单的顶部步骤条
  ─────────────────────────────────────
  本工程原先没有分步表单的 UI（只有 ranking.vue 一条百分比进度条），
  这里自绘一个：当前步实心高亮 + 已完成打勾 + 未到达灰显。

  横向可滚动：步骤多的时候（新建活动有 4 步）在窄屏上不折行、不挤压。

  props:
    steps   { key: string; label: string }[]
    current number   当前步骤下标（0 起）
-->
<template>
  <view class="steps">
    <scroll-view scroll-x class="steps-scroll" :show-scrollbar="false">
      <view class="steps-inner">
        <template v-for="(s, i) in steps" :key="s.key">
          <view class="step" :class="stepClass(i)">
            <view class="step-dot">
              <text v-if="i < current" class="step-done">✓</text>
              <text v-else class="step-index">{{ i + 1 }}</text>
            </view>
            <text class="step-label" :class="stepClass(i)">{{ s.label }}</text>
          </view>
          <view v-if="i < steps.length - 1" class="step-line" :class="{ 'step-line--done': i < current }" />
        </template>
      </view>
    </scroll-view>
  </view>
</template>

<script setup lang="ts">
const props = defineProps<{
  steps: { key: string; label: string }[]
  current: number
}>()

function stepClass(i: number) {
  if (i < props.current) return 'step--done'
  if (i === props.current) return 'step--active'
  return 'step--todo'
}
</script>

<style scoped>
.steps {
  background: #fff;
  padding: 18rpx 0 14rpx;
  border-bottom: 1rpx solid #f0f0f0;
}

.steps-scroll {
  width: 100%;
  white-space: nowrap;
}

.steps-inner {
  display: inline-flex;
  align-items: center;
  padding: 0 24rpx;
}

.step {
  display: flex;
  align-items: center;
  gap: 8rpx;
  flex-shrink: 0;
}

.step-dot {
  width: 36rpx;
  height: 36rpx;
  border-radius: 18rpx;
  display: flex;
  align-items: center;
  justify-content: center;
  background: #eee;
}

.step-done {
  font-size: 20rpx;
  color: #fff;
  line-height: 1;
}

.step-index {
  font-size: 20rpx;
  color: #999;
  line-height: 1;
}

.step-label {
  font-size: 24rpx;
  color: #aaa;
  white-space: nowrap;
}

.step--active .step-dot {
  background: #fea500;
}

.step--active .step-index {
  color: #fff;
}

.step--active .step-label {
  color: #333;
  font-weight: 600;
}

.step--done .step-dot {
  background: rgba(254, 165, 0, 0.35);
}

.step--done .step-label {
  color: #888;
}

.step-line {
  width: 40rpx;
  height: 2rpx;
  background: #eee;
  margin: 0 12rpx;
  flex-shrink: 0;
}

.step-line--done {
  background: rgba(254, 165, 0, 0.45);
}
</style>
