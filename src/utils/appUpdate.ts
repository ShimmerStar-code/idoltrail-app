// App 统一升级入口（全量升级 / 整包 APK）
//
// ── 为什么是「全量升级」 ───────────────────────────────────────────────
//
// 当前阶段只走**整包更新**（type = 'native_app'），不做 wgt 热更新：
//   · wgt 热更新要求「不重启即可生效」，但本项目的改动普遍涉及
//     manifest / 原生模块 / 分包结构，热更新后行为不可预期；
//   · 整包更新的语义与商店上架一致（用户装的就是完整包）；
//   · 插件的升级页、下载进度、原生安装器唤起都已实现，整包路径最成熟。
//
// ── 为什么版本数据源仍然是自研后端，而不是插件自带的云函数 ────────────────
//
// 插件的 `checkUpdate()` 内部硬编码调用 uniCloud 云函数 `uni-upgrade-center`，
// 版本记录放在 uniCloud 数据库 `opendb-app-versions` 集合里。
//
// 但本项目已经有一套**完整的版本体系**（都在 Go 后端 + MySQL）：
//
//	后端 app_versions 表 + GET /public/app-versions/latest
//	                  + GET /public/app-versions/download（302 到 CDN 直链）
//	运营在管理后台「App 版本与下载」录入
//	官网下载区 / 已印发的二维码 / App 内提示 —— **同源**
//
// 若再引入一套 uniCloud 版本表，运营就要在**两个地方**录版本，
// 官网下载区还得单独维护 —— 那不是「统一」，是又多一个源。
//
// 所以这里的做法是：**数据源留在自研后端，借用插件的升级页与下载安装能力**。
// 插件的 `showUpdate(packageInfo)` 明确支持显式传入包信息
// （不传时才用最近一次 checkUpdate 的结果），所以不需要云函数、不需要
// uniCloud 数据库、不需要第二个服务空间 —— 版本录入仍然只有一处。
//
// ── 官方 uni-upgrade-center 的能力，我们吸收了哪些 ──────────────────────
//
// 客户端插件 `uni-upgrade-center-app`（0.11.3）本身已经实现了下面这些，
// **插件代码一行都不用改**，缺的只是「后端把字段下发下来」：
//
//   · store_list          —— 按优先级跳应用商店更新，全失败回落下载 APK
//   · min_required_version —— 低于此版本时按强制更新处理
//   · is_update_prompt    —— 安装提醒（Android 走通知栏后台下载，
//                            该路径还会做 SHA256 校验）
//
// 这三项的后端字段见 Go 侧 migration 0092（min_version / store_list /
// update_prompt / update_prompt_content）。
//
// ── 字段映射 ────────────────────────────────────────────────────────────
//
//	插件 UniUpgradeCenterResult      ←  自研 AppVersionInfo
//	version                          ←  version_name   （与 APK 的 versionName 一致）
//	url                              ←  download_url   （uniCloud 云存储 CDN 直链）
//	contents                         ←  notes          （更新说明）
//	is_mandatory                     ←  mandatory      （这一版就强制）
//	effective_is_mandatory           ←  effective_is_mandatory
//	                                    （服务端按客户端上报的版本号算好）
//	min_required_version             ←  min_version    （最低强制版本）
//	store_list                       ←  store_list     （跳应用市场）
//	is_update_prompt                 ←  update_prompt  （安装提醒）
//	update_prompt_content            ←  update_prompt_content
//	type                             ←  固定 'native_app'（全量升级）
//	platform                         ←  按实际平台取 ['Android'] / ['Harmony']
//
// ── 三个平台的升级形态 ──────────────────────────────────────────────────
//
//	安卓：优先跳应用市场（store_list）→ 全部失败才下载 APK 覆盖安装
//	      （插件的 checkStoreScheme 已实现这条兜底链）
//	鸿蒙：**只跳应用市场**。华为 AppGallery 不允许外部覆盖安装，且传统
//	      uni-app 的鸿蒙既没有 plus.runtime.install 也没有 uni.installApk
//	      ⇒ 插件的鸿蒙分支（要求传页面组件 + 没有安装能力）在这里走不通，
//	        本模块为鸿蒙单独实现了「弹窗 + 跳商店」的路径。
//	iOS ：App Store / TestFlight 分发，App 内没有可直装的整包 → 不提供。
//
// ── 合规 ────────────────────────────────────────────────────────────────
//
// 检查更新要发网络请求 → **必须在用户同意隐私协议之后**才能发起。
// 调用方（App.vue 的 afterPrivacyConsent）已保证这一点；
// 本模块自己也再查一次 hasPrivacyConsent()，不依赖调用方的正确性。

