// Pinia store：用户登录态
import { defineStore } from 'pinia'
import { useHomeStore } from '@/stores/home'
import { ref, computed } from 'vue'
import type {
  User,
  PhoneLoginResponse,
  AppleLoginResponse,
  OneKeyLoginResponse,
  AuthTokens
} from '@/types/auth'
import { authApi } from '@/api/auth'
import { changeSession, request, resetSessionExpiredNotice, sessionVersion } from '@/utils/request'
import { readPrivacyConsent, clearPrivacyConsent } from '@/utils/privacy'
import { captureCurrentPage, restorePage, type PageSnapshot } from '@/utils/pages'
import {
  getDeviceId,
  getDeviceType,
  getDeviceModel,
  getOsVersion,
  getAppVersion,
} from '@/utils/device'
import {
  getAccessToken,
  getRefreshToken,
  setTokens,
  clearTokens,
  getCachedUser,
  setCachedUser,
  clearCachedUser,
  ensureAuthStorageReady,
  setReturnTo,
  getReturnTo,
  clearReturnTo,
} from '@/utils/storage'
import { useNotificationStore } from '@/stores/notification'
import { useSubscribeStore } from '@/stores/subscribe'
import { useEventStore } from '@/stores/event'
import { syncPushToken, unbindPushToken, resetPushTokenBinding } from '@/composables/usePush'
import { track, clearAnalyticsQueue } from '@/utils/analytics'
import { clearLocatedCity } from '@/utils/location'
import { ANALYTICS_EVENTS } from '@/constants/analytics'

export interface LoginModalOptions {
  /** 是否允许关闭（true=用户可点 × 或"暂不登录"；false=强制登录） */
  dismissible?: boolean
  /** 唤起原因，便于埋点 */
  reason?: string
  /** 登录成功回调（业务代码可在 onSuccess 里 await 后续操作） */
  onSuccess?: () => void | Promise<void>
  /** 用户取消（点 ×、暂不登录、系统返回） */
  onCancel?: () => void
}

