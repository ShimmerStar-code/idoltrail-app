<template>
  <uni-popup
    ref="popupRef"
    type="center"
    :mask-click="false"
    background-color="transparent"
    class="privacy-popup-high-zindex"
  >
    <view class="privacy-popup">
      <text class="title">{{ isUpdated ? '隐私政策已更新' : '用户隐私保护提示' }}</text>
      <!-- 政策版本升级后的重新征求同意：与首次同意区分开，
           让用户知道为什么又弹一次（否则体验上像"无故重复弹窗"） -->
      <text v-if="isUpdated" class="updated">
        我们更新了《隐私政策》（当前版本 {{ currentVersion }}），请重新阅读并同意。
      </text>
      <text class="desc">
        idoltrail 将在您授权后使用手机号与位置信息，用于登录账号、推荐附近的演出活动。您同意并订阅后，我们会按您的设置发送提醒。在 Android 设备上，应用退出后仍可能通过自启动或关联启动送达通知、恢复开票提醒；您主动点击分享、下载更新、加入日历等入口时，本应用也可能调起其它 App。您可在「Me - 通用设置 - 推送设置」关闭提醒。请阅读
        <text class="link" @click="openContract">《隐私政策》</text>。
      </text>

      <!-- App 端没有微信的 open-type 合规手势，用普通 button + @click -->
      <template v-if="!terminated">
        <button class="agree-btn" @click="onAgree">同意</button>

        <!-- 不同意 = 退出应用。
             国内应用商店对"未同意隐私政策不得继续使用"的强制要求：
             不同意就不能留在 App 里，所以这里不是关闭弹窗，而是直接退出进程。 -->
        <view class="disagree-btn" @click="onDisagree">不同意并退出</view>
      </template>

      <!-- 终态：当前平台无法退出进程（鸿蒙无 plus 运行时）时的降级展示。
           必须保留一个遮住全屏的弹窗把用户挡住 —— 否则用户点完「不同意」
           还能继续操作 App，等于「未同意却仍在使用」，违反商店审核要求。 -->
      <view v-else class="terminated-tip">
        未同意《隐私政策》，App 无法继续使用。\n请从最近任务中划掉本应用，重新打开后再选择同意。
      </view>

      <!-- 拒绝后的原因内联展示：不能用 uni.showToast ——
           本弹窗 .uni-popup 的 z-index 是 9999（App.vue 强制），toast 会被完全遮住 -->
      <text v-if="notice" class="notice">{{ notice }}</text>
    </view>
  </uni-popup>
</template>

<script setup lang="ts">
import { ref, watch, computed } from 'vue'
import { storeToRefs } from 'pinia'
import { useUserStore } from '@/stores/user'
import { savePrivacyConsent, clearPrivacyConsent, syncNativePrivacyAgree, syncNativePrivacyDisagree, isHarmonyRuntime } from '@/utils/privacy'
import { getEffectiveAgreementVersion, getEffectiveVersion } from '@/utils/agreementContent'
import { authApi } from '@/api/auth'
import { track } from '@/utils/analytics'
import { ANALYTICS_EVENTS } from '@/constants/analytics'

const userStore = useUserStore()
const { showPrivacyPopup, missingAgreements, globalOverlaySuspended, privacyPopupReason } = storeToRefs(userStore)

/** 政策版本升级后重新征求同意（与首次同意区分文案） */
const isUpdated = computed(() => privacyPopupReason.value === 'policy_updated')
/** 当前生效的隐私政策版本号 */
const currentVersion = computed(() => getEffectiveVersion('privacy_policy'))
const popupRef = ref<any>(null)
/** 拒绝同意后的内联提示文案 */
const notice = ref('')
/** 已拒绝且当前平台无法退出进程 ⇒ 弹窗转为不可操作的终态 */
const terminated = ref(false)

/** 与 LoginModal / DisclaimerPopup 同策略：uni-popup 的 ref 可能晚于本组件 setup 才 ready */
function tryOpenPopup(retries = 5) {
  if (popupRef.value?.open) {
    popupRef.value.open('center')
    return
  }
  if (retries <= 0) {
    console.warn('[PrivacyPopup] popupRef 重试后仍为 null, uni-popup 没注册成功')
    return
  }
  setTimeout(() => tryOpenPopup(retries - 1), 50)
}

// immediate: true —— 隐私弹窗可能在本组件 mount 之前就被打开（App.vue onLaunch）
watch(showPrivacyPopup, (s) => {
  if (s) {
    // 协议详情页期间抑制：PageLayout 在每个页面都挂了本组件，跳协议页会多挂一个实例，
    // 不抑制的话同一次进入会连弹两遍（用户反馈"弹窗跳两次"）。
    if (globalOverlaySuspended.value) return
    notice.value = ''
    terminated.value = false
    tryOpenPopup()
  } else {
    popupRef.value?.close?.()
  }
}, { immediate: true })

function openContract() {
  // 跳协议页前先关掉自己并置抑制标记：
  //   · closePrivacyPopup → 当前页的弹窗立刻收起，不会和新页面的弹窗叠在一起
  //   · suspendGlobalOverlay → 协议页新挂的 PrivacyPopup 不会立刻再弹一次
  userStore.suspendGlobalOverlay()
  userStore.closePrivacyPopup()
  uni.navigateTo({ url: '/pages/agreement/detail?type=privacy_policy' })
}

