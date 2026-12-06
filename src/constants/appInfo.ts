// 运营主体与合规披露信息。
//
// ⚠️ 上线前必须逐项核验（本文件是协议正文与「关于」页的唯一数据源）：
//   ICP_FILING_NO  工信部 ICP 备案号，格式如「京ICP备2024xxxxxxx号」
//
// 未填写的一律**不渲染**，绝不使用占位串（例如假的「京234682736487234」），
// 应用商店审核会直接核查备案号真实性，占位串属虚假信息。
// 备案号尚未取得时，UI 隐藏备案行，不要保留任何形式的假值。

/** 运营主体全称，与营业执照 / 应用商店提交的主体一致 */
export const APP_COMPANY = '六等星夜（北京）科技有限责任公司'

/** 对外联系邮箱，隐私政策与用户协议的投诉举报入口 */
export const CONTACT_EMAIL = 'idoltrail@shimmer-star.com'

export const PLATFORM_PUBLISHER_ID = 'idoltrail'
export const PLATFORM_PUBLISHER_NAME = 'idoltrail'
export const APP_WEBSITE_URL = 'https://www.idoltrail.com'

/** 运营主体所在地（用于争议解决条款） */
export const APP_REGION = '北京市'

/**
 * ICP 备案号。空串表示尚未取得/待核验，UI 不展示备案行。
 * 上线前请填入工信部公示的真实备案号。
 */
export const ICP_FILING_NO = '京ICP备2024102003号-2A'

/**
 * App 版本名，与 manifest.json versionName 保持一致。
 *
 * ⚠️ 五处必须对齐（CLAUDE.md「版本号要对齐」）：
 *   · manifest.json 顶层 versionName / versionCode
 *   · manifest.json app-plus.distribute.android.versionname / versioncode
 *   · 本常量 APP_VERSION_NAME
 *   · 后台 admin 的 app_versions 表（运营录入）
 *   · 后端 DeriveVersionCode 的推导公式（major*1e6 + minor*1e3 + patch）
 *
 * ⚠️ 这是**发版快照**，只作兜底：「关于我们」页优先显示**运行时**版本
 * （getAppVersion() 读 plus.runtime.version）——
 * 用户装的包可能比这个快照新或旧（灰度包、渠道包），快照会脱节。
 *
 * ⚠️ 手动改 manifest.json 时**必须同步改这里**：
 * `npm run check:version` 会在构建期断言两侧一致（打 tag 发版时
 * 由 `scripts/ci/set-release-version.mjs` 统一改写，不必手动）。
 */
export const APP_VERSION_NAME = '0.1.6'

// ⚠️ 这里**不要**再加「版本渠道标签」之类的编译期常量。
//
// 曾经有过 `APP_VERSION_LABEL = '内部测试版'` —— 字符串在打包那一刻就烧进包里了，
// 于是每次云打包发版，「关于我们」页的标签仍然是「内部测试版」，
// 标签与实际分发形态脱钩，改一次标签就要重新发一次版。
//
// 现在标签是**运行期**按当前生效的接口地址判定的：
// 正式环境（idoltrail.com）⇒ 正式版，其余 ⇒ 测试版。
// 实现见 src/utils/versionChannel.ts。

