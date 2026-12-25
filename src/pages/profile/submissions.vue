<!--
  pages/profile/submissions  我的情报（情报列表）
  ─────────────────────────────────────────────
  所有情报通道的**统一回执入口**：
    · 快速上报（submit.vue）
    · 结构化上报（submit-detail.vue）
    · 信息修正（修正页）

  为什么独立成页而不是挂在 submit.vue 里：
    1. 上报完的用户（尤其走结构化向导的）落点是**这个列表**，
       不是个人中心 —— 不然用户提交完石沉大海，第二次就不想再报了；
    2. 提交成功后会 redirectTo 到这里（回执页）；
    3. submit.vue 是「上传表单」，把「历史列表」塞进去会让那页承担两个职责。

  可从个人中心、上传页或审核消息进入。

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

      <scroll-view scroll-y class="scroll-body" @scrolltolower="loadMore">
        <!-- 说明 -->
        <view class="intro">
          <text class="intro-text">{{ t('submissions.emptyHint') }}</text>
        </view>

        <!--
          未登录：这一页是「回执」，拉接口必然 401。
          ⚠️ 不能落到「还没有上报过」那个空态 —— 那会让用户以为自己的情报丢了。
        -->
        <view v-if="!loggedIn" class="card">
          <view class="state">{{ t('submissions.needLogin') }}</view>
        </view>

        <view v-else class="card">
          <view class="card-head">
            <text class="card-title">{{ t('submissions.title') }}</text>
            <text class="card-tip" @click="refresh">{{ loading ? t('submissions.loading') : t('submissions.refresh') }}</text>
          </view>

          <view v-if="loading && !list.length" class="state">{{ t('submissions.loading') }}</view>
          <view v-else-if="failed" class="state" @click="refresh">{{ t('common.loadFailed') }} · {{ t('common.retry') }}</view>
          <view v-else-if="!list.length" class="state">{{ t('submissions.empty') }}</view>

          <view v-for="s in list" :key="s.id" class="item">
            <view class="item-head">
              <text class="item-type">{{ typeLabel(s) }}</text>
              <text class="item-status" :class="'item-status--' + s.status.toLowerCase()">
                {{ statusLabel(s) }}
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
                <text
                  v-if="!s.target_type && ['REJECTED','CANCELLED'].includes(s.status)"
                  class="item-link" @click="retryQuick(s)">{{ t('submissions.resubmit') }}</text>
                <text
                  v-if="s.own_entry || ['PENDING','CANCELLED','REJECTED'].includes(s.status)"
                  class="item-link item-link--muted" @click="removeOwn(s)">{{ t('submissions.remove') }}</text>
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

          <!--
            分页：服务端按 page / page_size 返回，total 是总数。
            触底自动加载（scroll-view 的 scrolltolower），也可点这一行手动加载。
          -->
          <view v-if="list.length && list.length < total" class="state state--more" @click="loadMore">
            {{ loadingMore ? t('submissions.loading') : t('submissions.loadMore') }}
          </view>
          <view v-else-if="list.length && list.length >= total" class="state state--more">
            {{ t('submissions.noMore') }}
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
import { computed, ref, watch } from 'vue'
import { useI18n } from 'vue-i18n'
import { onShow } from '@dcloudio/uni-app'
import PageLayout from '@/components/PageLayout/index.vue'
import { submissionApi } from '@/api/submission'
import { useUserStore } from '@/stores/user'
import { getNavBarMetrics } from '@/utils/system'
import { getKv, setKv, removeKv } from '@/utils/kv'
import { goBackOrTab } from '@/utils/pages'
import { SUBMISSION_TARGET_LABEL } from '@/constants/submissionMeta'
import type { Submission } from '@/types/submission'

const { t } = useI18n()
const { statusBarHeight } = getNavBarMetrics()

const userStore = useUserStore()
const loggedIn = computed(() => userStore.isLoggedIn)

