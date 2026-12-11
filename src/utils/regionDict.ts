// 地区词典：城市 / 国家展示名的**唯一运行时数据源**。
//
// ── 为什么需要它 ───────────────────────────────────────────────────────
//
// 活动场次表（event_sessions.city）存的是**录入时的原始写法**，且同城多写法并存：
//
//	香港   → "Hong Kong" + "Xianggang"
//	澳门   → "Aomen" + "Macao"
//	西安   → "Xi'an"
//	呼和浩特 → "Huhehaote"
//
// App 原先靠包内硬编码的中文表（constants/cities.ts）把��些写法翻成中文，
// 结果是：**界面语言切到英文 / 日文 / 韩文时，城市名仍然是中文**。
//
// 改法：服务端下发一张「写法 → 多语展示名」的词典（GET /dictionaries/region），
// App 端下载后**本地建表**，按当前语言查表。
//
// ── 为什么是「本地建表」而不是「每次查服务端」 ──────────────────────────
//
// 线上 distinct 的城市写法有 917 个。一屏活动列表可能同时出现几十个城市，
// 逐个查服务端 ⇒ 每屏几十次请求，不可接受。
// 实测词典全量 JSON 约 410 KB（gzip 后约 100 KB），下载一次即可。
//
// ── 内存占用（实测 V8 堆增量） ─────────────────────────────────────────
//
//	不常驻                        0 KB
//	只留当前语言（Map）           约 260 KB
//	四种语言全留（Map）           约 280 KB
//
// 差值只有 20 KB，不值得为省它引入「惰性补全」的复杂度
// ⇒ **内存里只解析当前语言那一档**，切语言时从 storage 里重新解析另一档
// （不重新下载、不叠加内存）。
//
// ── 与服务端的兼容性（App 与服务端不可能同时升级） ─────────────────────
//
//	新版 App + 旧版服务端 → 词典接口返回 400/404 ⇒ 自动降级到包内静态表
//	                        （行为与今天完全一致：中文界面正常，英文界面仍是中文）
//	旧版 App + 新版服务端 → 老 App 不会调用词典接口 ⇒ 完全不受影响
//	新版 App + 新版服务端 → 完整生效
//
// ⇒ **服务端可以先上线，App 后上线；反过来也可以。** 两种顺序都不会坏。

import { getKv, setKv } from '@/utils/kv'
import { request } from '@/utils/request'
import { i18n } from '@/locale'
import { ref } from 'vue'

// ── 常量 ────────────────────────────────────────────────────────────────

/** storage key：词典原文（含全部语言）+ 版本号 */
const STORAGE_KEY = 'region:dict:v1'

/** 词典内容版本号（服务端下发），用于条件请求 */
const STORAGE_VERSION_KEY = 'region:dict:version:v1'

/**
 * 词典多久重新拉一次。
 *
 * 词典内容只随「后台改译名 / 新增城市」变化，频率极低；
 * 但 App 端要能感知到变化 ⇒ 设一个温和的周期（6 小时），
 * 与服务端缓存 TTL 对齐。
 */
const REFRESH_INTERVAL_MS = 6 * 60 * 60 * 1000

/** 上次成功拉取词典的时间戳 */
const STORAGE_FETCHED_AT_KEY = 'region:dict:fetched_at:v1'

// ── 类型 ────────────────────────────────────────────────────────────────

/** 一条地区的多语展示名 */
export interface RegionDictEntry {
  zh: string
  en: string
  ja: string
  ko: string
}

/** 服务端词典响应 */
interface RegionDictPayload {
  code: number
  data?: {
    kind?: string
    version?: string
    /** 内容未变化（服务端命中 If-None-Match） */
    notModified?: boolean
    names?: Record<string, RegionDictEntry>
    countries?: Record<string, RegionDictEntry>
  }
  message?: string
}

/** 落盘的词典原文 */
interface StoredDict {
  version: string
  names: Record<string, RegionDictEntry>
  countries: Record<string, RegionDictEntry>
  fetchedAt: number
}

// ── 内存状态 ────────────────────────────────────────────────────────────

