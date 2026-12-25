<template>
  <PageLayout>
    <view class="page">
      <view class="nav" :style="{ paddingTop: statusBarHeight + 'px', height: navHeight + 'px' }">
        <uni-icons
          type="left"
          size="large"
          color="#333"
          @click="goBack"
        />
        <text class="nav-title">个人信息修改</text>
      </view>

      <scroll-view scroll-y class="scroll-body">
        <!-- 头像 -->
        <view class="avatar-section">
          <view class="avatar-wrap" @click="pickAvatar">
            <image
              class="avatar"
              :src="avatarPreview || getUserAvatarSrc(user ?? undefined)"
              mode="aspectFill"
              @error="markAvatarFailed(user ?? undefined)"
            />
            <view class="edit-icon">
              <uni-icons type="compose" size="14" color="#fff" />
            </view>
          </view>
        </view>

        <view class="form">
          <!-- 用户名 -->
          <view class="field-card">
            <text class="field-label">用户名：</text>
            <input
              v-model="form.nickname"
              class="field-input"
              placeholder="请输入用户名"
              placeholder-class="ph"
              maxlength="30"
            />
          </view>

          <!-- 性别 picker -->
          <picker
            :range="GENDER_LABELS"
            :value="genderIndex"
            @change="onGenderChange"
          >
            <view class="field-card">
              <text class="field-label">性别：</text>
              <view class="field-right">
                <text class="field-value">{{
                  GENDER_LABELS[genderIndex]
                }}</text>
                <uni-icons type="right" size="8" color="#999" />
              </view>
            </view>
          </picker>

          <!-- 邮箱 -->
          <view class="field-card">
            <text class="field-label">邮箱：</text>
            <input
              v-model="form.email"
              class="field-input"
              placeholder="请输入邮箱"
              placeholder-class="ph"
              maxlength="128"
            />
          </view>

          <!-- 微信 -->
          <view class="field-card">
            <text class="field-label">微信：</text>
            <input
              v-model="form.wechat_id"
              class="field-input"
              placeholder="请输入微信号"
              placeholder-class="ph"
              maxlength="64"
            />
          </view>

          <!-- 生日 date picker -->
          <picker
            mode="date"
            :value="form.birthday"
            start="1900-01-01"
            :end="today"
            @change="onBirthdayChange"
          >
            <view class="field-card">
              <text class="field-label">生日：</text>
              <view class="field-right">
                <text class="field-value" :class="{ ph: !form.birthday }">{{
                  form.birthday || "请选择"
                }}</text>
                <uni-icons type="right" size="8" color="#999" />
              </view>
            </view>
          </picker>

          <!-- 国籍：选择器（存 ISO 3166-1 alpha-2 两位码）
               不能是自由输入：user_profiles.nationality 有 CHECK 约束
               （migrations/0055），只收 ISO 两位码；用户手输「中国」会被
               数据库拒绝，保存直接报错（2026-12-02 鸿蒙 QA 实测）。 -->
          <picker
            :range="nationalityOptions"
            range-key="name"
            :value="nationalityIndex"
            @change="onNationalityChange"
          >
            <view class="field-card">
              <text class="field-label">国籍：</text>
              <view class="field-right">
                <text class="field-value" :class="{ ph: !form.nationality }">{{
                  nationalityLabel
                }}</text>
                <uni-icons type="right" size="8" color="#999" />
              </view>
            </view>
          </picker>

          <!-- 兴趣标签：多选，最多 10 个 -->
          <view class="field-card field-card--block">
            <view class="field-label-row">
              <text class="field-label">兴趣标签：</text>
              <text class="field-hint">{{ selectedInterests.length }}/{{ INTERESTS_MAX_COUNT }}</text>
            </view>
            <view class="tag-wrap">
              <view
                v-for="tag in INTEREST_TAGS"
                :key="tag.code"
                class="tag"
                :class="{ 'tag--on': isInterestPicked(tag.code) }"
                :style="isInterestPicked(tag.code) ? { background: tag.color, borderColor: tag.color } : {}"
                @click="toggleInterest(tag.code)"
              >
                <text class="tag__text" :class="{ 'tag__text--on': isInterestPicked(tag.code) }">{{
                  tag.label
                }}</text>
              </view>
            </view>
            <text class="field-tip">选你平时爱听的风格，帮我们推荐更对的演出</text>
          </view>

          <!-- 其它 -->
          <view class="field-card">
            <text class="field-label">其它：</text>
            <input
              v-model="form.bio"
              class="field-input"
              placeholder="选填"
              placeholder-class="ph"
              maxlength="200"
            />
          </view>

          <!-- 手机号：只读，账号管理修改 -->
          <view
            class="field-card readonly-card"
            @click="nav('/pages/profile/account')"
          >
            <text class="field-label">手机号：</text>
            <view class="field-right">
              <text class="field-value" :class="{ ph: !user?.phone }">{{
                user?.phone || "前往账号管理绑定"
              }}</text>
              <uni-icons type="right" size="8" color="#ccc" />
            </view>
          </view>
        </view>
      </scroll-view>

      <view class="confirm-btn" :class="{ disabled: saving }" @click="save">
        <text class="confirm-text">{{ saving ? "保存中…" : "确认" }}</text>
      </view>
    </view>
  </PageLayout>