const PAGE_SIZE = 20
const list = ref<Submission[]>([])
const total = ref(0)
const page = ref(1)
const loading = ref(false)
const loadingMore = ref(false)
const failed = ref(false)
let version = 0

function resetList() {
  version++
  list.value = []
  total.value = 0
  page.value = 1
  failed.value = loading.value = loadingMore.value = false
}

onShow(() => {
  if (!loggedIn.value) {
    // 未登录不要去打接口（必然 401），清空列表让模板走「登录后查看」分支
    resetList()
    return
  }
  void load()
})

// 页面内弹 LoginModal 登录成功后自动拉列表：
// ⚠️ onShow 不会因为登录弹窗而重新触发，而未登录分支的卡片里没有「刷新」按钮
//    ⇒ 不加这个 watch，用户登录完会一直卡在「登录后查看你的情报记录」。
watch(loggedIn, (v) => {
  if (v) {
    void load()
  } else {
    resetList()
  }
})

/** 重新拉第一页（进页面 / 点「刷新」） */
async function load() {
  if (loading.value) return
  const seq = ++version
  failed.value = loadingMore.value = false
  loading.value = true
  try {
    const r = await submissionApi.mine(1, PAGE_SIZE)
    if (seq !== version) return
    list.value = r?.list || []
    total.value = r?.total ?? list.value.length
    page.value = 1
  } catch (e) {
    // 失败时允许重试，保留上一次成功加载的记录。
    if (seq === version) failed.value = true
  } finally {
    if (seq === version) loading.value = false
  }
}

function refresh() {
  void load()
}

/**
 * 加载下一页。
 *
 * ⚠️ 早期这里只调一次 `mine()`（默认第一页 20 条）⇒ 提交超过 20 条情报的用户
 * 永远看不到更早的记录，也没有「加载更多」可点。
 */
async function loadMore() {
  if (loading.value || loadingMore.value) return
  if (list.value.length >= total.value) return
  const seq = version
  loadingMore.value = true
  try {
    const next = page.value + 1
    const r = await submissionApi.mine(next, PAGE_SIZE)
    if (seq !== version) return
    const more = r?.list || []
    if (more.length) {
      list.value = [...list.value, ...more]
      page.value = next
    }
    total.value = r?.total ?? total.value
  } catch (e) {
    // 加载更多失败**不清空**已加载的列表：用户可以再点一次
  } finally {
    if (seq === version) loadingMore.value = false
  }
}

function typeLabel(s: Submission) {
  const t2 = s.target_type || ''
  return SUBMISSION_TARGET_LABEL[t2 as keyof typeof SUBMISSION_TARGET_LABEL] || SUBMISSION_TARGET_LABEL['']
}

function statusLabel(s: Submission) {
  const status = s.status
  if (isPendingPublish(s)) return t('submissions.accepted')
  if (s.publication_state === 'unavailable') return t('submissions.unavailable')
  if (s.publication_state === 'published' && (!s.target_type || s.target_type === 'event')) return t('submissions.published')
  if (status === 'CONVERTED' && ['correction', 'event_session'].includes(s.target_type || '')) return t('submissions.updated')
  if (status === 'PENDING') return t(s.review_note ? 'submissions.checking' : 'submissions.pending')
  if (status === 'CONVERTED') return t('submissions.converted')
  // ⚠️ 用户撤回 ≠ 运营驳回：文案必须分开
  if (status === 'CANCELLED') return t('submissions.withdrawn')
  if (status === 'REJECTED') return t('submissions.rejected')
  // ⚠️ 未知状态不能兜底成「未采用」：服务端新增状态（例如处理中）时，
  //    那句文案会把「还在处理」误报成「被运营拒了」。
  return t('submissions.unknown')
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
    await load()
    uni.showToast({ title: t('submissions.withdrawDone'), icon: 'none' })
  } catch (e: any) {
    uni.showToast({ title: e?.message || t('submissions.withdrawFailed'), icon: 'none' })
  }
}

