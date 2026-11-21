<template>
  <PageLayout>
  <view class="page">
    <view class="nav" :style="{ paddingTop: navPaddingTop + 'px' }">
      <uni-icons type="left" size="large" color="#333" @click="goBack" />
      <text class="nav-title">消息管理</text>
      <text v-if="notifStore.list.length > 0" class="mark-all" @click="onClearAll">清空全部</text>
      <text v-if="notifStore.list.length > 0" class="mark-all" @click="notifStore.markAllRead()">全部已读</text>
    </view>

    <!-- 类型筛选（chip）：只在有消息时出现，避免空页面也占一屏 -->
    <scroll-view v-if="notifStore.list.length > 0 || notifStore.filterType" scroll-x class="filter-bar" :show-scrollbar="false">
      <view class="filter-row">
        <view
          class="chip"
          :class="{ 'chip--on': notifStore.filterType === '' }"
          @click="onFilter('')"
        >
          <text class="chip-text">全部</text>
        </view>
        <view
          v-for="t in TYPE_LIST"
          :key="t.value"
          class="chip"
          :class="{ 'chip--on': notifStore.filterType === t.value }"
          @click="onFilter(t.value)"
        >
          <text class="chip-text">{{ typeLabel(t.value) }}</text>
          <text v-if="unreadOf(t.value) > 0" class="chip-badge">{{ unreadOf(t.value) }}</text>
        </view>
      </view>
    </scroll-view>

    <scroll-view
      scroll-y
      class="scroll-body"
      :style="{ height: scrollHeight + 'px' }"
      refresher-enabled
      :refresher-triggered="refreshing"
      @refresherrefresh="onRefresh"
      @scroll="onVirtualScroll"
      @scrolltolower="loadMore"
    >
      <!-- 加载中 -->
      <view v-if="notifStore.loading && notifStore.list.length === 0" class="empty-wrap">
        <text class="empty-text">加载中…</text>
      </view>

      <!-- 错误态：接口失败 ≠ 没有消息，必须分开渲染，
           否则断网时用户看到「暂无消息」，以为自己真的没消息 -->
      <view v-else-if="notifStore.error && notifStore.list.length === 0" class="empty-wrap">
        <text class="empty-text">{{ notifStore.error }}</text>
        <text class="empty-retry" @click="onRefresh">重新加载</text>
      </view>

      <!-- 空状态 -->
      <view v-else-if="!notifStore.loading && notifStore.list.length === 0" class="empty-wrap">
        <text class="empty-text">暂无消息</text>
      </view>

      <!-- 列表（窗口化：只渲染视口附近的卡片，上下用占位块撑出总高度） -->
      <view v-else class="list">
        <view :style="{ height: topSpacer + 'px' }" />
        <view
          v-for="row in visibleItems"
          :key="row.key"
          class="vl-item"
        >
          <view
            class="msg-card"
            :class="{ 'msg-card--unread': !row.item.isRead }"
            @click="handleItemClick(row.item)"
          >
            <view class="msg-top">
              <text class="msg-content">{{ row.item.title }}</text>
              <view class="msg-tag" :style="{ background: typeColor(row.item.type) }">
                <text class="msg-tag-text">{{ typeLabel(row.item.type) }}</text>
              </view>
            </view>
            <view class="msg-bottom">
              <text class="msg-detail">{{ row.item.content }}</text>
              <text class="msg-time">{{ formatTime(row.item.createdAt) }}</text>
            </view>
            <!-- 未读红点 -->
            <view v-if="!row.item.isRead" class="unread-dot" />
          </view>
        </view>
        <view :style="{ height: bottomSpacer + 'px' }" />
      </view>

      <!-- 底部加载更多 -->
      <view v-if="notifStore.list.length > 0 && notifStore.hasMore" class="load-more">
        <text class="load-more-text" @click="loadMore">加载更多</text>
      </view>
      <view v-else-if="notifStore.list.length > 0" class="load-more">
        <text class="load-more-text">已加载全部消息</text>
      </view>
    </scroll-view>
  </view>
  </PageLayout>
</template>

<script setup lang="ts">
import { ref, onMounted, nextTick, toRef, watch } from 'vue'

