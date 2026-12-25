<template>
  <PageLayout>
    <view class="page">
      <view class="nav" :style="{ paddingTop: statusBarHeight + 'px' }">
        <uni-icons type="left" size="large" color="#333" @click="goBack" />
        <text class="nav-title">{{ DEBUG_BUILD ? '调试面板' : '环境切换' }}</text>
      </view>

      <scroll-view scroll-y class="scroll-body">
        <!-- 后端地址（始终显示：调试版与发布版都能切环境） -->
        <view class="section-card">
          <text class="section-title">后端地址</text>
          <text class="label">当前生效</text>
          <text class="value">{{ currentBaseUrl }}</text>
          <text class="label">构建默认值</text>
          <text class="value value--muted">{{ defaultBaseUrl }}</text>
          <text class="label">环境</text>
          <text class="value">{{ versionLabel }}</text>
          <text v-if="isOverridden" class="warn">已切换到自定义地址（重启 App 后仍然生效）</text>

          <view class="chip-row">
            <text class="chip" @tap="applyPreset(PRESET_PRODUCTION)">生产 v2</text>
            <text class="chip" @tap="applyPreset(PRESET_TEST)">测试环境</text>
            <text class="chip" @tap="resetToDefault">恢复默认</text>
          </view>

          <input
            v-model="customUrl"
            class="url-input"
            type="text"
            placeholder="自定义地址，如 https://api.idolact.cn/api/v1"
          />
          <text class="action-btn" @tap="applyCustom">应用自定义地址</text>
          <text class="hint">
            切换后立即生效（下次请求就用新地址）。换服务器后旧 token 失效，需重新登录。
          </text>
        </view>

        <!-- 以下是深度调试区块：只在调试/开发构建里存在。
             用条件编译（DEBUG 宏，由 vite.config.ts 按 VITE_DEBUG_ENABLED 注入）
             而不是运行时 v-if —— 后者会把「构建信息 / 登录态」这些模板文本
             也打进发布包。DEBUG 宏在 .env.prod=false 时不存在，整段不进包。 -->
        <!-- #ifdef DEBUG -->
        <!-- 连通性 -->
        <view class="section-card">
          <text class="section-title">连通性测试</text>
          <text class="hint">探测 GET {{ PROBE_PATH }}（公开只读接口）</text>
          <text class="action-btn" :class="{ 'action-btn--off': probing }" @tap="runProbe">
            {{ probing ? '测试中…' : '测试当前地址' }}
          </text>
          <text v-if="probeResult" class="probe" :class="{ 'probe--ok': probeOk, 'probe--fail': probeFail }">
            {{ probeResult }}
          </text>
        </view>

        <!-- 构建信息 -->
        <view class="section-card">
          <text class="section-title">构建信息</text>
          <view class="kv-row">
            <text class="kv-label">App 版本</text>
            <text class="kv-value">{{ appVersion || APP_VERSION_NAME }}</text>
          </view>
          <view class="kv-row">
            <text class="kv-label">构建模式</text>
            <text class="kv-value">{{ buildMode }}</text>
          </view>
          <view class="kv-row">
            <text class="kv-label">调试构建</text>
            <text class="kv-value">{{ DEBUG_BUILD ? '是' : '否' }}</text>
          </view>
          <view class="kv-row">
            <text class="kv-label">系统</text>
            <text class="kv-value">{{ systemInfo }}</text>
          </view>
        </view>

        <!-- 登录态 -->
        <view class="section-card">
          <text class="section-title">登录态</text>
          <view class="kv-row">
            <text class="kv-label">当前账号</text>
            <text class="kv-value">{{ loginState }}</text>
          </view>
          <text class="action-btn" @tap="clearLoginState">清除登录态</text>
          <text class="hint">切到另一台服务器后，旧 token 不被认可，建议先清再登录。</text>
        </view>
        <!-- #endif -->
      </scroll-view>
    </view>
  </PageLayout>
</template>

