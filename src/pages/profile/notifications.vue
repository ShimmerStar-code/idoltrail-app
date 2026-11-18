<template>
  <PageLayout>
  <view class="page">
    <view class="nav" :style="{ paddingTop: statusBarHeight + 'px' }">
      <uni-icons type="left" size="large" color="#333" @click="goBack" />
      <text class="nav-title">通知管理</text>
    </view>

    <view class="list">
      <!-- 系统推送总开关 -->
      <view class="item">
        <view class="item-left">
          <view class="item-icon-row">
            <image class="channel-icon" src="/static/icons/notice.svg" mode="aspectFit" />
            <text class="item-label">系统推送通知</text>
          </view>
          <text class="item-sub">活动变更时通过系统通知栏提醒您</text>
        </view>
        <view
          class="toggle"
          :class="{ 'toggle--on': pushEnabled }"
          @click="togglePushEnabled"
        >
          <view class="toggle-pill">
            <text class="toggle-text">{{ pushEnabled ? '开' : '关' }}</text>
          </view>
        </view>
      </view>

      <!-- 按类型细分开关 -->
      <view v-if="pushEnabled" class="group">
        <text class="group-title">接收以下类型的提醒</text>
        <view v-for="t in TYPE_LIST" :key="t.value" class="item item--sub">
          <view class="item-left">
            <view class="type-dot" :style="{ background: typeColor(t.value) }" />
            <view class="label-col">
              <text class="item-label">{{ typeLabel(t.value) }}</text>
              <text v-if="isDimmed(t.value)" class="item-note">{{ dimmedReason(t.value) }}</text>
            </view>
          </view>
          <view
            class="toggle toggle--sm"
            :class="{ 'toggle--on': pushTypes[t.value], 'toggle--off': isDimmed(t.value) || isAlwaysOn(t.value) }"
            @click="togglePushType(t.value)"
          >
            <view class="toggle-pill">
              <text class="toggle-text">{{ pushTypes[t.value] ? '开' : '关' }}</text>
            </view>
          </view>
        </view>
      </view>

      <view class="hint">
        <text class="hint-text">{{ hintText }}</text>
      </view>
    </view>
  </view>
  </PageLayout>
</template>


<script setup lang="ts">
import { ref, onMounted, computed } from 'vue'
import { onLoad } from '@dcloudio/uni-app'
import { useUserStore } from '@/stores/user'
import { useNotificationStore } from '@/stores/notification'
import { useSubscribeStore } from '@/stores/subscribe'
import { notificationTypeColor, notificationTypeLabel } from '@/api/notification'
import { syncPushToken } from '@/composables/usePush'
import type { NotificationType } from '@/types/notification'
import PageLayout from '@/components/PageLayout/index.vue'

// 模板返回按钮：不能在模板里写 uni.navigateBack()，Vue 会把它解析成组件实例属性
function goBack() { uni.navigateBack(); }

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
  { value: 'announcement' },
  { value: 'security_alert' },
]

/**
 * 不可关闭的类型（安全提醒）。
 *
 * 账号安全类消息（换绑手机号、异地登录）不该由用户开关掉 ——
 * 一旦出事，用户往往正是靠这条消息才知道的。
 */
const ALWAYS_ON_TYPES: NotificationType[] = ['security_alert']

/**
 * 只有**城市订阅**时不会收到的类型（服务端「强信号闸门」）。
 *
 * 城市订阅是批量订阅（订了「北京」＝ 订阅北京所有活动），
 * 运营每改一次时间/场地就给整座城市的人推一条 ⇒ 刷屏。
 * 所以服务端只给城市订阅者推「新活动」与「活动取消」两种强信号，
 * 唯一的例外是活动**迁出**该城市时的场地变更（见 DispatchOpts.ForceCity）。
 *
 * 这些开关此时对用户是「摆设」⇒ 置灰并说明原因，
 * 而不是让用户以为自己关了没用、开了也没用。
 *
 * ⚠️ 只列**确实受订阅结构影响**的类型：投稿结果 / 公告 / 安全提醒
 * 与订阅关系无关，不该被置灰。
 */
const CITY_ONLY_DIMMED: Partial<Record<NotificationType, string>> = {
  venue_change: '仅在演出迁出该城市时提醒',
  time_change: '仅城市订阅不会提醒',
  artist_change: '仅城市订阅不会提醒',
  info_change: '仅城市订阅不会提醒',
  // 场次的新增、取消与城市迁移对城市订阅者是强信号（服务端 ForceCity），照常提醒
  session_change: '仅场次新增、取消或城市调整时提醒',
}

