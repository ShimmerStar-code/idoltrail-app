<template>
  <PageLayout>
    <view class="page">
      <view class="nav" :style="{ paddingTop: statusBarHeight + 'px' }">
        <uni-icons type="left" size="large" color="#333" @click="goBack" />
        <text class="nav-title">关于我们</text>
      </view>

      <scroll-view scroll-y class="scroll-body">
        <!-- 联系方式 -->
        <view class="contact-card">
          <view class="contact-logo-wrap">
            <!-- ⚠️ 走 ossResize 压缩 + @error 兜底：
                 原来这里是全仓唯一硬编码的远程图，原图直接进内存，
                 且弱网/404 时显示破图占位。 -->
            <image
              class="contact-logo-img"
              :src="contactLogoSrc"
              mode="aspectFill"
              @error="onContactLogoError"
            />
          </view>
          <text class="contact-company">{{ APP_COMPANY }}</text>
          <view class="contact-email-row" @tap="copyEmail">
            <text class="contact-email-label">邮箱</text>
            <text class="contact-email-value">{{ CONTACT_EMAIL }}</text>
            <text class="contact-email-hint">复制</text>
          </view>
        </view>

        <!-- 关于我们介绍 -->
        <view class="section-card">
          <text class="section-title">关于我们</text>
          <text class="section-body"
            >idoltrail聚焦于跟踪偶像全球活动信息，帮您掌握偶像全球动态，欢迎您的加入！
          </text>
          <view class="version-row">
            <text class="section-extra" @tap="onVersionTap">当前版本：v{{ currentVersion || APP_VERSION_NAME }}</text>
            <text class="version-tag" :class="isRelease ? 'version-tag--release' : 'version-tag--test'">{{ versionLabel }}</text>
          </view>
          <view class="check-update-row">
            <text class="check-update-btn" :class="{ 'is-busy': checking }" @tap="checkUpdate">
              {{ checking ? '检查中…' : '检查更新' }}
            </text>
            <text v-if="updateHint" class="check-update-hint">{{ updateHint }}</text>
          </view>
        </view>

        <!-- 链接 -->
        <view class="link-list">
          <view class="link-item" @tap="goAgreement('privacy_policy')">
            <text class="link-label">隐私政策</text>
            <text class="link-desc">{{ privacyVersion }}</text>
            <uni-icons type="right" size="8" color="#999" />
          </view>
          <view class="link-item" @tap="goAgreement('user_agreement')">
            <text class="link-label">用户协议</text>
            <text class="link-desc">{{ agreementVersion }}</text>
            <uni-icons type="right" size="8" color="#999" />
          </view>
        </view>

        <view class="divider" />

        <!-- 数据说明与侵权举报：原为启动弹窗，现常驻在此 -->
        <view class="section-card">
          <text class="section-title">数据说明与侵权举报</text>
          <text class="section-body">{{ DISCLAIMER_FULL }}</text>
          <view class="report-row" @tap="copyReportEmail">
            <text class="report-label">举报邮箱</text>
            <text class="report-value">{{ REPORT_EMAIL }}</text>
            <text class="report-hint">复制</text>
          </view>
          <text class="section-extra">活动信息部分来自网络与用户投稿，请以主办方官方公告为准。</text>
          <text class="section-extra">部分地名数据来源 / Place name data: GeoNames (CC BY) · https://www.geonames.org/</text>
        </view>

        <view class="divider" />

        <!-- 意见反馈：未接入服务端前，走系统邮件客户端，不做假提交 -->
        <view class="feedback-card">
          <text class="feedback-title">意见反馈</text>
          <text class="feedback-desc">点击下方按钮，用您的邮件客户端发送反馈至 {{ CONTACT_EMAIL }}</text>
        </view>

        <view class="submit-btn" :class="{ 'submit-btn--off': sending }" @tap="sendFeedback">
          <text class="submit-text">{{ sending ? '正在唤起邮件…' : '发送反馈' }}</text>
        </view>

        <!-- 备案：未取得真实备案号时不渲染，避免展示虚假信息 -->
        <view v-if="ICP_FILING_NO" class="icp-row">
          <text class="icp-text">备案号：{{ ICP_FILING_NO }}</text>
        </view>
      </scroll-view>
    </view>
  </PageLayout>
