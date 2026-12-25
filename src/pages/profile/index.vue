<template>
  <PageLayout>
    <view class="page">
      <!-- 渐变头部 -->
      <view class="hero" :style="{ paddingTop: statusBarHeight + 'px' }">
        <!-- 用户信息横向布局（头像 | 名称+统计 | 操作按钮 并排） -->
        <view class="hero-body">
          <view class="avatar-wrap" @click="onLoginTap">
            <image
              class="avatar"
              :src="userAvatarSrc"
              mode="aspectFill"
              @error="markAvatarFailed(user ?? undefined)"
            />
          </view>
          <view class="hero-info">
            <view class="username-row">
              <text class="username">{{
                user?.nickname || (isLoggedIn ? t("profile.noNickname") : t("profile.tapToLogin"))
              }}</text>
              <image
                v-if="genderIcon"
                class="gender-icon"
                :src="genderIcon"
                mode="aspectFit"
              />
            </view>
            <view v-if="isLoggedIn && myTags.length" class="tag-row">
              <view
                v-for="tag in myTags"
                :key="tag.code"
                class="tag"
                :style="{ background: tag.color + '1A', borderColor: tag.color }"
              >
                <text class="tag__text" :style="{ color: tag.color }">{{ tag.label }}</text>
              </view>
            </view>
            <!--
              星币（用户口中的「贡献值」）：只用「星币图标 + 数字」表示，不带文字标签。
              口径唯一 —— user_profiles.star_coins（情报被收录的记分，每条 10 分）。
              原先这里并排显示了「星币 N」和「贡献值 M」两个数，
              但 M 是捐赠累计金额（单位：分），与 N 量纲不同、视觉上无法区分，
              已在后端 0074 迁移里整列停用，捐赠明细见后台「赞助记录」。
            -->
            <view v-if="isLoggedIn" class="stats-row">
              <image class="coin-icon" src="/static/icons/star_coin.svg" mode="aspectFit" />
              <text class="stat-value">{{ user?.star_coins ?? 0 }}</text>
            </view>
            <text v-else class="hint">{{ t("profile.loginHint") }}</text>
          </view>
          <!-- 操作按钮并排在最右侧 -->
          <view class="hero-actions">
            <!-- <view
              class="action-btn"
              @click="guardedNav('/pages/profile/notifications')"
            >
              <image
                class="action-icon"
                src="/static/icons/notice.svg"
                mode="aspectFit"
              />
            </view> -->
            <view class="action-btn" @click="guardedNav('/pages/profile/edit')">
              <image
                class="action-icon"
                src="/static/icons/edit.svg"
                mode="aspectFit"
              />
            </view>
          </view>
        </view>
      </view>

      <!-- 账号信息三张卡片：负 margin 骑在 hero 弧线上（独立层，z-index 高于 hero） -->
      <view v-if="isLoggedIn" class="account-cards">
        <view v-for="a in accountCards" :key="a.key" class="acc-card">
          <view class="acc-icon-wrap" :style="{ background: a.bg }">
            <uni-icons :type="a.icon" size="22" color="#FEA500" />
          </view>
          <text class="acc-value">{{ a.value || t("profile.unbound") }}</text>
        </view>
      </view>

      <scroll-view
        scroll-y
        class="scroll-body"
      >
        <!--
          系统推送提醒入口。

          ⚠️ 为什么放在菜单上方而不是菜单里：
            菜单是 v-for 驱动的行列表（每项一个图标 + 文字），
            这张卡有两行文案 + 一个状态按钮，塞进去会破坏菜单的节奏。
            而它是**说明性**的（告诉用户提醒怎么开、额度还剩几次），位置越靠上越容易被看到。
        -->
        <view class="push-entry">
          <PushRemindEntry ref="pushRemindEntryRef" flush />
        </view>

        <!-- 菜单 -->
        <view class="menu-section">
          <view
            v-for="m in menuItems"
            :key="m.label"
            class="menu-item"
            @click="m.action()"
          >
            <view class="menu-icon-wrap" :style="{ background: m.iconBg }">
              <image class="menu-icon" :src="m.icon" mode="aspectFit" />
            </view>
            <text class="menu-label">{{ m.label }}</text>
            <uni-icons type="right" size="8" color="#999" />
          </view>
        </view>

        <!-- 支付通道未开放时，隐藏整个赞助入口。 -->
        <view
          v-if="DONATE_ENABLED"
          class="donate-banner"
          role="button"
          hover-class="donate-banner--pressed"
          @click="nav('/pages/profile/donate')"
        >
          <view class="donate-copy">
            <view class="donate-heading">
              <text class="donate-title">{{ t("profile.donateTitle") }}</text>
              <view class="donate-arrow" aria-hidden="true">
                <uni-icons type="right" :size="12" color="#fff" />
              </view>
            </view>
            <text class="donate-sub">{{ t("profile.donateSub") }}</text>
          </view>
          <image
            class="donate-art"
            src="/static/icons/support-lightstick.svg"
            mode="aspectFit"
            aria-hidden="true"
          />
        </view>

        <!-- QQ群 -->
        <view class="qq-group-card" @click="copyQQGroup">
          <view class="qq-group-content">
            <view class="qq-icon-wrap">
              <uni-icons type="qq" size="32" color="#12B7F5" />
            </view>
            <view class="qq-group-info">
              <text class="qq-group-title">{{ t("profile.qqTitle") }}</text>
              <text class="qq-group-number">{{ t("profile.qqNumber") }}</text>
            </view>
            <view class="copy-btn">
              <text class="copy-text">{{ t("profile.copy") }}</text>
            </view>
          </view>
        </view>

        <!--
          版本号：显示**编译时** manifest.json 里设的版本号
          （APP_VERSION_NAME，CI 打 tag 时与 manifest.json 一起写入）。

          为什么不用运行时版本（plus.runtime.version）：
          「关于我们」页已经显示运行时版本了（那里还要配「检查更新」按钮）。
          这里显示编译时快照，是为了让用户看到的版本号与**发版记录**
          （后台 app_versions.version_name、官网下载区）严格同源 ——
          那几处用的都是 manifest 里那个值。

          ⚠️ 这行是「快照」，跟着包走：装了哪个包就显示那个包的版本号。
        -->
        <view class="app-version">
          <text class="app-version__text">{{ t("profile.version", { version: APP_VERSION_NAME }) }}</text>
        </view>
      </scroll-view>
    </view>
  </PageLayout>
