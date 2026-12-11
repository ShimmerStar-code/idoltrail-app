// 「关于我们」页的版本渠道标签（正式版 / 测试版）。
//
// ⚠️ 为什么不能用编译期常量：
//   曾经 src/constants/appInfo.ts 里有 `APP_VERSION_LABEL = '内部测试版'`，
//   那是**编译期硬编码** —— 字符串在打包那一刻就烧进包里了。
//   于是每次云打包发版，页面上的标签仍然是「内部测试版」，
//   标签与实际分发形态脱钩，改一次标签就要重新发一次版。
//
// 现在按**当前生效的接口地址**判定：
//   · 指向正式环境（idoltrail.com 域名）⇒ 正式版
//   · 其余（测试环境 api.idolact.cn、本机、其它自建域名）⇒ 测试版
//
// 好处：调试包里连点版本号切到测试服，标签会自己从「正式版」变成「测试版」，
// 不用改代码、不用重新发版就能如实反映「这个包连的是哪套数据」。
//
// ⚠️ 与服务端 app_versions.channel 的区别（别把两者混为一谈）：
//   · channel 是**分发渠道**（华为 / 小米 / 官网…），由运营在后台录入；
//   · 这里是**环境标识**，描述的是后端环境，不是分发渠道。

import { getApiBaseUrl, isProductionApiBase } from './apiBase'

/** 正式环境（生产 v2 隔离栈） */
export const VERSION_LABEL_RELEASE = '正式版'

/** 非正式环境（测试服 / 自建地址 / 本机） */
export const VERSION_LABEL_TEST = '测试版'

/**
 * 当前应该展示的版本渠道标签。
 *
 * 纯读内存（getApiBaseUrl 不触发同步原生调用），可以在模板里直接调，
 * 也可以在 onShow 里算一次存进 ref（推荐：切完地址返回时需要刷新）。
 */
export function getVersionLabel(): string {
  return isProductionApiBase(getApiBaseUrl()) ? VERSION_LABEL_RELEASE : VERSION_LABEL_TEST
}
