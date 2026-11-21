// App 端隐私合规封装。
//
// 与小程序端的差异：
//   小程序 → 依赖微信隐私框架（wx.onNeedPrivacyAuthorization）被动触发，同意结果回传给微信；
//   App    → 由我们自己维护「已同意 + 协议版本」状态，**同意之前禁止调用任何需要系统授权的
//            系统 API**（通知、相册、相机等），这是国内应用商店与 GDPR 的硬性要求。
//
// 本文件不依赖任何微信 API。App 端与 H5 端共用同一实现：
// App 内部再按 `plus.os.name` 做 Android / iOS 分流，鸿蒙走运行时判定
// （isHarmonyRuntime）。
//
// **禁止使用 `#ifdef APP-ANDROID` / `#ifdef APP-IOS`。** 它们虽在官方文档中合法，
// 但在本项目会被整块剔除，直接导致 requestLocationPermission 编译成
// `new Promise(()=>{})`，定位链路死锁且无任何日志。真机已复现，改动前务必先读
// requestLocationPermission 的注释。
//
// ⚠️ **`#ifdef APP-PLUS` 不命中鸿蒙**（鸿蒙用 APP / APP-HARMONY），
//   所以凡是「安卓/iOS/鸿蒙都要跑」的逻辑，一律用 `#ifdef APP`；
//   只在安卓/iOS 才成立的（plus.* 原生 API）才用 `#ifdef APP-PLUS`。
//   2026-11-20 排查「鸿蒙不申请通知权限」时踩过这个坑：
//   通知权限三件套全被 `#ifdef APP-PLUS` 包住 ⇒ 鸿蒙编译后整段消失，
//   表现为「点开启通知没反应、也不提示」。

import { PRIVACY_VERSION } from '@/constants/agreements'
import { getEffectivePrivacyVersion } from '@/utils/agreementContent'

// #ifdef APP
// 鸿蒙通知权限申请走 UTS 插件（见 src/uni_modules/uts-harmony-notify）。
//
// ⚠️ 用 `#ifdef APP` 而不是 `#ifdef APP-HARMONY`：
//   本文件要同时服务安卓 / iOS / 鸿蒙三个端，APP 才是「所有 App 端」的宏；
//   插件在安卓 / iOS 上是空实现，多加载一次没有副作用。
import { requestHarmonyNotifyPermission } from '@/uni_modules/uts-harmony-notify'
// #endif

// 版本号统一由 constants/agreements.ts 维护（协议正文与版本号必须同处一个文件），
// 此处只做转出，保证 `import { PRIVACY_VERSION } from '@/utils/privacy'` 的老调用点不断。
//
// ⚠️ 注意区分两个版本：
//   · PRIVACY_VERSION —— **包内**兜底版本（编译期常量，见 constants/agreements.ts）；
//   · getEffectivePrivacyVersion() —— **当前生效**版本（服务端版本比包内新时以服务端为准）。
// 同意状态一律跟「当前生效版本」比对，详见下方 hasPrivacyConsent。
export { PRIVACY_VERSION }

const KEY_PRIVACY_VERSION = 'fans:privacy:version'
/** 本地同意时间（毫秒时间戳），用于在协议页展示"您已同意的时间" */
const KEY_PRIVACY_AGREED_AT = 'fans:privacy:agreed_at'

/**
 * 申请定位权限的兜底超时（ms）。
 *
 * 必须**小于**调用方的兜底预算，否则权限申请还在等用户点，
 * 调用方已经先一步降级了，这次授权的结果会被白白浪费：
 *   · 首页 doLocate() 的兜底是 25s
 *   · CityPicker reLocate() 的兜底是 30s
 * 取 10s：给系统权限弹窗留了足够的思考时间（正常是 1~3s），
 * 又保证最坏情况下权限这一段先结束、把余量留给随后的系统定位（8s）与逆地理请求。
 *
 * 超时后按**当前系统状态**返回，而不是一律 false：
 * 用户可能已经授了权、只是回调没回来，此时应放行给 getLocation 去用。
 */
const PERMISSION_TIMEOUT = 10000

/**
 * 用户是否已同意**当前生效版本**的隐私政策。
 *
 * ⚠️ 这里比的不是包内常量 PRIVACY_VERSION，而是 getEffectivePrivacyVersion()：
 *    隐私政策正文的权威来源是服务端，运营改了政策后 App 启动会拉到新版本，
 *    此时用户对旧版本的同意不再成立，必须重新征求 —— 跟常量比就永远发现不了更新。
 */