</template>

<script setup lang="ts">
import { userApi } from "@/api/user";
import PageLayout from "@/components/PageLayout/index.vue";
import PushRemindEntry from "@/components/PushRemindEntry/index.vue";
import { useUserStore } from "@/stores/user";
import { getNavBarMetrics } from "@/utils/system";
import { navigateToPage } from "@/utils/pages";
import { getUserAvatarSrc, markAvatarFailed } from "@/utils/avatar";
import { DONATE_ENABLED } from "@/utils/env";
import { interestTags } from "@/constants/interests";
import { APP_VERSION_NAME } from "@/constants/appInfo";
import { onShow } from "@dcloudio/uni-app";
import { computed, ref } from "vue";
import { useI18n } from "vue-i18n";

const { t } = useI18n();
const statusBarHeight = ref(20);
/** 「系统推送提醒」入口（个人中心是唯一常驻的位置，状态在 onShow 同步） */
const pushRemindEntryRef = ref<InstanceType<
  typeof PushRemindEntry
> | null>(null);
const userStore = useUserStore();
const user = computed(() => userStore.user);
const isLoggedIn = computed(() => userStore.isLoggedIn);
/** 我的兴趣标签 */
const myTags = computed(() => interestTags(user.value?.interests));
const genderIcon = computed(() => {
  const g = user.value?.gender;
  if (g === 1) return "/static/icons/male.svg";
  if (g === 2) return "/static/icons/female.svg";
  return "";
});

// 用户头像：走统一入口（utils/avatar.ts），默认图按性别取本地静态资源
const userAvatarSrc = computed(() => getUserAvatarSrc(user.value ?? undefined));

onShow(async () => {
  const metrics = getNavBarMetrics();
  statusBarHeight.value = metrics.statusBarHeight + metrics.navBarHeight;
  // 同步「系统推送提醒」入口状态：
  // 个人中心是**唯一常驻**的提醒管理入口（其他页面在开启后就隐藏），
  // 用户可能刚在小米系统设置里改了开关 ⇒ 回来要立刻反映出来。
  pushRemindEntryRef.value?.refreshState();
  if (userStore.isLoggedIn) {
    try {
      const fresh = await userApi.me();
      userStore.setUser(fresh);
    } catch {
      /* ignore */
    }
  }
});