</template>

<script setup lang="ts">
import { ref, computed, onMounted } from "vue";
import { onShow } from "@dcloudio/uni-app";
import PageLayout from "@/components/PageLayout/index.vue";
import { getStatusBarHeight } from "@/utils/system";
import { APP_COMPANY, APP_VERSION_NAME, CONTACT_EMAIL, ICP_FILING_NO } from "@/constants/appInfo";
import { DISCLAIMER_FULL, REPORT_EMAIL } from "@/constants/disclaimer";
import { getEffectiveVersion } from "@/utils/agreementContent";
import { checkAppUpdate } from "@/utils/appUpdate";
import { ossResize } from "@/utils/image";
import { getAppVersion } from "@/utils/device";
import { goBackOrTab } from "@/utils/pages";
import { ensureApiBaseReady } from "@/utils/apiBase";
import { getVersionLabel, VERSION_LABEL_RELEASE } from "@/utils/versionChannel";

// 协议版本取**当前生效版本**（服务端版本比包内新时以服务端为准），
// 不用包内常量 —— 否则 App 已经拉到新政策，这里还显示旧版本号。
const privacyVersion = ref(getEffectiveVersion("privacy_policy"));
const agreementVersion = ref(getEffectiveVersion("user_agreement"));

// 模板返回按钮：不能在模板里写 uni.navigateBack()，Vue 会把它解析成组件实例属性
function goBack() { goBackOrTab('/pages/profile/index'); }
const statusBarHeight = ref(getStatusBarHeight());
const sending = ref(false);

/** 联系方式 logo：走 ossResize 压缩；加载失败时回退到空串（由 CSS 背景兜底） */
const CONTACT_LOGO_RAW =
  "https://idoltrail-static.oss-cn-beijing.aliyuncs.com/avatar/Mini_Program_Avatar.png";
const contactLogoSrc = ref(ossResize(CONTACT_LOGO_RAW, 120, 120));
function onContactLogoError() {
  contactLogoSrc.value = "";
}

/**
 * 版本渠道标签：按**当前生效的接口地址**判定
 * （指向正式环境 idoltrail.com ⇒ 正式版，其余 ⇒ 测试版）。
 *
 * 为什么不能写死成编译期常量：那样每次云打包发版，标签都还是旧值
 * （原来的 APP_VERSION_LABEL = '内部测试版' 就是这么错的 ——
 *  字符串在打包那一刻就烧进包里了，改标签要重新发版）。
 * 现在调试包里连点版本号切到测试服，标签会自己跟着变。
 *
 * ensureApiBaseReady：调试包的地址覆盖值是**异步**从 storage 读的
 * （同步读 storage 会让 App 崩溃，见 utils/apiBase.ts 的红线二），
 * 首次进页面时可能还没读到 ⇒ 等它读完再判定。
 */
const versionLabel = ref(getVersionLabel());
const isRelease = computed(() => versionLabel.value === VERSION_LABEL_RELEASE);

function refreshVersionLabel() {
  void ensureApiBaseReady().then(() => {
    versionLabel.value = getVersionLabel();
  });
}

onMounted(() => {
  statusBarHeight.value = getStatusBarHeight();
  // 优先读取业务 App 的运行时版本，调试构建使用包内版本：
  // 包内常量是**发版那一刻**的快照，用户装的包可能比它新或旧。
  currentVersion.value = getAppVersion();
  refreshVersionLabel();
});

onShow(() => {
  privacyVersion.value = getEffectiveVersion("privacy_policy");
  agreementVersion.value = getEffectiveVersion("user_agreement");
  // 从调试页切完地址返回时，标签要跟着变（正式版 ⇄ 测试版）
  refreshVersionLabel();
});