import { appVersionApi, isNewerVersion } from '@/api/appVersion'
import type { AppVersionInfo } from '@/types/appVersion'
import { getAppVersion } from '@/utils/device'
import { openExternalUrl } from '@/utils/openExternal'
import { hasPrivacyConsent } from '@/utils/privacy'
import { createUpdateManager } from '@/uni_modules/uni-upgrade-center-app/utils/update-manager'
import type { UniUpgradeCenterResult } from '@/uni_modules/uni-upgrade-center-app/utils/call-check-version'

/**
 * 升级管理器单例。
 *
 * 插件内部也是单例（`createUpdateManager` 复用同一个实例），
 * 这里是应用层唯一的入口，避免各处各建一个导致「弹窗重复打开」守卫失效。
 */
const updateManager = createUpdateManager()

/** AppID（与 src/manifest.json 的 appid 一致），升级页用它做包标识 */
const APP_ID = '__UNI__F1F9279'

/**
 * 「已提示过的版本」本地缓存 key。
 *
 * 为什么要记：非强制升级时用户可以关掉弹窗。若不记，
 * 每次冷启动都弹一次同样的升级提示 —— 用户关几次就烦了，
 * 反而会以为是骚扰广告。
 *
 * 记录的是**版本号**而不是时间戳：运营发了新版本后要能再次提示，
 * 而同一个版本不该重复打扰。
 */
const KEY_PROMPTED_VERSION = 'fans:upgrade:prompted:v1'

/** 检查结果 */
export type UpdateCheckOutcome =
  /** 已是最新（也含"后端还没配版本"） */
  | { status: 'up_to_date' }
  /** 有新版本，已弹出升级页 */
  | { status: 'prompted'; info: AppVersionInfo }
  /** 有新版本，但同一版本之前已提示过且非强制 → 静默跳过 */
  | { status: 'skipped'; info: AppVersionInfo }
  /** 用户在升级提示里点了「稍后」 */
  | { status: 'dismissed'; info: AppVersionInfo }
  /** 当前平台不走整包升级（iOS 走 App Store / TestFlight 分发） */
  | { status: 'unsupported_platform' }
  /** 检查失败（网络等） */
  | { status: 'failed'; message: string }

/** 当前平台 */
export type UpgradePlatform = 'android' | 'ios' | 'harmony'

/**
 * 取当前运行平台。
 *
 * 鸿蒙用**编译期宏**判定（`APP-HARMONY`）：运行时
 * `uni.getSystemInfoSync().platform` 在鸿蒙上的取值不可靠
 * （鸿蒙运行时只保证暴露 platform/pixelRatio/windowWidth），
 * 认错了会把鸿蒙当安卓处理 —— 那条路在鸿蒙上必然失败。
 *
 * 安卓 / iOS 用运行时取值；H5 与小程序端返回 null（按不支持处理）。
 */
export function currentUpgradePlatform(): UpgradePlatform | null {
  // #ifdef APP-HARMONY
  return 'harmony'
  // #endif

  // #ifdef APP-PLUS
  try {
    const platform = String(uni.getSystemInfoSync().platform || '').toLowerCase()
    if (platform === 'android') return 'android'
    if (platform === 'ios') return 'ios'
  } catch {
    /* 落到下面的 null */
  }
  // #endif

  // H5 / 小程序：没有整包升级这回事
  return null
}

/** 读已提示过的版本号 */
function readPromptedVersion(): string {
  try {
    return (uni.getStorageSync(KEY_PROMPTED_VERSION) as string) || ''
  } catch {
    return ''
  }
}

/** 记下"这个版本已经提示过" */
function markPrompted(version: string): void {
  try {
    uni.setStorageSync(KEY_PROMPTED_VERSION, version)
  } catch {
    /* 写不进去也不影响升级流程 */
  }
}

/**
 * 自研后端的版本记录 → 插件的包信息结构。
 *
 * @param platform 当前平台，决定 platform 字段（插件按它决定是走
 *   「跳商店」还是「下载安装」分支）
 */
