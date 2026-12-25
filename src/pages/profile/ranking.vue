<template>
  <PageLayout>
    <view class="wall">
      <view class="nav" :style="{ paddingTop: statusBarHeight + 'px' }">
        <view class="back" @click="goBack"><uni-icons type="left" size="22" color="#3B302A" /></view>
        <text>星火录</text>
      </view>
      <view class="intro">
        <text class="title">谢谢你，让我们没有错过</text>
        <text class="note">每一条演出消息，都可能让一位粉丝赶上期待已久的现场。</text>
        <view class="how" @click="showRules">
          <text>了解署名与统计规则</text><uni-icons type="right" size="12" color="#875316" />
        </view>
      </view>
      <view class="tabs">
        <view
          v-for="tab in tabs" :key="tab.key" class="tab" :class="{ chosen: period === tab.key }"
          @click="choose(tab.key)">{{ tab.label }}</view>
      </view>
      <scroll-view :key="period" class="list" scroll-y :lower-threshold="120" @scrolltolower="loadNext">
        <view v-if="me?.published_count" class="thanks">谢谢你分享了 {{ me.published_count }} 个活动</view>
        <view v-for="item in entries" :key="item.user_id" class="person">
          <view class="header" @click="openProfile(item.user_id)">
            <image class="avatar" :src="getUserAvatarSrc(item)" mode="aspectFill" @error="markAvatarFailed(item)" />
            <view class="identity">
              <view class="name-row">
                <text class="name">{{ item.nickname || '热心粉丝' }}</text>
                <text v-if="item.is_me" class="self">我</text>
              </view>
              <text class="count">分享了 {{ item.published_count }} 个活动</text>
            </view>
            <uni-icons type="right" size="15" color="#988575" />
          </view>
          <view v-if="item.latest_event_id" class="event" @click="openEvent(item.latest_event_id)">
            <text class="recent">最近分享</text>
            <text class="event-title">{{ item.latest_event_title }}</text>
            <uni-icons type="right" size="12" color="#9F8262" />
          </view>
        </view>
        <view v-if="loading" class="message">正在加载…</view>
        <view v-else-if="failed" class="message" @click="loadNext">加载失败，点这里重试</view>
        <view v-else-if="!entries.length" class="message">这段时间还没有新发布的活动</view>
        <view v-else-if="!hasMore" class="message">感谢每一位分享演出消息的朋友</view>
        <view class="safe-bottom" />
      </scroll-view>
      <view class="footer"><button class="upload" @click="shareEvent">我也来分享演出</button></view>
    </view>
  </PageLayout>
</template>

<script setup lang="ts">
import { ref, watch } from 'vue'
import { onShow } from '@dcloudio/uni-app'
import PageLayout from '@/components/PageLayout/index.vue'
import { rankApi } from '@/api/rank'
import { useUserStore } from '@/stores/user'
import { getNavBarMetrics } from '@/utils/system'
import { getUserAvatarSrc, markAvatarFailed } from '@/utils/avatar'
import { switchTabPage } from '@/utils/pages'
import type { RankingItem, RankingMe, RankingPeriod } from '@/types/rank'

const userStore = useUserStore()
const { statusBarHeight } = getNavBarMetrics()
const tabs: { key: RankingPeriod; label: string }[] = [
  { key: 'all', label: '全部' }, { key: 'month', label: '本月' }, { key: 'week', label: '本周' },
]
const period = ref<RankingPeriod>('all')
const entries = ref<RankingItem[]>([])
const me = ref<RankingMe>()
const loading = ref(false)
const failed = ref(false)
const hasMore = ref(true)
let generation = 0
let page = 0

function refresh() {
  generation++
  page = 0
  entries.value = []
  me.value = undefined
  loading.value = false
  hasMore.value = true
  loadNext()
}

async function loadNext() {
  if (loading.value || !hasMore.value) return
  const current = generation
  const next = page + 1
  loading.value = true
  failed.value = false
  try {
    const result = await rankApi.list({ period: period.value, page: next, page_size: 20 })
    if (current !== generation) return
    const rows = result.list || []
    const seen = new Set(entries.value.map(item => item.user_id))
    entries.value.push(...rows.filter(item => !seen.has(item.user_id)))
    page = next
    me.value = result.me
    hasMore.value = !!rows.length && page * result.page_size < result.total
  } catch {
    if (current === generation) failed.value = true
  } finally {
    if (current === generation) loading.value = false
  }
}

