// 国家/地区名称映射
//
// 与 cities.ts 同源：后端 event_sessions.country / artists.country 存 ISO 3166-1
// alpha-2 两位码（CN / JP / KR / HK / MO …），前端用本文件转中文展示。
//
// ⚠️ 偶像页不要直接用本表，改用 ./artistCountries：那边是偶像语境，
//    港澳台保留为「中国台湾 / 中国香港」，且首页分组会把 SG/MY/TH
//    合并成「新马泰」。本表用于「城市·国家」这种需要准确国名的场合，
//    港澳台折叠成「中国」以避免「香港.中国香港」重复。

import { formatCity as formatCitySafe } from "./cities"
import { countryName, dictRevision } from '@/utils/regionDict'

/** ISO 3166-1 alpha-2 → 国家/地区中文名 */
export const COUNTRY_NAMES: Record<string, string> = {
  // ── 中国 ──
  // 港澳台统一归到「中国」，而不是 ISO 官方名的「中国香港 / 中国澳门」。
  // 原因：展示格式是「城市·国家」，城市已经是"香港"时再拼「中国香港」
  // 会输出「香港.中国香港」，同一地名重复两次。本平台是中国演出票务，
  // 港澳台与大陆其他城市并列，归到「中国」既简洁又与格式一致。
  CN: "中国",
  HK: "中国",
  MO: "中国",
  TW: "中国",
  // ── 东北亚 ──
  JP: "日本",
  KR: "韩国",
  KP: "朝鲜",
  MN: "蒙古",
  // ── 东南亚 ──
  SG: "新加坡",
  MY: "马来西亚",
  TH: "泰国",
  VN: "越南",
  ID: "印度尼西亚",
  PH: "菲律宾",
  // ── 欧美 ──
  US: "美国",
  GB: "英国",
  IE: "爱尔兰",
  FR: "法国",
  DE: "德国",
  AT: "奥地利",
  NL: "荷兰",
  BE: "比利时",
  CH: "瑞士",
  IT: "意大利",
  ES: "西班牙",
  PT: "葡萄牙",
  SE: "瑞典",
  NO: "挪威",
  DK: "丹麦",
  FI: "芬兰",
  PL: "波兰",
  RU: "俄罗斯",
  UA: "乌克兰",
  // ── 其他 ──
  CA: "加拿大",
  AU: "澳大利亚",
  NZ: "新西兰",
  BR: "巴西",
  IN: "印度",
}

/**
 * ISO 国家码 → 当前语言的国名，用于展示。
 *
 * 数据来源（两级）：
 *  1. **地区词典**（src/utils/regionDict.ts）：服务端下发的多语国名；
 *  2. **包内静态表**（本文件）：词典不可用时的兜底（只有中文）。
 *
 * ⚠️ **HK/MO/TW 折叠成「中国」是产品口径，不是翻译问题**：
 *    「城市·国家」场景里港澳台与大陆城市并列，归到「中国」既简洁又与格式一致
 *    （否则会出现「香港·中国香港」）。这个折叠与界面语言无关 ⇒
 *    折叠发生时**仍走中文**，不查词典。
 *    需要区分港澳台的地方（首页「全国」tab）用 countryTabLabel()。
 *
 * 空值返回空串；未知码回退原文（与 cities.ts 的 formatCity 保持同一回退策略），
 * 避免管理端新增国家后前端直接显示空白。
 */
export function formatCountry(code: string): string {
  if (!code) return ""
  const key = code.toUpperCase()
  // 港澳台折叠：走中文静态表，不查词典（见上方注释）
  if (key === "HK" || key === "MO" || key === "TW") return COUNTRY_NAMES[key]
  // ⚠️ 读 dictRevision 建立响应式依赖（词典换表/切语言时自动重渲染）
  void dictRevision.value
  const fromDict = countryName(key)
  if (fromDict && fromDict !== key) return fromDict
  return COUNTRY_NAMES[key] || key
}

/**
 * 「城市·国家」展示串，用于场次地点等需要同时交代两者的位置。
 * 分隔符统一用间隔号 U+00B7，中英文内容一律相同，不随文字语种切换。
 * - 城市走 cities.ts 的 formatCity（按当前语言）
 * - 国家走本文件的 formatCountry（ISO 码 → 当前语言）
 * - 任意一侧为空则只返回另一侧，都空返回空串（调用方决定兜底文案）
 */
export function formatCityCountry(city: string, country: string): string {
  const c = formatCitySafe(city)
  const n = formatCountry(country)
  if (c && n) return `${c}·${n}`
  return c || n
}

/**
 * 「全国」tab 的动态国家名：首页「全国」实际是「定位所在国」（country=<定位国>），
 * tab 文案直接显示该国名（如「日本 / Japan」），未定位或 CN 时显示通用词「全国」。
 *
 * 与 COUNTRY_NAMES 的差别：HK/MO/TW 在这里**不折叠**成「中国」——
 * 定位在香港的用户，「全国」口径就是 country=HK，标签写「中国」会把人搞糊涂。
 */
const COUNTRY_TAB_ZH: Record<string, string> = {
  ...COUNTRY_NAMES,
  HK: "香港",
  MO: "澳门",
  TW: "台湾",
}

const COUNTRY_TAB_EN: Record<string, string> = {
  CN: "China", HK: "Hong Kong", MO: "Macao", TW: "Taiwan",
  JP: "Japan", KR: "South Korea", KP: "North Korea", MN: "Mongolia",
  SG: "Singapore", MY: "Malaysia", TH: "Thailand", VN: "Vietnam",
  ID: "Indonesia", PH: "Philippines",
  US: "United States", GB: "United Kingdom", IE: "Ireland", FR: "France",
  DE: "Germany", AT: "Austria", NL: "Netherlands", BE: "Belgium",
  CH: "Switzerland", IT: "Italy", ES: "Spain", PT: "Portugal",
  SE: "Sweden", NO: "Norway", DK: "Denmark", FI: "Finland",
  PL: "Poland", RU: "Russia", UA: "Ukraine",
  CA: "Canada", AU: "Australia", NZ: "New Zealand", BR: "Brazil", IN: "India",
}

/**
 * ISO 码 → tab 上的国家名（跟随当前界面语言）；未知码回退原文。
 *
 * 数据来源：地区词典优先（覆盖日/韩），静态表兜底。
 *
 * ⚠️ 与 formatCountry 的差别：这里**不折叠** HK/MO/TW（见上方注释），
 *    所以可以直接查词典拿真实国名。
 */
export function countryTabLabel(code: string, en: boolean): string {
  const c = (code || "").toUpperCase()
  if (!c) return ""
  // ⚠️ 读 dictRevision 建立响应式依赖（词典换表/切语言时自动重渲染）
  void dictRevision.value
  const fromDict = countryName(c)
  if (fromDict && fromDict !== c) return fromDict
  return (en ? COUNTRY_TAB_EN[c] : COUNTRY_TAB_ZH[c]) || c
}
