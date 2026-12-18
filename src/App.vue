<script setup lang="ts">
import { onHide, onLaunch, onShow } from '@dcloudio/uni-app'
import { watch } from 'vue'
import { setAlarmOwner } from '@/utils/ticketAlarms'
import { useUserStore } from '@/stores/user'
import { setAuthExpiredHandler, setTokenRefreshedHandler, refreshSessionIfStale } from '@/utils/request'
import { ensureAuthStorageReady } from '@/utils/storage'
import { syncDefaultAvatars } from '@/utils/defaultAvatar'
import { eventPageFromShareURL } from '@/utils/eventShare'
import { hasPrivacyConsent, getPrivacyVersion, isNativePrivacyAgreed, savePrivacyConsent } from '@/utils/privacy'
import { syncAgreementsFromServer, getEffectivePrivacyVersion } from '@/utils/agreementContent'
import { flushAnalytics, initAnalytics, sessionDurationMs, track } from '@/utils/analytics'
import { ANALYTICS_EVENTS } from '@/constants/analytics'
import {
  initPush,
  syncPushToken,
  checkNotifyPermissionHint,
  pushCapability,
  handleHarmonyLaunchWant,
} from '@/composables/usePush'
import { useNotificationStore } from '@/stores/notification'
import { scheduleStartupUpdateCheck } from '@/utils/appUpdate'
import { syncXiaomiSubscribeState } from '@/utils/xiaomiSubscribe'
import { initLocale } from '@/utils/locale'
import { loadRegionDict } from '@/utils/regionDict'

const userStore = useUserStore()
const notifStore = useNotificationStore()

// 401 + refresh 失败时由 request.ts 回调；注入式避开 request ↔ userStore 循环依赖
setAuthExpiredHandler(() => {
  userStore.handleSessionExpired()
})

// 续期成功后同步 store 的内存 token 副本（storage 才是权威来源）
setTokenRefreshedHandler(() => {
  userStore.syncTokensFromStorage()
})

/**
 * 取得隐私政策同意之后才允许做的事情。
 *
 * ⚠️ 这一层是小米 / 华为应用商店的硬性要求：
 * 「用户同意隐私政策前不得收集任何个人信息、不得读取设备标识、不得申请敏感权限」。
 * 下面这几件事在"同意前"都会触碰设备标识，因此必须整体后置：
 *   · initPush() —— plus.push.addEventListener 会拉起 uni-push 厂商通道 SDK，
 *     小米 / 华为 SDK 在初始化阶段就会读设备标识去注册通道；
 *   · checkNotifyPermissionHint() —— 读系统信息判断 Android 版本；
 *   · bootstrapSession() —— 带 token 请求后端，附带设备与 IP 信息。
 *
 * ⚠️ 启动阶段只保留「隐私同意」这一个必须打断用户的弹窗。
 * 数据免责声明曾经在这里弹（首次启动），已改为常驻说明：
 * 见「关于我们 → 数据说明与侵权举报」、活动详情页底部、上传情报页提交区。
 * 理由：免责声明不需要用户授权任何能力，只是内容声明；
 * 放在启动时弹会与隐私弹窗、协议补签弹窗叠成多层 mask，
 * 用户还没看到任何内容就被拦三次，留存直接崩掉。
 */
