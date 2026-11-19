<template>
  <!--
    系统推送提醒入口（小米 2026 消息分类新规）。

    为什么需要独立的组件而不是塞进订阅按钮：
      小米要求「订阅 / 取消订阅在**同一页面**、订阅**默认关闭**、
      未订阅时不得下发订阅类消息」。
      本组件常驻展示当前提醒状态与操作入口，
      与站内的「收藏活动」是两件独立的事（一个是业务订阅，一个是系统通道授权）。

    ⚠️ 放在哪些页面：
      活动详情（用户正在看的那场）、首页、个人中心、订阅管理页 ——
      「订阅了才会收到提醒」这件事必须**在用户做订阅决策的地方**可见，
      而不是藏在某个设置页里。
  -->
  <view v-if="visible && !hidden" class="xm-sub" :class="{ 'xm-sub--flush': flush }">
    <view class="xm-sub-left">
      <image
        class="xm-sub-icon"
        src="/static/icons/notice.svg"
        mode="aspectFit"
      />
      <view class="xm-sub-text">
        <text class="xm-sub-title">系统推送提醒</text>
        <text class="xm-sub-desc" :class="{ 'xm-sub-desc--warn': warn }">{{
          descText
        }}</text>
      </view>
    </view>
    <view
      class="xm-sub-btn"
      :class="{
        'xm-sub-btn--on': subscribed,
        'xm-sub-btn--off': !canRequest,
      }"
      hover-class="xm-sub-btn--hover"
      @click="onToggle"
    >
      <text class="xm-sub-btn-text">{{ btnText }}</text>
    </view>
  </view>
</template>

<script setup lang="ts">
import { computed, onMounted, ref } from "vue";
import {
  isSubscribed,
  hasNativeSubscribeApi,
  isXiaomiSubscribeConfigured,
  isXiaomiSubscribeSupported,
  requestXiaomiSubscribe,
  openXiaomiReminderSettings,
  syncXiaomiSubscribeState,
  getXiaomiSubscribeQuota,
} from "@/utils/xiaomiSubscribe";
import { track } from "@/utils/analytics";
import { ANALYTICS_EVENTS } from "@/constants/analytics";

const props = withDefaults(
  defineProps<{
    /**
     * 是否去掉组件自带的左右外边距。
     *
     * ⚠️ 三页的横向留白模型不一样：
     *   首页的 feed 用 `padding: 0 30rpx`，个人中心的菜单用 `padding: 0 24rpx`，
     *   订阅管理页的 scroll-body 本身就是 `width: 95%`（自带居中留白）。
     *   ⇒ 由宿主页决定，组件默认保留外边距（活动详情页沿用原样）。
     */
    flush?: boolean;
    /**
     * 已订阅时**整块隐藏**。
     *
     * ⚠️ 为什么：入口在未订阅时是「提醒用户去开」的转化位，
     *   用户开了之后它就没有存在意义了（通知栏有通知、铃铛有未读数），
     *   继续占位只会变成噪音。
     *   ⇒ 只在**个人中心**保留（那里是「管理提醒」的合理位置），
     *   首页 / 活动详情页 / 订阅管理页都传 true。
     *
     * ⚠️ 为什么用组件内部的 v-if 而不是宿主页的 v-if：
     *   组件必须**始终挂载**才能在 onShow 时同步状态 ——
     *   用户可能刚在系统设置里把订阅开关关掉，回来时入口要重新出现。
     */
    hideWhenSubscribed?: boolean;
  }>(),
  { flush: false, hideWhenSubscribed: false },
);

const flush = computed(() => props.flush);

/** 已订阅且宿主要求隐藏 ⇒ 整块不渲染（组件本身仍挂载，保证能同步状态）。 */
const hidden = computed(() => props.hideWhenSubscribed && subscribed.value);

const subscribed = ref(isSubscribed());
const busy = ref(false);
/** 内联提示（不弹 toast —— 系统弹窗会把我们的 App 压到后台，toast 显示不出来） */
const inlineMsg = ref("");
/** 本月额度 */
const quota = ref(getXiaomiSubscribeQuota());

function refreshState() {
  subscribed.value = isSubscribed();
  quota.value = getXiaomiSubscribeQuota();
  void syncXiaomiSubscribeState();
}

onMounted(refreshState);
defineExpose({ refreshState });

/**
 * 是否展示本入口。
 *
 * ⚠️ 只按「平台支持」判（Android），**不再**要求包内 SDK 版本够：
 *   这个入口承担着「告诉用户提醒怎么开、额度还剩几次」的职责 ——
 *   在标准基座（xmp 3.3.3，没有 requestSubscribeChannel）上如果整块不渲染，
 *   用户就完全不知道还有「每月 2 次申请机会」这回事。
 *   ⇒ SDK 版本不够时按钮置灰并提示「请更新 App」，而不是藏起来。
 */
const visible = computed(
  () => isXiaomiSubscribeConfigured() && isXiaomiSubscribeSupported(),
);