const accountCards = computed(() => [
  {
    key: "phone",
    icon: "phone",
    bg: "rgba(255,235,210,0.8)",
    value: user.value?.phone,
  },
  {
    key: "email",
    icon: "email",
    bg: "rgba(255,235,210,0.8)",
    value: user.value?.email,
  },
  {
    key: "wechat",
    icon: "chat",
    bg: "rgba(255,235,210,0.8)",
    value: user.value?.wechat_id,
  },
]);

const menuItems = computed(() => [
  // 消息中心（站内通知列表）：之前只能从首页铃铛面板二级进入，
  // 离线推送到达后用户看不到新消息 —— 一级入口补上。
  {
    label: t("profile.menuMessages"),
    icon: "/static/icons/notice_icon.svg",
    iconBg: "rgba(0,0,0,0.0)",
    iconColor: "#fff",
    action: () => guardedNav("/pages/profile/messages"),
  },
  {
    label: t("profile.menuSubmit"),
    icon: "/static/icons/submit_icon.svg",
    iconBg: "rgba(0,0,0,0.0)",
    iconColor: "#fff",
    action: () => guardedNav("/pages/event/submit-detail"),
  },
  {
    label: t("submissions.title"),
    icon: "/static/icons/submit_icon.svg",
    iconBg: "transparent",
    iconColor: "#fff",
    action: () => guardedNav("/pages/profile/submissions"),
  },
  // 星火录：**不加登录门槛**。榜单是公开的（拉新入口），
  // 未登录用户也能看到别人上榜 —— 这正是引导他去注册上传的钩子；
  // 页面内自己会提示「登录后查看你的名次」。
  {
    label: t("profile.menuRanking"),
    icon: "/static/icons/rank_icon.svg",
    iconBg: "rgba(0,0,0,0.0)",
    iconColor: "#fff",
    action: () => nav("/pages/profile/ranking"),
  },
  // 我的主页：展示自己的成绩（收录数 / 星币 / 名次）与社交主页链接，
  // 是「引流工具」的落点 —— 粉丝可以在这里找到 TA 的小红书 / 微博 / B站。
  {
    label: t("profile.menuHomepage"),
    // ⚠️ 原先与「星火录」共用 rank_icon.svg（奖杯）⇒ 一级菜单出现两个一模一样的图标。
    //    换成个人资料卡图标（account_icon.svg，此前未被任何页面引用，语义=个人主页）。
    icon: "/static/icons/account_icon.svg",
    iconBg: "rgba(0,0,0,0.0)",
    iconColor: "#fff",
    action: () => guardedNav("/pages/profile/homepage"),
  },
  {
    label: t("intro.title"),
    icon: "/static/icons/intro.svg",
    iconBg: "transparent",
    action: () => nav("/pages/profile/intro"),
  },
  // 「通用设置」是管理类入口的集合页：账号管理、推送设置、隐私政策、
  // 用户协议、使用说明、关于我们都在里面。
  //
  // 为什么把这几项从一级菜单收进来：一级菜单只留**高频**操作
  // （消息、上传、榜单、主页），低频的管理/合规类收进二级，
  // 避免一级列表过长把「上传情报」这类转化入口挤到下面。
  //
  // ⚠️ 协议入口虽然下沉了，但「通用设置」页里它们**排在账号管理与推送设置之后、
  // 使用说明之前**且**直接显示当前协议版本号** —— 合规要求用户能随时找到并
  // 阅读现行协议，不能让它变成需要「点两下才看得见」的死角
  // （见 pages/profile/settings.vue）。
  {
    label: t("profile.menuSettings"),
    icon: "/static/icons/general.svg",
    iconBg: "rgba(0,0,0,0.0)",
    iconColor: "#fff",
    action: () => nav("/pages/profile/settings"),
  },
]);

function nav(url: string) {
  // 走统一封装：跳转失败时给用户一句提示，而不是静默失败（点了没反应）
  navigateToPage(url);
}

function guardedNav(url: string) {
  userStore.requireLogin({
    dismissible: true,
    reason: "profile_menu",
    onSuccess: () => nav(url),
  });
}

function onLoginTap() {
  if (!isLoggedIn.value)
    userStore.requireLogin({ dismissible: true, reason: "profile_avatar" });
}

function copyQQGroup() {
  uni.setClipboardData({
    data: "1107886577",
    success: () => {
      uni.showToast({
        title: t("profile.qqCopied"),
        icon: "success",
        duration: 2000,
      });
    },
    fail: () => {
      uni.showToast({
        title: t("profile.copyFailed"),
        icon: "none",
        duration: 2000,
      });
    },
  });
}
</script>