/**
 * 当前语言的查表结果。
 *
 * 只保留**一种**语言：内存占用在「单语 260KB / 四语 280KB」之间只差 20KB，
 * 而「四语常驻」会让切语言时多留一份无用数据。
 *
 * ⚠️ 初值必须与 currentAppLocale() 一致（见下方初始化），
 *    否则 applyDict 的并发保护会把第一次建表误判成「过期语言」而丢弃。
 */
let currentNames: Map<string, string> | null = null
let currentCountries: Map<string, string> | null = null

/** 词典是否已就绪（成功拉到过） */
let dictReady = false

/**
 * 词典版本号（自增）。
 *
 * 供界面建立 computed 依赖：词典换表（语言切换 / 首次加载完成）时自增，
 * 依赖它的 computed 自动重算 ⇒ 那些**直接调用** regionName() 的模板表达式
 * 也能跟着更新（否则它们只在首次渲染时取一次值，不会因语言切换而变）。
 */
export const dictRevision = ref(0)

/** 是否已尝试过加载（避免并发重复请求） */
let loading: Promise<void> | null = null

// ── key 归一化 ──────────────────────────────────────────────────────────
//
// ⚠️ 这段算法必须与服务端 internal/regionkey/key.go **逐字一致**。
//    两侧任一改动都会让查表静默失配（界面退回原始写法，不报错、不白屏，
//    极难发现）。服务端有对应的契约测试固定住这些用例。

/**
 * 把地区名归一化成查表用的 key。
 *
 * 规则（与服务端 regionkey.NormalizeKey 一致）：
 *  1. 去首尾空白
 *  2. 转小写
 *  3. 弯引号 → 直引号
 *  4. NFD 分解 → 去掉组合音标（U+0300–U+036F）→ NFC 重组
 *  5. 连续空白折叠成单个空格
 *
 * 第 4 步是为了让「K\u014dfu」（地区表写法）与「Kofu」（库里写法）命中同一条。
 */
/**
 * 归一化用例表（与 scripts/region-dict-cases.json 同源）。
 *
 * 用途：把「这个 key 应该长什么样」固定在源码里，
 * 让 scripts/check-region-dict.mjs 能校验 App 端与服务端两侧一致。
 *
 * ⚠️ 改归一化算法时必须同步改这三处：
 *   1. 本表的 want
 *   2. scripts/region-dict-cases.json
 *   3. 服务端 internal/regionkey/key_test.go
 */
export const REGION_KEY_CASES: { raw: string; want: string }[] = [
  { raw: "Beijing", want: "beijing" },
  { raw: "  Shanghai  ", want: "shanghai" },
  { raw: "Hong Kong", want: "hong kong" },
  { raw: "Xi'an", want: "xi'an" },
  { raw: "Xi\u2019an", want: "xi'an" },
  { raw: "K\u014dfu", want: "kofu" },
  { raw: "Kofu", want: "kofu" },
  { raw: "\u014ctsu", want: "otsu" },
  { raw: "Otsu", want: "otsu" },
  { raw: "S\u00e3o Paulo", want: "sao paulo" },
  { raw: "New   York", want: "new york" },
  { raw: "", want: "" },
  { raw: "   ", want: "" }
]

export function normalizeRegionKey(raw: string): string {
  if (!raw) return ''
  let s = raw.trim().toLowerCase()
  // 弯引号 → 直引号；全角连字符 / 表意空格 → 半角
  // （用 \u 转义写，避免源码里出现不可见字符）
  s = s.replace(/[\u2018\u2019]/g, "'").replace(/[\u201c\u201d]/g, '"')
  s = s.replace(/[\uff0d]/g, '-').replace(/[\u3000]/g, ' ')
  // NFD 分解后去掉组合音标标记（U+0300–U+036F）
  s = s.normalize('NFD').replace(/[\u0300-\u036f]/g, '')
  // NFC 重组
  s = s.normalize('NFC')
  return s.replace(/\s+/g, ' ').trim()
}

// ── 语言映射 ────────────────────────────────────────────────────────────