</template>

<script setup lang="ts">
import { ref, computed, onMounted } from "vue";

// 模板返回按钮：不能在模板里写 uni.navigateBack()，Vue 会把它解析成组件实例属性
function goBack() { goBackOrTab('/pages/profile/index'); }
import { onLoad } from "@dcloudio/uni-app";
import { useUserStore } from "@/stores/user";
import { userApi } from "@/api/user";
import { getNavBarMetrics } from "@/utils/system";
import { getUserAvatarSrc, markAvatarFailed } from "@/utils/avatar";
import { goBackOrTab } from "@/utils/pages";
import PageLayout from "@/components/PageLayout/index.vue";
import { INTEREST_TAGS, INTERESTS_MAX_COUNT } from "@/constants/interests";
import { COUNTRY_NAMES } from "@/constants/countries";
import { useDelayedRedirect } from '@/composables/useDelayedRedirect'

/** 延迟跳转：组件卸载时自动取消，避免用户自己返回后又被弹回 */
const { schedule: scheduleRedirect } = useDelayedRedirect()
const GENDER_LABELS = ["保密", "男", "女"];

const userStore = useUserStore();
const user = computed(() => userStore.user);
const statusBarHeight = ref(20);
const navHeight = ref(64); // 状态栏 + 导航栏总高
const saving = ref(false);
const avatarPreview = ref("");
let pendingFilePath = "";

const today = new Date().toISOString().slice(0, 10);

onLoad(() => {
  if (!userStore.isLoggedIn) {
    uni.showToast({ title: "请先登录", icon: "none" });
    scheduleRedirect('/pages/profile/index', 600);
  }
});

onMounted(() => {
  const metrics = getNavBarMetrics();
  statusBarHeight.value = metrics.statusBarHeight;
  navHeight.value = metrics.statusBarHeight + metrics.navBarHeight;
});

const form = ref({
  nickname: user.value?.nickname ?? "",
  email: user.value?.email ?? "",
  wechat_id: user.value?.wechat_id ?? "",
  birthday: user.value?.birthday ?? "",
  nationality: user.value?.nationality ?? "",
  bio: user.value?.bio ?? "",
});
// 显式 ref<number>：user.gender 是 0|1|2 字面量联合，直接 ref() 会把类型推成
// 0|1|2，导致 picker @change 里 `+e.detail.value`(number) 赋不进去。
// 提交时再 cast 回 0|1|2（见 save()）。
const genderIndex = ref<number>(user.value?.gender ?? 0);

/** 已选兴趣标签（event_genre code） */
const selectedInterests = ref<string[]>([...(user.value?.interests ?? [])]);
/** 用户是否动过标签：只有动过才提交，避免把没加载到的旧值当成「清空」写回去 */
const interestsDirty = ref(false);

function isInterestPicked(code: string): boolean {
  return selectedInterests.value.indexOf(code) >= 0;
}

/**
 * 勾选 / 取消一个兴趣标签。
 *
 * 超过上限时给提示而不是静默丢弃 —— 用户已经点了，
 * 静默不生效会被当成「App 卡了」。
 */