function toPackageInfo(info: AppVersionInfo, platform: UpgradePlatform): UniUpgradeCenterResult {
  const isHarmony = platform === 'harmony'
  const storeList = info.store_list || []
  // 只有摘要本身合法才开校验：插件的 verifyPackageSha256 遇到格式非法的摘要
  // 会直接判「校验失败」且**不可重试**（重新下载也修不好），
  // 那等于把一次可用的升级变成死路。
  const hasValidSha = /^[0-9a-f]{64}$/i.test(info.sha256 || '')
  return {
    _id: '',
    appid: APP_ID,
    name: 'idoltrail',
    title: '发现新版本',
    contents: info.notes || '',
    url: info.download_url,
    platform: isHarmony ? ['Harmony'] : ['Android'],
    version: info.version_name,
    uni_platform: platform,
    stable_publish: true,
    is_mandatory: !!info.mandatory,
    // 服务端按客户端上报的版本号算好的「本次是否强制」。
    // 老后端没这个字段时为 undefined → 退化成只看 is_mandatory，行为不变。
    effective_is_mandatory: !!info.effective_is_mandatory,
    // 全量升级：必须让用户看到更新说明并确认，不静默
    is_silently: false,
    // 安装提醒：仅安卓支持（插件的该分支被 `#ifdef APP-ANDROID` 包着）
    is_update_prompt: !isHarmony && !!info.update_prompt,
    update_prompt: !isHarmony && info.update_prompt ? 'modal' : null,
    update_prompt_content: info.update_prompt_content || null,
    min_required_version: info.min_version || null,
    create_env: 'upgrade-center',
    create_date: Date.now(),
    message: '',
    code: 0,
    // 全量升级 = 整包 APK
    type: 'native_app',
    // 跳应用市场；空数组 → null，插件会直接走「下载安装包」
    store_list: storeList.length ? storeList : null,
    min_uni_version: null,
    sha256: info.sha256 || null,
    // ⚠️ 摘要校验的覆盖范围（插件 0.11.3 的实现）：
    //   · **开启「安装提醒」后走通知栏下载** → update-manager 的 notifyApkDownloaded
    //     会先校验 SHA256 再唤起安装器 ✅
    //   · 走弹窗页直接下载 → upgrade-popup 的 installPackage 直接调
    //     plus.runtime.install，**不校验** ❌（插件在传统 uni-app 上的已知限制）
    // 所以这里只在摘要合法时打开开关：插件支持的那条路径能真的校验，
    // 不支持的那条路径也不会给出「已校验」的错觉。
    verify_sha256: hasValidSha,
  }
}

/**
 * 挑一个可用的跳转地址（应用市场优先，其次下载直链）。
 *
 * 优先级**数值大的先试** —— 与插件 checkStoreScheme 的排序一致。
 */
function pickStoreTarget(info: AppVersionInfo): string {
  const enabled = (info.store_list || [])
    .filter((item) => item && item.enable && item.scheme)
    .sort((a, b) => (b.priority || 0) - (a.priority || 0))
  if (enabled.length) return enabled[0].scheme
  return ''
}

/**
 * 鸿蒙的升级提示：弹窗 + 跳应用市场。
 *
 * 为什么不用插件的升级弹窗页：
 *   · 插件的 `#ifdef APP-HARMONY` 分支要求传入**页面内组件**（component.show(...)），
 *     本模块是全局 util，拿不到任何页面组件 ⇒ 直接调 showUpdate 必然 reject
 *     「HarmonyOS Next 请传入升级弹窗组件」；
 *   · 插件的安装分支在鸿蒙上走不通：传统 uni-app 的鸿蒙既没有 plus.runtime.install
 *     也没有 uni.installApk（那是本地补丁把 plus 分支收窄到 APP-PLUS 的必然结果）；
 *   · 华为 AppGallery 本来就不允许外部覆盖安装。
 * ⇒ 鸿蒙的「整包升级」唯一正确形态就是跳应用市场，这里自己实现。
 */
async function promptHarmonyUpdate(info: AppVersionInfo): Promise<UpdateCheckOutcome> {
  const force = !!info.effective_is_mandatory
  const target = pickStoreTarget(info)
  const content = info.notes || '请前往应用市场更新'

  const res = await uni
    .showModal({
      title: '发现新版本',
      content,
      confirmText: '去更新',
      cancelText: '稍后',
      // 强制更新不给「取消」；非强制给「稍后」
      showCancel: !force,
    })
    .catch(() => ({ confirm: false, cancel: true }))
  // 已经展示给用户了 → 记下，避免下次冷启动重复打扰同一版本
  markPrompted(info.version_name)

  if (!res.confirm) {
    return { status: 'dismissed', info }
  }
  if (target) {
    // openExternalUrl 在鸿蒙走 UTS 插件（uts-harmony-openurl），
    // 安卓/iOS 走 plus.runtime.openURL，协议头白名单已放行 market:// 之类。
    openExternalUrl(target, '应用市场')
    return { status: 'prompted', info }
  }
  // 后台没录应用市场地址：只能把更新说明告诉用户，让他自己去商店搜。
  await uni.showModal({
    title: '发现新版本',
    content: `${content}\n\n（请前往华为应用市场搜索「idoltrail」更新）`,
    showCancel: false,
  })
  return { status: 'prompted', info }
}

