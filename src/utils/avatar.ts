/**
 * 头像统一取值入口。
 *
 * 全 app 的头像渲染都必须走这里，不要在模板里写 `item.avatar_url || '...'`：
 *   - 偶像 → getArtistAvatarSrc(artist)
 *   - 用户 → getUserAvatarSrc(user)
 *   - 已知类型/gender 但没有 URL → getDefaultAvatarSrc(type, gender)
 *
 * 默认头像一律走本地文件（utils/defaultAvatar.ts），不给网络请求，
 * 原因与背景见该文件顶部注释。
 *
 * ⚠️ 凡是渲染网络头像的地方，<image> 上都要绑 `@error="markAvatarFailed(数据)"`：
 *    地址合法但运行时拉不到（404、弱网）时，只有 @error 能把它换成默认头像。
 *    少了这一步就是一块空白。
 */

import { reactive } from 'vue'
import {
  defaultAvatarKeyFromUrl,
  defaultAvatarSrc,
  isDefaultAvatarUrl,
  type DefaultAvatarKey,
} from './defaultAvatar'
import { avatarThumb } from './image'

export { isDefaultAvatarUrl }

/** 图片扩展名：地址的 path 必须以这些之一结尾，才算「能直接渲染的图片」 */
const IMAGE_EXT_RE = /\.(?:jpe?g|png|webp|gif|bmp|avif|heic|heif|tiff?|svg)$/i

/** 维基百科系域名（commons.wikimedia.org 与各语言站） */
const WIKI_HOST_RE = /(?:^|\.)(?:wikipedia|wikimedia)\.org$/i

/**
 * 判断一个地址能不能被 <image> 直接渲染。
 *
 * 库里有一批「看着像地址、实际取不到图」的脏数据：
 *   1. **维基百科的文件说明页**
 *      （https://commons.wikimedia.org/wiki/File:Andy_Lau_(cropped).jpg）
 *      —— 返回的是 HTML 页面而不是图片，<image> 必然加载失败 ⇒ 头像空白；
 *   2. **明文 http** —— Android 9+（targetSdk 34）默认禁止明文流量，必然失败；
 *   3. **相对路径**（/static/xxx.jpg）—— 会被当成 App 包内资源解析，包里没有 ⇒ 失败；
 *   4. **不是图片的地址**（path 不带图片扩展名，如专辑页 / 网页地址）。
 *
 * 这几类一律按「没录入头像」处理，交回按性别分的默认头像。
 * 判定比「看着像地址就认」严格是有意的：默认头像只是少一张真人照，
 * 而拉到一个 HTML 页面会让 <image> 变成一块空白，比默认头像更糟。
 */