export function hasPrivacyConsent(): boolean {
  return uni.getStorageSync(KEY_PRIVACY_VERSION) === getEffectivePrivacyVersion()
}

/**
 * 读取本地同意状态（供 store 初始化时建响应式镜像用）。
 *
 * 与 hasPrivacyConsent() 等价，只是名字不同，避免 store 那边读起来像"重新同意一次"。
 */
export function readPrivacyConsent(): boolean {
  return hasPrivacyConsent()
}

/**
 * 读取 **DCloud 原生运行时** 的隐私同意状态。
 *
 * 为什么需要这一层（应用市场检测不通过的关键）：
 * uni-app 的 JS 代码启动得比原生晚，而第三方 SDK（uni-push / 厂商通道 / WebView 内核）
 * 在原生插件加载时就会读取 OAID、Android ID、安装列表。于是会出现这个顺序：
 *
 *     原生插件加载 → SDK 采集设备标识 → JS 启动 → 我们自绘的隐私弹窗才出现
 *
 * 检测引擎看到的是"隐私政策弹窗已经弹出，但 SDK 在弹窗之前就已经采集了"，
 * 于是判定为「未经用户同意即收集个人信息」。
 *
 * DCloud 官方给的解法是 `src/androidPrivacy.json` 的 `prompt: "template"`：
 * **原生模板弹窗在 splash 界面就挡住应用，用户点「同意并接受」之后才进入 App、才加载原生插件。**
 * 官方原话：「目前设置 custom 模式策略，并不能完全避免在弹出隐私提示框之前读取设备信息
 * （如 mac 地址、应用列表等）……碰到此问题的开发者请先使用 template 模式解决」。
 *
 * 于是 JS 启动时原生那边**已经**是"已同意"状态：
 *   · 原生已同意 → 同步本地状态，**不要再弹自绘弹窗**（否则自绘弹窗会晚于 SDK 初始化出现，
 *     反而让检测引擎误判"同意在前、采集在后"）；
 *   · 原生未同意（模板弹窗没生效的降级路径）→ 走自绘弹窗，点同意时再回写原生状态。
 *
 * 官方规范：plus.runtime.isAgreePrivacy / plus.runtime.agreePrivacy
 * @see https://uniapp.dcloud.net.cn/tutorial/app-privacy-android.html
 */
export function isNativePrivacyAgreed(): boolean {
  // #ifdef APP-PLUS
  try {
    const rt = plus.runtime as any
    if (typeof rt?.isAgreePrivacy === 'function') return rt.isAgreePrivacy() === true
  } catch (e) {
    console.warn('[privacy] 读取原生隐私同意状态失败', e)
  }
  // #endif
  return false
}

/**
 * 把"用户已同意"回写到 DCloud 原生运行时。
 *
 * 自绘隐私弹窗点「同意」时调用，保证原生层与 JS 层的同意状态一致：
 * 否则原生层会一直认为"未同意"，下次冷启动可能又弹出原生模板弹窗，
 * 造成"同一个 App 弹两次隐私弹窗"（商店审核会判为体验缺陷）。
 */
export function syncNativePrivacyAgree(): void {
  // #ifdef APP-PLUS
  try {
    const rt = plus.runtime as any
    rt?.agreePrivacy?.()
  } catch (e) {
    console.warn('[privacy] 同步原生隐私同意状态失败', e)
  }
  // #endif
}

/**
 * 把"用户已拒绝"回写到 DCloud 原生运行时。
 *
 * 配合 androidPrivacy.json 的 `disagreeMode.loadNativePlugins: false`：
 * 原生层会因此**不加载任何原生插件**，三方 SDK 自然也不会初始化。
 * 这是自绘弹窗（原生模板弹窗未生效的降级路径）能拿到的最强兜底。
 */
export function syncNativePrivacyDisagree(): void {
  // #ifdef APP-PLUS
  try {
    const rt = plus.runtime as any
    rt?.disagreePrivacy?.()
  } catch (e) {
    console.warn('[privacy] 同步原生隐私拒绝状态失败', e)
  }
  // #endif
}