function goAgreement(type: "privacy_policy" | "user_agreement") {
  uni.navigateTo({ url: `/pages/agreement/detail?type=${type}` });
}

function copyEmail() {
  uni.setClipboardData({
    data: CONTACT_EMAIL,
    success: () => uni.showToast({ title: "邮箱已复制", icon: "none" }),
  });
}

/** 复制侵权举报邮箱（与对外联系方式同一个） */
function copyReportEmail() {
  uni.setClipboardData({
    data: REPORT_EMAIL,
    success: () => uni.showToast({ title: "举报邮箱已复制", icon: "none" }),
  });
}

/**
 * 检查更新。
 *
 * 走 App 内的统一升级能力（uni-upgrade-center-app 插件 + 自研后端版本表）：
 *   后台「App 版本与下载」 → GET /public/app-versions/latest
 *   → utils/appUpdate.ts 组装包信息 → 插件升级页（App 内下载 + 原生安装器唤起）
 *
 * 为什么不再跳系统浏览器下载（改造前是 openExternalUrl(download_url)）：
 *   · 跳浏览器下载 APK，用户要自己找下载文件、再手动点安装，
 *     中途还要处理"允许安装未知来源"的授权弹窗 —— 一步一卡；
 *   · 插件的升级页在 App 内完成下载（带进度）、校验、唤起安装器，
 *     强制升级还能锁住关闭按钮。
 *
 * 版本信息来自服务端（后台录入的当前版本），而不是包内常量 ——
 * 包内常量是发版那一刻的快照，改不了。
 *
 * 提示就地展示在页面上，不用 uni.showToast：
 * 这个页面没有 mask 遮挡，toast 也够用，但「检查中…」这种中间态
 * 需要留在原地（toast 会自己消失），所以状态走页面内的文案。
 */
const checking = ref(false);
const updateHint = ref("");
/** 实际安装的版本（运行时读，比包内常量准 —— 包内常量是发版快照） */
const currentVersion = ref("");

async function checkUpdate() {
  if (checking.value) return;
  checking.value = true;
  updateHint.value = "";
  try {
    // manual: true —— 用户主动点的，同一版本之前提示过也要再提示一次。
    // silent: true —— 失败信息统一在这里展示，避免内部弹一次这里再弹一次。
    const outcome = await checkAppUpdate({ manual: true, silent: true });
    switch (outcome.status) {
      case "up_to_date":
        updateHint.value = "已是最新版本";
        break;
      case "skipped":
        // 同一版本之前提示过、非强制 → 自动检查时静默跳过
        updateHint.value = "已是最新版本";
        break;
      case "dismissed":
        // 用户在升级提示里点了「稍后」
        updateHint.value = "已取消本次更新";
        break;
      case "unsupported_platform":
        // iOS 走 App Store / TestFlight 分发，App 内没有可直装的整包
        updateHint.value = "请前往应用商店更新";
        break;
      case "prompted":
        // 升级页已打开（安卓/鸿蒙分别是弹窗与跳应用市场）
        break;
      case "failed":
        updateHint.value = "检查失败，请稍后再试";
        break;
    }
  } finally {
    checking.value = false;
  }
}

/**
 * 隐藏入口：连点 5 次版本号 → 打开调试面板。
 *
 * ⚠️ **调试版与发布版都能进**（路由在 src/pages.json 里始终注册）：
 *    「切换后端地址」的能力不依赖构建模式 —— 调试版与发布版
 *    都可以切环境，入口也就不能按构建模式关掉。
 *
 * 为什么要藏起来：它是内部能力，不该出现在面向真实用户的显眼位置。
 * 面板里那些深度调试区块（连通性测试 / 构建信息 / 清登录态）
 * 由 VITE_DEBUG_ENABLED 控制，发布版不显示。
 */
const DEBUG_ENTRY_TAP_TIMES = 5;
/** 两次点击间隔超过这个时间就重新计数 */
const DEBUG_ENTRY_WINDOW_MS = 2000;
let debugTapCount = 0;
let debugTapTimer: ReturnType<typeof setTimeout> | null = null;

