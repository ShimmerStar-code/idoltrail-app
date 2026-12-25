<template>
  <!--
    系统推送提醒统一入口（取代原 XiaomiSubscribeEntry，2026-11-20）。

    策略：启动**不**主动申请任何权限（不弹系统授权框、不弹站内弹窗），
    由这张常驻卡片告诉用户「提醒还缺哪几块」，点击后按需申请：

      1. 系统通知权限 —— ensureSystemPermission 统一处理：
         可申请（鸿蒙 not determined / Android 13+ 未拒绝）→ 拉起系统弹窗；
         已被永久拒绝（鸿蒙 denied / iOS）→ 弹「去设置」引导。
      2. App 内推送总开关（后端 pushEnabled）。
      3. 小米订阅提醒（小米 2026 消息分类新规）：系统通知权限之外，
         小米设备还要求「订阅类消息」单独授权，额度每月只有 2 次，
         用完后引导去系统设置手动开（那条路不消耗额度）。

    三项全满足 ⇒ 卡片在内容页自动隐藏；个人中心常驻（传 hideWhenSatisfied=false），
    满足时显示「管理提醒」进通知管理页。

    ⚠️ 为什么用组件内部的 v-if 而不是宿主页的 v-if：
      组件必须**始终挂载**才能在 onShow 时同步状态 ——
      用户可能刚在系统设置里改了开关，回来时卡片要重新出现/消失。
  -->
  <view
    v-if="!hidden"
    class="push-remind"
    :class="{ 'push-remind--flush': flush, 'push-remind--themed': !!accent }"
    :style="accent ? { background: withAlpha(accent, 0.06), '--remind-accent': accent } : {}"
  >
    <view class="push-remind-left">
      <uni-icons v-if="accent" class="push-remind-icon" type="notification-filled" size="20" :color="accent" />
      <image
        v-else
        class="push-remind-icon"
        src="/static/icons/notice.svg"
        mode="aspectFit"
      />
      <view class="push-remind-text">
        <text class="push-remind-title">{{ t("push.title") }}</text>
        <text
          class="push-remind-desc"
          :class="{ 'push-remind-desc--warn': !satisfied }"
          >{{ descText }}</text
        >
      </view>
    </view>
    <view
      class="push-remind-btn"
      :class="{
        'push-remind-btn--on': satisfied,
        'push-remind-btn--off': actionDisabled,
      }"
      hover-class="push-remind-btn--hover"
      @click="onToggle"
    >
      <text class="push-remind-btn-text">{{ btnText }}</text>
    </view>
  </view>
</template>

<script setup lang="ts">
import { computed, onMounted, onUnmounted, ref } from "vue"
import { useI18n } from "vue-i18n";

const { t } = useI18n();;
import { useNotificationStore } from "@/stores/notification";
import { withAlpha } from "@/constants/artistTheme";
import { useUserStore } from "@/stores/user";
import { ensureSystemPermission, getSystemPermission } from "@/utils/privacy";
import { syncPushToken } from "@/composables/usePush";
import {
  isSubscribed,
  hasNativeSubscribeApi,
  isXiaomiSubscribeConfigured,
  isXiaomiSubscribeSupported,
  requestXiaomiSubscribeWithConfirm,
  openXiaomiReminderSettings,
  syncXiaomiSubscribeState,
  getXiaomiSubscribeQuota,
} from "@/utils/xiaomiSubscribe";

const props = withDefaults(
  defineProps<{
    /**
     * 是否去掉组件自带的左右外边距。
     *
     * ⚠️ 各页的横向留白模型不一样：
     *   首页的 feed 用 `padding: 0 30rpx`，个人中心的菜单用 `padding: 0 24rpx`，
     *   订阅管理页的 scroll-body 本身就是 `width: 95%`（自带居中留白）。
     *   ⇒ 由宿主页决定，组件默认保留外边距（活动详情页沿用原样）。
     */
    flush?: boolean;
    accent?: string;
    /**
     * 全部满足时**整块隐藏**。
     *
     * ⚠️ 为什么：卡片在欠缺时是「提醒用户去开」的转化位，
     *   用户开齐之后它就没有存在意义了（通知栏有通知、铃铛有未读数），
     *   继续占位只会变成噪音。
     *   ⇒ 只在**个人中心**保留常驻（那里是「管理提醒」的合理位置），
     *   首页 / 活动详情页 / 订阅管理页都传 true。
     */
    hideWhenSatisfied?: boolean;
  }>(),
  { flush: false, hideWhenSatisfied: false, accent: "" },
);

const flush = computed(() => props.flush);

const notifStore = useNotificationStore();
const userStore = useUserStore();