/** 已同意的协议版本（未同意过返回空串） */
export function getPrivacyVersion(): string {
  return uni.getStorageSync(KEY_PRIVACY_VERSION) || ''
}

/** 本地同意时间（毫秒时间戳；未同意过返回 0） */
export function getPrivacyConsentAt(): number {
  const v = Number(uni.getStorageSync(KEY_PRIVACY_AGREED_AT))
  return Number.isFinite(v) && v > 0 ? v : 0
}

export function savePrivacyConsent(): void {
  // 记录的是**当前生效版本**：用户在弹窗点「同意」时生效版本可能刚从服务端更新过，
  // 这里存旧版本会导致下次启动又判定为「未同意」，反复弹窗。
  const effective = getEffectivePrivacyVersion()
  const prev = uni.getStorageSync(KEY_PRIVACY_VERSION) || ''
  uni.setStorageSync(KEY_PRIVACY_VERSION, effective)
  // 同意时间：换了版本重新同意 → 时间要跟着刷新（否则协议页会显示旧版本的同意时间，
  // 与当前版本对不上）；同一版本重复保存则不刷新，避免时间被无意义地往后推。
  if (prev !== effective || !getPrivacyConsentAt()) {
    uni.setStorageSync(KEY_PRIVACY_AGREED_AT, Date.now())
  }
}

/** 撤回同意（用户从系统设置里撤回，或「退出并清除数据」时调用） */
export function clearPrivacyConsent(): void {
  uni.removeStorageSync(KEY_PRIVACY_VERSION)
  uni.removeStorageSync(KEY_PRIVACY_AGREED_AT)
}

/**
 * 未同意隐私协议时的统一拦截：弹 toast 并返回 false。
 * 所有需要系统权限的入口（通知开启、相册、相机）都应先过这一关。
 */
export function requirePrivacyConsent(): boolean {
  if (hasPrivacyConsent()) return true
  uni.showToast({ title: '请先同意隐私政策', icon: 'none' })
  return false
}

/**
 * 系统权限范围，与 `uni.getAppAuthorizeSetting` 返回字段对齐。
 *
 * location 仅用于「查询是否已授权」；**不要**用 ensureSystemPermission 申请它，
 * 那条路径带「去系统设置」弹窗，而首页定位是静默降级场景，不该因此打断用户。
 * 定位的申请流程见 requestLocationPermission。
 */
export type SystemPermissionScope = 'notification' | 'album' | 'camera' | 'location'

/** scope → getAppAuthorizeSetting 结果里的字段名 */
const SCOPE_FIELD: Record<SystemPermissionScope, string> = {
  notification: 'notificationAuthorized',
  album: 'albumAuthorized',
  camera: 'cameraAuthorized',
  location: 'locationAuthorized',
}

/**
 * 查询 App 端系统权限状态。
 * 仅 App 端有效；其他端统一返回 true，避免 H5 预览时把流程卡死。
 */
export function getSystemPermission(scope: SystemPermissionScope): Promise<boolean> {
  return querySystemPermission(scope).then((v) => v !== false)
}

/**
 * 是否鸿蒙运行时。
 *
 * ⚠️ 为什么用**运行时**判定而不是条件编译宏：
 *   本工程踩过「条件编译宏用错 ⇒ 整段逻辑在鸿蒙上被剔除」的坑
 *   （CLAUDE.md「鸿蒙推送」一节：APP-PLUS 在鸿蒙不成立，
 *   于是 initPush 整块消失，鸿蒙既不注册 onPushMessage 也不取 cid）。
 *   而 `uni.getSystemInfoSync().platform` 在鸿蒙上**恒为 'harmonyos'**
 *   （DCloud 运行时硬编码，见 uni-getSystemInfo 的 app-harmony 实现），
 *   比宏可靠，也不用在每个调用点都写两套分支。
 *
 * 注意别用 `sys.osName` 单独判断：iOS 上 osName 是 'ios'，
 * 但部分安卓 ROM 的 osName 也可能带 'harmony' 字样（如澎湃 OS 兼容层），
 * 所以只看 platform —— 鸿蒙上它恒为 'harmonyos'。
 */
export function isHarmonyRuntime(): boolean {
  try {
    const sys = uni.getSystemInfoSync() as any
    const platform = String(sys?.platform || '').toLowerCase()
    return platform === 'harmonyos'
  } catch (e) {
    return false
  }
}

