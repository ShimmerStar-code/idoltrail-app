<!-- 快速上报：允许文字、链接或图片，提交后由平台人工审核。 -->
<template>
  <PageLayout>
    <view class="page">
      <view class="nav" :style="{ paddingTop: statusBarHeight + 'px' }">
        <uni-icons type="left" size="large" color="#333" @click="goBack" />
        <text class="nav-title">{{ t('submit.quickTitle') }}</text>
        <text class="nav-link" @tap="goMySubmissions">{{ t('submissions.title') }}</text>
      </view>

      <scroll-view scroll-y class="scroll-body">
        <!-- 引导语 -->
        <view class="intro">
          <text class="intro-title">{{ t('submit.quickIntroTitle') }}</text>
          <text class="intro-text">{{ t('submit.quickIntroText') }}</text>
        </view>

        <view class="topics">
          <text v-for="key in topics" :key="key" class="topic" :class="{ active: form.topic === key }"
            @click="form.topic = form.topic === key ? '' : key">{{ t('submit.topics.' + key) }}</text>
        </view>
        <view class="card">
          <view class="card-head">
            <text class="card-title">{{ t('submit.quickClueLabel') }}</text>
          </view>
          <textarea
            v-model="form.content"
            class="field-textarea"
            :placeholder="t('submit.clueNotePlaceholder')"
            placeholder-class="field-ph"
            :maxlength="500"
          />
          <text class="card-title source-label">{{ t('submit.sourceUrlLabel') }}</text>
          <input
            v-model="form.source_url"
            class="field-input"
            :placeholder="t('submit.phSourceUrl')"
            placeholder-class="field-ph"
            :maxlength="500"
          />
        </view>

        <!--
          海报图（证据）
        -->
        <view class="card">
          <EvidenceUploader
            v-model="images"
            :max="MAX_IMAGES"
            immediate
            :title="t('submit.quickPosterTitle')"
            :hint="t('submit.quickPosterHint')"
            @error="onEvidenceError"
            @uploading="uploading = $event"
          />
          <text v-if="imageError" class="field-error">{{ imageError }}</text>
        </view>

        <!-- 活动名称（选填） -->
        <view class="card">
          <view class="card-head">
            <text class="card-title">{{ t('submit.quickNameLabel') }}</text>
            <text class="card-tip">{{ t('submit.phOptional') }}</text>
          </view>
          <view class="related">
            <text @click="picking = true">{{ form.target?.title || t('submit.linkEvent') }}</text>
            <text v-if="form.target" @click="form.target = undefined">{{ t('submit.unlink') }}</text>
          </view>
          <input v-if="!form.target"
            v-model="form.title"
            class="field-input"
            :placeholder="t('submit.quickNamePlaceholder')"
            placeholder-class="field-ph"
            :maxlength="60"
          />
        </view>

        <view class="bottom-spacer" />
      </scroll-view>

      <EntityPicker kind="event" :visible="picking" :exclude-ids="[]" @update:visible="picking = $event" @pick="pickEvent" />
      <!-- 底部提交栏 -->
      <view class="submit-bar">
        <text class="submit-disclaimer">{{ t('submit.contributorNotice') }}</text>
        <text v-if="errorMsg" class="field-error">{{ errorMsg }}</text>
        <text v-if="!canSubmit && !submitting" class="submit-hint">{{ submitBlockReason }}</text>
        <button class="submit-btn" :class="{ 'submit-btn--off': !canSubmit }" :disabled="!canSubmit" @click="submit">
          {{ submitting ? t('submit.submitting') : t('submit.submit') }}
        </button>
      </view>
    </view>
  </PageLayout>
</template>

<script setup lang="ts">
import { ref, reactive, computed } from 'vue'
import { useI18n } from 'vue-i18n'
import { onLoad, onHide } from '@dcloudio/uni-app'
import PageLayout from '@/components/PageLayout/index.vue'
import EntityPicker from '@/components/EntityPicker/index.vue'
import EvidenceUploader from '@/components/EvidenceUploader/index.vue'
import { submissionApi } from '@/api/submission'
import { useUserStore } from '@/stores/user'
import { getNavBarMetrics } from '@/utils/system'
import { getKv, setKv, removeKv } from '@/utils/kv'
import { switchTabPage } from '@/utils/pages'

const { t } = useI18n()

const MAX_IMAGES = 3

const userStore = useUserStore()
const { statusBarHeight } = getNavBarMetrics()

/** 已上传的证据图 URL（选完即上传 ⇒ 草稿里存 URL，重进页面不用重传） */
const images = ref<string[]>([])
const submitting = ref(false)
const errorMsg = ref('')
const imageError = ref('')
const uploading = ref(false)

