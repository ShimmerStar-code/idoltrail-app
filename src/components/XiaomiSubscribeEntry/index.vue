<template>
  <!--
    小米订阅提醒入口（2026 消息分类新规）。

    为什么需要独立的组件而不是塞进订阅按钮：
      小米要求「订阅 / 取消订阅在**同一页面**、订阅**默认关闭**、
      未订阅时不得下发订阅类消息」。
      本组件在活动详情页常驻展示当前订阅状态与操作入口，
      与站内的「收藏活动」是两件独立的事（一个是业务订阅，一个是系统通道授权）。
  -->
  <view v-if="visible" class="xm-sub">
    <view class="xm-sub-left">
      <image class="xm-sub-icon" src="/static/icons/notice.svg" mode="aspectFit" />
      <view class="xm-sub-text">
        <text class="xm-sub-title">系统推送提醒</text>
        <text class="xm-sub-desc">{{ descText }}</text>
      </view>
    </view>
    <view
      class="xm-sub-btn"
      :class="{ 'xm-sub-btn--on': subscribed }"
      hover-class="xm-sub-btn--hover"
      @click="onToggle"
    >
      <text class="xm-sub-btn-text">{{ subscribed ? '已开启' : '开启' }}</text>
    </view>
  </view>
</template>

<script setup lang="ts">
import { computed, ref } from "vue";
import {
  isSubscribed,
  hasNativeSubscribeApi,
  isXiaomiSubscribeConfigured,
  isXiaomiSubscribeSupported,
  requestXiaomiSubscribe,
  cancelXiaomiSubscribe,
} from "@/utils/xiaomiSubscribe";
import { track } from "@/utils/analytics";
import { ANALYTICS_EVENTS } from "@/constants/analytics";
import { pushApi } from "@/api/push";
import { useUserStore } from "@/stores/user";

const userStore = useUserStore();

/** 本地订阅状态（小米侧的开关存在系统里，与账号无关） */
const subscribed = ref(isSubscribed());
const busy = ref(false);

/**
 * 把订阅状态上报给服务端。
 *
 * 为什么必须上报：
 *   小米的订阅类消息只允许下发给**已订阅**的用户，
 *   而订阅开关在系统里 ⇒ 服务端只能靠客户端上报才知道。
 *
 * ⚠️ 为什么失败不抦承错：
 *   订阅本身已经在系统里生效，服务端不知道只会导致
 *   「订阅类消息不下发」，而不会影响其他功能。
 *   下次 App 启动时会再上报一次。
 */
function reportSubscribeState(v: boolean) {
  // 未登录时无法落库（后端需要 user_id）⇒ 跳过。
  if (!userStore.isLoggedIn) return;
  pushApi
    .reportXiaomiSubscribe(v)
    .catch((e) => console.warn("[XiaomiSubscribeEntry] 上报订阅状态失败", e));
}

/**
 * 是否展示本入口。
 *
 * 三重门槛，缺一不展示：
 *   1. 配置了小米订阅 channel（没申请就别露一个点不动的按钮）
 *   2. 平台支持（Android + 小米）
 *   3. 包内 SDK 版本够（xmp ≥ 3.3.7）
 *
 * ⚠️ 第 3 条在标准运行基座上会是 false —— 基座内置 xmp 3.3.3。
 *   这是**预期行为**：本地调试看不到入口，用含 xmp 3.3.7 的
 *   自定义基座或云打包安装后才出现。
 */
const visible = computed(
  () =>
    isXiaomiSubscribeConfigured() &&
    isXiaomiSubscribeSupported() &&
    hasNativeSubscribeApi()
);

const descText = computed(() => {
  if (subscribed.value) {
    return "活动变更、临近开始时将提醒你";
  }
  return "开启后可在活动变更时收到系统通知";
});

async function onToggle() {
  if (busy.value) return;

  // 已开启 → 取消。
  // ⚠️ 小米**没有**提供取消订阅 API，取消要去系统设置里关。
  //   这里只清本地状态并引导用户，误导用户点一下就"取消成功"是更糟的。
  if (subscribed.value) {
    cancelXiaomiSubscribe();
    subscribed.value = false;
    reportSubscribeState(false);
    uni.showToast({
      title: "如需彻底关闭，请到系统设置 → 通知管理中关闭",
      icon: "none",
      duration: 3000,
    });
    return;
  }

  busy.value = true;
  requestXiaomiSubscribe((outcome) => {
    busy.value = false;
    if (outcome.ok) {
      subscribed.value = true;
      reportSubscribeState(true);
      track(ANALYTICS_EVENTS.SUBSCRIBE_CLICK, { source: "xiaomi_subscribe" });
      uni.showToast({ title: outcome.message, icon: "none", duration: 2500 });
    } else {
      uni.showToast({ title: outcome.message, icon: "none", duration: 3000 });
    }
  });
}
</script>

<style scoped>
.xm-sub {
  display: flex;
  align-items: center;
  justify-content: space-between;
  margin: 0 30rpx 24rpx;
  padding: 24rpx 26rpx;
  background: rgba(128, 219, 121, 0.08);
  border-radius: 20rpx;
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
</style>