// 模板返回按钮：不能在模板里写 uni.navigateBack()，Vue 会把它解析成组件实例属性
// 用 goBackOrTab：推送点击经 reLaunch 直达本页时栈里只有一页，裸 back 会失效
function goBack() { goBackOrTab('/pages/profile/index'); }
import { onLoad, onShow } from '@dcloudio/uni-app'
import { useUserStore } from '@/stores/user'
import { useNotificationStore } from '@/stores/notification'
import { notificationTypeLabel, notificationTypeColor, notificationTargetUrl } from '@/api/notification'
import type { Notification, NotificationType } from '@/types/notification'
import { getNavBarMetrics } from '@/utils/system'
import { goBackOrTab } from '@/utils/pages'
import PageLayout from '@/components/PageLayout/index.vue'
import { useVirtualList } from '@/composables/useVirtualList'
import { track } from '@/utils/analytics'
import { ANALYTICS_EVENTS } from '@/constants/analytics'
import { useDelayedRedirect } from '@/composables/useDelayedRedirect'

/** 延迟跳转：组件卸载时自动取消，避免用户自己返回后又被弹回 */
const { schedule: scheduleRedirect } = useDelayedRedirect()
const userStore = useUserStore()
const notifStore = useNotificationStore()
const navPaddingTop = ref(60) // 胶囊底部 + 间距，onMounted 后精确计算
const scrollHeight = ref(0)   // scroll-view 精确高度，微信小程序必须显式给像素值
const currentPage = ref(1)
const PAGE_SIZE = 20
const refreshing = ref(false)

/** 类型筛选 chip 的取值（顺序 = 设置页的顺序，new_event 提前更好找） */
const TYPE_LIST: Array<{ value: NotificationType }> = [
  { value: 'new_event' },
  { value: 'time_change' },
  { value: 'venue_change' },
  { value: 'artist_change' },
  { value: 'session_change' },
  { value: 'info_change' },
  { value: 'event_cancel' },
  { value: 'event_unpublish' },
  { value: 'event_removed' },
  { value: 'submission_result' },
  { value: 'subscription_result' },
  { value: 'announcement' },
  { value: 'security_alert' },
]

/** 某个类型的未读数（chip 上的徽标） */
function unreadOf(type: NotificationType): number {
  return notifStore.unreadByType[type] ?? 0
}

/** 切换筛选：清空当前列表并重拉第 1 页（不同类型的分页互相独立） */
async function onFilter(type: NotificationType | '') {
  if (notifStore.filterType === type) return
  currentPage.value = 1
  await notifStore.setFilterType(type)
}

// 窗口化渲染：消息分页 concat 后无上限，DOM 节点线性增长
// 注意 store 实例上的 list 是解包后的数组，虚拟列表要的是 Ref，用 toRef 透一层
const {
  visibleItems,
  topSpacer,
  bottomSpacer,
  onScroll: onVirtualScroll,
  setViewportHeight,
} = useVirtualList<Notification>({
  source: toRef(notifStore, 'list'),
  getKey: (msg) => msg.id,
  itemSelector: '.vl-item',
  estimatedHeight: 110,
  overscan: 4,
})

onLoad(async () => {
  if (!userStore.isLoggedIn) {
    uni.showToast({ title: '请先登录', icon: 'none' })
    scheduleRedirect('/pages/profile/index', 600)
    return
  }
  currentPage.value = 1
  await notifStore.fetchList(1, PAGE_SIZE)
  // 按类型的未读数（chip 徽标）：失败也不影响列表
  notifStore.fetchUnreadCount()
})

// 从别的页面返回：列表被清空（登出/切号）时补拉一次。
// 列表还在且角标与列表一致时不重拉——重拉会把页码重置到 1，用户翻到的位置和内容就错位了。
//
// ⚠️ 但「角标 > 列表里的未读数」说明期间来了新消息（最常见是 App 存活期间
// 收到的离线推送：回调只在收到那一刻触发，回前台时 refreshAfterPush 只刷角标
// 不刷列表）。这时必须重拉第 1 页，否则用户看到的是一个永远缺最新消息的列表。
onShow(() => {
  if (!userStore.isLoggedIn) return
  if (notifStore.list.length === 0 || notifStore.hasStaleUnread) {
    currentPage.value = 1
    void notifStore.fetchList(1, PAGE_SIZE)
  }
})

