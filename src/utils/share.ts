// App 端原生分享。
//
// uni-app 的 App 平台没有微信那种「右上角胶囊 → 转发」的系统入口，
// 必须由业务代码主动调起分享面板（plus.share），并配合 manifest.json 中
// `app-plus.distribute.modules.share` / `app-plus.distribute.platforms` 的配置生效。
//
// 用法：
//   import { shareApp } from '@/utils/share'
//   shareApp({ title: 'xxx', url: 'https://...' })
//
// 注意：App 的分享能力依赖系统里装了哪些可分享的 App（微信/QQ/微博等），
// 由系统分享面板（plus.share.sendWithSystem）列出，未安装的不会出现。
//
// ⚠️ App 端**不接入微信分享 SDK**：分享面板是系统级的，
//   微信小程序在独立代码库（idoltrail-wechat）处理。

import { setAnalyticsSource } from "@/utils/analytics";

export interface ShareOptions {
  title: string
  /** 分享落地页链接，需要是外部可访问的 https 地址 */
  url?: string
  summary?: string
  imageUrl?: string
}

const SHARE_TITLE = 'idoltrail - 演唱会 / 音乐活动信息平台'

/**
 * 分享成功后打上来源渠道标记。
 *
 * ⚠️ 语义说明：App 端没有深链能力（分享出去的链接无法把用户带回 App），
 *   所以这里的 'share' 表示「会话内发生了分享动作」，**不是**「分享回流」。
 *   真正的回流渠道走启动参数里的 src（见 utils/analytics.ts 的 readLaunchSource）。
 *
 * 只在**分享成功**后打标：用户点了取消也算分享会让渠道口径失真。
 */
function markShareSucceeded() {
  try {
    setAnalyticsSource('share')
  } catch (e) {
    // 埋点失败绝不影响分享
  }
}

/**
 * 拉起系统分享面板。
 * App 端 `uni.share` 未内置，实现直接落到 plus.share 的"系统分享"能力，
 * 由系统弹出可用的分享目标。
 */
export function shareApp(opts: Partial<ShareOptions> = {}) {
  const title = opts.title || SHARE_TITLE
  const url = opts.url || ''
  // 分享内容是图片还是链接（分享落地页链接 vs 图片地址）。
  //
  // ⚠️ 这个变量必须提到条件编译分支**之外**：
  //   vue-tsc 不处理条件编译，会把各分支的代码同时纳入类型检查，
  //   分支内各自声明同名 const 会被判成重复声明（TS2451）。
  const isImage = !!url && /\.(png|jpe?g)$/i.test(url)
  // 图片分享时的图片地址列表（plus.share 的 pictures 类型是 string[]，
  // 直接写 `opts.imageUrl ? [opts.imageUrl] : undefined` 会被推断成
  // `(string | undefined)[]` 而类型不匹配 ⇒ 显式标注类型收窄）。
  const pictures: string[] | undefined = opts.imageUrl ? [opts.imageUrl] : undefined

  // #ifdef APP-HARMONY
  // 鸿蒙没有 plus 运行时 ⇒ 走 uni.shareWithSystem（运行时 HAR 里确认存在，
  // 且支持 type:'url' + href + summary 这套形状）。
  // 语义与安卓的 plus.share.sendWithSystem 一致：系统弹出可用的分享目标。
  ;(uni as any).shareWithSystem(
    {
      type: isImage ? 'image' : 'url',
      title,
      // url → 分享落地页链接；image → 图片地址
      href: url,
      summary: opts.summary || title,
      imageUrl: opts.imageUrl,
    },
    () => markShareSucceeded(),
    (e: any) => {
      console.warn('[share] cancel or fail', e)
    },
  )
  return
  // #endif

  // 安卓 / iOS
  // #ifdef APP-PLUS
  // 注意 plus.share 的签名是 (msg, successCB, errorCB)；
  // 系统分享只认 type + href/content/pictures 这几个字段。
  plus.share.sendWithSystem(
    {
      type: isImage ? 'image' : 'url',
      title,
      // url → 分享落地页链接；image → 图片地址
      href: url,
      content: opts.summary || title,
      pictures,
    },
    () => markShareSucceeded(),
    (e: any) => console.warn('[share] cancel or fail', e),
  )
  return
  // #endif

  // #ifdef H5
  // H5 预览态：退化为浏览器原生分享（需 HTTPS + 支持 Web Share API）
  const nav = globalThis.navigator as any
  if (nav?.share) {
    nav.share({ title, url }).then(() => markShareSucceeded()).catch(() => {})
    return
  }
  uni.showToast({ title: '当前环境不支持分享', icon: 'none' })
  // #endif
}

/**
 * 分享指定页面。内部把页面路径转成可外部访问的落地链接。
 * @param path 页面路径，如 '/pages/event/detail'
 * @param query 查询参数，如 { id: 123 }
 */
export function sharePage(path: string, query: Record<string, string | number> = {}, title?: string) {
  const qs = Object.entries(query)
    .map(([k, v]) => `${encodeURIComponent(k)}=${encodeURIComponent(String(v))}`)
    .join('&')
  const deepLink = `${uni.getAppBaseInfo?.()?.hostName || 'https://idoltrail.app'}${path}${qs ? '?' + qs : ''}`
  shareApp({ title: title || SHARE_TITLE, url: deepLink })
}

export { SHARE_TITLE }
