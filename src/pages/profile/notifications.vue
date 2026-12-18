<template>
  <PageLayout>
  <view class="page">
    <view class="nav" :style="{ paddingTop: statusBarHeight + 'px' }">
      <uni-icons type="left" size="large" color="#333" @click="goBack" />
      <text class="nav-title">通知管理</text>
    </view>

    <view class="list">
      <!--
        系统通知权限（OS 层）：比下面的 App 内开关**更上游** ——
        系统层没授权时，App 内开关开得再多，通知也到不了通知栏。
        系统权限只能由用户在系统设置里管理（被拒后 App 无法代开），
        所以这里常驻「去设置」入口并实时显示状态（onShow 时刷新，
        用户从设置页返回立即反映）。
      -->
      <view class="item">
        <view class="item-left">
          <view class="item-icon-row">
            <image class="channel-icon" src="/static/icons/notice.svg" mode="aspectFit" />
            <text class="item-label">系统通知权限</text>
          </view>
          <text class="item-sub" :class="{ 'item-sub--warn': !osGranted }">
            {{ osGranted ? '已允许，系统通知可正常送达' : '未允许，系统通知会被手机拦截，点右侧去开启' }}
          </text>
        </view>
        <view class="settings-btn" @click="goSystemSettings">
          <text class="settings-btn-text">去设置</text>
        </view>
      </view>

      <!--
        小米订阅提醒渠道（仅小米/红米/POCO 设备显示）：
        MIUI 2026 消息分类新规要求「订阅类消息」在系统通知权限之外单独授权，
        授权机会每月只有 2 次，用完后只能去系统设置手动开渠道开关（不耗额度）。
        用户在系统设置里改了开关，onShow 时刷新立即反映。
      -->
      <view v-if="xiaomiVisible" class="item">
        <view class="item-left">
          <view class="item-icon-row">
            <image class="channel-icon" src="/static/icons/notice.svg" mode="aspectFit" />
            <text class="item-label">订阅提醒（小米）</text>
          </view>
          <text class="item-sub" :class="{ 'item-sub--warn': !xmSubscribed }">
            {{ xiaomiSubText }}
          </text>
        </view>
        <view class="settings-btn" @click="onXiaomiRowTap">
          <text class="settings-btn-text">{{ xiaomiBtnText }}</text>
        </view>
      </view>

      <!-- 设置拉取失败：不渲染开关（默认值不是用户真实设置），给重试入口 -->
      <view v-if="!settingsReady" class="item">
        <view class="item-left">
          <text class="item-label">通知开关加载失败</text>
          <text class="item-sub item-sub--warn">未能获取你的通知设置，请检查网络后重试</text>
        </view>
        <view class="settings-btn" @click="retryLoadSettings">
          <text class="settings-btn-text">重试</text>
        </view>
      </view>

      <template v-if="settingsReady">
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

      <!-- #ifdef APP -->
      <view v-if="pushEnabled && pushTypes.ticket_sale_reminder" class="item">
        <view class="item-left">
          <text class="item-label">开票前 5 分钟 · 本机提醒</text>
          <text class="item-sub">每轮开票前 1 天、1 小时推送。打开 App 会同步最新开票安排，关闭开票提醒会撤销本机闹钟。</text>
          <text v-if="alarmStatus === 'permission'" class="item-sub item-sub--warn">请允许「闹钟和提醒」，否则本机提醒可能延迟。</text>
          <text v-else-if="alarmStatus === 'notification'" class="item-sub">本机使用有声通知提醒，受系统通知及静音设置影响。</text>
          <text v-else-if="alarmStatus === 'partial'" class="item-sub item-sub--warn">受系统数量限制，已优先安排最近的开票提醒。</text>
          <text v-else-if="alarmStatus === 'error'" class="item-sub item-sub--warn">本机提醒未同步完成，请检查网络和系统通知权限。</text>
        </view>
        <view v-if="alarmStatus === 'permission'" class="settings-btn" @click="openAlarmSettings">
          <text class="settings-btn-text">去授权</text>
        </view>
        <view v-else class="settings-btn" @click="syncTicketAlarms()">
          <text class="settings-btn-text">同步</text>
        </view>
      </view>
      <!-- #endif -->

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
      </template>
    </view>
  </view>
  </PageLayout>
