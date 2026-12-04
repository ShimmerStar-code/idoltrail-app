<!--
  ReasonCard  理由 + 来源链接（情报类提交共用）
  ─────────────────────────────────────
  一条情报要能被运营**核实**，必须说清楚「凭什么」：
    · 原因（reason）：为什么认为它是错的 / 为什么要新增它
    · 来源链接（source_url）：官方公告 / 大麦 / 微博 / 公众号链接

  两种语义：
    · 上报（新建）：原因选填，来源链接选填
    · 信息修正（改已有）：原因**必填** —— 不说清楚为什么改，运营没法判断

  ⚠️ 来源链接单独成字段（而不是塞进说明文字里）：
    运营要的是「点开就能核实」，从一段散文里刨链接是体力活。

  props:
    reason        string   理由（v-model:reason）
    sourceUrl     string   来源链接（v-model:source-url）
    reasonRequired boolean 理由是否必填
    error         string   理由的错误提示（父组件校验后传入）
    title         string   卡片标题
-->
<template>
  <view class="rc">
    <view v-if="title" class="rc-head">
      <text class="rc-title">{{ title }}</text>
      <text v-if="reasonRequired" class="rc-required">{{ t('submit.requiredTag') }}</text>
      <text v-else class="rc-optional">{{ t('submit.phOptional') }}</text>
    </view>

    <view class="rc-field">
      <text class="rc-label">{{ t('submit.reasonLabel') }}</text>
      <textarea
        class="rc-textarea"
        :value="reason"
        :placeholder="reasonPlaceholder"
        placeholder-class="rc-ph"
        :maxlength="maxLength"
        @input="onReason"
      />
      <view class="rc-foot">
        <text v-if="error" class="rc-error">{{ error }}</text>
        <text class="rc-count">{{ reason.length }}/{{ maxLength }}</text>
      </view>
    </view>

    <view class="rc-field">
      <text class="rc-label">{{ t('submit.sourceUrlLabel') }}</text>
      <input
        class="rc-input"
        :value="sourceUrl"
        :placeholder="t('submit.phSourceUrl')"
        placeholder-class="rc-ph"
        maxlength="500"
        @input="onSourceUrl"
      />
    </view>
  </view>
</template>

<script setup lang="ts">
import { useI18n } from 'vue-i18n'

const { t } = useI18n()

withDefaults(
  defineProps<{
    reason: string
    sourceUrl: string
    reasonRequired?: boolean
    error?: string
    title?: string
    maxLength?: number
    reasonPlaceholder?: string
  }>(),
  {
    reasonRequired: false,
    error: '',
    title: '',
    maxLength: 300,
    reasonPlaceholder: '',
  },
)

const emit = defineEmits<{
  (e: 'update:reason', v: string): void
  (e: 'update:sourceUrl', v: string): void
}>()

/**
 * uni-app 的 input/textarea 事件在类型层是 DOM 的 InputEvent（detail 是 number），
 * 但运行时 detail.value 才是字符串。这里统一收口。
 */
type InputEvt = Event | { detail: { value: string | number } }

function inputValue(e: InputEvt): string {
  const v = (e as { detail?: { value?: unknown } })?.detail?.value
  return v === undefined || v === null ? '' : String(v)
}

function onReason(e: InputEvt) {
  emit('update:reason', inputValue(e))
}

function onSourceUrl(e: InputEvt) {
  emit('update:sourceUrl', inputValue(e))
}
</script>

<style scoped>
.rc {
  width: 100%;
}

.rc-head {
  display: flex;
  align-items: baseline;
  justify-content: space-between;
  margin-bottom: 16rpx;
}

.rc-title {
  font-size: 28rpx;
  font-weight: 600;
  color: #333;
}

.rc-required {
  font-size: 22rpx;
  color: #f36c6c;
}

.rc-optional {
  font-size: 22rpx;
  color: #aaa;
}

.rc-field {
  margin-bottom: 22rpx;
}

.rc-field:last-child {
  margin-bottom: 0;
}

.rc-label {
  display: block;
  font-size: 26rpx;
  color: #333;
  margin-bottom: 12rpx;
}

.rc-textarea {
  width: 100%;
  height: 180rpx;
  padding: 20rpx;
  background: #f7f7f7;
  border-radius: 16rpx;
  font-size: 26rpx;
  color: #333;
  line-height: 1.6;
}

.rc-input {
  width: 100%;
  height: 88rpx;
  padding: 0 20rpx;
  background: #f7f7f7;
  border-radius: 16rpx;
  font-size: 26rpx;
  color: #333;
}

.rc-ph {
  color: #bbb;
  font-size: 26rpx;
}

.rc-foot {
  display: flex;
  align-items: center;
  justify-content: space-between;
  margin-top: 8rpx;
}

.rc-error {
  flex: 1;
  font-size: 24rpx;
  color: #f36c6c;
}

.rc-count {
  font-size: 22rpx;
  color: #aaa;
}
</style>