async function retryQuick(s: Submission) {
  const key = 'submission:retry:' + (userStore.user?.id || 0) + ':' + s.id
  if (!await getKv(key)) await setKv(key, {
    title: s.title, content: s.content, images: s.images, source_url: s.source_url, topic: s.topic,
    target: s.target_id ? { type: 'event', id: s.target_id, title: s.title } : undefined,
  })
  uni.navigateTo({ url: '/pages/event/submit?retry=' + s.id })
}

const removing = ref(false)
async function removeOwn(s: Submission) {
  if (removing.value || loading.value || loadingMore.value) return
  removing.value = true
  try {
    const ok = await new Promise<boolean>(resolve => uni.showModal({
      title: t('submissions.remove'),
      content: t(s.own_entry ? 'submissions.removeEntry' : 'submissions.removeRecord'),
      confirmText: t('submissions.remove'), confirmColor: '#c73447',
      cancelText: t('common.cancel'), success: r => resolve(!!r.confirm), fail: () => resolve(false),
    }))
    if (!ok) return
    await submissionApi.removeOwn(s.id)
    if (!s.target_type) await removeKv('submission:retry:' + (userStore.user?.id || 0) + ':' + s.id).catch(() => {})
    await load()
    uni.showToast({ title: t('submissions.removed'), icon: 'none' })
  } catch (e: any) {
    uni.showModal({ title: t('submissions.removeFailed'), content: e?.message || t('submissions.retry'), showCancel: false })
  } finally {
    removing.value = false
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
  if (s.applied_visible === false) return ''
  const tt = s.target_type || ''
  if (tt === 'event_session' && s.target_id) {
    return `/pages/event/detail?id=${encodeURIComponent(s.target_id)}`
  }
  if (tt === 'correction' && s.target_id) {
    const rt = s.target_record_type || ''
    if (rt === 'event') {
      return `/pages/event/detail?id=${encodeURIComponent(s.target_id)}`
    }
    if (rt === 'event_session') {
      // ⚠️ 场次修正的 target_id 是**场次 id**，不是活动 id
      //    （correction 页把活动 id 放在单独的 eventId 参数里，见该页 onLoad 注释）。
      //    直接拿它跳活动详情 ⇒ 打开「id 恰好撞上的另一个活动」或 404。
      //    只有服务端在 mine 里下发了 event_id 时才给链接，否则不给死链。
      return s.event_id ? `/pages/event/detail?id=${encodeURIComponent(s.event_id)}` : ''
    }
    if (rt === 'artist') return `/pages/artist/detail?id=${encodeURIComponent(s.target_id)}`
    if (rt === 'place') return `/pages/place/detail?id=${encodeURIComponent(s.target_id)}`
    return ''
  }
  if ((!tt || tt === 'event') && s.status === 'CONVERTED' && s.event_id) {
    // ⚠️ 草稿期间不给链接：C 端对 DRAFT 活动按 404 处理
    //    ⇒ 点进去只会看到「活动不存在或已下架」。
    if (!tt && s.applied_visible !== true) return ''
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
  return s.publication_state === 'pending' || (!s.publication_state && s.target_type === 'event' && s.status === 'CONVERTED' && s.applied_visible === false)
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
@import "../../styles/submission-page.css";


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

.nav-placeholder {
  width: 40rpx;
}

.scroll-body {
  /*
    唯一的滚动容器。
    ⚠️ min-height:0 让 flex 子项能收缩到内容高度以下（否则 scroll-view 撑破视口）。
  */
  flex: 1;
  min-height: 0;
  overflow: hidden;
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

/* 分页提示行（加载更多 / 没有更多了） */
.state--more {
  padding: 24rpx 0 8rpx;
  font-size: 24rpx;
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

/* ⚠️ 撤回后的状态文字原本没有配色（只有 pending / converted / rejected 三个类），
   「已撤回」会回落成默认黑色，与「未采用」的灰色不一致 */
.item-status--cancelled {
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
  flex-wrap: wrap;
  justify-content: flex-end;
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