/** 下拉刷新：强制重拉第 1 页 */
async function onRefresh() {
  refreshing.value = true
  try {
    currentPage.value = 1
    await notifStore.fetchList(1, PAGE_SIZE)
    await notifStore.fetchUnreadCount()
  } finally {
    refreshing.value = false
  }
}

/** 清空全部消息（含未读） */
async function onClearAll() {
  const res = await uni.showModal({
    title: '清空全部消息',
    content: '将删除全部消息（含未读），此操作不可恢复。',
    confirmText: '清空',
    cancelText: '取消',
  })
  if (!res.confirm) return
  currentPage.value = 1
  await notifStore.clearAll()
}

/**
 * 量一次可视高度：scroll-view 必须有明确像素高度才能滚动。
 *
 * ⚠️ 高度 = 窗口 − 导航栏 − **类型筛选条**。
 *   筛选条是 v-if（有消息才出现），高度会随列表状态变化，
 *   所以列表变化后要重量一次 —— 否则筛选条出现时列表会多出一屏，
 *   底部内容被挤出视口。
 */
function measureScrollHeight() {
  const windowHeight = uni.getWindowInfo?.()?.windowHeight || 0
  nextTick(() => {
    uni.createSelectorQuery()
      .select('.nav')
      .boundingClientRect((rect: any) => {
        const navH = rect ? rect.height : navPaddingTop.value + 60
        uni.createSelectorQuery()
          .select('.filter-bar')
          .boundingClientRect((frect: any) => {
            const filterH = frect ? frect.height : 0
            scrollHeight.value = windowHeight - navH - filterH
            // 本页已经算出 scroll-view 的精确高度，直接喂给窗口化，省得再猜一次视口
            setViewportHeight(scrollHeight.value)
          })
          .exec()
      })
      .exec()
  })
}

onMounted(() => {
  const metrics = getNavBarMetrics();
  navPaddingTop.value = metrics.statusBarHeight + metrics.navBarHeight;
  measureScrollHeight()
})

// 列表状态变化（筛选条出现/消失）后重量一次可视高度
watch(() => notifStore.list.length, () => measureScrollHeight())

async function loadMore() {
  if (notifStore.loading) return
  // ⚠️ 终止条件必须用 store 的 hasMore（= 服务端已返回条数 < total，且本地未到上限）。
  // 早期写法是 `list.length >= total`，而 store 里曾把 list 截断到固定条数，
  // 导致这个条件永远为假 → 下拉到底无限翻页，请求发不完。
  if (!notifStore.hasMore) return
  // ⚠️ 页码必须在**请求成功之后**才提交。
  // 早期写法是先 `currentPage++` 再请求，而 store 的 fetchList 内部 catch 后不抛，
  // 调用方无法感知失败 ⇒ 某页请求失败后页码已经前进，
  // 下一次从 page+1 开始 ⇒ **那一整页消息被永久跳过**（用户永远看不到）。
  const nextPage = currentPage.value + 1
  const ok = await notifStore.fetchList(nextPage, PAGE_SIZE)
  if (ok) currentPage.value = nextPage
}

async function handleItemClick(msg: Notification) {
  await notifStore.markRead(msg.id)
  // 埋点：站内消息点击（与推送点击分开统计，看两条通路的回访贡献）
  //
  // ⚠️ type 记的是**消息类型**（venue_change / time_change / …），
  //   不是 relatedType（恒为 event/artist/place，那是关联实体类型）。
  //   早前两者混用 ⇒ 后台看到的 type 永远是 "event"，分不出 7 种消息。
  track(ANALYTICS_EVENTS.NOTIFICATION_CLICK, {
    channel: 'inapp',
    type: String(msg.type || ''),
    entity: String(msg.relatedType || ''),
  })
  const url = notificationTargetUrl(msg)
  if (url) uni.navigateTo({ url })
}

function typeLabel(type: NotificationType) {
  return notificationTypeLabel[type] ?? '通知'
}

function typeColor(type: NotificationType) {
  return notificationTypeColor[type] ?? 'rgba(151,217,216,1)'
}