const userStore = useUserStore()
const notifStore = useNotificationStore()
const subscribeStore = useSubscribeStore()
const statusBarHeight = ref(20)
const pushEnabled = ref(true)
const pushTypes = ref<Record<NotificationType, boolean>>({
  venue_change: true,
  time_change: true,
  artist_change: true,
  event_cancel: true,
  event_unpublish: true,
  event_removed: true,
  new_event: true,
  info_change: true,
  session_change: true,
  submission_result: true,
  subscription_result: true,
  announcement: true,
  security_alert: true,
})
/** 防并发：上一次切换还未落库时忽略后续点击 */
const saving = ref(false)

/** 是否有「精确订阅」（活动 / 艺人 / 场馆）—— 有的话各类型开关全部有意义 */
const hasPreciseSubscription = computed(() =>
  subscribeStore.subscribedEventIds.size > 0 ||
  subscribeStore.subscribedArtistIds.size > 0 ||
  subscribeStore.subscribedVenueIds.size > 0,
)

/** 只有城市订阅、没有任何精确订阅 —— 此时细分类开关才需要置灰说明 */
const hasCityOnly = computed(() =>
  !hasPreciseSubscription.value && subscribeStore.subscribedCityIds.size > 0,
)

/** 该类型是否「固定开启、不可关闭」（安全提醒） */
function isAlwaysOn(type: NotificationType): boolean {
  return ALWAYS_ON_TYPES.includes(type)
}

/** 该类型在当前订阅结构下是否「用不上」（只有城市订阅时收不到细分类提醒） */
function isDimmed(type: NotificationType): boolean {
  if (isAlwaysOn(type)) return false
  if (!hasCityOnly.value) return false
  return !!CITY_ONLY_DIMMED[type]
}

function dimmedReason(type: NotificationType): string {
  if (isAlwaysOn(type)) return '安全提醒不可关闭'
  return CITY_ONLY_DIMMED[type] || ''
}

const hintText = computed(() => {
  const parts: string[] = []
  parts.push('类型开关只控制「系统通知（通知栏）」；消息中心里仍会保留这些消息，方便你随时回看。')
  if (hasCityOnly.value) {
    parts.push('你目前只订阅了城市，城市订阅只推送强信号：新活动上线、场次新增/取消、活动取消/下架/移除，以及演出迁出该城市；订阅具体活动、艺人或场馆后，时间、场地、阵容等细分类变更才会提醒你。')
  } else if (!hasPreciseSubscription.value) {
    parts.push('你还没有任何订阅；订阅具体活动、艺人、场馆或城市后，相关变更会按上面的类型提醒你。')
  }
  parts.push('iOS 需在「设置 - 通知」中允许 idoltrail 发送通知；Android 13 需在首次弹窗时允许通知权限。')
  return parts.join('\n')
})

onLoad(async () => {
  if (!userStore.isLoggedIn) {
    uni.showToast({ title: '请先登录', icon: 'none' })
    setTimeout(() => uni.navigateBack(), 600)
    return
  }
  await notifStore.fetchSettings()
  pushEnabled.value = notifStore.settings.pushEnabled
  pushTypes.value = { ...notifStore.settings.pushTypes }
  // 订阅关系决定哪些类型开关有意义（城市订阅只收强信号）
  subscribeStore.fetchMySubscribedIds()
})

onMounted(() => {
  statusBarHeight.value = uni.getSystemInfoSync().statusBarHeight || 20
})

/** 开启系统推送前先确保本机拿到通知权限 + 完成 cid 上报 */
async function ensurePushReady(): Promise<boolean> {
  const granted = await notifStore.requestSystemNotifyPermission()
  if (!granted) {
    uni.showToast({ title: '未授予通知权限，将无法收到提醒', icon: 'none', duration: 2500 })
    return false
  }
  await syncPushToken()
  return true
}

async function togglePushEnabled() {
  if (saving.value) return
  const next = !pushEnabled.value
  saving.value = true
  try {
    if (next) {
      // 权限拿不到就不落库，避免出现"显示已开启但收不到"的假状态
      const ready = await ensurePushReady()
      if (!ready) return
    }
    await notifStore.updatePushEnabled(next)
    pushEnabled.value = next
  } catch (e) {
    uni.showToast({ title: '操作失败，请重试', icon: 'none' })
  } finally {
    saving.value = false
  }
}