const topics = ['new', 'session', 'change', 'ticket', 'cancel', 'other']
const picking = ref(false)
type Target = { id: string; title: string; type: 'event' }
const form = reactive({ title: '', content: '', source_url: '', topic: '', target: undefined as Target | undefined })
function pickEvent(item: { id: string; name: string }) {
  form.target = { id: String(item.id), title: item.name, type: 'event' }
  picking.value = false
}

const hasClue = computed(() =>
  !!((!form.target && form.title.trim()) || form.content.trim() || form.source_url.trim() || images.value.length),
)
const canSubmit = computed(() => hasClue.value && !submitting.value && !uploading.value)
const submitBlockReason = computed(() =>
  uploading.value ? t('submit.uploading') : t('submit.quickNeedClue'),
)

/* ── 草稿 ──────────────────────────────────────────────────────────── */

/**
 * 草稿 key 带 userId：同一台设备换账号不能看到上一个人的草稿。
 */
const partial = ref(false)
const retryID = ref('')
const draftKey = computed(() => {
  const uid = userStore.user?.id || 0
  if (retryID.value) return 'submission:retry:' + uid + ':' + retryID.value
  return (partial.value ? 'submission:partial:' : 'submission:quick:draft:v1:') + uid
})

/** 恢复草稿（图片已经是 URL，直接可用） */
onLoad(async (query) => {
  partial.value = query?.partial === '1'
  if (/^\d+$/.test(query?.retry || '')) retryID.value = String(query?.retry)
  const saved = await getKv<{ images?: string[]; title?: string; content?: string; source_url?: string; topic?: string; target?: Target }>(
    draftKey.value,
  )
  if (saved) {
    images.value = Array.isArray(saved.images) ? saved.images : []
    form.topic = saved.topic || ''
    form.target = saved.target
    form.title = saved.title || ''
    form.content = saved.content || ''
    form.source_url = saved.source_url || ''
  }
})

onHide(() => {
  void saveDraft()
})

async function saveDraft() {
  // 没有实质内容就不存，免得下次进来是空表单
  if (submitting.value) return
  if (!hasClue.value && !form.target && !form.topic) {
    await removeKv(draftKey.value)
    return
  }
  await setKv(draftKey.value, {
    images: images.value,
    title: form.title, topic: form.topic, target: form.target,
    content: form.content,
    source_url: form.source_url,
  })
}

/* ── 导航 ──────────────────────────────────────────────────────────── */

function goBack() {
  void saveDraft()
  if (getCurrentPages().length > 1) uni.navigateBack()
  else switchTabPage('/pages/profile/index')
}

/** 去「我的情报」：需要登录（未登录拉接口必然 401） */
function goMySubmissions() {
  userStore.requireLogin({
    dismissible: true,
    reason: 'my_intel',
    onSuccess: () => {
      uni.navigateTo({ url: '/pages/profile/submissions' })
    },
  })
}

/** 证据图上传失败 */
function onEvidenceError(msg: string) {
  imageError.value = msg
}

/* ── 提交 ──────────────────────────────────────────────────────────── */

async function submit() {
  if (!canSubmit.value) return
  errorMsg.value = ''
  submitting.value = true
  try {
    await submissionApi.create({
      title: form.target?.title || form.title.trim(),
      content: form.content.trim(),
      images: images.value.slice(),
      payload: {
        version: 1,
        type: '',
        topic: form.topic, target: form.target,
        note: form.content.trim(),
        source_url: form.source_url.trim(),
      },
    })

    uni.showToast({ title: t('submit.submitSuccess'), icon: 'success' })
    // 清空表单 + 草稿，避免重复提交同一条
    images.value = []
    form.topic = ''
    form.target = undefined
    form.title = ''
    form.content = ''
    form.source_url = ''
    imageError.value = ''
    await removeKv(draftKey.value)
    // ⚠️ 提交完必须把用户送到回执页（与结构化向导 / 信息修正一致）。
    //    早期这里只清表单 ⇒ 快速上报的用户提交完「石沉大海」，不知道去哪看结果。
    setTimeout(() => {
      uni.redirectTo({ url: '/pages/profile/submissions' })
    }, 800)
  } catch (e: any) {
    errorMsg.value = e?.message || t('submit.submitFailed')
  } finally {
    submitting.value = false
  }
}
</script>