/** 系统通知权限（null 按已授权处理：查不到的平台不打扰） */
const osGranted = ref(true);
/** App 内推送总开关（后端真值；拉取失败保持 true，不因为弱网误提醒） */
const backendEnabled = ref(true);
/** 小米订阅提醒是否需要单独授权（仅小米/红米 Android 设备） */
const xiaomiNeeded = ref(false);
const xmSubscribed = ref(false);
const quota = ref(getXiaomiSubscribeQuota());
const busy = ref(false);
/** 内联提示（不弹 toast —— 系统弹窗会把我们的 App 压到后台，toast 显示不出来） */
const inlineMsg = ref("");

/** 三项全齐：系统权限 + App 内开关 +（小米设备）订阅提醒授权 */
const satisfied = computed(
  () =>
    osGranted.value &&
    backendEnabled.value &&
    (!xiaomiNeeded.value || xmSubscribed.value),
);

/** 全部满足且宿主要求隐藏 ⇒ 整块不渲染（组件本身仍挂载，保证能同步状态）。 */
const hidden = computed(() => props.hideWhenSatisfied && satisfied.value);

/** 按钮置灰样式：只剩小米额度用完/包内无 API 这类「点了只能去设置/升级」的情况 */
const actionDisabled = computed(
  () =>
    !satisfied.value &&
    osGranted.value &&
    backendEnabled.value &&
    xiaomiNeeded.value &&
    !xmSubscribed.value &&
    (!hasNativeSubscribeApi() || quota.value.exhausted),
);

async function refreshState() {
  osGranted.value = await getSystemPermission("notification");
  // 未登录时后端开关无意义，按「满足」处理（点击时再走登录引导）
  if (userStore.isLoggedIn) {
    const ok = await notifStore.fetchSettings();
    if (ok) backendEnabled.value = notifStore.settings.pushEnabled;
  } else {
    backendEnabled.value = true;
  }
  xiaomiNeeded.value =
    isXiaomiSubscribeConfigured() && isXiaomiSubscribeSupported();
  xmSubscribed.value = xiaomiNeeded.value ? isSubscribed() : false;
  quota.value = getXiaomiSubscribeQuota();
  void syncXiaomiSubscribeState();
}

onMounted(() => {
  void refreshState();
});
// 卸载时清掉内联提示的自动清除定时器，避免离页后仍回调进已销毁的实例
onUnmounted(() => {
  if (inlineTimer) {
    clearTimeout(inlineTimer);
    inlineTimer = null;
  }
});
defineExpose({ refreshState });

const descText = computed(() => {
  if (inlineMsg.value) return inlineMsg.value;
  if (satisfied.value) return t("push.satisfiedHint");
  const missing: string[] = [];
  if (!osGranted.value) missing.push(t("push.permOs"));
  if (!backendEnabled.value) missing.push(t("push.permApp"));
  if (xiaomiNeeded.value && !xmSubscribed.value) {
    if (!hasNativeSubscribeApi()) {
      missing.push(t("push.xiaomiUnsupported"));
    } else if (quota.value.exhausted) {
      missing.push(t("push.xiaomiExhausted", { limit: quota.value.limit }));
    } else {
      missing.push(t("push.xiaomi"));
    }
  }
  return t("push.missingSuffix", { list: missing.join(t("push.listSep")) });
});

const btnText = computed(() => {
  if (satisfied.value) return t("push.manage");
  if (actionDisabled.value) {
    return quota.value.exhausted ? t("push.goSettings") : t("push.unavailable");
  }
  return t("push.enable");
});

/** 内联提示的自动清除定时器（组件卸载时必须清掉） */
let inlineTimer: ReturnType<typeof setTimeout> | null = null;

function showInline(msg: string) {
  inlineMsg.value = msg;
  if (inlineTimer) {
    clearTimeout(inlineTimer);
    inlineTimer = null;
  }
  inlineTimer = setTimeout(() => {
    inlineTimer = null;
    inlineMsg.value = "";
  }, 5000);
}