/**
 * 带「未知」状态的权限查询：返回 null 表示当前平台/版本不支持查询该权限，
 * 调用方不能把它当成「已授权」——早期版本在这里直接 resolve(true)，
 * 导致 ensureSystemPermission 的「已授权就不打扰」分支永远命中，
 * Android 13+ 用户被永久拒绝通知后再也拿不到「去系统设置」的引导。
 *
 * ⚠️ 这里**不能**用 `#ifdef APP-PLUS` 包住 `uni.getAppAuthorizeSetting`：
 *   鸿蒙运行时同样实现了这个 API（内部用
 *   `notificationManager.isNotificationEnabledSync()` 填 notificationAuthorized），
 *   而 APP-PLUS 宏在鸿蒙编译时不成立 ⇒ 曾经导致鸿蒙永远查不到通知权限状态。
 *   H5 端没有这个 API，`?.()` 会返回 undefined ⇒ 走「字段不存在 → null」的分支，
 *   不需要条件编译。
 */
function querySystemPermission(scope: SystemPermissionScope): Promise<boolean | null> {
  return new Promise((resolve) => {
    try {
      const res = uni.getAppAuthorizeSetting?.()
      const field = SCOPE_FIELD[scope] as keyof UniNamespace.GetAppAuthorizeSettingResult
      const value = (res as any)?.[field]
      // 字段不存在 = 该平台不支持这类权限（如低版本 Android 的通知权限）
      resolve(value === undefined ? null : value === 'authorized')
    } catch {
      resolve(null)
    }
  })
}

/**
 * 真正发起系统授权申请。各 scope 的申请通道不同，必须逐个实现。
 * @returns 本次申请后是否拿到了授权
 */
function requestSystemPermission(scope: SystemPermissionScope): Promise<boolean> {
  if (scope === 'notification') {
    return requestNotificationPermission()
  }

  if (scope === 'location') {
    return requestLocationPermission()
  }

  // album / camera：没有独立的申请 API，实际的系统选择器由页面的
  // uni.chooseImage 拉起。这里如实返回当前状态：已授权 → true，未授权 → false，
  // 由上层引导去系统设置页。绝不能无脑 return true。
  return querySystemPermission(scope).then((v) => v === true)
}

/**
 * Android 精确查询定位权限：FINE（精确位置）与 COARSE（大致位置）任一授权即算可用。
 *
 * 不直接信任 `uni.getAppAuthorizeSetting().locationAuthorized`：用户只勾选
 * 「大致位置」时该字段可能仍报 denied，会把完全可用的粗略定位误判为不可用，
 * 白白退化成 IP 定位。
 *
 * **平台判定必须放在运行时（`plus.os.name`），不能用 `#ifdef APP-ANDROID`。**
 * 本项目的编译管线只识别 `APP-PLUS`；`APP-ANDROID` / `APP-IOS` 虽在文档中合法，
 * 但在这里会被整块剔除——后果是 `requestLocationPermission` 被编译成
 * `new Promise(()=>{})`（空执行器），`await` 永久挂起，整条定位链路死锁且不打任何日志。
 * 已真机复现，修复方式见 requestLocationPermission。
 */
function checkAndroidLocationGranted(): boolean {
  // #ifdef APP-PLUS
  try {
    // iOS 没有 Android 的运行时权限模型，这里必须提前返回：
    // 否则 plus.android 在 iOS 上不存在，会被下面的 catch 吞掉并打出误导性的告警。
    if (plus.os.name !== 'Android') return false
    // plus.android 的类型定义没覆盖反射出来的静态常量，只能断言
    const android = plus.android as any
    const main = android.runtimeMainActivity()
    const PackageManager = android.importClass('android.content.pm.PackageManager')
    const granted = PackageManager.PERMISSION_GRANTED
    return (
      main.checkSelfPermission('android.permission.ACCESS_FINE_LOCATION') === granted ||
      main.checkSelfPermission('android.permission.ACCESS_COARSE_LOCATION') === granted
    )
  } catch (e) {
    console.warn('[privacy] check android location permission failed', e)
  }
  // #endif
  return false
}