/** App locale → 词典里的语言字段 */
function langField(locale: string): keyof RegionDictEntry {
  switch (locale) {
    case 'zh-Hans': return 'zh'
    case 'ja': return 'ja'
    case 'ko': return 'ko'
    default: return 'en'
  }
}

/** 当前 App 语言（跟随 vue-i18n 的实际值，而不是 storage 里的偏好） */
function currentAppLocale(): string {
  return String(i18n.global.locale.value || 'zh-Hans')
}

/**
 * 建表用的语言标识。
 *
 * 用 App 的 locale（'zh-Hans' / 'en' / 'ja' / 'ko'）而不是词典的语言字段名，
 * 这样 currentLocale 与 i18n 的实际值始终同源 ⇒ 查表时能用「两者相等」判断
 * 「这张表是不是当前语言的表」。
 */
function currentLocaleKey(): string {
  return currentAppLocale()
}

// ── 加载 ────────────────────────────────────────────────────────────────

/**
 * 加载词典（幂等、可重复调用）。
 *
 * 时序：
 *  1. 先读 storage 里的旧词典 → **立刻**用起来（首屏不等网络）
 *  2. 再看是否需要刷新（超过 REFRESH_INTERVAL 或本地没有词典）
 *  3. 需要刷新才发请求；带上本地 version 做条件请求
 *
 * ⚠️ 失败一律静默降级：拿不到词典就用包内静态表（constants/cities.ts），
 *    界面行为回到今天的样子，绝不白屏、绝不崩。
 */
export async function loadRegionDict(): Promise<void> {
  if (loading) return loading
  loading = doLoad().finally(() => {
    loading = null
  })
  return loading
}

async function doLoad(): Promise<void> {
  // 1. 先用本地缓存
  //
  // ⚠️ 建表用的语言必须取**此刻**的语言，而不是进入函数时捕获的：
  //   loadRegionDict() 是异步的（先读 storage），这期间用户可能已经切了语言。
  //   ⇒ 每次真正建表前都重新读一次当前语言。
  const stored = await getKv<StoredDict>(STORAGE_KEY)
  if (stored && stored.names && stored.countries) {
    applyDict(stored, currentAppLocale())
    dictReady = true
  }

  // 2. 判断是否需要刷新
  const fetchedAt = (await getKv<number>(STORAGE_FETCHED_AT_KEY)) || 0
  const stale = Date.now() - fetchedAt > REFRESH_INTERVAL_MS
  if (stored && !stale) return
  if (!stored && dictReady) return

  // 3. 拉取（带条件请求）
  try {
    const version = (await getKv<string>(STORAGE_VERSION_KEY)) || ''
    const res = await request<RegionDictPayload['data']>(
      '/dictionaries/region',
      {
        method: 'GET',
        silent: true,
        header: version ? { 'If-None-Match': version } : {},
      },
    )
    if (!res) return
    // 内容未变化：版本号一致，保留本地词典
    if (res.notModified) {
      await setKv(STORAGE_FETCHED_AT_KEY, Date.now())
      if (stored) applyDict(stored, currentAppLocale())
      return
    }
    if (!res.names || !res.countries) return
    const next: StoredDict = {
      version: res.version || '',
      names: res.names,
      countries: res.countries,
      fetchedAt: Date.now(),
    }
    await setKv(STORAGE_KEY, next)
    await setKv(STORAGE_VERSION_KEY, next.version)
    await setKv(STORAGE_FETCHED_AT_KEY, next.fetchedAt)
    applyDict(next, currentAppLocale())
    dictReady = true
  } catch (e) {
    // 老版本服务端没有这个接口（400/404）⇒ 静默降级到包内静态表
    console.warn('[regionDict] 词典加载失败，使用包内静态表兜底:', e)
  }
}