export function isRenderableImageUrl(url?: string): boolean {
  const raw = (url ?? '').trim()
  if (!raw) return false
  // 只认 https：Android 9+ 默认禁止明文流量，http 必然加载失败
  if (!/^https:\/\//i.test(raw)) return false
  const rest = raw.slice(raw.indexOf('://') + 3)
  const cut = rest.search(/[/?#]/)
  const host = (cut >= 0 ? rest.slice(0, cut) : rest).toLowerCase()
  const path = cut >= 0 ? rest.slice(cut) : '/'
  // 维基百科的文件说明页返回 HTML，不是图片。
  // /wiki/Special:FilePath/xxx 会 302 到真实图片，可用，故放行。
  if (
    WIKI_HOST_RE.test(host) &&
    /\/wiki\//i.test(path) &&
    !/\/wiki\/special:filepath\//i.test(path)
  ) {
    return false
  }
  const cleanPath = path.split('#')[0].split('?')[0]
  return IMAGE_EXT_RE.test(cleanPath)
}

/**
 * 失败头像的归一化 key。
 *
 * 同一个图片可能以两种形态出现：原始地址、以及经 avatarThumb 追加了
 * `?x-oss-process=...` 的缩略图地址。两边要能对上同一个 key，
 * 所以统一去掉 query / fragment。
 */
function avatarKey(url: string): string {
  const i = url.search(/[?#]/)
  return i >= 0 ? url.slice(0, i) : url
}

/**
 * 已经确认加载失败的头像地址。
 *
 * 用 reactive 而不是普通 Set：模板里 getArtistAvatarSrc 会读它，
 * 写入失败标记后，渲染到该地址的组件会自动重渲染并换成默认头像。
 * Vue 的 reactive Set 按 key 精确追踪依赖，因此只重渲染用到这个地址的头像，
 * 不会连带刷新整屏。
 */
const failedAvatarUrls = reactive(new Set<string>())

/**
 * 记住某个头像地址加载失败，之后一律走默认头像。
 *
 * 用法：模板上绑 `@error="markAvatarFailed(item)"`，
 * 参数既可以是带 avatar_url 的对象，也可以直接是地址字符串。
 */
export function markAvatarFailed(
  target?: { avatar_url?: string } | string | null,
): void {
  const url = typeof target === 'string' ? target : target?.avatar_url
  if (!url) return
  const key = avatarKey(url)
  if (key) failedAvatarUrls.add(key)
}

/**
 * 按 type/gender 判定默认头像分类；type/gender 缺失或认不出时返回 null，
 * 交由调用方用其他线索（默认图 URL）继续判定。
 *
 * 与后端 model.ResolveAvatar 严格同口径（server: internal/model/artist_defaults.go）：
 *   group → 组合图，character → 虚拟形象，female → 女性，male → 男性。
 */
function kindByTypeGender(type?: string, gender?: string): DefaultAvatarKey | null {
  if (type?.toLowerCase() === 'group') return 'group'
  switch (gender?.toLowerCase()) {
    case 'character':
      return 'virtual_persona'
    case 'female':
      return 'girl'
    case 'male':
      return 'boy'
    default:
      return null
  }
}

/** 默认头像分类；没有任何线索时按男兜底 */
export function avatarKind(type?: string, gender?: string): DefaultAvatarKey {
  return kindByTypeGender(type, gender) ?? 'boy'
}

/** 按 type/gender 取默认头像的本地地址 */
export function getDefaultAvatarSrc(type?: string, gender?: string): string {
  return defaultAvatarSrc(avatarKind(type, gender))
}

/**
 * 偶像头像。
 *
 * 库里没头像、或后端 ResolveAvatar 填的是默认占位图 → 一律给本地默认图。
 * 关键在于「不把默认图当网络图用」：走 URL 会让同一张默认图被每个偶像各拉一次，
 * 偶像首页一次 9 × N 个偶像就是几十次重复请求。
 *
 * 分类优先级：type/gender → 默认图 URL 反推 → 男。
 * type/gender 是数据真相，能纠正库里存错的默认值（如组合存成 boy.png）；
 * URL 反推兜住「只下发 avatar_url、没有 type/gender」的精简 VO。
 *
 * 另外两类「有地址但取不到图」的地址也在这里就地降级：
 *   · 地址本身不是可直接渲染的图片（维基百科文件页 / 明文 http / 非图片路径）
 *     → isRenderableImageUrl 判定为不可渲染；
 *   · 地址合法但运行时加载失败（404、弱网）
 *     → 由 markAvatarFailed 记下，后续渲染直接用默认图。
 */
export function getArtistAvatarSrc(artist?: {
  avatar_url?: string
  type?: string
  gender?: string
}): string {
  const url = artist?.avatar_url
  if (
    !url ||
    isDefaultAvatarUrl(url) ||
    !isRenderableImageUrl(url) ||
    failedAvatarUrls.has(avatarKey(url))
  ) {
    const kind =
      kindByTypeGender(artist?.type, artist?.gender) ??
      defaultAvatarKeyFromUrl(url) ??
      'boy'
    return defaultAvatarSrc(kind)
  }
  // 缩略图：原图解码后动辄 4MB，列表里一屏就有几十张 → OOM 的头号来源
  return avatarThumb(url)
}

/**
 * 用户头像。
 * 用户性别：0=保密（虚拟形象）、1=男、2=女；未设置或异常都按男。
 */
export function getUserAvatarSrc(user?: {
  avatar_url?: string
  gender?: number
}): string {
  const url = user?.avatar_url
  if (
    url &&
    !isDefaultAvatarUrl(url) &&
    isRenderableImageUrl(url) &&
    !failedAvatarUrls.has(avatarKey(url))
  ) {
    return avatarThumb(url)
  }
  const g = user?.gender
  if (g === 0) return defaultAvatarSrc('virtual_persona')
  if (g === 2) return defaultAvatarSrc('girl')
  return defaultAvatarSrc('boy')
}