export const useUserStore = defineStore('user', () => {
  const accessToken = ref(getAccessToken())
  const refreshToken = ref(getRefreshToken())
  const user = ref<User | null>(getCachedUser())
  const isNew = ref(false)
  const agreementRequired = ref(false)
  const missingAgreements = ref<string[]>([])

  // ── 全局登录弹窗状态 ──
  const showLoginModal = ref(false)
  const loginModalOptions = ref<LoginModalOptions>({})
  /**
   * 弹窗打开期间的**排队**请求。
   * 早期实现直接用 requireLogin 的 opts 覆盖 loginModalOptions，导致弹窗期间第二次
   * 调用时前一个调用方的 onSuccess 丢失，其 `await withLogin(...)` 永不 settle，
   * 页面上表现为按钮永久转圈且无法恢复。
   */
  const loginQueue = ref<LoginModalOptions[]>([])

  // ── 全局隐私弹窗状态（App 首次启动 / 协议升级时置 true） ──
  const showPrivacyPopup = ref(false)
  /**
   * 弹窗触发原因：
   *   · app_launch     —— 首次启动或尚未取得同意；
   *   · login_required —— 登录流程要求先同意；
   *   · privacy_event  —— 用户在设置里主动查看/重签；
   *   · policy_updated —— 服务端下发了新版本隐私政策，需要重新征求同意。
   */
  const privacyPopupReason = ref<'app_launch' | 'login_required' | 'privacy_event' | 'policy_updated'>('app_launch')

  /**
   * 全局浮层抑制标记：协议详情页打开期间为 true。
   *
   * 为什么需要它：PageLayout 在**每个页面**都挂了一份 PrivacyPopup / LoginModal 实例，
   * 而弹窗的开关状态在 store 里是全局的。从弹窗里点《隐私政策》跳到协议详情页时，
   * 新页面会再挂一个实例，watch 到 showPrivacyPopup 仍为 true → **同一次进入弹两遍**
   * （用户反馈"打开 App 跳出阅读隐私政策，弹窗跳两次"）。
   *
   * 抑制期间：PrivacyPopup / LoginModal 都不响应 store 的打开动作；
   * 协议页 onUnload 时解除抑制，若用户仍未同意隐私政策则重新拉起弹窗。
   */
  const globalOverlaySuspended = ref(false)

  /**
   * 隐私政策是否已取得同意（响应式镜像）。
   *
   * 初始值直接读本地 storage：老用户启动时已经是 true，App.vue 的 watch 会
   * 立即触发"同意后的初始化"；新用户则是 false，等 PrivacyPopup 里点同意后
   * 由 markPrivacyConsented() 置 true。
   *
   * 为什么要响应式：小米 / 华为应用商店的硬性要求是
   * **用户同意隐私政策前不得收集任何个人信息、不得读取设备标识**。
   * 而 uni-push 的 SDK 初始化（plus.push.addEventListener）会连带拉起
   * 小米 / 华为厂商通道 SDK，它们在初始化阶段就会读取设备标识去注册通道。
   * 因此推送初始化、会话恢复、免责声明弹窗都必须挂在这个状态之后。
   */
  const privacyGranted = ref(readPrivacyConsent())

  function markPrivacyConsented() {
    privacyGranted.value = true
  }

  function suspendGlobalOverlay() {
    globalOverlaySuspended.value = true
  }

  function resumeGlobalOverlay() {
    globalOverlaySuspended.value = false
  }

  // isLoggedIn 增加 !agreementRequired 条件:
  // "半登录态"(access_token 拿到了但协议没签完)对业务页面仍按"未登录"处理,
  // 这样 requireLogin / 页面 guard 还能正确把用户拦在协议补签流程里。
  const isLoggedIn = computed(
    () => !!accessToken.value && !!user.value && !agreementRequired.value,
  )

  /**
   * setLoginPayload 同时服务手机号登录与 Apple 登录 —— 两个响应结构完全一致。
   */
  function setLoginPayload(p: PhoneLoginResponse | AppleLoginResponse | OneKeyLoginResponse) {
    // 取消原来"needSign 时不写盘 token"的设计 —— 协议补签请求(/auth/agreement)需要带 token,
    // 不写盘会导致 401。改为:token 总是写到 storage 和内存,
    // 但 isLoggedIn 仍为 false(因为 agreementRequired=true),业务页面会按未登录处理。
    // 协议签完后,setAgreementOK() 会把 agreementRequired 关掉,isLoggedIn 自然变 true。
    if (user.value && user.value.id !== p.user.id) {
      useSubscribeStore().reset()
      useNotificationStore().reset()
      useEventStore().invalidateUserScopedCache()
      useHomeStore().invalidate()
      resetPushTokenBinding()
      clearAnalyticsQueue()
    }
    changeSession()
    setTokens(
      p.access_token,
      p.refresh_token,
      p.access_expires_in,
      p.refresh_expires_in,
    )
    setCachedUser(p.user)
    accessToken.value = p.access_token
    refreshToken.value = p.refresh_token
    user.value = p.user
    isNew.value = p.is_new
    agreementRequired.value = p.agreement_required
    missingAgreements.value = p.missing_agreements || []
    // 新会话建立:解除 request.ts 的"会话过期已通知"去重锁,
    // 否则本次会话内再次 401 时不会再弹强制登录。
    resetSessionExpiredNotice()
  }

  function setTokensOnly(t: AuthTokens) {
    changeSession()
    setTokens(
      t.access_token,
      t.refresh_token,
      t.access_expires_in,
      t.refresh_expires_in,
    )
    accessToken.value = t.access_token
    refreshToken.value = t.refresh_token
    resetSessionExpiredNotice()
  }

  function setUser(u: User) {
    setCachedUser(u)
    user.value = u
  }

  function setAgreementOK() {
    agreementRequired.value = false
    missingAgreements.value = []
    // token 的权威来源是 storage（request.ts 续期成功时会就地更新它），
    // 这里把内存副本同步过来即可。
    //
    // ⚠️ 不要再用内存副本回写 storage：内存是登录那一刻的快照，
    // 而续期后 storage 里的 refresh token 已被服务端轮转（旧的立即失效），
    // 回写会把旧 token 塞回去 → 下一次 refresh 必然失败 → 用户被强制踢下线。
    syncTokensFromStorage()
    // 补签协议前 isLoggedIn 为 false，syncPushToken 会在入口直接 return，
    // 导致这批用户的 cid 一直不上报、推送不可达（只有下次切后台才会补报）。
    // 协议签完 isLoggedIn 已转 true，这里必须补一次。
    syncPushToken().catch(() => {})
  }

  /**
   * 从 storage 同步 token 到内存。
   *
   * 由 App.vue 在 request.ts 续期成功后调用（注入式回调），
   * 保证内存副本不会拿着已失效的旧 token。
   */
  function syncTokensFromStorage() {
    accessToken.value = getAccessToken()
    refreshToken.value = getRefreshToken()
  }

  /**
   * 启动时把内存镜像里的登录态灌进 store（幂等）。
   *
   * 镜像改异步加载后（utils/storage.ts 顶部红线），store 创建时读到的是空值；
   * 由 App.vue 隐私同意后 / bootstrapSession 入口各调一次（都已先 await
   * ensureAuthStorageReady）。只填空位，不覆盖登录流程刚写入的新值。
   */
  function hydrateFromStorage() {
    if (!accessToken.value) accessToken.value = getAccessToken()
    if (!refreshToken.value) refreshToken.value = getRefreshToken()
    if (!user.value) user.value = getCachedUser()
  }

  // ── 登录弹窗控制 ──
  /**
   * 统一执行调用方的 onSuccess：吞掉异常，避免 App release 包里出现
   * 无提示的未处理 Promise reject（调用方几乎全传 async 函数）。
   */
  function runOnSuccess(cb?: () => void | Promise<void>): void {
    if (!cb) return
    try {
      const r = cb()
      if (r && typeof (r as Promise<void>).catch === 'function') {
        void (r as Promise<void>).catch((e) => {
          console.error('[userStore] onSuccess error', e)
        })
      }
    } catch (e) {
      console.error('[userStore] onSuccess error', e)
    }
  }

  /**
   * 业务调用：未登录则弹全局登录框；已登录则同步执行 onSuccess
   * @returns true=已登录或登录成功；false=用户取消
   */
  function requireLogin(opts: LoginModalOptions = {}): boolean {
    // dismissible 默认 true：省略整个 opts 与只传 reason 两种写法必须等价
    const normalized: LoginModalOptions = { dismissible: true, ...opts }
    if (isLoggedIn.value) {
      runOnSuccess(normalized.onSuccess)
      return true
    }
    if (showLoginModal.value) {
      // 弹窗已开着 → 排队，不覆盖当前回调
      loginQueue.value = [...loginQueue.value, normalized]
      return false
    }
    loginModalOptions.value = normalized
    showLoginModal.value = true
    return false
  }

  /** 队列里还有请求时，把弹窗切到下一个；否则彻底收起 */
  function advanceLoginQueue() {
    const next = loginQueue.value[0]
    if (!next) {
      loginModalOptions.value = {}
      showLoginModal.value = false
      return
    }
    loginQueue.value = loginQueue.value.slice(1)
    loginModalOptions.value = next
    if (!showLoginModal.value) showLoginModal.value = true
  }

  /** LoginModal 内部调用：登录成功 → 关弹窗 → 触发 onSuccess → 401 回跳 */
  async function notifyLoginSuccess() {
    const cb = loginModalOptions.value.onSuccess
    showLoginModal.value = false
    loginModalOptions.value = {}
    if (cb) {
      try {
        await cb()
      } catch (e) {
        console.error('[userStore] onSuccess callback error', e)
      }
    }
    // 登录已经成功，排队的请求不必再弹一次登录框，直接执行
    const queued = loginQueue.value
    loginQueue.value = []
    for (const item of queued) {
      try {
        await item.onSuccess?.()
      } catch (e) {
        console.error('[userStore] queued onSuccess error', e)
      }
    }
    // 登录成功后把本机 cid 上报给后端，建立 App 推送通道
    syncPushToken().catch(() => {})
    // 通知权限不在这里申请（2026-11-20 起）：启动/登录不打扰，
    // 统一由常驻的「系统推送提醒」卡片（PushRemindEntry）按需引导。
    // 401 回跳：仅在 storage 里有 snapshot 时执行；冷启动 / 普通 requireLogin 没有
    const snap = getReturnTo<PageSnapshot>()
    if (snap) {
      clearReturnTo()
      restorePage(snap)
    }
  }

  /** LoginModal 内部调用：用户取消/关闭 → 触发 onCancel → 推进队列 */
  function closeLoginModal() {
    const cb = loginModalOptions.value.onCancel
    showLoginModal.value = false
    loginModalOptions.value = {}
    cb?.()
    advanceLoginQueue()
  }

  /**
   * request.ts 在 401 + refresh 失败时调用：
   * 1) 抓当前页面快照存 storage
   * 2) 清掉 token / user
   * 3) 弹强制登录 modal；登录成功后由 notifyLoginSuccess 读 snapshot 回跳
   */
  function handleSessionExpired() {
    const snap = captureCurrentPage()
    if (snap) setReturnTo(snap)
    clear()
    requireLogin({ dismissible: false, reason: 'session_expired' })
  }

  /** PrivacyPopup 弹窗控制 */
  function openPrivacyPopup(
    reason: 'app_launch' | 'login_required' | 'privacy_event' | 'policy_updated' = 'app_launch',
  ) {
    privacyPopupReason.value = reason
    showPrivacyPopup.value = true
  }
  function closePrivacyPopup() {
    showPrivacyPopup.value = false
  }

  /**
   * 隐私政策版本升级后作废此前的同意。
   *
   * 场景：启动时从服务端拉到比包内更新的隐私政策版本，用户对旧版本的同意不再成立。
   * 这里清掉本地同意记录（含同意时间 —— 旧时间对应的是旧版本，留着会在协议页
   * 显示成「您已于 X 同意本协议」，与当前版本对不上），并把响应式镜像置回 false，
   * 让 App.vue 能重新拉起 PrivacyPopup 征求同意。
   */
  function invalidatePrivacyConsent() {
    clearPrivacyConsent()
    privacyGranted.value = false
  }

  function clear() {
    changeSession()
    clearTokens()
    clearCachedUser()
    accessToken.value = ''
    refreshToken.value = ''
    user.value = null
    isNew.value = false
    agreementRequired.value = false
    missingAgreements.value = []
    // 清空排队中的登录请求：登出后这些回调已无意义
    loginQueue.value = []
    // 联动清空订阅态,避免登出后脏数据。
    // 必须同步调用：早期版本用动态 import + .then()，clear() 返回时订阅态还没清空，
    // 同一 tick 内 isArtistSubscribed() 仍返回旧值；A 账号的在途响应还会回写覆盖 B 账号。
    // subscribe store 不 import user store，这条链不存在循环依赖，无需动态 import。
    useSubscribeStore().reset()
    // 通知列表 / 未读数 / 通知设置同样带用户私有语义，不清会串号：
    // 切号后角标与消息列表仍显示上一个账号的内容，通知设置页还会显示别人的开关。
    // notification store 不 import user store，同样无循环依赖，可同步调用。
    useNotificationStore().reset()
    // 活动详情/列表缓存里带 is_liked 等**用户相关字段**，不清会串号
    useEventStore().invalidateUserScopedCache()
    useHomeStore().invalidate()
    // 401 回跳快照也必须清：它记的是「上一个账号被踢出时想回的页面」。
    // 不清的话 A 账号 401 → 登出 → B 账号登录，仍会被带回 A 的页面。
    clearReturnTo()
    // 推送 cid 的去重状态必须跟着登录态一起失效：
    // 后端绑定行已随登出被删，若不复位，重新登录时 reportCid 会短路、不再上报，
    // ⇒ 新账号在服务端没有任何设备记录 ⇒ 再也收不到系统推送。
    resetPushTokenBinding()
    // 埋点队列同样带账号语义（A 账号期间产生的事件不能带着 B 的 token 上报）
    clearAnalyticsQueue()
    // 城市缓存也是本地态：换账号后应重新定位，而不是沿用上一个人的城市
    clearLocatedCity()
  }

  // 引导会话:
  // 1) 如果 storage 里有 access token → 调 /user/me 真实验证（顺手刷一下 user 缓存）
  //    - 200 → 登录有效
  //    - 401 → request.ts 自动 refresh + 重放;refresh 也救不回来 → notifySessionExpired 弹强制 modal
  // 2) 没有 token → 保持未登录态,**不**做任何静默登录（App 端没有免密登录手段）
  async function bootstrapSession(): Promise<boolean> {
    // token 现在走内存镜像（App 端禁止请求/回调链路里的同步原生读），
    // 冷启动时镜像未必已灌好 —— 先等它读完，再把登录态同步进 store，
    // 否则 storage 里有 token 也会被误判成未登录。
    await ensureAuthStorageReady()
    hydrateFromStorage()
    if (!accessToken.value) {
      // 没 token → 保持未登录态,等用户主动触发登录
      return false
    }
    try {
      // skipAuthRedirect: 冷启动时**不弹**强制登录框 —— 弹窗会挡住整个首页，
      // 用户还没做任何事就被要求登录，体验很差。这里只清理登录态，
      // 让用户在使用中自然触发登录（401 → notifySessionExpired → 强制 modal）。
      const me = await request<User>('/user/me', { skipAuthRedirect: true })
      setUser(me)
      resetSessionExpiredNotice()
      // 冷启动也要补一次 cid 上报（token 有效但 cid 可能是新拿到的）
      syncPushToken().catch(() => {})
      return true
    } catch (e: any) {
      const code = Number(e?.code ?? e?.errCode ?? 0)
      // ⚠️ 只有明确的「认证失效」码才登出。
      //   request.ts 的 refresh 分支在确认会话过期时 reject 的是 bizError('登录已过期', 40102)，
      //   断网 / 超时 / 5xx 则 reject code=0 的「服务暂时不可用」⇒ 走下面的临时不可用分支，
      //   保留本地会话供下次恢复（避免一次抖动就清掉有效 token）。
      if (![401, 40101, 40102].includes(code)) {
        // 断网、超时和服务端 5xx 都不是登出依据，保留本地会话供下次恢复。
        console.warn('[userStore] bootstrapSession temporarily unavailable', e?.errMsg || e?.message || e)
        return false
      }
      console.warn('[userStore] bootstrapSession: cached token invalid', e?.errMsg || e?.message || e)
      clear()
      return false
    }
  }

  /**
   * 手机号 + 短信验证码登录（未注册自动注册）。
   * 设备信息由 utils/device 统一采集，后端据此建 user_devices 记录。
   */
  async function loginWithPhone(opts: {
    phone: string
    code: string
    profile?: { nickname?: string; avatar_url?: string; gender?: 0 | 1 | 2 }
  }): Promise<PhoneLoginResponse> {
    let resp: PhoneLoginResponse
    try {
      resp = await authApi.phoneLogin({
        phone: opts.phone,
        code: opts.code,
        ...(opts.profile || {}),
        device_id: getDeviceId(),
        device_type: getDeviceType(),
        device_model: getDeviceModel(),
        os_version: getOsVersion(),
        app_version: getAppVersion(),
      })
    } catch (e) {
      track(ANALYTICS_EVENTS.LOGIN_RESULT, { method: 'sms', ok: 0 })
      throw e
    }
    setLoginPayload(resp)
    track(ANALYTICS_EVENTS.LOGIN_RESULT, { method: 'sms', ok: 1 })
    return resp
  }

  /**
   * uni 一键登录（App 端本机号码免短信）。
   *
   * accessToken / openID 来自 `uni.login({ provider: 'univerify' })`，
   * 是一次性凭证：**手机号始终在服务端换取，前端拿不到也不会去猜**。
   * 换出的是手机号账号，与 loginWithPhone 是同一个账号（user_auths.phone）。
   */
  async function loginWithOneKey(opts: {
    accessToken: string
    openID: string
    profile?: { nickname?: string; avatar_url?: string; gender?: 0 | 1 | 2 }
  }): Promise<OneKeyLoginResponse> {
    let resp: OneKeyLoginResponse
    try {
      resp = await authApi.oneKeyLogin({
        access_token: opts.accessToken,
        openid: opts.openID,
        ...(opts.profile || {}),
        device_id: getDeviceId(),
        device_type: getDeviceType(),
        device_model: getDeviceModel(),
        os_version: getOsVersion(),
        app_version: getAppVersion(),
      })
    } catch (e) {
      track(ANALYTICS_EVENTS.LOGIN_RESULT, { method: 'onekey', ok: 0 })
      throw e
    }
    setLoginPayload(resp)
    track(ANALYTICS_EVENTS.LOGIN_RESULT, { method: 'onekey', ok: 1 })
    return resp
  }

  /**
   * Sign in with Apple 登录 / 绑定（iOS）。
   *
   * code 由 `uni.login({ provider: 'apple' })` 一次性返回，
   * 服务端用它换 id_token 并验签，前端不做任何身份判定。
   *
   * 语义由服务端 OptionalAuth 决定（详见 internal/handler/auth.go AppleLogin）：
   *   - 已绑定 + 未带 token → 登录原账号
   *   - 未绑定 + 带了有效 token → 绑定到当前账号
   *   - 未绑定 + 未带 token → 注册新账号
   *
   * @param profile 首次授权时 Apple 只返回一次昵称/头像，之后需用户自行完善
   */
  async function loginWithApple(opts: {
    code: string
    /**
     * 预留字段，当前**不要传值**。
     *
     * nonce 必须随 Apple 授权请求下发并由 Apple 签入 id_token，
     * uni.login 不暴露该参数；上传随机值会被服务端判为重放攻击。
     * 服务端对空 nonce 跳过比对。
     */
    nonce?: string
    profile?: { nickname?: string; avatar_url?: string; gender?: 0 | 1 | 2 }
  }): Promise<AppleLoginResponse> {
    let resp: AppleLoginResponse
    try {
      resp = await authApi.appleLogin({
        code: opts.code,
        ...(opts.nonce ? { nonce: opts.nonce } : {}),
        ...(opts.profile || {}),
        device_id: getDeviceId(),
        device_type: getDeviceType(),
        device_model: getDeviceModel(),
        os_version: getOsVersion(),
        app_version: getAppVersion(),
      })
    } catch (e) {
      track(ANALYTICS_EVENTS.LOGIN_RESULT, { method: 'apple', ok: 0 })
      throw e
    }
    setLoginPayload(resp)
    track(ANALYTICS_EVENTS.LOGIN_RESULT, { method: 'apple', ok: 1 })
    return resp
  }

  async function logout() {
    // 先解绑推送，避免退出后仍收到该账号的通知
    const version = sessionVersion()
    await unbindPushToken()
    if (version !== sessionVersion()) return
    try {
      await authApi.logout()
    } catch (e) {
      // ignore
    }
    if (version === sessionVersion()) clear()
  }

  async function logoutAll() {
    const version = sessionVersion()
    await unbindPushToken()
    if (version !== sessionVersion()) return
    try {
      await authApi.logoutAll()
    } catch (e) {
      // ignore
    }
    if (version === sessionVersion()) clear()
  }

  return {
    // state
    accessToken,
    refreshToken,
    user,
    isNew,
    agreementRequired,
    missingAgreements,
    showLoginModal,
    loginModalOptions,
    showPrivacyPopup,
    privacyPopupReason,
    globalOverlaySuspended,
    privacyGranted,
    // getters
    isLoggedIn,
    // actions
    setUser,
    setLoginPayload,
    setTokensOnly,
    setAgreementOK,
    syncTokensFromStorage,
    hydrateFromStorage,
    requireLogin,
    notifyLoginSuccess,
    closeLoginModal,
    handleSessionExpired,
    openPrivacyPopup,
    closePrivacyPopup,
    invalidatePrivacyConsent,
    markPrivacyConsented,
    suspendGlobalOverlay,
    resumeGlobalOverlay,
    clear,
    bootstrapSession,
    loginWithPhone,
    loginWithOneKey,
    loginWithApple,
    logout,
    logoutAll,
  }
})