function toggleInterest(code: string) {
  const idx = selectedInterests.value.indexOf(code);
  if (idx >= 0) {
    selectedInterests.value.splice(idx, 1);
  } else {
    if (selectedInterests.value.length >= INTERESTS_MAX_COUNT) {
      uni.showToast({ title: `最多选 ${INTERESTS_MAX_COUNT} 个`, icon: "none" });
      return;
    }
    selectedInterests.value.push(code);
  }
  interestsDirty.value = true;
}

/**
 * picker 的 change 事件处理放在 script 而不是模板里：
 * 模板表达式不支持 TS 类型注解（`(e: X) => ...` 会解析失败），
 * 而不写注解又会让 e 退化成隐式 any 触发 TS7006。
 */
function onGenderChange(e: { detail: { value: string | number } }) {
  genderIndex.value = +e.detail.value;
}

function onBirthdayChange(e: { detail: { value: string } }) {
  form.value.birthday = e.detail.value;
}

// ── 国籍（ISO 两位码 + 中文名选择器）──────────────────────────
// form.nationality 存 code（与 DB 的 CHECK 约束一致）；展示用中文名。
// COUNTRY_NAMES 里 HK/MO/TW 都映射成「中国」（那是「城市·国家」场景的
// 折叠口径），国籍选择器里会出现四个同名「中国」⇒ 按中文名去重，
// 保留第一个 code（CN 排在最前，刚好留下 CN）。
const nationalityOptions = Object.entries(COUNTRY_NAMES)
  .filter(([, name], i, arr) => arr.findIndex(([, n]) => n === name) === i)
  .map(([code, name]) => ({ code, name }));
const nationalityIndex = computed(() => {
  const i = nationalityOptions.findIndex((o) => o.code === form.value.nationality);
  return i >= 0 ? i : 0;
});
/** 展示名：已知 code → 中文；存量脏数据（如「中国」原文）原样显示 */
const nationalityLabel = computed(() => {
  const v = form.value.nationality;
  if (!v) return "请选择";
  return COUNTRY_NAMES[v] || v;
});
function onNationalityChange(e: { detail: { value: string | number } }) {
  const opt = nationalityOptions[+e.detail.value];
  if (opt) form.value.nationality = opt.code;
}

function nav(url: string) {
  uni.navigateTo({ url });
}

async function pickAvatar() {
  uni.chooseImage({
    count: 1,
    sizeType: ["compressed"],
    sourceType: ["album", "camera"],
    success(res) {
      avatarPreview.value = res.tempFilePaths[0];
      pendingFilePath = res.tempFilePaths[0];
    },
    // ⚠️ 必须有 fail：用户拒绝相册/相机权限、或直接取消时，
    //   没有 fail 回调就**界面毫无反应也没有任何提示**（用户以为按钮坏了）。
    fail(err) {
      const msg = String((err as any)?.errMsg || '');
      if (/cancel/i.test(msg)) return;   // 用户主动取消，不提示
      uni.showToast({ title: '无法访问相册/相机，请检查系统权限设置', icon: 'none' });
    },
  });
}

async function save() {
  if (saving.value) return;
  saving.value = true;
  try {
    // 头像上传：后端 UploadAvatar 已自动将完整 URL 写入 DB，无需再传给 updateMe
    if (pendingFilePath) {
      await userApi.uploadAvatar(pendingFilePath);
      pendingFilePath = "";
    }

    await userApi.updateMe({
      nickname: form.value.nickname.trim() || undefined,
      gender: genderIndex.value as 0 | 1 | 2,
      email: form.value.email.trim() || undefined,
      wechat_id: form.value.wechat_id.trim() || undefined,
      birthday: form.value.birthday || undefined,
      nationality: form.value.nationality.trim() || undefined,
      bio: form.value.bio.trim() || undefined,
      // 只在用户动过标签时提交：未动过时传空数组会被后端当成「清空标签」
      ...(interestsDirty.value ? { interests: selectedInterests.value } : {}),
    });

    const fresh = await userApi.me();
    userStore.setUser(fresh);

    // 兜底：后端还没上 interests 支持时会把这段请求静默忽略，
    // 用户看到的现象是「保存成功但标签又没了」—— 直接说明原因，别让人以为 App 坏了。
    if (
      interestsDirty.value &&
      selectedInterests.value.length > 0 &&
      (fresh.interests?.length ?? 0) === 0
    ) {
      uni.showToast({ title: "标签需服务端更新后生效", icon: "none" });
      scheduleRedirect('/pages/profile/index', 1200);
      return;
    }

    uni.showToast({ title: "保存成功", icon: "success" });
    scheduleRedirect('/pages/profile/index', 800);
  } catch (err: any) {
    // request.ts 对 API 错误已弹 toast（含昵称重复提示）；仅兜底网络层异常
    if (err?.message && !err.message.includes("request")) {
      // API 错误 toast 已由 request.ts 处理，不重复弹
    } else {
      uni.showToast({ title: "网络错误，请重试", icon: "none" });
    }
  } finally {
    saving.value = false;
  }
}
</script>

