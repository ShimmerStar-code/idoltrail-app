<!--
  pages/profile/submissions  我的上报（情报列表）
  ─────────────────────────────────────────────
  所有情报通道的**统一回执入口**：
    · 快速上报（submit.vue）
    · 结构化上报（submit-detail.vue）
    · 信息修正（修正页）

  为什么独立成页而不是挂在 submit.vue 里：
    1. 上报完的用户（尤其走结构化向导的）落点是**这个列表**，
       不是个人中心 —— 不然用户提交完石沉大海，第二次就不想再报了；
    2. 提交失败 / 成功后的「我的上报」入口在个人中心要能直达；
    3. submit.vue 是「上传表单」，把「历史列表」塞进去会让那页承担两个职责。

  列表展示：
    · 类型标签（快速上报 / 新建活动 / 加场次 / 新建偶像 / 新建场馆 / 信息修正）
    · 状态（待核实 / 已收录 / 未采用）
    · 结构化情报的一行摘要（服务端算的 summary）
    · 采纳后跳到落地的那条记录（活动 / 偶像 / 场馆）
-->
<template>
  <PageLayout>
    <view class="page">
      <view class="nav" :style="{ paddingTop: statusBarHeight + 'px' }">
        <uni-icons type="left" size="large" color="#333" @click="goBack" />
        <text class="nav-title">{{ t('submissions.title') }}</text>
        <view class="nav-placeholder" />
      </view>

      <scroll-view scroll-y class="scroll-body">
        <!-- 说明 -->
        <view class="intro">
          <text class="intro-text">{{ t('submissions.emptyHint') }}</text>
        </view>

        <view class="card">
          <view class="card-head">
            <text class="card-title">{{ t('submissions.title') }}</text>
            <text class="card-tip" @click="load">{{ loading ? t('submissions.loading') : t('submissions.refresh') }}</text>
          </view>

          <view v-if="loading && !list.length" class="state">{{ t('submissions.loading') }}</view>
          <view v-else-if="!list.length" class="state">{{ t('submissions.empty') }}</view>

          <view v-for="s in list" :key="s.id" class="item">
            <view class="item-head">
              <text class="item-type">{{ typeLabel(s) }}</text>
              <text class="item-status" :class="'item-status--' + s.status.toLowerCase()">
                {{ statusLabel(s.status) }}
              </text>
            </view>

            <text v-if="s.title" class="item-title">{{ s.title }}</text>
            <text v-if="s.summary" class="item-summary">{{ s.summary }}</text>
            <text v-else-if="s.content" class="item-summary">{{ s.content }}</text>

            <view class="item-foot">
              <text class="item-date">{{ formatDate(s.created_at) }}</text>
              <view class="item-actions">
                <text
                  v-if="s.status === 'PENDING'"
                  class="item-link item-link--muted"
                  @click="withdraw(s)"
                >{{ t('submissions.withdraw') }}</text>
                <text v-if="targetUrl(s)" class="item-link" @click="openTarget(s)">
                  {{ t('submissions.viewDetail') }} ›
                </text>
                <!--
                  新建活动落的是**草稿**：运营还要点一次「发布」对外可见。
                  ⇒ 草稿期间不给「查看这条记录」（点进去是 404），改说「待发布」。
                -->
                <text v-else-if="isPendingPublish(s)" class="item-link item-link--muted">
                  {{ t('submissions.pendingPublish') }}
                </text>
              </view>
            </view>

            <text v-if="s.review_note" class="item-review">{{ s.review_note }}</text>
          </view>
        </view>

        <view class="btn btn--primary btn--block" @click="goSubmit">
          <text class="btn-text btn-text--light">{{ t('submissions.submitMore') }}</text>
        </view>

        <view class="bottom-spacer" />
      </scroll-view>
    </view>
  </PageLayout>
</template>

<script setup lang="ts">
import { ref } from 'vue'
import { useI18n } from 'vue-i18n'
import { onShow } from '@dcloudio/uni-app'
import PageLayout from '@/components/PageLayout/index.vue'
import { submissionApi } from '@/api/submission'
import { getNavBarMetrics } from '@/utils/system'
import { goBackOrTab } from '@/utils/pages'
import { SUBMISSION_TARGET_LABEL } from '@/constants/submissionMeta'
import type { Submission } from '@/types/submission'

const { t } = useI18n()
const { statusBarHeight } = getNavBarMetrics()

const list = ref<Submission[]>([])
const loading = ref(false)

onShow(() => {
  void load()
})

async function load() {
  if (loading.value) return
  loading.value = true
  try {
    const r = await submissionApi.mine()
    list.value = r?.list || []
  } catch (e) {
    // 列表失败不打扰用户：这一页是「回执」，拉不到就展示空态
    list.value = []
  } finally {
    loading.value = false
  }
}

function typeLabel(s: Submission) {
  const t2 = s.target_type || ''
  return SUBMISSION_TARGET_LABEL[t2 as keyof typeof SUBMISSION_TARGET_LABEL] || SUBMISSION_TARGET_LABEL['']
}

function statusLabel(status: string) {
  if (status === 'PENDING') return t('submissions.pending')
  if (status === 'CONVERTED') return t('submissions.converted')
  // ⚠️ 用户撤回 ≠ 运营驳回：文案必须分开
  if (status === 'CANCELLED') return t('submissions.withdrawn')
  return t('submissions.rejected')
}