async function onToggle() {
  if (busy.value) return;

  // 全部满足 ⇒ 进通知管理页（个人中心的常驻入口语义）
  if (satisfied.value) {
    uni.navigateTo({ url: "/pages/profile/notifications" });
    return;
  }

  // App 内推送开关需要登录才能落库：先登录，成功后自动重走本流程
  if (!backendEnabled.value && !userStore.isLoggedIn) {
    userStore.requireLogin({
      dismissible: true,
      reason: "push_remind",
      onSuccess: () => void onToggle(),
    });
    return;
  }

  busy.value = true;
  try {
    // 1) 系统通知权限：可申请则拉起系统弹窗；已被永久拒绝时
    //    ensureSystemPermission 自己会弹「去设置」引导。
    if (!osGranted.value) {
      const granted = await ensureSystemPermission(
        "notification",
        t("push.notifyEnableHint"),
      );
      osGranted.value = await getSystemPermission("notification");
      if (!granted) {
        showInline(t("push.notifyOffInline"));
        return;
      }
      // 系统权限刚在这一步拿到 ⇒ 本次点击到此为止：
      // 不在同一次点击里连环弹「小米订阅授权」系统框 —— 两个系统弹窗
      // 连出，用户很容易在第二个框习惯性点拒绝，白白烧掉每月仅 2 次的
      // 授权额度。卡片保持「小米订阅提醒未开启」，用户再点一次继续。
      if (xiaomiNeeded.value && !xmSubscribed.value) {
        showInline(t("push.notifyOnAgainInline"));
        return;
      }
    }

    // 2) App 内推送总开关 + 补一次 cid 上报，打通推送通道
    if (!backendEnabled.value) {
      try {
        await notifStore.updatePushEnabled(true);
        backendEnabled.value = true;
      } catch {
        showInline(t("push.updateFailed"));
        return;
      }
      await syncPushToken();
    }

    // 3) 小米订阅提醒：额度内走系统授权弹窗；额度用完/包内无 API 走系统设置
    if (xiaomiNeeded.value && !xmSubscribed.value) {
      if (!hasNativeSubscribeApi()) {
        showInline(t("push.xiaomiVersionInline"));
        return;
      }
      if (quota.value.exhausted) {
        const where = await openXiaomiReminderSettings();
        showInline(
          where === "channel"
            ? t("push.quotaExhaustedChannel")
            : t("push.quotaExhaustedNotify"),
        );
        return;
      }
      await new Promise<void>((resolve) => {
        requestXiaomiSubscribeWithConfirm((outcome) => {
          // ⚠️ 这里**不要**再上报埋点：
          //   · SUBSCRIBE_CLICK 表示「用户订阅了某个偶像/活动/城市」，
          //     而这里只是打开了小米订阅提醒通道，语义完全不同；
          //   · 小米订阅结果由 xiaomiSubscribe.ts 用专用的 XIAOMI_SUBSCRIBE_RESULT 上报，
          //     这里再报一次会重复计数。
          showInline(outcome.message);
          resolve();
        });
      });
      xmSubscribed.value = isSubscribed();
      quota.value = getXiaomiSubscribeQuota();
    }
  } finally {
    busy.value = false;
  }
}
</script>

<style scoped>
.push-remind {
  display: flex;
  align-items: center;
  justify-content: space-between;
  margin: 12rpx 30rpx 24rpx;
  padding: 24rpx 26rpx;
  background: rgba(128, 219, 121, 0.08);
  border-radius: 20rpx;
}
/* 宿主页自己有留白时（个人中心 / 订阅管理页）传 flush 去掉左右外边距 */
.push-remind--flush {
  margin-left: 0;
  margin-right: 0;
}
.push-remind-left {
  display: flex;
  align-items: center;
  flex: 1;
  min-width: 0;
}
.push-remind-icon {
  width: 40rpx;
  height: 40rpx;
  margin-right: 18rpx;
  flex-shrink: 0;
}
.push-remind-text {
  display: flex;
  flex-direction: column;
  min-width: 0;
}
.push-remind-title {
  font-size: 27rpx;
  color: #333;
  font-weight: 600;
}
.push-remind-desc {
  font-size: 22rpx;
  color: #888;
  margin-top: 4rpx;
}
/* 欠缺态：文案要能被一眼看到 */
.push-remind-desc--warn {
  color: #a5661a;
}
.push-remind-btn {
  flex-shrink: 0;
  margin-left: 20rpx;
  padding: 12rpx 30rpx;
  border-radius: 30rpx;
  background: linear-gradient(
    135deg,
    rgba(128, 219, 121, 1) 0%,
    rgba(80, 200, 120, 1) 100%
  );
}
.push-remind-btn--on {
  background: rgba(128, 219, 121, 0.18);
}
.push-remind--themed .push-remind-desc {
  color: #635f66;
  font-size: 24rpx;
  line-height: 1.5;
}
.push-remind--themed .push-remind-btn {
  display: flex;
  align-items: center;
  justify-content: center;
  min-height: 80rpx;
  min-width: 136rpx;
  padding: 0 26rpx;
  border-radius: 999rpx;
  box-sizing: border-box;
}
.push-remind--themed .push-remind-btn:not(.push-remind-btn--off):not(.push-remind-btn--on) {
  background: var(--remind-accent);
}
.push-remind--themed .push-remind-btn-text {
  font-size: 27rpx;
}
/* 不可用（额度用完 / 包内无 API）：置灰但仍可点（点了会引导去设置或升级） */
.push-remind-btn--off {
  background: rgba(160, 160, 160, 0.22);
}
.push-remind-btn--hover {
  opacity: 0.8;
}
.push-remind-btn-text {
  font-size: 24rpx;
  color: #fff;
  font-weight: 600;
}
.push-remind-btn--on .push-remind-btn-text {
  color: #4a9c3f;
}
.push-remind-btn--off .push-remind-btn-text {
  color: #666;
}
</style>