<style scoped>
/*
 * ⚠️ 「页面 + 内层 scroll-view」必须**只有一个滚动容器**。
 *
 * 本页以前写的是 `min-height: 100vh` 且 .scroll-body 没有高度约束
 * ⇒ 页面本身能滚、内层 scroll-view 又是一个滚动容器，
 *   触摸手势被两套容器抢走 ⇒ 「滑动卡在半路 / 误点」（CLAUDE.md 有完整记录）。
 *
 * 修法与 event/list.vue、home/index.vue 同一口径：
 *   .page        固定高度 + overflow hidden（页面自己不滚）
 *   .scroll-body flex:1 + min-height:0 + overflow hidden（内层滚）
 *
 * ⚠️ `min-height: 0` 不能省：flex 子项默认 min-height:auto，
 *    内容一高就把 scroll-view 顶出视口 ⇒ 双滚动照旧。
 */
.page {
  height: 100vh;
  box-sizing: border-box;
  overflow: hidden;
  display: flex;
  flex-direction: column;
}

.scroll-body {
  position: relative;
  z-index: 2 !important;
  flex: 1;
  min-height: 0;
  overflow: hidden;
}

/* ─── Hero ─── */
.hero {
  background: linear-gradient(
    150deg,
    rgba(32, 226, 215, 0.7) 0%,
    rgba(249, 254, 165, 0.7) 100%
  );
  padding: 20rpx 30rpx 140rpx;
  position: relative;
  z-index: 1;
  /* 底部弧线：曲线压到卡片中部位置 */
  clip-path: ellipse(300% 100% at 50% 0%);
  /* 固定高度布局下不许被压缩（压缩会把头像区挤扁） */
  flex-shrink: 0;
}
.hero-actions {
  display: flex;
  gap: 20rpx;
  margin-left: auto;
  align-self: center;
}
.action-btn {
  width: 72rpx;
  height: 72rpx;
  border-radius: 36rpx;
  background: rgba(255, 255, 255, 0.85);
  display: flex;
  align-items: center;
  justify-content: center;
  box-shadow: 0 4rpx 12rpx rgba(0, 0, 0, 0.08);
}
.action-icon {
  width: 90%;
  height: 90%;
}
.hero-body {
  display: flex;
  align-items: center;
  gap: 24rpx;
}
.avatar-wrap {
  width: 120rpx;
  height: 120rpx;
  border-radius: 50%;
  border: 5rpx solid #fff;
  overflow: hidden;
  flex-shrink: 0;
  box-shadow: 0 8rpx 24rpx rgba(0, 0, 0, 0.12);
}
.avatar {
  width: 100%;
  height: 100%;
}
.hero-info {
  display: flex;
  flex-direction: column;
  gap: 14rpx;
}
.username-row {
  display: flex;
  align-items: center;
  gap: 12rpx;
}
.username {
  font-size: 32rpx;
  font-weight: 700;
  color: #222;
}
.gender-icon {
  width: 32rpx;
  height: 32rpx;
}
.stats-row {
  display: flex;
  align-items: center;
}
/* 我的兴趣标签 */
.tag-row {
  display: flex;
  flex-wrap: wrap;
  gap: 8rpx;
}
/* 星币图标 */
.coin-icon {
  width: 28rpx;
  height: 28rpx;
  flex-shrink: 0;
}
.tag {
  padding: 3rpx 14rpx;
  border-radius: 20rpx;
  border: 1rpx solid transparent;
}
.tag__text {
  font-size: 21rpx;
}
.stat-value {
  font-size: 24rpx;
  font-weight: 700;
  color: #ff8c00;
}
.hint {
  font-size: 24rpx;
  color: #666;
}

/* ─── Account Cards ─── */
.account-cards {
  display: flex;
  gap: 16rpx;
  margin: -80rpx 24rpx 0;
  padding: 0;
  position: relative;
  z-index: 2;
  /* 负 margin 让卡片骑在 hero 弧线上；固定高度布局下同样不许被压缩 */
  flex-shrink: 0;
}
.acc-card {
  flex: 1;
  background: rgba(255, 255, 255, 0.55);
  backdrop-filter: blur(20rpx);
  border-radius: 24rpx;
  padding: 48rpx 16rpx 24rpx;
  display: flex;
  flex-direction: column;
  align-items: center;
  gap: 14rpx;
  box-shadow: 0 8rpx 24rpx rgba(0, 0, 0, 0.06);
}
.acc-icon-wrap {
  width: 72rpx;
  height: 72rpx;
  border-radius: 16rpx;
  display: flex;
  align-items: center;
  justify-content: center;
}
.acc-value {
  font-size: 20rpx;
  color: #ff8c00;
  text-align: center;
  word-break: break-all;
}