/** 撤回一条待核实的情报（提错了 / 不想让运营看到） */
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

/**
 * 这条情报落地（或挂靠）在哪条记录上 ⇒ 点「查看」跳过去。
 *
 * ⚠️ 各类情报的定位方式不同：
 *   · event_session → target_id = events.id
 *   · correction    → target_id = 被修正记录的主键，target_record_type 决定跳哪
 *   · event（新建） → event_id = 新建的活动 id
 *   · artist/venue  → applied_id = artists.id / places.id
 */
function targetUrl(s: Submission): string {
  const tt = s.target_type || ''
  if (tt === 'event_session' && s.target_id) {
    return `/pages/event/detail?id=${encodeURIComponent(s.target_id)}`
  }
  if (tt === 'correction' && s.target_id) {
    const rt = s.target_record_type || ''
    if (rt === 'event' || rt === 'event_session') {
      return `/pages/event/detail?id=${encodeURIComponent(s.target_id)}`
    }
    if (rt === 'artist') return `/pages/artist/detail?id=${encodeURIComponent(s.target_id)}`
    if (rt === 'place') return `/pages/place/detail?id=${encodeURIComponent(s.target_id)}`
    return ''
  }
  if (tt === 'event' && s.event_id) {
    // ⚠️ 草稿期间不给链接：C 端对 DRAFT 活动按 404 处理
    //    ⇒ 点进去只会看到「活动不存在或已下架」。
    if (s.applied_visible === false) return ''
    return `/pages/event/detail?id=${s.event_id}`
  }
  if (tt === 'artist' && s.applied_id) {
    return `/pages/artist/detail?id=${encodeURIComponent(s.applied_id)}`
  }
  if (tt === 'venue' && s.applied_id) {
    return `/pages/place/detail?id=${encodeURIComponent(s.applied_id)}`
  }
  return ''
}

/** 这条情报已采纳，但落地记录还是草稿（等运营发布） */
function isPendingPublish(s: Submission): boolean {
  return s.target_type === 'event' && s.status === 'CONVERTED' && s.applied_visible === false
}

function openTarget(s: Submission) {
  const url = targetUrl(s)
  if (!url) return
  uni.navigateTo({ url })
}

/**
 * 去「上传情报」。
 *
 * ⚠️ 统一进**类型选择页**（submit-detail）：那里第一屏就是
 *    「新建活动 / 给已有活动加场次 / 新建偶像 / 新建场馆」四个入口，
 *    底部还有一张「快速上报」卡（赶时间的用户走拍海报那条路）。
 *    早期这里直接进 submit.vue（快速表单），而那页顶部又有「想填得更详细」
 *    的入口 ⇒ 两个页面互相指向、职责重叠，用户要绕一圈才知道该填哪种。
 */
function goSubmit() {
  uni.navigateTo({ url: '/pages/event/submit-detail' })
}

function goBack() {
  goBackOrTab('/pages/profile/index')
}
</script>

<style scoped>
.page {
  min-height: 100vh;
  background: #f5f5f5;
  display: flex;
  flex-direction: column;
}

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

.intro {
  padding: 4rpx 8rpx 20rpx;
}

.intro-text {
  display: block;
  font-size: 24rpx;
  color: #888;
  line-height: 1.7;
}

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
  margin-bottom: 16rpx;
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

.state {
  text-align: center;
  color: #aaa;
  font-size: 26rpx;
  padding: 40rpx 0;
}

.item {
  padding: 22rpx 0;
  border-top: 1rpx solid #f2f2f2;
}

.item:first-of-type {
  border-top: none;
}

.item-head {
  display: flex;
  align-items: center;
  justify-content: space-between;
}

.item-type {
  font-size: 22rpx;
  color: #999;
  background: #f5f5f5;
  padding: 6rpx 14rpx;
  border-radius: 20rpx;
}

.item-status {
  font-size: 22rpx;
  font-weight: 600;
}

.item-status--pending {
  color: #fea500;
}

.item-status--converted {
  color: #34c759;
}

.item-status--rejected {
  color: #bbb;
}

.item-title {
  display: block;
  margin-top: 12rpx;
  font-size: 27rpx;
  color: #333;
  font-weight: 500;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.item-summary {
  display: block;
  margin-top: 8rpx;
  font-size: 23rpx;
  color: #888;
  line-height: 1.6;
}

.item-foot {
  display: flex;
  align-items: center;
  justify-content: space-between;
  margin-top: 12rpx;
}

.item-date {
  font-size: 22rpx;
  color: #bbb;
}

.item-actions {
  display: flex;
  align-items: center;
  gap: 20rpx;
}
.item-link {
  font-size: 23rpx;
  color: #3b82f6;
}
.item-link--muted {
  color: #aaa;
}

.item-review {
  display: block;
  margin-top: 10rpx;
  font-size: 22rpx;
  color: #aaa;
  line-height: 1.5;
}

.btn {
  height: 92rpx;
  border-radius: 46rpx;
  display: flex;
  align-items: center;
  justify-content: center;
}

.btn--block {
  width: 100%;
}

.btn--primary {
  background: linear-gradient(135deg, #fea500 0%, #ffd200 100%);
}

.btn-text {
  font-size: 30rpx;
  color: #555;
}

.btn-text--light {
  color: #fff;
  font-weight: 600;
}

.bottom-spacer {
  height: 60rpx;
}
</style>