</template>


<script setup lang="ts">
import { ref, onMounted, computed } from 'vue'
import { onLoad, onShow } from '@dcloudio/uni-app'
import { useUserStore } from '@/stores/user'
import { useNotificationStore } from '@/stores/notification'
import { useSubscribeStore } from '@/stores/subscribe'
import { notificationTypeColor, notificationTypeLabel } from '@/api/notification'
import { alarmStatus, openAlarmSettings, syncTicketAlarms } from '@/utils/ticketAlarms'
import { syncPushToken } from '@/composables/usePush'
import { getSystemPermission, openAppAuthorizeSetting } from '@/utils/privacy'
import { goBackOrTab } from '@/utils/pages'
import {
  isSubscribed,
  hasNativeSubscribeApi,
  isXiaomiSubscribeConfigured,
  isXiaomiSubscribeSupported,
  requestXiaomiSubscribeWithConfirm,
  openXiaomiReminderSettings,
  syncXiaomiSubscribeState,
  getXiaomiSubscribeQuota,
  type XiaomiSubscribeQuota,
} from '@/utils/xiaomiSubscribe'
import type { NotificationType } from '@/types/notification'
import PageLayout from '@/components/PageLayout/index.vue'
import { useDelayedRedirect } from '@/composables/useDelayedRedirect'

/** 延迟跳转：组件卸载时自动取消，避免用户自己返回后又被弹回 */
const { schedule: scheduleRedirect } = useDelayedRedirect()

// 模板返回按钮：不能在模板里写 uni.navigateBack()，Vue 会把它解析成组件实例属性
function goBack() { goBackOrTab('/pages/profile/index'); }

const TYPE_LIST: Array<{ value: NotificationType }> = [
  { value: 'new_event' },
  { value: 'time_change' },
  { value: 'ticket_sale_reminder' },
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
  ticket_sale_reminder: '仅城市订阅不会提醒',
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
  ticket_sale_reminder: true,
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
  // 历史类型（0120 旧开票提醒方案）：仅占位满足 Record 全量，
  // 不在下方 TYPE_LIST 里展示，也不会随开关提交上行。
  ticket_reminder: true,
})
/** 防并发：上一次切换还未落库时忽略后续点击 */
const saving = ref(false)

/** OS 层通知权限状态（查不到的平台按已授权处理，不误报） */
const osGranted = ref(true)

async function refreshOsPermission() {
  osGranted.value = await getSystemPermission('notification')
}

/** 跳本应用的系统权限设置页（鸿蒙/安卓/iOS 三端统一入口，安卓带 Intent 兜底） */
function goSystemSettings() {
  openAppAuthorizeSetting()
}

/** 小米订阅提醒渠道：仅小米系设备显示该状态行 */
const xiaomiVisible = ref(false)
const xmSubscribed = ref(false)
const xmQuota = ref<XiaomiSubscribeQuota>({ used: 0, limit: 2, remaining: 2, exhausted: false })

function refreshXiaomiState() {
  xiaomiVisible.value = isXiaomiSubscribeConfigured() && isXiaomiSubscribeSupported()
  xmSubscribed.value = xiaomiVisible.value ? isSubscribed() : false
  xmQuota.value = getXiaomiSubscribeQuota()
  void syncXiaomiSubscribeState()
}

const xiaomiSubText = computed(() => {
  if (xmSubscribed.value) return '已开启，活动变更将通过订阅通道提醒您'
  if (!hasNativeSubscribeApi()) return '未开启，当前版本暂不支持申请，可点右侧到系统设置手动开启'
  if (xmQuota.value.exhausted) return `未开启，本月 ${xmQuota.value.limit} 次申请机会已用完，可点右侧到系统设置手动开启`
  return `未开启，小米手机需单独授权订阅提醒（本月还可申请 ${xmQuota.value.remaining} 次）`
})

const xiaomiBtnText = computed(() => {
  if (xmSubscribed.value) return '去设置'
  if (!hasNativeSubscribeApi() || xmQuota.value.exhausted) return '去设置'
  return '开启'
})

