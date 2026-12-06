<!--
  EvidenceUploader  证据图上传（情报类提交共用）
  ─────────────────────────────────────
  「情报」= 上报（新建）+ 信息修正（改已有）。
  两者都必须有**可核实的依据** —— 没有依据的情报，运营无从判断真假，
  只能靠猜 ⇒ 审核台形同摆设。

  三种用法：
    1. 快速上报（submit.vue）：≤3 张，本地选完在提交时统一上传
    2. 结构化上报（submit-detail.vue）：≤9 张，选完即上传（URL 存草稿）
    3. 信息修正（修正页）：≤3 张，选完即上传

  ⚠️ 两种上传时机（本地路径 vs 已上传 URL）：
    · 本地模式：选完只记本地临时路径，提交时再上传
      （用户可能选完又删掉，提前上传 = 白传流量）。
    · 即传模式：选完立即上传，草稿里存 URL（重进页面不用重传）。
    用 `immediate` prop 切换。

  props:
    modelValue  string[]  已是 URL 的图片（v-model）
    max         number    最多几张
    immediate   boolean   选完即上传（默认 false = 本地模式）
    hint        string    顶部提示文案（可空）
    title       string    卡片标题（可空 = 不渲染标题行）

  emits:
    update:modelValue  图片列表变化
    error              上传失败 / 无权限（由上层就地展示）

  ⚠️ 不用 uni.showToast 报错：弹层打开时全局 toast 会被遮罩盖住
     （见 utils/event.ts 与 CLAUDE.md「弹层与提示」）。
-->
<template>
  <view class="eu">
    <view v-if="title || hint" class="eu-head">
      <text v-if="title" class="eu-title">{{ title }}</text>
      <text v-if="max" class="eu-count">{{ modelValue.length }}/{{ max }}</text>
    </view>
    <text v-if="hint" class="eu-hint">{{ hint }}</text>

    <view class="eu-grid">
      <view v-for="(p, i) in modelValue" :key="p" class="eu-item">
        <image class="eu-preview" :src="p" mode="aspectFill" />
        <view class="eu-del" @click="removeAt(i)">
          <text class="eu-del__x">✕</text>
        </view>
      </view>

      <view v-if="modelValue.length < max" class="eu-item eu-add" @click="pick">
        <uni-icons type="plusempty" size="22" color="#bbb" />
        <text class="eu-add__text">{{ uploading ? t('submit.uploading') : t('submit.addImage') }}</text>
      </view>
    </view>

    <text v-if="errorMsg" class="eu-error">{{ errorMsg }}</text>
  </view>
</template>

<script setup lang="ts">
import { ref } from 'vue'
import { useI18n } from 'vue-i18n'
import { submissionApi } from '@/api/submission'

const { t } = useI18n()

const props = withDefaults(
  defineProps<{
    /** 已是 URL 的图片（v-model） */
    modelValue: string[]
    /** 最多几张 */
    max?: number
    /** 选完即上传（false = 本地临时路径，提交时再上传） */
    immediate?: boolean
    hint?: string
    title?: string
  }>(),
  { max: 3, immediate: false, hint: '', title: '' },
)

const emit = defineEmits<{
  (e: 'update:modelValue', v: string[]): void
  (e: 'error', msg: string): void
  (e: 'uploading', active: boolean): void
}>()

const uploading = ref(false)
const errorMsg = ref('')

function fail(msg: string) {
  errorMsg.value = msg
  emit('error', msg)
}

function pick() {
  if (uploading.value) return
  errorMsg.value = ''
  const remain = props.max - props.modelValue.length
  if (remain <= 0) return

  uni.chooseImage({
    count: remain,
    sizeType: ['compressed'],
    sourceType: ['album', 'camera'],
    success(res) {
      const paths = (res.tempFilePaths || []) as string[]
      if (!paths.length) return
      if (!props.immediate) {
        // 本地模式：只记本地路径，提交时统一上传。
        emit('update:modelValue', props.modelValue.concat(paths).slice(0, props.max))
        return
      }
      // 即传模式：选完立刻上传，草稿里存 URL（重进页面不用重传）。
      uploading.value = true
      emit('uploading', true)
      Promise.allSettled(paths.map((path) => submissionApi.uploadImage(path)))
        .then((results) => {
          const urls = results.flatMap(result => result.status === 'fulfilled' ? [result.value] : [])
          if (urls.length) emit('update:modelValue', props.modelValue.concat(urls).slice(0, props.max))
          const failure = results.find(result => result.status === 'rejected')
          if (failure?.status === 'rejected') fail(failure.reason?.message || t('submit.uploadFailed'))
        })
        .finally(() => {
          uploading.value = false
          emit('uploading', false)
        })
    },
    fail(err) {
      // ⚠️ 必须有 fail 回调：用户拒绝相册/相机权限、或直接取消时，
      //   没有 fail 回调就「界面毫无反应也没有任何提示」（用户以为按钮坏了）。
      const msg = String((err as any)?.errMsg || '')
      if (/cancel/i.test(msg)) return
      fail(t('submit.albumDenied'))
    },
  })
}

function removeAt(i: number) {
  const next = props.modelValue.slice()
  next.splice(i, 1)
  emit('update:modelValue', next)
}
</script>

<style scoped>
.eu {
  width: 100%;
}

.eu-head {
  display: flex;
  align-items: baseline;
  justify-content: space-between;
  margin-bottom: 12rpx;
}

.eu-title {
  font-size: 28rpx;
  font-weight: 600;
  color: #333;
}

.eu-count {
  font-size: 22rpx;
  color: #aaa;
}

.eu-hint {
  display: block;
  font-size: 22rpx;
  color: #999;
  line-height: 1.6;
  margin-bottom: 16rpx;
}

.eu-grid {
  display: flex;
  flex-wrap: wrap;
  gap: 16rpx;
}

.eu-item {
  position: relative;
  width: 180rpx;
  height: 180rpx;
}

.eu-preview {
  width: 100%;
  height: 100%;
  border-radius: 16rpx;
  background: #f5f5f5;
}

.eu-del {
  position: absolute;
  top: -12rpx;
  right: -12rpx;
  width: 40rpx;
  height: 40rpx;
  border-radius: 20rpx;
  background: rgba(0, 0, 0, 0.55);
  display: flex;
  align-items: center;
  justify-content: center;
}

.eu-del__x {
  color: #fff;
  font-size: 28rpx;
  line-height: 1;
}

.eu-add {
  border: 2rpx dashed #ddd;
  display: flex;
  flex-direction: column;
  align-items: center;
  justify-content: center;
  gap: 8rpx;
}

.eu-add__text {
  font-size: 22rpx;
  color: #bbb;
}

.eu-error {
  display: block;
  margin-top: 14rpx;
  font-size: 24rpx;
  color: #f36c6c;
}
</style>