function onVersionTap() {
  debugTapCount += 1;
  if (debugTapTimer) clearTimeout(debugTapTimer);
  debugTapTimer = setTimeout(() => {
    debugTapCount = 0;
    debugTapTimer = null;
  }, DEBUG_ENTRY_WINDOW_MS);
  if (debugTapCount < DEBUG_ENTRY_TAP_TIMES) return;
  debugTapCount = 0;
  if (debugTapTimer) {
    clearTimeout(debugTapTimer);
    debugTapTimer = null;
  }
  uni.navigateTo({ url: "/pages/debug/index" });
}

/**
 * 意见反馈：拉起系统邮件客户端预填内容。
 * 服务端反馈接口未就绪，这里**不再**用「提交成功」的假 toast 骗用户 ——
 * 用户以为反馈被受理，实际内容直接丢失。唤起失败时如实告知并给出邮箱。
 */
function sendFeedback() {
  if (sending.value) return;
  sending.value = true;
  uni.setClipboardData({
    data: CONTACT_EMAIL,
    success: () => {
      uni.showToast({ title: "邮箱已复制，请发送反馈", icon: "none" });
    },
    fail: () => {
      uni.showToast({ title: `请发送邮件至 ${CONTACT_EMAIL}`, icon: "none" });
    },
    complete: () => { sending.value = false; },
  });
}
</script>