/**
 * 真正发起定位权限申请的平台相关逻辑。
 *
 * 单独抽成一个函数有两个原因：
 *   1. 让 `requestLocationPermission` 的超时竞速与平台分支解耦；
 *   2. **vue-tsc 不处理条件编译**，所以 `#ifdef` 与 `#ifndef` 两个分支内
 *      不能出现同名块级变量（会被判成 duplicate implementation 而报错）。
 *      因此这里只在分支里放语句，不放 const/let。
 */
function doRequestLocationPermission(): Promise<boolean> {
  return new Promise((resolve) => {
    // #ifdef APP
    // 鸿蒙：定位权限属于 abilityAccessCtrl 的 user_grant 权限，
    // 与安卓的 plus.android.requestPermissions 不是同一套 API。
    // 目前鸿蒙侧**没有**接入定位权限申请（harmony-configs 的 module.json5
    // 也未声明 ohos.permission.LOCATION）⇒ 这里必须显式判为「未授权」。
    //
    // ⚠️ 绝不能像下面的 `#ifndef APP-PLUS` 分支那样 resolve(true) 假授权：
    //   假授权会让上层以为拿到了权限，随后 uni.getLocation 必然失败，
    //   而用户什么都看不到（静默降级回 IP 定位，界面上却显示「定位成功」）。
    if (isHarmonyRuntime()) {
      resolve(false)
      return
    }
    // #ifdef APP-PLUS
    // iOS：授权弹窗只能由 CoreLocation 在真正请求位置时拉起，plus 层无法预申请，
    // 这里放行，让随后的 uni.getLocation 去触发系统弹窗。
    if (plus.os.name !== 'Android') {
      resolve(true)
      return
    }

    // 已授权就直接返回：用户拒绝后再进来、切换城市等场景会重复调用本函数，
    // 若无脑 requestPermissions，部分 ROM 在「已授予」状态下不触发回调，会永久 pending。
    if (checkAndroidLocationGranted()) {
      resolve(true)
      return
    }

    try {
      plus.android.requestPermissions(
        ['android.permission.ACCESS_COARSE_LOCATION', 'android.permission.ACCESS_FINE_LOCATION'],
        // 两个回调都拿不到 granted 列表，只能在用户决策之后重新查询系统权限
        () => resolve(checkAndroidLocationGranted()),
        () => resolve(checkAndroidLocationGranted()),
      )
    } catch (e) {
      console.warn('[privacy] request location permission failed', e)
      resolve(checkAndroidLocationGranted())
    }
    // #endif
    // #endif
    // #ifndef APP
    // 非 App 端（H5 预览）没有运行时定位权限模型，定位由浏览器 geolocation 自己弹框，直接放行。
    resolve(true)
    // #endif
  })
}

/**
 * 申请定位权限，**静默**：拿不到就静默失败，不弹「去设置」引导。
 *
 * 三条必须写死的约束（每一条都对应一次真机故障）：
 *   1. **平台判定用运行时 `plus.os.name`，禁止 `#ifdef APP-ANDROID` / `#ifdef APP-IOS`**。
 *      本项目编译管线只识别 `APP-PLUS`，这两个标识会被整块剔除，
 *      结果申请函数被编译成 `new Promise(()=>{})`：空执行器、永不 settle。
 *      定位链路随之死锁——CityPicker 永远显示「定位中...」，且**一条日志都打不出来**，
 *      因为执行器内没有任何语句可执行。真机已复现，务必不要「优化」回条件编译。
 *   2. **已授权时绝不能再调 requestPermissions**。部分 ROM 在「权限已授予」状态下
 *      不触发任何回调，没有下面的短路就会永久 pending。
 *   3. **外层必须有兜底超时**。这是对约束 1 的最后一道防线：
 *      任何原因导致内部任务不 settle（包括再次踩到条件编译被剔除、执行器被清空），
 *      都只会多等 PERMISSION_TIMEOUT，绝不会把整条链路挂死。
 *      超时值必须小于调用方（首页 25s / CityPicker 30s）的兜底预算，否则会白等。
 *      实现上不用 Promise.race 而是自己包一层 Promise：race 拿不到定时器句柄，
 *      快路径先返回时定时器仍会悬挂触发，见下方 clearTimeout。
 *
 * @returns 是否已具备定位权限（iOS 恒为 true，真正的结果由 getLocation 的回调给出）
 */
