// App 版本信息（检查更新）。
//
// 对应后端公开接口：GET /api/v1/public/app-versions/latest?platform=android&app_version=0.1.3
//
// 数据源与官网下载区、后台二维码**同源**：
//   运营在管理后台「App 版本与下载」里录入新版本 → 这里立刻能查到。
//   因此运营改一次版本，官网按钮、已印发的二维码、App 内提示全部同步，
//   不需要为了改一句更新说明就发一个版。
//
// 字段名与客户端插件 uni-upgrade-center-app 的 `UniUpgradeCenterResult`
// 刻意对齐（见该插件 utils/call-check-version.ts）：
// 插件直接按这些名字取，映射层不需要做二次翻译。

export type AppPlatform = 'android' | 'ios' | 'harmony'

/**
 * 一个应用市场（跳商店更新）的跳转配置。
 *
 * 与服务端 `model.StoreItem`、插件的 `StoreListItem` 三方一致。
 */
export interface AppStoreItem {
  /** 是否启用 */
  enable: boolean
  /** 标识，同一版本内唯一 */
  id: string
  /** 展示名，如「华为应用市场」 */
  name: string
  /** 跳转 scheme，如 market://details?id=com.idoltrail.app */
  scheme: string
  /** 优先级，数值大的先试 */
  priority: number
}

export interface AppVersionInfo {
  /** 平台 */
  platform: AppPlatform
  /** 版本号，与 APK 内 manifest.json 的 versionName 一致，如 0.1.1 */
  version_name: string
  /** 版本号数值，用于比较新旧（0.1.1 → 1001） */
  version_code: number
  /** 安装包下载直链（uniCloud 云存储的永久链接） */
  download_url: string
  /** 安装包字节数，0 表示未录入 */
  file_size: number
  /** APK 的 SHA256；空串表示历史记录未录入，不启用摘要校验 */
  sha256?: string
  /** 渠道标签，如「内部测试版」；空串表示正式版 */
  channel: string
  /** 是否强制更新：1 时提示不可跳过 */
  mandatory: boolean
  /**
   * 最低强制版本；客户端版本低于它时按强制更新处理。空串 = 不启用。
   *
   * 与 mandatory 的区别：mandatory 是「这一版就强制」，
   * min_version 是「低于某个门槛的旧客户端都强制」。
   */
  min_version: string
  /**
   * 服务端按客户端当前版本算出的「本次是否强制」。
   *
   * ⭐ 这个判定**必须在服务端做**：客户端比较的是「能不能升级」，
   * 这里比的是「升级能不能跳过」，两件事分开算才不会漏。
   */
  effective_is_mandatory: boolean
  /** 应用市场列表（跳商店更新）；空数组 = 直接下载安装包 */
  store_list: AppStoreItem[]
  /** 安装提醒（仅 Android 生效：后台下载 + 完成后提示安装） */
  update_prompt: boolean
  /** 安装提醒内容；空串 = 用客户端默认文案 */
  update_prompt_content: string
  /** 更新说明 */
  notes: string
  /** 对外发布时间 */
  published_at?: string
}