/**
 * 检查是否有新版本，有则弹出升级页。
 *
 * @param options.manual 用户手动点「检查更新」→ 即使同一版本提示过也再弹一次
 * @param options.silent 失败时不抛错（只返回 failed 状态）——
 *   启动时的自动检查必须静默，不能弹 toast 打扰用户
 */
export async function checkAppUpdate(
  options?: { manual?: boolean; silent?: boolean },
): Promise<UpdateCheckOutcome> {
  // 隐私门禁：检查更新要发网络请求，必须在用户同意隐私协议之后。
  if (!hasPrivacyConsent()) {
    return { status: 'failed', message: '未同意隐私协议，跳过检查更新' }
  }

  const platform = currentUpgradePlatform()
  if (platform === null || platform === 'ios') {
    // iOS 的分发是 App Store / TestFlight，没有可直装的整包；
    // 在 App 里引导用户去商店更新，而不是塞一个装不上的 IPA。
    return { status: 'unsupported_platform' }
  }

  const current = getAppVersion()

  let info: AppVersionInfo
  try {
    // 带上当前版本号：服务端要靠它算「最低强制版本」的判定结果
    info = await appVersionApi.fetchLatest(platform, current)
  } catch (e) {
    const message = e instanceof Error ? e.message : '检查更新失败'
    if (!options?.silent) {
      uni.showToast({ title: message, icon: 'none' })
    }
    return { status: 'failed', message }
  }

  // 后端还没录版本（download_url 为空）→ 视为已是最新。
  // 注意不能当成错误：刚上线时后台没录版本是常态，不该弹 toast 吓人。
  // （插件的升级弹窗页要求 url 必填，缺了会直接报错退出弹窗页。）
  if (!info?.version_name || !info.download_url) {
    return { status: 'up_to_date' }
  }

  // 取不到本机版本（读版本失败）时不能判定「已是最新」——
  // 那会让用户永远收不到更新提示。此时保守地不提示。
  if (!current || !isNewerVersion(info.version_name, current)) {
    return { status: 'up_to_date' }
  }

  // 同一版本已经提示过、且不是强制升级 → 不重复打扰。
  // 强制升级每次都要弹（用户可能一直点"稍后"）。
  const force = !!info.effective_is_mandatory || !!info.mandatory
  if (!options?.manual && !force && readPromptedVersion() === info.version_name) {
    return { status: 'skipped', info }
  }

  // 鸿蒙走「弹窗 + 跳应用市场」，不走插件的升级弹窗页（原因见上方注释）
  if (platform === 'harmony') {
    return promptHarmonyUpdate(info)
  }

  try {
    // 复用插件自带的升级页：显示更新说明、强制/非强制、下载进度、原生安装器唤起。
    // 插件的 showUpdate 会用 uni.navigateTo 打开
    // /uni_modules/uni-upgrade-center-app/pages/upgrade-popup
    // （该页已在 src/pages.json 注册，路径是插件写死的绝对路径，不能改）。
    await updateManager.showUpdate(toPackageInfo(info, platform))
    // 弹窗已经展示出来了 → 这时再记「已提示」。
    // ⚠️ 顺序很重要：之前是 showUpdate **之前**就记，导致弹窗页打不开时
    //    版本号也被记下 ⇒ 下次冷启动静默跳过，非强制更新再也不提示。
    markPrompted(info.version_name)
    return { status: 'prompted', info }
  } catch (e) {
    const message = e instanceof Error ? e.message : '打开升级页失败'
    if (!options?.silent) {
      uni.showToast({ title: message, icon: 'none' })
    }
    return { status: 'failed', message }
  }
}

/**
 * 启动后的自动检查（延迟调用）。
 *
 * 为什么要延迟：
 *   · 启动瞬间网络最拥堵，检查更新不是首屏必需的东西，抢带宽没意义；
 *   · 隐私弹窗此时可能正在关闭（mask 动画），弹升级页会被遮住，
 *     用户看到的是"弹了个东西但点不动"。
 */
export function scheduleStartupUpdateCheck(delayMs = 3000): void {
  setTimeout(() => {
    void checkAppUpdate({ silent: true })
  }, delayMs)
}