let consentBootstrapped = false
async function afterPrivacyConsent() {
  if (consentBootstrapped) return
  consentBootstrapped = true

  // token 内存镜像：异步灌好 + 同步进 store。
  // 镜像读是异步的（uni.getStorage），不会触发请求链路禁用的同步原生调用；
  // 必须在 initPush 之前完成 —— 推送初始化链路上的 getAccessToken() 现在只读
  // 内存镜像，没灌好会误判成未登录（见 utils/storage.ts 文件头红线）。
  await ensureAuthStorageReady()
  userStore.hydrateFromStorage()
  watch(
    () => userStore.privacyGranted && userStore.isLoggedIn ? userStore.user?.id || '' : '',
    uid => setAlarmOwner(uid),
    { immediate: true, flush: 'sync' },
  )

  // 推送（uni-push 2.0）。未安装插件 / 开关关闭时为 no-op。
  // 通知触达的唯一通道：前台由 pushMessageReceived 回调刷新，
  // 后台由系统通知栏承接，客户端收到后回查 /notifications。
  //
  // 先打一行能力自检：真机调试时这一行就能判断「这台设备/这个包能不能收推送」，
  // 不用等到发现「后端一条 push-token 都没有」再回头猜。
  console.log('[App] push capability', pushCapability())
  initPush()
  checkNotifyPermissionHint()
  // 鸿蒙冷启动补跳：点击通知拉起 App 时，推送 payload 在启动参数（want）里，
  // onPushMessage 的 click 回调拿不到它，必须从这里读（详见 usePush 注释）。
  // 非鸿蒙端调用是空操作。
  handleHarmonyLaunchWant()

  // 仅在 storage 里有 access token 时做一次轻量验证:
  //   - 200 → 保持登录态
  //   - 401 → request.ts 自动 refresh;refresh 失败由 notifySessionExpired 弹强制 modal
  //   - 没 token → 什么都不做,保持未登录态,等用户主动触发
  // App 端没有 wx.login 这类免密登录手段,**绝不**做静默登录。
  await userStore.bootstrapSession()

  // 版本检查（全量升级 / 整包 APK）。
  //
  // 为什么放在这里而不是 onLaunch：检查更新要发网络请求，
  // 必须等用户同意隐私协议之后（合规硬线，见 utils/appUpdate.ts 的说明）。
  //
  // 为什么延迟 3s：启动瞬间网络最拥堵，且隐私弹窗可能正在关闭动画中，
  // 此时弹升级页会被 mask 遮住（用户看到"弹了个东西但点不动"）。
  scheduleStartupUpdateCheck()

  // ⚠️ **这里不再自动申请小米订阅授权**（2026-11 调整）：
  //   小米的订阅授权**每月只有 2 次机会**，用完就没了（小米不提供恢复接口），
  //   而「每次打开 App 就申请一次」会把用户的额度**白白耗掉** ——
  //   用户可能只是来翻一眼活动，并没有要开启提醒的意思。
  //   ⇒ 改为**用户主动触发**：
  //     · 订阅任何内容（偶像/城市/场馆/活动）时申请一次；
  //     · 首页 / 个人中心 / 订阅管理页常驻「系统推送提醒」入口，
  //       写明「每月可申请 2 次」，额度用完则引导去系统设置手动开启。
  //   入口见 components/PushRemindEntry。
}

// A share intent may arrive while the home page is still mounting or consent is pending.
let lastShareIntent = ''
let pendingSharePage: string | null = null
let openingSharePage = false

function openPendingSharePage() {
  if (!pendingSharePage || openingSharePage || !hasPrivacyConsent()) return
  const url = pendingSharePage
  openingSharePage = true
  setTimeout(() => {
    uni.navigateTo({
      url,
      success: () => { if (pendingSharePage === url) pendingSharePage = null },
      complete: () => { openingSharePage = false },
    })
  }, 0)
}

function readEventShareIntent() {
  // #ifdef APP-PLUS
  const raw = typeof plus !== 'undefined' ? plus.runtime.arguments : ''
  if (typeof raw === 'string' && raw !== lastShareIntent) {
    lastShareIntent = raw
    const target = eventPageFromShareURL(raw)
    if (target) pendingSharePage = target
  }
  // #endif
  openPendingSharePage()
}

// 隐私同意状态变化（老用户启动时已是 true）→ 触发上面的初始化
watch(
  () => userStore.privacyGranted,
  (granted: boolean) => {
    if (granted) {
      void afterPrivacyConsent()
      readEventShareIntent()
    }
  },
  { immediate: true },
)