<style scoped>
.page {
  min-height: 100vh;
  display: flex;
  flex-direction: column;
}

.nav {
  background: #fff;
  position: relative;
  display: flex;
  align-items: center;
  padding-left: 30rpx;
  padding-right: 30rpx;
  border-bottom: 1rpx solid rgba(236, 236, 236, 1);
  box-sizing: border-box;
}
.nav-title {
  position: absolute;
  left: 50%;
  transform: translateX(-50%);
  font-size: 34rpx;
  font-weight: 600;
  color: #333;
  white-space: nowrap;
}

.scroll-body {
  flex: 1;
  padding-bottom: 160rpx;
}

.avatar-section {
  display: flex;
  justify-content: center;
  padding: 50rpx 0 40rpx;
}
.avatar-wrap {
  position: relative;
  width: 180rpx;
  height: 180rpx;
}
.avatar {
  width: 100%;
  height: 100%;
  border-radius: 90rpx;
}
.edit-icon {
  position: absolute;
  bottom: 4rpx;
  right: 4rpx;
  width: 52rpx;
  height: 52rpx;
  border-radius: 26rpx;
  background: rgba(60, 60, 60, 0.75);
  display: flex;
  align-items: center;
  justify-content: center;
}

.form {
  padding: 0 30rpx;
  display: flex;
  flex-direction: column;
  gap: 20rpx;
}
.field-card {
  background: #fff;
  border-radius: 30rpx;
  border: 1rpx solid rgba(236, 236, 236, 1);
  box-shadow: 0 6rpx 20rpx rgba(0, 0, 0, 0.04);
  padding: 26rpx 30rpx;
  display: flex;
  align-items: center;
}
.field-label {
  font-size: 26rpx;
  color: #333;
  white-space: nowrap;
}
.field-input {
  flex: 1;
  font-size: 26rpx;
  color: #333;
  padding: 0;
  background: transparent;
}
.ph {
  color: #bbb;
}
.field-right {
  flex: 1;
  display: flex;
  align-items: center;
  justify-content: flex-end;
  gap: 16rpx;
}
.field-value {
  font-size: 26rpx;
  color: #333;
}

.readonly-card {
  opacity: 0.65;
}

/* 兴趣标签多选 */
.field-card--block {
  display: block;
}
.field-label-row {
  display: flex;
  align-items: baseline;
  justify-content: space-between;
}
.field-hint {
  font-size: 22rpx;
  color: #999;
}
.field-tip {
  display: block;
  font-size: 22rpx;
  color: #aaa;
  margin-top: 18rpx;
}
.tag-wrap {
  display: flex;
  flex-wrap: wrap;
  gap: 16rpx;
  margin-top: 20rpx;
}
.tag {
  padding: 10rpx 22rpx;
  border-radius: 30rpx;
  border: 1rpx solid rgba(236, 236, 236, 1);
  background: #f7f8fa;
}
.tag--on {
  border-width: 1rpx;
}
.tag__text {
  font-size: 24rpx;
  color: #666;
}
.tag__text--on {
  color: #fff;
  font-weight: 500;
}

.confirm-btn {
  position: fixed;
  /* ⚠️ 底部安全区：bottom 只有 40rpx(20px) < iOS Home Indicator(34px)，
     按钮下半部分落在系统手势区里 ⇒ 点的位置偏上就点不动。 */
  bottom: calc(40rpx + env(safe-area-inset-bottom));
  left: 30rpx;
  right: 30rpx;
  background: #fea500;
  border-radius: 50rpx;
  padding: 30rpx 0;
  text-align: center;
}
.confirm-btn.disabled {
  opacity: 0.6;
}
.confirm-text {
  font-size: 30rpx;
  font-weight: 600;
  color: #fff;
}
</style>
