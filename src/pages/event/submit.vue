<!--
  pages/event/submit  上传情报（快速通道）
  ─────────────────────────────────────────────
  入口:  pages/event/submit-detail 的类型选择页底部「快速上报」卡
         （个人中心「上传情报」等外部入口**统一进 submit-detail 的类型选择页**）

  布局（自上而下）:
    1. 自定义导航(返回 + 「上传情报」)
    2. 引导语: 为什么要上报、通过后会发生什么
    3. 海报图区(最多 3 张, 选完即上传)
    4. 活动名称(选填)
    5. 说明 / 原因 + 来源链接
    6. 我的上报(只读列表, 展示审核状态)
    7. 底部固定「提交情报」按钮

  刻意不做结构化录入(偶像/城市/场馆/时间):
    截图本身承载了大部分信息, 运营看图辨认的成本远低于让用户逐项填表,
    而填表会大幅抬高放弃率。这个功能省的是运营时间, 不能再拿用户时间去换。

  ─── 本轮重做的三处 ───────────────────────────────────────────────

  1. **全 i18n**。原来整页硬编码中文，英文用户用不了快速通道
     （locale 里其实早就有 submit.quickEntryTitle 这类键，只是没接）。
  2. **有草稿了**。原来选 3 张图 + 写 500 字，返回键全丢
     —— 草稿按用户分区（key 带 userId），换账号不会看到别人的。
  3. **证据 / 来源统一走公共组件**（EvidenceUploader + ReasonCard），
     与结构化向导、信息修正共用同一套 ⇒ 三条通道的核实口径统一。

  ⚠️ 这里**不再有**「想填得更详细？」的入口卡（2026-12 删）：
     外部所有「上传情报」入口已统一进 submit-detail 的**类型选择页**，
     而那页底部就有本通道的入口 ⇒ 两页互相指向、职责重叠，
     用户要绕一圈才知道该填哪种。现在是单向的：选择页 → 快速通道。

  注意:
    - textarea 禁止 box-sizing: border-box(H5 端会导致无法聚焦输入)
-->
<template>
  <PageLayout>
    <view class="page">
      <view class="nav" :style="{ paddingTop: statusBarHeight + 'px' }">
        <uni-icons type="left" size="large" color="#333" @click="goBack" />
        <text class="nav-title">{{ t('submit.quickTitle') }}</text>
        <view class="nav-placeholder" />
      </view>

      <scroll-view scroll-y class="scroll-body">
        <!-- 引导语 -->
        <view class="intro">
          <text class="intro-title">{{ t('submit.quickIntroTitle') }}</text>
          <text class="intro-text">{{ t('submit.quickIntroText') }}</text>
          <!-- 友人帐入口：把「上传 → 被收录 → 上榜」这条链路显式串起来。
               不加登录门槛 —— 未登录也能看别人上榜，这是引导注册上传的钩子。 -->
          <view class="intro-link" @click="goRanking">
            <uni-icons type="medal-filled" size="16" color="#FEA500" />
            <text class="intro-link__text">{{ t('submit.quickRankingLink') }}</text>
            <uni-icons type="right" size="10" color="#FEA500" />
          </view>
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
          />
          <text v-if="errorMsg" class="field-error">{{ errorMsg }}</text>
        </view>

        <!-- 活动名称（选填） -->
        <view class="card">
          <view class="card-head">
            <text class="card-title">{{ t('submit.quickNameLabel') }}</text>
            <text class="card-tip">{{ t('submit.phOptional') }}</text>
          </view>
          <input
            v-model="form.title"
            class="field-input"
            :placeholder="t('submit.quickNamePlaceholder')"
            placeholder-class="field-ph"
            :maxlength="60"
          />
        </view>

        <!-- 说明 / 原因 + 来源链接 -->
        <view class="card">
          <ReasonCard
            v-model:reason="form.content"
            v-model:source-url="form.source_url"
            :title="t('submit.quickNoteTitle')"
            reason-required
            :error="reasonError"
          />
        </view>

        <!-- 我的上报 -->
        <view class="card">
          <view class="card-head">
            <text class="card-title">{{ t('submissions.title') }}</text>
            <text class="card-tip" @click="loadMine">{{ mineLoading ? t('submissions.loading') : t('submissions.refresh') }}</text>
          </view>

          <view v-if="mineLoading" class="state">{{ t('submissions.loading') }}</view>
          <view v-else-if="!mine.length" class="state">
            {{ userStore.isLoggedIn ? t('submissions.empty') : t('submissions.needLogin') }}
          </view>
          <view v-for="s in mine" :key="s.id" class="mine-item">
            <view class="mine-left">
              <image
                v-if="s.images.length"
                class="mine-thumb"
                :src="s.images[0]"
                mode="aspectFill"
              />
              <view class="mine-info">
                <text class="mine-title">{{ s.title || t('submit.quickNoTitle') }}</text>
                <text class="mine-date">
                  {{ typeLabel(s) }} · {{ formatDate(s.created_at) }}
                </text>
              </view>
            </view>
            <view class="mine-right">
              <text class="mine-status" :class="'mine-status--' + s.status.toLowerCase()">
                {{ statusLabel(s.status) }}
              </text>
              <text v-if="s.review_note" class="mine-note">{{ s.review_note }}</text>
              <text
                v-if="s.status === 'PENDING'"
                class="mine-withdraw"
                @click="withdraw(s)"
              >{{ t('submissions.withdraw') }}</text>
            </view>
          </view>
        </view>

        <view class="bottom-spacer" />
      </scroll-view>

      <!-- 底部提交栏 -->
      <view class="submit-bar">
        <!--
          贡献者须知：用户自己就是数据提供者，
          这里告诉他「发布即代表已核实」，比在启动时弹一次免责声明有效得多。
        -->
        <text class="submit-disclaimer">{{ DISCLAIMER_SHORT }}{{ t('submit.contributorNotice') }}</text>
        <!--
          禁用原因：按钮灰着却不说为什么，用户会以为按钮坏了。
          ⚠️ 「补充说明」在快速通道是**必填**（服务端也拒空），
             所以标签必须标「必填」，不能标「选填」。
        -->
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
import { onLoad, onUnload, onHide, onShow } from '@dcloudio/uni-app'
import PageLayout from '@/components/PageLayout/index.vue'
import EvidenceUploader from '@/components/EvidenceUploader/index.vue'
import ReasonCard from '@/components/ReasonCard/index.vue'
import { submissionApi } from '@/api/submission'
import { useUserStore } from '@/stores/user'
import { getNavBarMetrics } from '@/utils/system'
import { getKv, setKv, removeKv } from '@/utils/kv'
import { switchTabPage } from '@/utils/pages'
import { DISCLAIMER_SHORT } from '@/constants/disclaimer'
import { SUBMISSION_TARGET_LABEL } from '@/constants/submissionMeta'
import type { Submission } from '@/types/submission'