export function requestLocationPermission(): Promise<boolean> {
  let timer: ReturnType<typeof setTimeout> | null = null
  return new Promise<boolean>((resolve) => {
    // 快路径先注册：iOS / H5 / 已授权的 Android 都会在 doRequest 里同步 resolve，
    // 此时 timer 还是 null，清不清理都无所谓。
    let settled = false
    const done = (granted: boolean) => {
      if (settled) return
      settled = true
      // 必须清理：否则正常路径下定时器仍会在 PERMISSION_TIMEOUT 后触发，
      // 白跑一次 checkAndroidLocationGranted()。反复打开 CityPicker 会堆积悬挂定时器。
      if (timer) {
        clearTimeout(timer)
        timer = null
      }
      resolve(granted)
    }

    void doRequestLocationPermission().then(done)

    // 兜底：任何原因导致内部任务不 settle（包括再次踩到条件编译被剔除、执行器被清空），
    // 最多多等 PERMISSION_TIMEOUT，绝不会把整条定位链路挂死。
    timer = setTimeout(() => {
      timer = null
      console.warn('[privacy] 申请定位权限超时，按当前系统状态处理')
      done(checkAndroidLocationGranted())
    }, PERMISSION_TIMEOUT)
  })
}

/**
 * 申请「发通知」权限。
 *
 * 三个平台三条路：
 *   · **鸿蒙**：通知权限不是 abilityAccessCtrl 的 user_grant 权限，
 *     `uni.requestSystemPermission` 对它无效；唯一入口是
 *     `notificationManager.requestEnableNotification(context)`（系统弹窗）。
 *     这里走 UTS 插件 uts-harmony-notify。
 *     ⚠️ 鸿蒙的系统弹窗**一辈子只弹一次**，用户拒绝后系统不再弹 ⇒
 *       拿不到权限时业务层要去引导用户去系统设置，不能反复重试。
 *   · **Android 13+**：运行时权限 POST_NOTIFICATIONS，用 plus.android 申请。
 *   · **Android < 13 / iOS**：无运行时权限概念，查状态即可。
 *
 * ⚠️ 鸿蒙分支必须在 `#ifdef APP` 里（不能用 APP-PLUS：那个宏在鸿蒙不成立）。
 */
function requestNotificationPermission(): Promise<boolean> {
  return new Promise((resolve) => {
    // ⚠️ 必须与定位链路一样有**兜底超时**（同文件 requestLocationPermission 的约束 3）：
    //   plus.android.requestPermissions 在部分 ROM / 非前台 Activity 场景下**不回调**，
    //   Promise 永久 pending ⇒ ensureSystemPermission 的 await 永不 resolve
    //   ⇒ PushRemindEntry 的 busy 永远不复位 ⇒ 该卡片此后所有点击全部失效
    //     （系统弹窗、去设置、小米订阅一个都点不动），只能杀进程重启。
    let settled = false
    let timer: ReturnType<typeof setTimeout> | null = null
    const done = (granted: boolean) => {
      if (settled) return
      settled = true
      if (timer) {
        clearTimeout(timer)
        timer = null
      }
      resolve(granted)
    }

    // #ifdef APP
    if (isHarmonyRuntime()) {
      requestHarmonyNotifyPermission((res) => {
        if (!res.granted) {
          console.warn('[privacy] 鸿蒙通知权限申请未通过', res.code, res.message)
        }
        done(res.granted)
      })
      return
    }
    // #endif

    // #ifdef APP-PLUS
    try {
      // plus.android 的类型定义只声明到 PlusAndroidClassObject 这一层，
      // 没有覆盖 importClass 反射出来的成员（Build.VERSION 等），只能断言。
      const Build = (plus.android as any).importClass('android.os.Build')
      if (Build.VERSION.SDK_INT >= 33) {
        // 已授权就不必再申请：部分 ROM 在「已授予」状态下不触发回调，会永久 pending
        querySystemPermission('notification').then((v) => {
          if (v === true) {
            done(true)
            return
          }
          // 回调拿不到授权结果，只能在用户决策后重新查询系统权限
          const recheck = () => {
            querySystemPermission('notification').then((v) => done(v === true))
          }
          plus.android.requestPermissions(
            ['android.permission.POST_NOTIFICATIONS'],
            recheck,
            recheck,
          )
        })
        return
      }
    } catch (e) {
      console.warn('[privacy] request notification permission failed', e)
    }
    querySystemPermission('notification').then((v) => done(v === true))
    // #endif
    // #ifndef APP-PLUS
    done(true)
    // #endif

    // 兜底超时：任何原因导致内部任务不 settle，最多多等 PERMISSION_TIMEOUT，
    // 绝不会把整条「开启通知」链路挂死。
    // （非 App 端上面已经 done(true) 落地，这里不再挂无意义的定时器）
    if (!settled) {
      timer = setTimeout(() => {
        timer = null
        console.warn('[privacy] 申请通知权限超时，按当前系统状态处理')
        querySystemPermission('notification').then((v) => done(v === true))
      }, PERMISSION_TIMEOUT)
    }
  })
}