async function onXiaomiRowTap() {
  // 已开启 / 额度用完 / 包内无 API ⇒ 跳系统设置（开/关渠道都由用户手动操作）
  if (xmSubscribed.value || !hasNativeSubscribeApi() || xmQuota.value.exhausted) {
    await openXiaomiReminderSettings()
    return
  }
  requestXiaomiSubscribeWithConfirm((outcome) => {
    uni.showToast({ title: outcome.message, icon: 'none', duration: 2500 })
    refreshXiaomiState()
  })
}

/** 是否有「精确订阅」（活动 / 偶像 / 场馆）—— 有的话各类型开关全部有意义 */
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
    parts.push('你目前只订阅了城市，城市订阅只推送强信号：新活动上线、场次新增/取消、活动取消/下架/移除，以及演出迁出该城市；订阅具体活动、偶像或场馆后，时间、场地、阵容等细分类变更才会提醒你。')
  } else if (!hasPreciseSubscription.value) {
    parts.push('你还没有任何订阅；订阅具体活动、偶像、场馆或城市后，相关变更会按上面的类型提醒你。')
  }
  parts.push('iOS 需在「设置 - 通知」中允许 idoltrail 发送通知；Android 13 需在首次弹窗时允许通知权限；HarmonyOS 需在系统弹窗里选择「允许」，若已拒绝过可在「设置 - 应用和元服务 - idoltrail - 通知」里重新打开。')
  if (xiaomiVisible.value) {
    parts.push('小米/红米手机还需单独授权「订阅提醒」类别（每月仅 2 次申请机会，拒绝也会消耗）；机会用完后可在系统设置的通知渠道里手动打开，不消耗机会。')
  }
  return parts.join('\n')
})

onLoad(async () => {
  if (!userStore.isLoggedIn) {
    uni.showToast({ title: '请先登录', icon: 'none' })
    scheduleRedirect('/pages/profile/index', 600)
    return
  }
  // ⚠️ 必须看返回值：fetchSettings 失败时 store 保持默认（全开），
  // 那不是用户的真实设置 —— 拿默认值渲染开关，用户改任何一项都是在
  // 基于假状态写库（store 注释明确禁止这种用法）。失败则提示并停留，
  // 开关不渲染（settingsReady=false），用户可点重试。
  const ok = await notifStore.fetchSettings()
  if (!ok) {
    settingsReady.value = false
    return
  }
  settingsReady.value = true
  pushEnabled.value = notifStore.settings.pushEnabled
  pushTypes.value = { ...notifStore.settings.pushTypes }
  // 订阅关系决定哪些类型开关有意义（城市订阅只收强信号）
  subscribeStore.fetchMySubscribedIds()
})

/** 设置是否已成功从服务端拉到（失败时不渲染开关，避免基于默认值误写） */
const settingsReady = ref(false)

/** 拉取失败后重试 */
async function retryLoadSettings() {
  const ok = await notifStore.fetchSettings()
  if (!ok) {
    uni.showToast({ title: '加载失败，请检查网络后重试', icon: 'none' })
    return
  }
  settingsReady.value = true
  pushEnabled.value = notifStore.settings.pushEnabled
  pushTypes.value = { ...notifStore.settings.pushTypes }
  subscribeStore.fetchMySubscribedIds()
}

onMounted(() => {
  statusBarHeight.value = uni.getSystemInfoSync().statusBarHeight || 20
})

// 用户可能刚在系统设置里改了通知开关 ⇒ 回到本页立刻反映最新状态
onShow(() => {
  refreshOsPermission()
  refreshXiaomiState()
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
/* 系统权限未开：警示色（与 PushRemindEntry 的欠缺态同色） */
.item-sub--warn { color: rgba(165,102,26,1); }
.settings-btn {
  flex-shrink: 0;
  padding: 12rpx 30rpx;
  border-radius: 30rpx;
  background: linear-gradient(135deg, rgba(128,219,121,1) 0%, rgba(80,200,120,1) 100%);
}
.settings-btn-text { font-size: 24rpx; color: #fff; font-weight: 600; }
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