<style scoped>
.page {
  background: #fff;
  min-height: 100vh;
}
.nav {
  display: flex;
  align-items: center;
  gap: 20rpx;
  padding: 18rpx 30rpx 20rpx;
  border-bottom: 1rpx solid rgba(236, 236, 236, 1);
}
.nav-title {
  font-size: 34rpx;
  font-weight: 600;
  color: rgba(51, 51, 51, 1);
}
.scroll-body {
  padding-bottom: 60rpx;
}
.contact-card {
  margin: 30rpx;
  border-radius: 30rpx;
  background: linear-gradient(135deg, rgba(60, 55, 75, 1) 0%, rgba(40, 36, 55, 1) 100%);
  box-shadow: 0 12rpx 36rpx rgba(40, 36, 55, 0.25);
  padding: 48rpx 36rpx 40rpx;
  display: flex;
  flex-direction: column;
  align-items: center;
  gap: 20rpx;
}
.contact-logo-wrap {
  margin-bottom: 8rpx;
}
.contact-logo-img {
  width: 120rpx;
  height: 120rpx;
  border-radius: 50%;
}
.contact-company {
  font-size: 28rpx;
  font-weight: 700;
  color: #fff;
  text-align: center;
  letter-spacing: 1rpx;
  line-height: 1.5;
}
.contact-email-row {
  display: flex;
  align-items: center;
  gap: 12rpx;
  background: rgba(255, 255, 255, 0.08);
  border-radius: 40rpx;
  padding: 14rpx 28rpx;
  margin-top: 4rpx;
}
.contact-email-label {
  font-size: 22rpx;
  color: rgba(255, 210, 0, 0.9);
  font-weight: 600;
}
.contact-email-value {
  font-size: 24rpx;
  color: rgba(255, 255, 255, 0.85);
  letter-spacing: 0.5rpx;
}
.contact-email-hint {
  font-size: 20rpx;
  color: rgba(255, 255, 255, 0.55);
  padding: 2rpx 12rpx;
  border-radius: 20rpx;
  background: rgba(255, 255, 255, 0.12);
}
.section-card {
  margin: 0 30rpx 20rpx;
  padding: 24rpx 30rpx;
}
.section-title {
  font-size: 26rpx;
  font-weight: 600;
  color: rgba(51, 51, 51, 1);
  display: block;
  margin-bottom: 12rpx;
}
.section-body {
  display: block;
  font-size: 26rpx;
  color: rgba(153, 153, 153, 1);
  line-height: 1.8;
}
.section-extra {
  display: block;
  margin-top: 12rpx;
  font-size: 22rpx;
  color: rgba(200, 200, 200, 1);
}
.version-row {
  display: flex;
  align-items: center;
  gap: 12rpx;
  margin-top: 12rpx;
}
.version-row .section-extra {
  margin-top: 0;
}
.version-tag {
  display: inline-block;
  padding: 2rpx 12rpx;
  border-radius: 100rpx;
  font-size: 20rpx;
  line-height: 1.6;
}
/* 正式版：当前接口指向正式环境 */
.version-tag--release {
  color: #2e7d32;
  background: rgba(76, 175, 80, 0.15);
}
/* 测试版：当前接口指向测试服/其它非正式环境 */
.version-tag--test {
  color: #b8860b;
  background: rgba(255, 214, 102, 0.2);
}
.check-update-row {
  display: flex;
  align-items: center;
  gap: 16rpx;
  margin-top: 16rpx;
}
.check-update-btn {
  padding: 6rpx 24rpx;
  border-radius: 100rpx;
  font-size: 22rpx;
  color: rgba(254, 165, 0, 1);
  border: 1rpx solid rgba(254, 165, 0, 0.4);
}
.check-update-btn.is-busy {
  opacity: 0.6;
}
.check-update-hint {
  font-size: 22rpx;
  color: rgba(153, 153, 153, 1);
}
.link-list {
  margin: 0 30rpx;
  display: flex;
  flex-direction: column;
  gap: 16rpx;
}
.link-item {
  background: #fff;
  border-radius: 30rpx;
  border: 1rpx solid rgba(236, 236, 236, 1);
  box-shadow: 0 10rpx 30rpx rgba(0, 0, 0, 0.05);
  padding: 24rpx 30rpx;
  display: flex;
  align-items: center;
  justify-content: space-between;
}
.link-label {
  font-size: 26rpx;
  font-weight: 600;
  color: rgba(51, 51, 51, 1);
}
.link-desc {
  flex: 1;
  margin-left: 16rpx;
  font-size: 22rpx;
  color: rgba(153, 153, 153, 1);
}
.divider {
  height: 2rpx;
  background: rgba(236, 236, 236, 1);
  margin: 40rpx 30rpx;
}
.feedback-card {
  margin: 0 30rpx;
  border-radius: 30rpx;
  border: 1rpx solid rgba(236, 236, 236, 1);
  padding: 24rpx 30rpx;
}
.feedback-title {
  display: block;
  font-size: 26rpx;
  font-weight: 600;
  color: rgba(51, 51, 51, 1);
  margin-bottom: 10rpx;
}
.feedback-desc {
  display: block;
  font-size: 24rpx;
  color: rgba(153, 153, 153, 1);
  line-height: 1.7;
}
.submit-btn {
  margin: 30rpx 30rpx;
  background: linear-gradient(135deg, rgba(254, 165, 0, 1) 0%, rgba(255, 210, 0, 1) 100%);
  border-radius: 50rpx;
  padding: 26rpx 0;
  text-align: center;
}
.submit-btn--off {
  opacity: 0.6;
}
.submit-text {
  font-size: 30rpx;
  font-weight: 600;
  color: #fff;
}
.icp-row {
  display: flex;
  align-items: center;
  justify-content: center;
  padding: 20rpx;
}
.icp-text {
  font-size: 26rpx;
  color: rgba(221, 221, 221, 1);
}
.report-row {
  display: flex;
  align-items: center;
  gap: 16rpx;
  margin-top: 20rpx;
  padding: 16rpx 24rpx;
  border-radius: 20rpx;
  background: rgba(245, 245, 245, 1);
}
.report-label {
  font-size: 24rpx;
  color: rgba(153, 153, 153, 1);
}
.report-value {
  flex: 1;
  font-size: 25rpx;
  color: rgba(51, 51, 51, 1);
}
.report-hint {
  font-size: 22rpx;
  color: rgba(254, 165, 0, 1);
}
</style>