/**
 * 拉起系统授权弹窗；已被永久拒绝时引导用户去系统设置页。
 * @returns 用户本次是否拿到了授权
 */
export async function ensureSystemPermission(
  scope: SystemPermissionScope,
  deniedHint: string,
): Promise<boolean> {
  // #ifndef APP
  // 非 App 端没有系统授权概念，直接放行（H5 预览不阻塞功能）
  //
  // ⚠️ 这里用 `#ifndef APP` 而不是 `#ifndef APP-PLUS`：
  //   APP-PLUS 宏在**鸿蒙编译时不成立**（鸿蒙用 APP / APP-HARMONY），
  //   用 `#ifndef APP-PLUS` 会把鸿蒙一起短路成「直接放行」，
  //   于是鸿蒙上点「开启通知」既不申请权限、也不提示、也不报错 ——
  //   这正是 2026-11-20 云真机日志里查到的那个 bug。
  return true
  // #endif

  // #ifdef APP
  if (!requirePrivacyConsent()) return false

  // 只有「确认已授权」才提前返回；状态未知（null）必须继续走申请流程
  if ((await querySystemPermission(scope)) === true) return true

  // 首次（或可再次询问时）由系统弹窗决定
  if (await requestSystemPermission(scope)) return true

  // 拿不到 → 引导去系统设置
  const res = await uni.showModal({
    title: '需要相应权限',
    content: deniedHint,
    confirmText: '去设置',
    cancelText: '取消',
  })
  if (!res.confirm) return false
  openAppAuthorizeSetting()
  // 用户返回 App 后给一次重新校验的机会
  return (await querySystemPermission(scope)) === true
  // #endif
}

/**
 * 跳转到本应用的系统权限设置页。
 *
 * ⚠️ 鸿蒙也有这个 API（DCloud 运行时实现：拉起「设置 → 应用信息 → 本应用」页，
 *    页里有通知开关），所以**不能**整块包在 `#ifdef APP-PLUS` 里 ——
 *    那样鸿蒙上点了没反应，用户就彻底没路径自己打开通知了。
 */
export function openAppAuthorizeSetting(): void {
  // #ifdef APP
  uni.openAppAuthorizeSetting?.({
    fail: () => openAndroidAppSettingFallback(),
  })
  // #endif
}

/**
 * `uni.openAppAuthorizeSetting` 失败时的安卓兜底：直接起 Activity 打开应用详情页。
 *
 * 单独抽成函数是为了**避免条件编译嵌套**（uni-app 的条件编译预处理虽然支持嵌套，
 * 但本工程一直用扁平写法，改动时不必引入新的写法）。
 *
 * ⚠️ app-settings: 是 iOS 私有 scheme，Android 上完全无效；
 *   Android 必须用 ACTION_APPLICATION_DETAILS_SETTINGS + package: Uri。
 */
function openAndroidAppSettingFallback(): void {
  // #ifdef APP-PLUS
  try {
    // 同上：plus.android 的类型未覆盖反射成员
    const android = plus.android as any
    const main = plus.android.runtimeMainActivity() as any
    const Intent = android.importClass('android.content.Intent')
    const Uri = android.importClass('android.net.Uri')
    const pkg = main.getPackageName()
    const intent = new Intent(
      Intent.ACTION_APPLICATION_DETAILS_SETTINGS,
      Uri.parse('package:' + pkg),
    )
    intent.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK)
    main.startActivity(intent)
    return
  } catch (e) {
    console.warn('[privacy] open android settings failed', e)
  }
  // Android 跳转失败时退回 iOS scheme（两端至少有一端能生效）
  plus?.runtime?.openURL?.('app-settings:')
  // #endif
}
