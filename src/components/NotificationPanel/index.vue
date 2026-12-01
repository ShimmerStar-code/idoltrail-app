<!-- 通知面板弹框组件
  用法：在首页右上角铃铛点击后展示
  - 显示通知列表（最近 20 条）
  - badge 未读数
  - 全部已读
  - 点击跳转对应活动
-->
<template>
  <!-- 遮罩 -->
  <view v-if="visible" class="overlay" @click.self="emit('close')" />

  <!-- 面板 -->
  <view v-if="visible" class="panel" :style="{ top: panelTop + 'px' }">
    <!-- 头部 -->
    <view class="panel-header">
      <text class="panel-title">消息通知</text>
      <view class="header-actions">
        <text v-if="notifStore.hasUnread" class="action-btn" @click="onMarkAllRead">全部已读</text>
        <text v-if="notifStore.panelList.length > 0" class="action-btn secondary" @click="onClearAll">清空全部</text>
        <uni-icons type="closeempty" size="20" color="#999" @click="emit('close')" />
      </view>
    </view>

      <!-- 列表 -->
    <scroll-view scroll-y class="panel-scroll">
      <view v-if="notifStore.loading && notifStore.panelList.length === 0" class="empty-wrap">
        <text class="empty-text">加载中…</text>
      </view>
      <view v-else-if="notifStore.panelList.length === 0" class="empty-wrap">
        <text class="empty-icon">🔔</text>
        <text class="empty-text">暂无消息</text>
      </view>
      <view v-else class="notif-list">
        <view
          v-for="item in notifStore.panelList"
          :key="item.id"
          class="notif-item"
          :class="{ 'notif-item--unread': !item.isRead }"
          @click="onItemClick(item)"
        >
          <view class="item-body">
            <view class="item-top-row">
              <text class="item-title">{{ item.title }}</text>
            </view>
            <text class="item-content">{{ item.content }}</text>
            <text class="item-time">{{ formatTime(item.createdAt) }}</text>
          </view>
        </view>
      </view>

      <!-- 查看全部 -->
      <view v-if="notifStore.panelList.length > 0" class="view-all" @click="goToMessages">
        <text class="view-all-text">查看全部消息 →</text>
      </view>
    </scroll-view>
  </view>
</template>

<script setup lang="ts">
import { watch } from 'vue'
import { useNotificationStore } from '@/stores/notification'
import { notificationTargetUrl } from '@/api/notification'
import type { Notification } from '@/types/notification'

const props = defineProps<{
  visible: boolean
  panelTop?: number
}>()

const emit = defineEmits<{
  (e: 'close'): void
}>()

const notifStore = useNotificationStore()

// 每次打开时刷新列表
watch(() => props.visible, async (val) => {
  if (val) {
    // 只拉最新一页，且只动 panelList —— 不会冲掉消息页已翻到的页码与位置
    await notifStore.fetchPanelList()
  }
})

async function onItemClick(item: Notification) {
  await notifStore.markRead(item.id)
  const url = notificationTargetUrl(item)
  // 无论有没有跳转目标都先收面板：无目标（投稿驳回、活动已下架）时
  // 通知正文已在面板/消息中心可读，留着面板反而像「点了没反应」。
  emit('close')
  if (!url) return
  // 跳转口径与消息页、推送点击一致（relatedType 分派 + source=notification；
  // 活动变更类通知的 relatedType 恒为 event ⇒ 一律跳活动详情页）
  uni.navigateTo({ url })
}

async function onMarkAllRead() {
  await notifStore.markAllRead()
}

// 清空全部消息（含未读）。
// 之前这里是「清空已读」—— 只删已读记录，未读一条不动，角标纹丝不动，
// 用户以为功能坏了。现在走 clearAll，语义与「清空消息」的直觉一致。
async function onClearAll() {
  const res = await uni.showModal({
    title: '清空全部消息',
    content: '将删除全部消息（含未读），此操作不可恢复。',
    confirmText: '清空',
    cancelText: '取消',
  })
  if (!res.confirm) return
  await notifStore.clearAll()
}