<script setup lang="ts">
import { computed, ref } from 'vue'
import PageLayout from '@/components/PageLayout/index.vue'
import { getStatusBarHeight } from '@/utils/system'
import { getAppVersion, safeGetSystemInfo } from '@/utils/device'
import { goBackOrTab } from '@/utils/pages'
import { APP_VERSION_NAME } from '@/constants/appInfo'
import { DEBUG_BUILD } from '@/utils/env'
import {
  clearApiBaseUrl,
  getApiBaseUrl,
  getApiBaseUrlOverride,
  getDefaultApiBaseUrl,
  setApiBaseUrl,
} from '@/utils/apiBase'
import { getVersionLabel } from '@/utils/versionChannel'
import { probeApi } from '@/api/debug'
import { useUserStore } from '@/stores/user'

/**
 * 调试页（现在叫「环境切换」也行）在**所有构建**里都存在。
 *
 * 路由在 src/pages.json 里始终注册 —— 「切换后端地址」的能力
 * 不依赖构建模式，调试版与发布版都能连点版本号进来切环境。
 *
 * 页面里分两层：
 *   · 「后端地址」区块 —— 始终显示（切换环境是核心能力）；
 *   · 「连通性测试 / 构建信息 / 登录态」区块 —— 只在调试/开发构建里显示
 *     （VITE_DEBUG_ENABLED，.env.dev=true / .env.prod=false）。
 */

/** 预设地址：生产 v2 隔离栈 / 测试环境（香港，DNS 指向 47.113.177.46） */
const PRESET_PRODUCTION = 'https://api.idoltrail.com/api/v1'
const PRESET_TEST = 'https://api.idolact.cn/api/v1'

/** 探测路径（与 api/debug.ts 保持一致，仅用于页面展示） */
const PROBE_PATH = '/events/cities'

const statusBarHeight = ref(getStatusBarHeight())
const userStore = useUserStore()

/** 当前生效的接口地址（覆盖优先） */
const currentBaseUrl = ref(getApiBaseUrl())
/** 环境标签（正式版 / 测试版）：跟着当前地址实时变化 */
const versionLabel = ref(getVersionLabel())
/** 构建期写入的默认地址 */
const defaultBaseUrl = getDefaultApiBaseUrl()
/** 是否处于「覆盖」状态（用 ref 而非 computed：覆盖值存在 storage 里，不是响应式数据） */
const isOverridden = ref(!!getApiBaseUrlOverride())
/** 自定义地址输入框 */
const customUrl = ref('')

const buildMode = import.meta.env.MODE
const appVersion = ref(getAppVersion())

const systemInfo = computed(() => {
  const sys = safeGetSystemInfo()
  const os = sys.osName || sys.platform || '未知'
  const version = sys.osVersion || sys.system || ''
  const model = sys.model || ''
  return [os, version, model].filter(Boolean).join(' / ')
})

const loginState = computed(() => {
  const user = userStore.user
  if (!user) return '未登录'
  return user.nickname || user.phone || `uid=${user.id}`
})

function goBack() {
  goBackOrTab('/pages/profile/index')
}

/** 刷新页面上的地址展示 */
function refreshBaseUrl() {
  currentBaseUrl.value = getApiBaseUrl()
  isOverridden.value = !!getApiBaseUrlOverride()
  customUrl.value = ''
  // 环境标签跟着地址走：切到测试服 → 测试版，切回正式 → 正式版
  versionLabel.value = getVersionLabel()
}

// API 地址与会话必须同时切换，禁止把旧账号的请求发往新环境。
function switchEnvironment(url: string) {
  const previous = getApiBaseUrl()
  if (url) setApiBaseUrl(url)
  else clearApiBaseUrl()
  if (previous !== getApiBaseUrl()) userStore.clear()
  refreshBaseUrl()
}

function applyPreset(url: string) {
  switchEnvironment(url)
  uni.showToast({ title: '已切换地址', icon: 'none' })
}

function applyCustom() {
  const value = String(customUrl.value || '').trim()
  if (!value) {
    uni.showToast({ title: '请输入地址', icon: 'none' })
    return
  }
  if (!/^https?:\/\//i.test(value)) {
    uni.showToast({ title: '地址需以 http:// 或 https:// 开头', icon: 'none' })
    return
  }
  switchEnvironment(value)
  uni.showToast({ title: '已应用', icon: 'none' })
}