async function onAgree() {
  notice.value = ''
  // 回写原生运行时：让 DCloud 原生层也知道"用户已同意"。
  // 否则原生层一直认为未同意，下次冷启动可能又弹一次原生模板弹窗（弹两次）。
  syncNativePrivacyAgree()
  // 记录本地同意状态（App 端所有系统权限调用的前置条件）
  savePrivacyConsent()
  // 通知 App.vue：可以开始推送初始化 / 会话恢复 / 免责声明了
  userStore.markPrivacyConsented()
  // 顺手把缺失的服务端协议补签
  if (missingAgreements.value?.length) {
    for (const t of missingAgreements.value) {
      try { await authApi.acceptAgreement(t, getEffectiveAgreementVersion(t), 'privacy_popup') } catch (e) { console.warn('[PrivacyPopup] sign failed', t, e) }
    }
    userStore.setAgreementOK()
  }
  userStore.closePrivacyPopup()
  // 埋点：用户**本次**点同意（这是唯一能统计「同意率」的地方）。
  // 记在 savePrivacyConsent() 之后 —— SDK 内部以「已同意」为门控，
  // 此刻才有资格真正上报（同意前的事件只在内存里暂存）。
  track(ANALYTICS_EVENTS.PRIVACY_CONSENT, { version: currentVersion.value })
}

/**
 * 不同意隐私政策 → 退出应用。
 *
 * 不是"关掉弹窗继续用"：未取得隐私政策同意前继续使用 App 违反应用商店审核要求，
 * 用户预期也是"不给用就退出"。这里用系统确认框兜一手，防止误触直接杀进程。
 */
function onDisagree() {
  clearPrivacyConsent()
  // 回写原生运行时：配合 disagreeMode.loadNativePlugins=false，
  // 原生层不再加载任何原生插件，三方 SDK 也就不会初始化。
  syncNativePrivacyDisagree()
  notice.value = '未同意隐私政策，App 将退出'
  uni.showModal({
    title: '退出 idoltrail',
    content: '未同意《隐私政策》，将退出应用。',
    confirmText: '退出',
    cancelText: '再看看',
    success: (res) => {
      if (res.confirm) quitApp()
    },
    fail: () => {
      // 确认框拉不起来时（极端情况）直接退出，避免用户被卡在弹窗里
      quitApp()
    },
  })
}

/**
 * 退出 App 进程。
 *
 * ⚠️ 平台差异（这条坑踩过三次）：
 *   `plus.runtime` 只存在于 Android / iOS，**鸿蒙没有 plus 运行时**。
 *   而 `#ifdef APP-PLUS` 在鸿蒙编译时不成立 ⇒ 早期版本里鸿蒙会走到
 *   `#ifndef APP-PLUS` 分支，弹一句「请在 App 端使用」——弹窗关不掉、
 *   App 也退不出，用户被永久卡住（App 变砖）。
 *   现在按平台分流：鸿蒙走「终态遮罩 + 引导手动关闭」。
 */
function quitApp() {
  // #ifdef APP
  if (isHarmonyRuntime()) {
    // 鸿蒙无法退出进程：把弹窗转成终态，挡住用户继续使用，
    // 并明确引导用户从最近任务划掉本应用。
    terminated.value = true
    notice.value = ''
    return
  }
  // #ifdef APP-PLUS
  try {
    plus.runtime.quit()
  } catch (e) {
    console.warn('[PrivacyPopup] quit failed', e)
  }
  // #endif
  // #endif
  // #ifndef APP
  // H5 预览没有"退出应用"的概念，提示后留在页面
  uni.showToast({ title: '请在 App 端使用', icon: 'none' })
  // #endif
}
</script>

<style scoped>
.privacy-popup {
  position: relative;
  background: #fff;
  border-radius: 30rpx;
  width: 620rpx;
  padding: 60rpx 50rpx 50rpx;
  display: flex;
  flex-direction: column;
  align-items: center;
  box-shadow: 0 20rpx 60rpx rgba(0, 0, 0, 0.15);
}

.title {
  font-size: 34rpx;
  font-weight: 600;
  color: #333;
  margin-bottom: 24rpx;
}

.desc {
  font-size: 26rpx;
  color: #666;
  text-align: center;
  line-height: 1.7;
  margin-bottom: 40rpx;
}

.link { color: #fea500; }

.agree-btn {
  width: 100%;
  height: 88rpx;
  line-height: 88rpx;
  border-radius: 44rpx;
  background: linear-gradient(135deg, rgba(254, 165, 0, 1) 0%, rgba(255, 210, 0, 1) 100%);
  color: #fff;
  font-size: 30rpx;
  font-weight: 600;
  border: none;
  margin-bottom: 16rpx;
}
.agree-btn::after { border: none; }

.disagree-btn {
  font-size: 26rpx;
  color: #999;
  padding: 16rpx 30rpx;
}

.notice {
  font-size: 24rpx;
  color: #e64340;
  line-height: 1.6;
  text-align: center;
  margin-top: 12rpx;
}

/* 终态提示：拒绝同意且当前平台无法退出进程 */
.terminated-tip {
  width: 100%;
  font-size: 26rpx;
  color: #666;
  line-height: 1.8;
  text-align: center;
  white-space: pre-line;
  padding: 20rpx 0;
}

/* 政策版本升级后的提示条 */
.updated {
  width: 100%;
  font-size: 24rpx;
  color: #8a6d3b;
  background: #fff7e6;
  border: 1rpx solid #ffe0b2;
  border-radius: 12rpx;
  padding: 16rpx 20rpx;
  line-height: 1.6;
  text-align: left;
  margin-bottom: 24rpx;
}
</style>