/** 把词典应用到内存（只取当前语言那一档） */
function applyDict(dict: StoredDict, locale: string): void {
  // ⚠️ 并发保护：applyDict 是异步链路上的同步步骤，可能与另一次建表交错
  //   （例如 loadRegionDict 正在建表时用户切了语言）。
  //   ⇒ 建表期间语言若已变，这张表就是**过期的语言** ⇒ 丢弃。
  //   丢弃后由 applyRegionDictLocale / 下次 load 重建，不会闪回旧语言。
  if (locale !== currentLocaleKey()) return

  const field = langField(locale)
  const names = new Map<string, string>()
  for (const key in dict.names) {
    const entry = dict.names[key]
    const value = entry && entry[field] ? entry[field] : entry ? entry.en : ''
    if (value) names.set(key, value)
  }
  const countries = new Map<string, string>()
  for (const code in dict.countries) {
    const entry = dict.countries[code]
    const value = entry && entry[field] ? entry[field] : entry ? entry.en : ''
    if (value) countries.set(code.toUpperCase(), value)
  }
  currentNames = names
  currentCountries = countries
  // 表换好了 ⇒ 通知界面重渲染（首屏可能已经用原文渲染过了）
  triggerDictRefresh()
}

/**
 * 切换语言后重新建表（内存里换一档，不重新下载）。
 *
 * 由 utils/locale.ts 的 applyLocale 调用。
 *
 * ⚠️ 必须**同步**完成第一步：applyLocale 之后立刻会有界面用新语言渲染
 *    （用户切语言 → 首页/列表的文案立刻变），若这里异步换表，
 *    那一瞬间会拿旧语言的译文渲染地名 ⇒ 闪一下再变。
 *    所以先同步把语言标记切过去并让查表返回原文，
 *    再异步解析新语言那一档；解析完再刷新一次界面。
 */
export function applyRegionDictLocale(locale: string): void {
  if (locale === currentLocaleKey()) return
  // 先同步切语言标记：查表在词典还没准备好时返回原文（不会闪回旧语言）
  currentNames = null
  currentCountries = null
  if (!dictReady) return
  // 再异步解析新语言那一档（词典原文在 storage 里，不重新下载）
  void (async () => {
    const stored = await getKv<StoredDict>(STORAGE_KEY)
    if (stored && stored.names && stored.countries) {
      applyDict(stored, locale)
      // 表换好了 ⇒ 让界面重渲染一次（地名从原文变成译文）
      triggerDictRefresh()
    }
  })()
}

/** 通知界面重渲染（词典换表后） */
function triggerDictRefresh(): void {
  dictRevision.value++
}

// ── 查询 ────────────────────────────────────────────────────────────────

/**
 * 查一个城市/地区在某语言下的展示名。
 *
 * @param raw   库内原始写法（"Xianggang" / "Xi'an" / "Beijing" …）
 * @param locale 可选，不传则用当前 App 语言
 * @returns 查不到时返回**原文**（保持现状：不显示空白）
 */
export function regionName(raw: string, locale?: string): string {
  if (!raw) return ''
  const loc = locale || currentLocaleKey()
  // ⚠️ 内存里只有当前语言那一档。传入别的语言时不能拿错档用
  //    （否则切语言瞬间会闪回上一个语言的译文）⇒ 此时返回原文，由调用方兜底。
  if (loc !== currentLocaleKey()) return raw
  if (!currentNames) return raw
  const hit = currentNames.get(normalizeRegionKey(raw))
  return hit || raw
}

/**
 * 查一个国家在某语言下的展示名。
 *
 * @param iso    ISO 3166-1 alpha-2 两位码（CN / JP / HK …）
 * @param locale 可选，不传则用当前 App 语言
 */
export function countryName(iso: string, locale?: string): string {
  if (!iso) return ''
  const loc = locale || currentLocaleKey()
  if (loc !== currentLocaleKey()) return iso.toUpperCase()
  if (!currentCountries) return iso.toUpperCase()
  const hit = currentCountries.get(iso.toUpperCase())
  return hit || iso.toUpperCase()
}

/** 词典是否已就绪（用于埋点 / 排查） */
export function isRegionDictReady(): boolean {
  return dictReady
}

/** 清空词典缓存（调试用：强制下次重新下载） */
export async function clearRegionDictCache(): Promise<void> {
  currentNames = null
  currentCountries = null
  dictReady = false
  await setKv(STORAGE_KEY, null)
  await setKv(STORAGE_VERSION_KEY, '')
  await setKv(STORAGE_FETCHED_AT_KEY, 0)
}