function goToMessages() {
  emit('close')
  uni.navigateTo({ url: '/pages/profile/messages' })
}

function formatTime(iso: string) {
  if (!iso) return ''
  const d = new Date(iso)
  const now = new Date()
  const diffMs = now.getTime() - d.getTime()
  const diffMin = Math.floor(diffMs / 60000)
  if (diffMin < 1) return '刚刚'
  if (diffMin < 60) return `${diffMin}分钟前`
  const diffHour = Math.floor(diffMin / 60)
  if (diffHour < 24) return `${diffHour}小时前`
  const diffDay = Math.floor(diffHour / 24)
  if (diffDay < 7) return `${diffDay}天前`
  const pad = (n: number) => String(n).padStart(2, '0')
  return `${d.getMonth()+1}-${pad(d.getDate())} ${pad(d.getHours())}:${pad(d.getMinutes())}`
}
</script>

<style scoped>
.overlay {
  position: fixed; top: 0; left: 0; right: 0; bottom: 0;
  z-index: 998;
}
.panel {
  position: fixed; right: 20rpx;
  width: 580rpx; max-height: 70vh;
  background: #fff;
  border-radius: 24rpx;
  box-shadow: 0 20rpx 60rpx rgba(0,0,0,0.15);
  z-index: 999;
  display: flex; flex-direction: column;
  overflow: hidden;
}
.panel-header {
  display: flex; align-items: center; justify-content: space-between;
  padding: 24rpx 28rpx 20rpx;
  border-bottom: 1rpx solid rgba(236,236,236,1);
  flex-shrink: 0;
}
.panel-title { font-size: 28rpx; font-weight: 600; color: rgba(51,51,51,1); }
.header-actions { display: flex; align-items: center; gap: 16rpx; }
.action-btn { font-size: 22rpx; color: rgba(100,100,100,1); }
.action-btn.secondary { color: rgba(255,120,120,1); }
.panel-scroll {
  /* 小程序端 scroll-view 必须有明确高度才能滚动，flex:1 不可靠 */
  height: calc(70vh - 110rpx);
}
.empty-wrap {
  display: flex; flex-direction: column; align-items: center;
  justify-content: center; padding: 60rpx 0;
  gap: 16rpx;
}
.empty-icon { font-size: 60rpx; }
.empty-text { font-size: 24rpx; color: rgba(153,153,153,1); }
.notif-list { padding: 0; }
.notif-item {
  display: flex; align-items: flex-start; gap: 16rpx;
  padding: 20rpx 28rpx;
  border-bottom: 1rpx solid rgba(245,245,245,1);
  transition: background 0.15s;
}
.notif-item:active { background: rgba(245,245,245,1); }
.notif-item--unread { background: rgba(248,255,248,1); }
.item-body { flex: 1; min-width: 0; }
.item-top-row { display: flex; align-items: center; justify-content: space-between; gap: 10rpx; margin-bottom: 6rpx; }
.item-title { flex: 1; font-size: 24rpx; font-weight: 600; color: rgba(51,51,51,1); line-height: 1.4; }
/* 长正文两行截断：聚合消息的完整明细可能上百字，撑爆面板（点开看全文） */
.item-content {
  font-size: 22rpx; color: rgba(100,100,100,1); line-height: 1.5; display: block; margin-bottom: 6rpx;
  overflow: hidden; text-overflow: ellipsis;
  display: -webkit-box; -webkit-line-clamp: 2; -webkit-box-orient: vertical;
}
.item-time { font-size: 20rpx; color: rgba(180,180,180,1); }
.view-all {
  display: flex; justify-content: center; padding: 20rpx;
  border-top: 1rpx solid rgba(245,245,245,1);
}
.view-all-text { font-size: 24rpx; color: rgba(100,100,100,1); }
</style>