/** 包内有没有可用的订阅 API（标准基座没有 → 只能引导升级）。 */
const apiReady = computed(() => hasNativeSubscribeApi());

/**
 * 能不能再弹授权窗。
 *
 * ⚠️ 小米的额度每月只有 2 次，用完就没了（不提供恢复接口）⇒ 必须提前拦，
 *   把用户引到系统设置去手动开开关（那条路不消耗额度）。
 */
const canRequest = computed(
  () => apiReady.value && !subscribed.value && !quota.value.exhausted,
);

/** 额度用完 / 包内没有 API 时给黄色警示文案。 */
const warn = computed(
  () => !subscribed.value && (!quota.value.exhausted || !apiReady.value),
);

const descText = computed(() => {
  if (inlineMsg.value) return inlineMsg.value;
  if (subscribed.value) {
    return "活动变更、临近开始时将提醒你";
  }
  if (!apiReady.value) {
    return "本 App 的主要提醒方式。当前版本暂不支持开启，请更新到最新版本";
  }
  if (quota.value.exhausted) {
    return `本 App 的主要提醒方式。本月 ${quota.value.limit} 次申请机会已用完，可到系统设置手动开启`;
  }
  return `本 App 的主要提醒方式。开启后活动变更会通知你，每月只能申请 ${quota.value.limit} 次`;
});

const btnText = computed(() => {
  if (subscribed.value) return "管理提醒";
  if (!apiReady.value) return "不可用";
  if (quota.value.exhausted) return "去设置";
  return "开启";
});

function showInline(msg: string) {
  inlineMsg.value = msg;
  setTimeout(() => {
    inlineMsg.value = "";
  }, 5000);
}

function onToggle() {
  if (busy.value) return;

  // 已订阅 ⇒ 去系统设置里管理（小米不提供取消 API）。
  if (subscribed.value) {
    void openXiaomiReminderSettings().then((where) => {
      showInline(
        where === "channel"
          ? "请在系统设置里管理「订阅提醒」开关，返回后自动同步"
          : "请在系统设置里开启通知权限，返回后自动同步",
      );
    });
    return;
  }

  // 包内没有订阅 API（标准基座）⇒ 只能引导升级。
  if (!apiReady.value) {
    showInline("当前版本暂不支持开启，请更新到最新版本");
    return;
  }

  // 本月额度用完 ⇒ 引导到系统设置手动打开（不消耗额度）。
  if (quota.value.exhausted) {
    void openXiaomiReminderSettings().then((where) => {
      showInline(
        where === "channel"
          ? "本月申请机会已用完，请在系统设置里手动打开「订阅提醒」开关"
          : "本月申请机会已用完，请在系统设置里开启通知权限",
      );
    });
    return;
  }

  busy.value = true;
  requestXiaomiSubscribe((outcome) => {
    busy.value = false;
    subscribed.value = isSubscribed();
    quota.value = getXiaomiSubscribeQuota();
    if (outcome.ok) {
      track(ANALYTICS_EVENTS.SUBSCRIBE_CLICK, { source: "xiaomi_subscribe" });
    }
    showInline(outcome.message);
  });
}
</script>

<style scoped>
.xm-sub {
  display: flex;
  align-items: center;
  justify-content: space-between;
  margin: 12rpx 30rpx 24rpx;
  padding: 24rpx 26rpx;
  background: rgba(128, 219, 121, 0.08);
  border-radius: 20rpx;
}
/* 宿主页自己有留白时（个人中心 / 订阅管理页）传 flush 去掉左右外边距 */
.xm-sub--flush {
  margin-left: 0;
  margin-right: 0;
}
.xm-sub-left {
  display: flex;
  align-items: center;
  flex: 1;
  min-width: 0;
}
.xm-sub-icon {
  width: 40rpx;
  height: 40rpx;
  margin-right: 18rpx;
  flex-shrink: 0;
}
.xm-sub-text {
  display: flex;
  flex-direction: column;
  min-width: 0;
}
.xm-sub-title {
  font-size: 27rpx;
  color: #333;
  font-weight: 600;
}
.xm-sub-desc {
  font-size: 22rpx;
  color: #888;
  margin-top: 4rpx;
}
/* 警示态（额度用完 / 包内无 API）：文案要能被一眼看到 */
.xm-sub-desc--warn {
  color: #a5661a;
}
.xm-sub-btn {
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
.xm-sub-btn--on {
  background: rgba(128, 219, 121, 0.18);
}
/* 不可用（额度用完 / 包内无 API）：置灰但仍可点（点了会引导去设置或升级） */
.xm-sub-btn--off {
  background: rgba(160, 160, 160, 0.22);
}
.xm-sub-btn--hover {
  opacity: 0.8;
}
.xm-sub-btn-text {
  font-size: 24rpx;
  color: #fff;
  font-weight: 600;
}
.xm-sub-btn--on .xm-sub-btn-text {
  color: #4a9c3f;
}
.xm-sub-btn--off .xm-sub-btn-text {
  color: #666;
}
</style>