function choose(value: RankingPeriod) {
  if (period.value === value) return
  period.value = value
  refresh()
}

function showRules() {
  uni.showModal({
    title: '关于星火录',
    content: '星火录在这里感谢投稿并经审核发布新活动的朋友。每个公开活动只统计一次，多场演出也算一个。按首次发布时间（北京时间）归入本周或本月，下架后不再计入。补充场次和修正信息的朋友会在活动详情中获得署名。若希望取消展示，请通过意见反馈联系我们。',
    showCancel: false,
  })
}

function openProfile(id: string) {
  uni.navigateTo({ url: '/pages/profile/homepage?uid=' + encodeURIComponent(id) })
}
function openEvent(id: number) {
  uni.navigateTo({ url: '/pages/event/detail?id=' + id })
}
function goBack() {
  if (getCurrentPages().length > 1) uni.navigateBack()
  else switchTabPage('/pages/profile/index')
}
function shareEvent() {
  userStore.requireLogin({
    dismissible: true,
    reason: 'ranking_upload',
    onSuccess: () => { uni.navigateTo({ url: '/pages/event/submit-detail' }) },
  })
}
watch(() => userStore.user?.id, refresh)
onShow(() => {
  if (!page && !loading.value) refresh()
})
</script>

<style scoped>
.wall { height: 100vh; display: flex; flex-direction: column; background: #faf8f6; color: #392c26; }
.nav { position: relative; display: flex; align-items: center; justify-content: center; height: 44px; font-size: 32rpx; font-weight: 600; background: #fff6e1; }
.back { position: absolute; left: 0; width: 96rpx; height: 44px; display: flex; align-items: center; justify-content: center; }
.intro { padding: 40rpx 40rpx 24rpx; background: radial-gradient(ellipse at 98% 20%, #ffded0 0%, transparent 55%), linear-gradient(#fff6e1, #faf8f6); }
.title { display: block; font-weight: 700; font-size: 40rpx; letter-spacing: 1rpx; }
.note { display: block; margin-top: 16rpx; font-size: 26rpx; line-height: 1.6; color: #765949; }
.how { display: flex; align-items: center; margin-top: 14rpx; gap: 4rpx; color: #875316; font-size: 23rpx; }
.tabs { display: flex; padding: 10rpx 32rpx 20rpx; gap: 16rpx; }
.tab { text-align: center; line-height: 62rpx; flex: 1; font-size: 26rpx; color: #76695f; border-radius: 40rpx; }
.chosen { background: #ffe8b8; font-weight: 600; color: #684100; }
.list { height: 0; flex: 1; }
.thanks { margin: 0 36rpx 20rpx; font-size: 25rpx; color: #885411; }
.person { margin: 0 28rpx 18rpx; background: white; border-radius: 28rpx; padding: 26rpx; }
.header, .event, .name-row { display: flex; align-items: center; gap: 16rpx; }
.avatar { width: 86rpx; height: 86rpx; border-radius: 50%; background: #fff7e8; }
.identity, .event-title { flex: 1; min-width: 0; }
.name, .event-title { overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
.name { font-size: 30rpx; font-weight: 600; }
.count { display: block; color: #76695f; font-size: 23rpx; margin-top: 8rpx; }
.self, .recent { flex-shrink: 0; color: #975d18; font-size: 22rpx; }
.event { margin-top: 22rpx; padding: 18rpx; font-size: 25rpx; background: #fff9f2; border-radius: 16rpx; }
.message { padding: 48rpx 20rpx; text-align: center; font-size: 25rpx; color: #77695f; }
.safe-bottom { height: env(safe-area-inset-bottom); }
.footer { padding: 16rpx 32rpx calc(16rpx + env(safe-area-inset-bottom)); background: white; }
.upload { background: #ffbe4b; font-size: 28rpx; line-height: 80rpx; font-weight: 600; color: #442900; border-radius: 44rpx; }
.upload::after { border: 0; }
</style>