const { t } = useI18n()

const MAX_IMAGES = 3

const userStore = useUserStore()
const { statusBarHeight } = getNavBarMetrics()

/** 已上传的证据图 URL（选完即上传 ⇒ 草稿里存 URL，重进页面不用重传） */
const images = ref<string[]>([])
const submitting = ref(false)
const errorMsg = ref('')
const reasonError = ref('')
const mine = ref<Submission[]>([])
const mineLoading = ref(false)

const form = reactive({ title: '', content: '', source_url: '' })

// 图至少传一张：纯文字没有可核实的信息，运营无从查证
const canSubmit = computed(
  () => images.value.length > 0 && form.content.trim().length > 0 && !submitting.value,
)

/**
 * 按钮为什么灰着（说清楚，用户才不会以为按钮坏了）。
 */
const submitBlockReason = computed(() => {
  if (!images.value.length) return t('submit.quickNeedImage')
  if (!form.content.trim()) return t('submit.quickNeedContent')
  return ''
})

/* ── 草稿 ──────────────────────────────────────────────────────────── */

/**
 * 草稿 key 带 userId：同一台设备换账号不能看到上一个人的草稿。
 */
const draftKey = computed(() => `submission:quick:draft:v1:${userStore.user?.id || 0}`)

/** 恢复草稿（图片已经是 URL，直接可用） */
onLoad(async () => {
  const saved = await getKv<{ images?: string[]; title?: string; content?: string; source_url?: string }>(
    draftKey.value,
  )
  if (saved) {
    images.value = Array.isArray(saved.images) ? saved.images : []
    form.title = saved.title || ''
    form.content = saved.content || ''
    form.source_url = saved.source_url || ''
  }
})

/**
 * 「我的上报」每次进页面都拉一次。
 *
 * ⚠️ 此前只在「提交成功后」与「手动点刷新」时拉 ⇒ 首次打开这一栏永远是
 *    「还没有上报过」⇒ 用户以为自己的记录丢了。
 */
onShow(() => {
  if (!userStore.isLoggedIn) return
  void loadMine()
})

onHide(() => {
  void saveDraft()
})