function formatTime(iso: string) {
  if (!iso) return ''
  const d = new Date(iso)
  const pad = (n: number) => String(n).padStart(2, '0')
  return `${d.getFullYear()}-${pad(d.getMonth()+1)}-${pad(d.getDate())} ${pad(d.getHours())}:${pad(d.getMinutes())}`
}
</script>

<style scoped>
.page { background: #fff; height: 100vh; overflow: hidden; display: flex; flex-direction: column; }
.nav {
  display: flex; align-items: center; gap: 20rpx;
  padding: 18rpx 30rpx 20rpx;
  border-bottom: 1rpx solid rgba(236,236,236,1);
}
.nav-title { font-size: 34rpx; font-weight: 600; color: rgba(51,51,51,1); flex: 1; }
.mark-all { font-size: 24rpx; color: rgba(100,100,100,1); }
.scroll-body { flex: 1; overflow: hidden; }
/* 类型筛选条 */
.filter-bar { flex-shrink: 0; white-space: nowrap; background: #fff; }
.filter-row { display: inline-flex; align-items: center; gap: 16rpx; padding: 20rpx 30rpx; }
.chip {
  display: inline-flex; align-items: center; gap: 8rpx;
  padding: 10rpx 24rpx; border-radius: 999rpx;
  background: rgba(245,245,245,1);
  border: 1rpx solid rgba(236,236,236,1);
  flex-shrink: 0;
}
.chip--on { background: rgba(252,168,179,0.12); border-color: rgba(252,168,179,0.5); }
.chip-text { font-size: 24rpx; color: rgba(100,100,100,1); }
.chip--on .chip-text { color: rgba(51,51,51,1); font-weight: 600; }
.chip-badge {
  font-size: 18rpx; color: #fff; background: rgba(243,108,108,1);
  border-radius: 999rpx; padding: 2rpx 10rpx; min-width: 28rpx; text-align: center;
}
.empty-wrap { display: flex; justify-content: center; padding: 120rpx 0; }
.empty-text { font-size: 26rpx; color: rgba(153,153,153,1); }
.empty-retry {
  margin-top: 24rpx;
  font-size: 26rpx;
  color: #fea500;
  padding: 12rpx 30rpx;
}
.list { padding: 30rpx; display: flex; flex-direction: column; }
/*
 * 窗口化测量锚点。
 * 间距从 .list 的 gap: 20rpx 挪到这里用 padding-bottom 实现：
 * flex 的 gap 不属于任何元素的盒子模型，boundingClientRect().height 量不到，
 * 留在 gap 上就会每项少算 20rpx，占位块失准、列表越滚越挤。
 * padding 计入 border-box，测量才能拿到真实占位。
 */
.vl-item { overflow: hidden; padding-bottom: 20rpx; }
.msg-card {
  background: #fff; border-radius: 30rpx;
  border: 1rpx solid rgba(236,236,236,1);
  box-shadow: 0 10rpx 30rpx rgba(0,0,0,0.05);
  padding: 24rpx 30rpx;
  position: relative; overflow: hidden;
}

.unread-dot {
  position: absolute; top: 20rpx; right: 20rpx;
  width: 14rpx; height: 14rpx; border-radius: 50%;
  background: rgba(243,108,108,1);
}
.msg-top { display: flex; align-items: flex-start; justify-content: space-between; gap: 20rpx; margin-bottom: 16rpx; }
.msg-content { flex: 1; font-size: 26rpx; font-weight: 600; color: rgba(51,51,51,1); line-height: 1.6; }
.msg-tag { border-radius: 10rpx; padding: 6rpx 14rpx; flex-shrink: 0; }
.msg-tag-text { font-size: 18rpx; font-weight: 600; color: #fff; }
.msg-bottom { display: flex; justify-content: space-between; align-items: center; gap: 20rpx; }
.msg-detail { flex: 1; font-size: 24rpx; color: rgba(100,100,100,1); line-height: 1.5; }
.msg-time { font-size: 22rpx; color: rgba(153,153,153,1); flex-shrink: 0; }
.load-more { display: flex; justify-content: center; padding: 30rpx 0; }
.load-more-text { font-size: 24rpx; color: rgba(100,100,100,1); }
</style>