/* ─── Menu ─── */
/* 系统推送提醒入口：留白与 .menu-section 对齐（24rpx），否则会比菜单项宽一截 */
.push-entry {
  padding: 30rpx 24rpx 0;
}
.menu-section {
  padding: 30rpx 24rpx 0;
  display: flex;
  flex-direction: column;
  gap: 16rpx;
}
.menu-item {
  background: #fff;
  border-radius: 24rpx;
  border: 1rpx solid rgba(236, 236, 236, 1);
  box-shadow: 0 6rpx 20rpx rgba(0, 0, 0, 0.04);
  display: flex;
  align-items: center;
  padding: 24rpx 26rpx;
  gap: 20rpx;
}
.menu-icon-wrap {
  width: 64rpx;
  height: 64rpx;
  border-radius: 32rpx;
  display: flex;
  align-items: center;
  justify-content: center;
}
.menu-icon {
  width: 90%;
  height: 90%;
}
.menu-label {
  flex: 1;
  font-size: 28rpx;
  font-weight: 600;
  color: #333;
}

/* ─── Donate Banner ─── */
.donate-banner {
  margin: 30rpx 24rpx 0;
  padding-left: 32rpx;
  border-radius: 24rpx;
  border: 1rpx solid #ffe1d4;
  background: linear-gradient(110deg, #fff6e8 0%, #ffede3 54%, #ffdce1 100%);
  display: flex;
  align-items: center;
  transition: transform 0.15s ease;
}
.donate-banner--pressed {
  transform: scale(0.985);
}
.donate-copy {
  flex: 1;
  min-width: 0;
  padding: 24rpx 0;
}
.donate-heading {
  display: flex;
  align-items: center;
  gap: 12rpx;
}
.donate-title {
  font-size: 32rpx;
  font-weight: 700;
  line-height: 1.4;
  color: #672f32;
}
.donate-arrow {
  display: flex;
  align-items: center;
  justify-content: center;
  width: 34rpx;
  height: 34rpx;
  border-radius: 50%;
  background: #de5a60;
}
.donate-sub {
  display: block;
  margin-top: 8rpx;
  font-size: 25rpx;
  line-height: 1.5;
  color: #854f45;
}
.donate-art {
  width: 220rpx;
  height: 160rpx;
  flex-shrink: 0;
}

/* ─── QQ Group Card ─── */
/* 上间距由群卡片自己提供，赞助入口隐藏时也和菜单保持距离。 */
.qq-group-card {
  margin: 30rpx 24rpx 30rpx;
  background: #fff;
  border-radius: 24rpx;
  border: 1rpx solid rgba(236, 236, 236, 1);
  box-shadow: 0 6rpx 20rpx rgba(0, 0, 0, 0.04);
  padding: 24rpx 26rpx;
}
.qq-group-content {
  display: flex;
  align-items: center;
  gap: 20rpx;
}
.qq-icon-wrap {
  width: 64rpx;
  height: 64rpx;
  border-radius: 12rpx;
  background: rgba(18, 183, 245, 0.1);
  display: flex;
  align-items: center;
  justify-content: center;
  flex-shrink: 0;
}
.qq-group-info {
  flex: 1;
  display: flex;
  flex-direction: column;
  gap: 8rpx;
}
.qq-group-title {
  font-size: 28rpx;
  font-weight: 600;
  color: #333;
}
.qq-group-number {
  font-size: 24rpx;
  color: #666;
}
.copy-btn {
  padding: 12rpx 28rpx;
  background: linear-gradient(135deg, #20e2d7 0%, #f9fea5 100%);
  border-radius: 20rpx;
  display: flex;
  align-items: center;
  justify-content: center;
}
.copy-text {
  font-size: 24rpx;
  font-weight: 600;
  color: #333;
}
/* 版本号：编译时 manifest.json 里设的版本号 */
.app-version {
  display: flex;
  justify-content: center;
  padding: 8rpx 0 40rpx;
}
.app-version__text {
  font-size: 22rpx;
  color: rgba(153, 153, 153, 1);
}
</style>
