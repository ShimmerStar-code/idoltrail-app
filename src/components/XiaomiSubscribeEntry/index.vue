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
      <image
        class="xm-sub-icon"
        src="/static/icons/notice.svg"
        mode="aspectFit"
      />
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
      <text class="xm-sub-btn-text">{{
        subscribed ? "管理提醒" : "开启"
      }}</text>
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
  openXiaomiSubscribeSettings,
  syncXiaomiSubscribeState,
} from "@/utils/xiaomiSubscribe";
import { track } from "@/utils/analytics";
import { ANALYTICS_EVENTS } from "@/constants/analytics";

const subscribed = ref(isSubscribed());
const busy = ref(false);

function refreshState() {
  subscribed.value = isSubscribed();
  void syncXiaomiSubscribeState();
}

onMounted(refreshState);
defineExpose({ refreshState });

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
    hasNativeSubscribeApi(),
);

const descText = computed(() => {
  if (subscribed.value) {
    return "活动变更、临近开始时将提醒你";
  }
  return "开启后可在活动变更时收到系统通知";
});

function onToggle() {
  if (busy.value) return;

  if (subscribed.value) {
    const opened = openXiaomiSubscribeSettings();
    uni.showToast({
      title: opened
        ? "请在系统设置中管理提醒，返回后自动同步"
        : "请前往系统设置 → 通知管理中关闭",
      icon: "none",
      duration: 3000,
    });
    return;
  }

  busy.value = true;
  requestXiaomiSubscribe((outcome) => {
    busy.value = false;
    subscribed.value = isSubscribed();
    if (outcome.ok) {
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