onLaunch(async () => {
  // -1) 语言偏好：异步读 storage（禁同步原生调用，见下方 meta 崩溃说明），
  //    不 await、不阻塞启动；应用 vue-i18n locale 并刷新原生 tabBar 文案。
  void initLocale()

  // -0.5) 地区词典：城市/国家展示名的多语言数据源。
  //
  //    ⚠️ 不 await、不阻塞启动：词典只影响**地名展示**，
  //    拿不到时降级到包内静态表（行为与升级前一致：中文界面正常）。
  //    ⚠️ 必须在 initLocale 之后发起（词典按当前语言建表），
  //    但它内部自己会等词典加载完再决定用哪一档 ⇒ 并发调用是安全的。
  void loadRegionDict()

  // 0) 调试覆盖的接口地址（仅调试构建有效）：
  //    必须在**任何网络请求之前**把覆盖值读进内存，
  //    否则首个请求会先用构建期地址打一发。
  //
  //    ⚠️ 为什么必须在这里读、而不是让 request.ts 每次读：
  //    uni.getStorageSync 在 App 端是**同步**原生调用（plus.storage.getItem），
  //    会阻塞 JS 线程；App 运行时在 JS 线程被阻塞期间收到原生回调就会崩
  //    （"Cannot read property 'meta' of undefined"，2026-12-02 真机复现）。
  //    ⇒ 请求路径里只读内存缓存，storage 只在启动时读这一次。
  // 1) 埋点会话初始化：生成 session_id、标记首次安装。
  //    注意：此时**还没有**隐私同意，所以 track() 只会把 app_launch 暂存在内存里，
  //    真正上报要等到用户同意之后（SDK 内部有门控）。
  initAnalytics()
  track(ANALYTICS_EVENTS.APP_LAUNCH)

  // 0) 默认头像本地化：每天首次冷启动静默从 OSS 覆盖一份到本地缓存。
  //    包内已有一份兜底，本次调用不 await、不阻塞启动；失败就用包内那份。
  //    只下载静态图片，不带任何设备标识，属于"同意前可做"的最小动作。
  syncDefaultAvatars()

  // 1) 隐私合规：首次启动 / 协议版本升级时必须先取得用户同意，
  //    在此之前业务层会拦截一切需要系统授权的 API（定位、通知等），
  //    推送 SDK 初始化、会话恢复也都挂在这个同意之后（见 afterPrivacyConsent）。
  //
  //    ⚠️ 首启的"同意"实际发生在**原生层**（src/androidPrivacy.json 的 prompt:"template"，
  //    原生模板弹窗在 splash 界面挡住应用，用户点同意后才加载原生插件与三方 SDK）。
  //    JS 跑到这里时原生那边已经是"已同意"→ 只需同步本地状态，
  //    **不要再弹自绘弹窗**：自绘弹窗出现在 SDK 初始化之后，会被检测引擎
  //    判成「未经用户同意即收集个人信息」（引擎1/引擎3 的报法）。
  if (!hasPrivacyConsent()) {
    // ⚠️ 必须区分「从未同意过」与「同意的是旧版本」两种情况：
    //   `plus.runtime.isAgreePrivacy()` 是**安装级布尔**（原生层不知道版本号），
    //   它为 true 只代表「用户当年点过同意」，**不代表用户看过当前这一版正文**。
    //   早期实现无条件 savePrivacyConsent()，而 savePrivacyConsent 记录的是
    //   「当前生效版本」⇒ 协议版本一升级，用户从没看过新版正文，
    //   App 却已经记成「已同意新版」并立即按新版采集设备标识。
    //   ⇒ 版本不一致时必须走自绘弹窗重新征求（policy_updated 文案）。
    const localVersion = getPrivacyVersion()
    const effectiveVersion = getEffectivePrivacyVersion()
    const versionMatches = !localVersion || localVersion === effectiveVersion
    if (isNativePrivacyAgreed() && versionMatches) {
      savePrivacyConsent()
      userStore.markPrivacyConsented()
      // 本次启动**新取得**同意（原生模板弹窗）→ 记一条隐私同意事件。
      // 老用户启动时已有同意，不记（否则「同意次数」会被启动次数淹没，看不出真实转化）。
      track(ANALYTICS_EVENTS.PRIVACY_CONSENT, { version: getPrivacyVersion() })
    } else {
      userStore.openPrivacyPopup(localVersion ? 'policy_updated' : 'app_launch')
    }
  }

  // 2) 拉取服务端的最新协议正文与版本号（权威来源是服务端，包内那份只是兜底）。
  //    不 await、不阻塞启动：
  //      · 拉取失败（离线 / 后端未部署）→ 沿用包内版本，静默降级；
  //      · 拉到更新版本 → 隐私政策版本变化，此前对旧版本的同意失效，需要重新征求。
  //    同意状态与版本号的耦合见 utils/agreementContent.ts 与 utils/privacy.ts。
  void syncAgreementsFromServer()
    .then((r) => {
      if (!r.fetched || !r.changed.length) return
      if (!r.privacyChanged) return
      if (!getPrivacyVersion()) {
        // 用户此前从未同意过：隐私弹窗已经开着，用户点「同意」时记录的就是
        // 当前生效版本，不需要再弹一次（否则会连弹两遍）。
        return
      }
      // 用户曾同意过，但同意的是旧版本 → 该同意已随版本更新失效，重新征求。
      userStore.invalidatePrivacyConsent()
      userStore.openPrivacyPopup('policy_updated')
    })
    .catch((e) => console.warn('[App] 同步协议版本失败', e))
})