<style scoped>
.topics,.related { display:flex; flex-wrap:wrap; gap:14rpx; margin:20rpx 0; font-size:25rpx; }
.topic { background:#fff; padding:12rpx 20rpx; border-radius:30rpx; color:#575368; }
.topic.active { color:#fff; background:#8554b1; }
.related { justify-content:space-between; color:#8051ab; }
.page {
  /*
    页面**锁定为视口高**，滚动只发生在内部 scroll-view 里。
    ⚠️ 为什么不能是 `min-height: 100vh`：
      那样页面本身也能滚（内容超出视口时），内层 scroll-view 又是一个滚动容器
      ⇒ 「页面 + scroll-view」双滚动，触摸手势被两套容器抢走
      ⇒ 表现为「偶尔上下滑动失效、卡在半路」。
      同款修法见 event/list.vue、home/index.vue。
    ⚠️ border-box 只针对 view，不影响 input / textarea（本项目的禁令只在那两类）。
  */
  height: 100vh;
  box-sizing: border-box;
  overflow: hidden;
  background: #f5f5f5;
  display: flex;
  flex-direction: column;
}

/* ─── 导航 ─── */
.nav {
  flex-shrink: 0;
  display: flex;
  align-items: center;
  justify-content: space-between;
  padding: 18rpx 30rpx 20rpx;
  background: #fff;
  border-bottom: 1rpx solid rgba(236, 236, 236, 1);
}

.nav-title {
  font-size: 34rpx;
  font-weight: 600;
  color: #333;
}

.nav-link {
  font-size: 24rpx;
  color: #854f00;
}
.field-textarea {
  width: 100%;
  min-height: 132rpx;
  box-sizing: border-box;
  padding: 14rpx 16rpx;
  background: #f7f7f7;
  border-radius: 12rpx;
  font-size: 27rpx;
}
.source-label {
  display: block;
  margin: 20rpx 0 10rpx;
}

.scroll-body {
  /*
    唯一的滚动容器。
    ⚠️ min-height:0 让 flex 子项能收缩到内容高度以下（否则 scroll-view 撑破视口）。
    ⚠️ padding-bottom 给**固定定位的提交条**让位。
  */
  flex: 1;
  min-height: 0;
  overflow: hidden;
  padding: 20rpx 24rpx 200rpx;
  box-sizing: border-box;
}

/* ─── 引导语 ─── */
.intro {
  padding: 8rpx 8rpx 22rpx;
}

.intro-title {
  display: block;
  font-size: 34rpx;
  font-weight: 700;
  color: #333;
  margin-bottom: 10rpx;
}

.intro-text {
  display: block;
  font-size: 25rpx;
  color: #888;
  line-height: 1.7;
}

/* ─── 卡片 ─── */
.card {
  background: #fff;
  border-radius: 30rpx;
  padding: 28rpx;
  margin-bottom: 20rpx;
  border: 1rpx solid rgba(236, 236, 236, 1);
  box-shadow: 0 10rpx 30rpx rgba(0, 0, 0, 0.05);
}
.card-head {
  display: flex;
  align-items: baseline;
  justify-content: space-between;
  margin-bottom: 20rpx;
}
.card-title {
  font-size: 28rpx;
  font-weight: 600;
  color: #333;
}
.card-tip {
  font-size: 22rpx;
  color: #aaa;
}

/* ─── 表单 ─── */
.field-input {
  width: 100%;
  height: 88rpx;
  padding: 0 20rpx;
  background: #f7f7f7;
  border-radius: 16rpx;
  font-size: 26rpx;
  color: #333;
}
.field-ph {
  color: #bbb;
  font-size: 26rpx;
}
.field-error {
  display: block;
  margin-top: 16rpx;
  font-size: 24rpx;
  color: #f36c6c;
}

.bottom-spacer {
  /* 底部固定提交栏现在多了一行贡献者须知，留出的高度要跟着涨，
     否则最后一条内容会被压在栏下面看不到 */
  height: 230rpx;
}

/* ─── 底部提交栏 ─── */
.submit-bar {
  position: fixed;
  bottom: 0;
  left: 0;
  right: 0;
  padding: 20rpx 24rpx calc(20rpx + env(safe-area-inset-bottom));
  background: #fff;
  box-shadow: 0 -8rpx 24rpx rgba(0, 0, 0, 0.06);
}
.submit-disclaimer {
  display: block;
  margin-bottom: 12rpx;
  color: #9aa0a6;
  font-size: 21rpx;
  line-height: 1.5;
}

/* 禁用原因（按钮灰着时告诉用户还差什么） */
.submit-hint {
  display: block;
  margin-bottom: 12rpx;
  color: #f36c6c;
  font-size: 22rpx;
  line-height: 1.5;
}
.submit-btn {
  width: 100%;
  height: 92rpx;
  line-height: 92rpx;
  border-radius: 46rpx;
  background: linear-gradient(135deg, #fea500 0%, #ffd200 100%);
  color: #fff;
  font-size: 32rpx;
  font-weight: 700;
  border: none;
}
.submit-btn::after {
  border: none;
}
.submit-btn--off {
  background: #ddd;
}
</style>