async function saveDraft() {
  // 没有实质内容就不存，免得下次进来是空表单
  if (!images.value.length && !form.title && !form.content) return
  await setKv(draftKey.value, {
    images: images.value,
    title: form.title,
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

/** 去看友人帐（个人中心的「友人帐」页） */
function goRanking() {
  uni.navigateTo({ url: '/pages/profile/ranking' })
}

/* ── 我的上报 ──────────────────────────────────────────────────────── */

/** 提交成功后延迟刷新「我的上报」的定时器句柄（离页必须清掉） */
let refreshMineTimer: ReturnType<typeof setTimeout> | null = null

onUnload(() => {
  if (refreshMineTimer) {
    clearTimeout(refreshMineTimer)
    refreshMineTimer = null
  }
})

async function loadMine() {
  if (mineLoading.value) return
  mineLoading.value = true
  try {
    const r = await submissionApi.mine()
    mine.value = r?.list || []
  } catch (e) {
    // 列表失败不打扰用户：提交才是本页的主任务
  } finally {
    mineLoading.value = false
  }
}

function typeLabel(s: Submission) {
  const tt = s.target_type || ''
  return (
    SUBMISSION_TARGET_LABEL[tt as keyof typeof SUBMISSION_TARGET_LABEL] ||
    SUBMISSION_TARGET_LABEL['']
  )
}

function statusLabel(status: string) {
  if (status === 'PENDING') return t('submissions.pending')
  if (status === 'CONVERTED') return t('submissions.converted')
  // ⚠️ 用户撤回 ≠ 运营驳回：文案必须分开
  if (status === 'CANCELLED') return t('submissions.withdrawn')
  return t('submissions.rejected')
}

/** 撤回一条待核实的情报 */
async function withdraw(s: Submission) {
  const ok = await new Promise<boolean>((resolve) => {
    uni.showModal({
      title: t('submissions.withdraw'),
      content: t('submissions.withdrawConfirm'),
      confirmText: t('common.confirm'),
      cancelText: t('common.cancel'),
      success: (r) => resolve(!!r.confirm),
      fail: () => resolve(false),
    })
  })
  if (!ok) return
  try {
    await submissionApi.withdraw(s.id)
    s.status = 'CANCELLED'
    uni.showToast({ title: t('submissions.withdrawDone'), icon: 'none' })
  } catch (e: any) {
    uni.showToast({ title: e?.message || t('submissions.withdrawFailed'), icon: 'none' })
  }
}

function formatDate(v: string) {
  return v ? String(v).slice(0, 10) : ''
}

/** 证据图上传失败 */
function onEvidenceError(msg: string) {
  errorMsg.value = msg
}

/* ── 提交 ──────────────────────────────────────────────────────────── */

async function submit() {
  if (!canSubmit.value) return
  errorMsg.value = ''
  reasonError.value = ''
  submitting.value = true
  try {
    await submissionApi.create({
      title: form.title.trim(),
      content: form.content.trim(),
      images: images.value.slice(),
      payload: {
        version: 1,
        type: '',
        note: form.content.trim(),
        source_url: form.source_url.trim(),
      },
    })

    uni.showToast({ title: t('submit.submitSuccess'), icon: 'success' })
    // 清空表单 + 草稿，避免重复提交同一条
    images.value = []
    form.title = ''
    form.content = ''
    form.source_url = ''
    await removeKv(draftKey.value)
    // 800ms 只是为了让 toast 先播完再发请求。这段延迟的回调若落在
    // 「提交成功 → 用户立刻返回」的窗口里，会回调进已卸载的页面实例。
    refreshMineTimer = setTimeout(() => {
      refreshMineTimer = null
      loadMine()
    }, 800)
  } catch (e: any) {
    errorMsg.value = e?.message || t('submit.submitFailed')
  } finally {
    submitting.value = false
  }
}
</script>

<style scoped>
.page {
  min-height: 100vh;
  background: #f5f5f5;
  display: flex;
  flex-direction: column;
}

/* ─── 导航 ─── */
.nav {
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

.nav-placeholder {
  width: 40rpx;
}

.scroll-body {
  flex: 1;
  padding: 20rpx 24rpx 0;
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

/* 友人帐入口 */
.intro-link {
  display: flex;
  align-items: center;
  gap: 8rpx;
  margin-top: 16rpx;
}

.intro-link__text {
  font-size: 25rpx;
  color: #fea500;
  font-weight: 600;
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

/* ─── 我的上报 ─── */
.state {
  text-align: center;
  color: #aaa;
  font-size: 26rpx;
  padding: 40rpx 0;
}
.mine-item {
  display: flex;
  justify-content: space-between;
  align-items: center;
  padding: 20rpx 0;
  border-top: 1rpx solid #f2f2f2;
}
.mine-item:first-child {
  border-top: none;
}
.mine-left {
  display: flex;
  align-items: center;
  gap: 16rpx;
  flex: 1;
  min-width: 0;
}
.mine-thumb {
  width: 72rpx;
  height: 72rpx;
  border-radius: 10rpx;
  background: #f5f5f5;
  flex-shrink: 0;
}
.mine-info {
  flex: 1;
  min-width: 0;
}
.mine-title {
  display: block;
  font-size: 26rpx;
  color: #333;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}
.mine-date {
  display: block;
  font-size: 22rpx;
  color: #aaa;
  margin-top: 6rpx;
}
.mine-right {
  display: flex;
  flex-direction: column;
  align-items: flex-end;
  gap: 6rpx;
  max-width: 200rpx;
}
.mine-status {
  font-size: 22rpx;
  font-weight: 600;
}
.mine-status--pending {
  color: #fea500;
}
.mine-status--converted {
  color: #34c759;
}
.mine-status--rejected {
  color: #bbb;
}
.mine-note {
  font-size: 20rpx;
  color: #aaa;
  text-align: right;
  line-height: 1.4;
}
.mine-withdraw {
  font-size: 21rpx;
  color: #bbb;
  text-align: right;
  text-decoration: underline;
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