onShow(async () => {
  readEventShareIntent()
  // 回到前台：补一次 cid 上报（厂商通道在冷启动后可能才真正注册成功），
  // 并把冷启动时缓存的「通知点击」补跳掉。
  // 未取得隐私政策同意前不得上报 cid（会带设备标识），这里直接跳过。
  if (hasPrivacyConsent()) {
    await syncPushToken()
    // 鸿蒙热启动补跳：App 在后台时点击通知走 onNewWant，
    // 推送 payload 随新的启动参数进来，在这里读取并跳转（非鸿蒙端为空操作）。
    handleHarmonyLaunchWant()
  }
  // 滑动续期：距上次续期满 24 小时就主动换一次 token，
  // 把 refresh 的有效期重置为「当天 + 60 天」—— 只要 60 天内打开过 App，
  // 登录态就始终有效；超过 60 天没打开才需要重新登录。
  // 续期失败不阻断：后续请求会走 401 → 强制登录流程。
  if (hasPrivacyConsent() && userStore.isLoggedIn) {
    void syncXiaomiSubscribeState()
    void refreshSessionIfStale()
  }
  // 通知兜底同步：uni-push 只在「收到推送的那一瞬间」触发前台回调，
  // 而 VITE_PUSH_ENABLED=false / 插件缺失时回调根本不会注册（此时无任何实时通道）。
  // 因此回前台固定回查一次通知接口，保证角标不会长时间失真。
  if (userStore.isLoggedIn) notifStore.refreshAfterPush()
})

onHide(() => {
  // 进后台由系统通知栏承接触达，无需任何额外动作。
  // 原先此处会断开通知 WebSocket —— 该通道已随方案调整下线。
  // 埋点：本次会话结束（切后台），带上会话时长
  track(ANALYTICS_EVENTS.SESSION_END, { duration_ms: sessionDurationMs() })
  // 切后台时把待上报的埋点队列尽快送出去：
  // App 被系统杀掉时进程内的定时器不会再跑，队列要留在本地等下次启动才补报。
  flushAnalytics()
})
</script>

<template>
  <!--
    全局 LoginModal / PrivacyPopup 不在这里挂载（App.vue 的 template 不参与页面栈渲染），
    由 src/components/PageLayout/index.vue 在每个页面里挂一次。
  -->
  <view class="app-root" />
</template>

<style>
/* 全局样式 */

/* 强制设置所有全局弹窗的 z-index，确保覆盖页面 header (z-index: 100) */
.login-popup-high-zindex,
.privacy-popup-high-zindex,
.notification-popup-high-zindex {
  z-index: 9999 !important;
}

page .uni-popup {
  z-index: 9999 !important;
}

/*
 * uni 内置 toast / modal 在 H5 端只有 z-index 999（见 node_modules/@dcloudio/uni-h5/style/api/*.css），
 * 会被上面 9999 的业务遮罩完全盖住：登录框里报验证码错误「只有日志没有界面提示」、
 * CityPicker 的定位授权 uni.showModal 点了没反应，都是这个原因。
 *
 * 系统级提示必须盖在业务遮罩之上，这里统一提到 10000。
 * 注意不能加 page 前缀：uni-toast / uni-modal 挂在 body 下，不在 uni-page-body 内。
 * App 端走原生实现（没有这两个标签），规则自然不生效。
 */
uni-toast,
uni-modal {
  z-index: 10000 !important;
}
</style>