function resetToDefault() {
  switchEnvironment('')
  uni.showToast({ title: '已恢复默认', icon: 'none' })
}

// ── 连通性测试 ──
const probing = ref(false)
const probeResult = ref('')
const probeOk = ref(false)
const probeFail = ref(false)

async function runProbe() {
  if (probing.value) return
  probing.value = true
  probeResult.value = ''
  probeOk.value = false
  probeFail.value = false
  try {
    const result = await probeApi(getApiBaseUrl())
    probeResult.value = result.message
    probeOk.value = result.ok
    probeFail.value = !result.ok
  } finally {
    probing.value = false
  }
}

/** 清掉本地登录态（切服务器后重新登录用） */
function clearLoginState() {
  userStore.clear()
  uni.showToast({ title: '已清除登录态', icon: 'none' })
}
</script>

<style scoped>
.page {
  background: #f7f7f8;
  min-height: 100vh;
}
.nav {
  display: flex;
  align-items: center;
  gap: 20rpx;
  padding: 18rpx 30rpx 20rpx;
  background: #fff;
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
.section-card {
  margin: 24rpx 30rpx;
  padding: 24rpx 30rpx;
  background: #fff;
  border-radius: 24rpx;
  border: 1rpx solid rgba(236, 236, 236, 1);
}
.section-title {
  display: block;
  font-size: 28rpx;
  font-weight: 600;
  color: rgba(51, 51, 51, 1);
  margin-bottom: 16rpx;
}
.label {
  display: block;
  font-size: 22rpx;
  color: rgba(153, 153, 153, 1);
  margin-top: 8rpx;
}
.value {
  display: block;
  font-size: 26rpx;
  color: rgba(51, 51, 51, 1);
  word-break: break-all;
  margin-bottom: 8rpx;
}
.value--muted {
  color: rgba(153, 153, 153, 1);
  font-size: 24rpx;
}
.warn {
  display: block;
  margin-top: 8rpx;
  font-size: 22rpx;
  color: #e64340;
}
.chip-row {
  display: flex;
  flex-wrap: wrap;
  gap: 16rpx;
  margin-top: 20rpx;
}
.chip {
  padding: 10rpx 24rpx;
  border-radius: 100rpx;
  border: 1rpx solid rgba(254, 165, 0, 0.4);
  color: rgba(254, 165, 0, 1);
  font-size: 24rpx;
}
.url-input {
  margin-top: 20rpx;
  height: 76rpx;
  padding: 0 20rpx;
  border-radius: 16rpx;
  background: rgba(245, 245, 245, 1);
  font-size: 24rpx;
  color: rgba(51, 51, 51, 1);
}
.action-btn {
  display: block;
  margin-top: 20rpx;
  padding: 18rpx 0;
  text-align: center;
  border-radius: 100rpx;
  background: linear-gradient(135deg, rgba(254, 165, 0, 1) 0%, rgba(255, 210, 0, 1) 100%);
  color: #fff;
  font-size: 26rpx;
  font-weight: 600;
}
.action-btn--off {
  opacity: 0.6;
}
.hint {
  display: block;
  margin-top: 14rpx;
  font-size: 22rpx;
  line-height: 1.6;
  color: rgba(153, 153, 153, 1);
}
.probe {
  display: block;
  margin-top: 16rpx;
  font-size: 24rpx;
  color: rgba(51, 51, 51, 1);
}
.probe--ok {
  color: #2ba471;
}
.probe--fail {
  color: #e64340;
}
.kv-row {
  display: flex;
  justify-content: space-between;
  align-items: center;
  padding: 10rpx 0;
}
.kv-label {
  font-size: 24rpx;
  color: rgba(153, 153, 153, 1);
}
.kv-value {
  font-size: 24rpx;
  color: rgba(51, 51, 51, 1);
  max-width: 60%;
  text-align: right;
  word-break: break-all;
}
</style>