async function togglePushType(type: NotificationType) {
  if (saving.value) return
  // 安全提醒不可关闭：出问题时用户往往正是靠这条消息才知道。
  if (isAlwaysOn(type)) {
    uni.showToast({ title: '安全提醒不可关闭', icon: 'none', duration: 2000 })
    return
  }
  // 当前订阅结构下用不上的类型：不切换，明确告知原因
  // （让用户以为「开了没用」比直接说明更让人困惑）。
  if (isDimmed(type)) {
    uni.showToast({ title: dimmedReason(type) || '当前订阅方式下不会收到该类型提醒', icon: 'none', duration: 2500 })
    return
  }
  const next = !pushTypes.value[type]
  pushTypes.value[type] = next
  saving.value = true
  try {
    await notifStore.updatePushType(type, next)
  } catch {
    pushTypes.value[type] = !next
    uni.showToast({ title: '操作失败，请重试', icon: 'none' })
  } finally {
    saving.value = false
  }
}

function typeLabel(type: NotificationType) {
  return notificationTypeLabel[type] ?? '通知'
}

function typeColor(type: NotificationType) {
  return notificationTypeColor[type] ?? 'rgba(151,217,216,1)'
}
</script>

<style scoped>
.page { background: #fff; min-height: 100vh; padding-bottom: calc(40rpx + env(safe-area-inset-bottom)); }
.nav {
  display: flex; align-items: center; gap: 20rpx;
  padding: 18rpx 30rpx 20rpx;
  border-bottom: 1rpx solid rgba(236,236,236,1);
}
.nav-title { font-size: 34rpx; font-weight: 600; color: rgba(51,51,51,1); }
.list { padding: 30rpx; display: flex; flex-direction: column; gap: 20rpx; }
.item {
  background: #fff; border-radius: 30rpx;
  border: 1rpx solid rgba(236,236,236,1);
  box-shadow: 0 10rpx 30rpx rgba(0,0,0,0.05);
  padding: 20rpx 30rpx;
  display: flex; align-items: center; justify-content: space-between;
}
.item--sub { padding: 16rpx 24rpx; box-shadow: none; border-radius: 20rpx; }
.item-left { display: flex; flex-direction: column; gap: 8rpx; }
.item-icon-row { display: flex; align-items: center; gap: 12rpx; }
.label-col { display: flex; flex-direction: column; gap: 6rpx; }
.item-note { font-size: 20rpx; color: rgba(153,153,153,1); }
.channel-icon { width: 36rpx; height: 36rpx; }
.type-dot { width: 16rpx; height: 16rpx; border-radius: 50%; }
.item-label { font-size: 26rpx; font-weight: 600; color: rgba(51,51,51,1); }
.item-sub { font-size: 22rpx; color: rgba(153,153,153,1); }
.group { display: flex; flex-direction: column; gap: 12rpx; }
.group-title { font-size: 24rpx; color: rgba(153,153,153,1); padding-left: 8rpx; }
.toggle {
  width: 120rpx; height: 60rpx; border-radius: 20rpx;
  background: rgba(248,248,248,1);
  box-shadow: inset 0 2rpx 8rpx rgba(0,0,0,0.05);
  display: flex; align-items: center;
  justify-content: flex-start; padding: 6rpx;
  transition: all 0.2s; flex-shrink: 0;
}
.toggle--sm { width: 100rpx; height: 52rpx; border-radius: 18rpx; }
.toggle--on { justify-content: flex-end; }
/* 置灰：当前订阅结构下用不上的类型（视觉上不可用） */
.toggle--off { opacity: 0.45; }
.toggle--off .toggle-pill { background: rgba(200,200,200,1); box-shadow: none; }
.toggle-pill {
  width: 54rpx; height: 48rpx; border-radius: 16rpx;
  background: rgba(243,108,108,1);
  box-shadow: 0 4rpx 12rpx rgba(255,222,222,1);
  display: flex; align-items: center; justify-content: center;
}
.toggle--on .toggle-pill {
  background: rgba(128,219,121,1);
  box-shadow: 0 4rpx 12rpx rgba(215,247,212,1);
}
.toggle-text { font-size: 22rpx; font-weight: 600; color: #fff; }
.hint { padding: 0 10rpx; }
.hint-text {
  font-size: 22rpx; color: rgba(153,153,153,1); line-height: 1.6;
}
</style>
