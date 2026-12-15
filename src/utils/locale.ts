import { i18n, type AppLocale } from '@/locale'
import { applyRegionDictLocale } from '@/utils/regionDict'

export type LanguagePref = 'system' | AppLocale

const STORAGE_KEY = 'fans:language_pref'

let currentPref: LanguagePref = 'system'

/** 语言标签归一：zh_CN / ZH-CN / " zh-cn " → zh-cn */
function normalizeLangTag(raw: unknown): string {
  return String(raw ?? '').trim().replace(/_/g, '-').toLowerCase()
}

/**
 * 语言标签 → AppLocale。
 *
 * - 中文（含繁体 zh-TW / zh-HK / zh-Hant）一律落 'zh-Hans'：本项目只有一套中文语言包。
 * - 日、韩使用对应语言包，其它非空语言回落到英文；只有空值才允许继续看下一候选。
 */
function localeFromLangTag(raw: unknown): AppLocale | '' {
  const tag = normalizeLangTag(raw)
  if (!tag) return ''
  if (tag === 'chinese' || tag.startsWith('zh')) return 'zh-Hans'
  const language = tag.split('-')[0]
  if (language === 'ja' || language === 'japanese') return 'ja'
  if (language === 'ko' || language === 'korean') return 'ko'
  return 'en'
}

/**
 * 收集设备语言候选，按可信度排序。
 *
 * ⚠️ 鸿蒙上 `uni.getSystemInfoSync().language` **不是系统语言**，而是
 *    **应用首选语言**（运行时 uni-getSystemInfo 模块里写死 `language: appLanguage`，
 *    appLanguage = `I18n.System.getAppPreferredLanguage()`）。
 *    HarmonyOS 的取值优先级是「应用语言设置 > 系统语言 > 应用默认语言」，
 *    应用没有匹配到系统语言的语言资源时会回落成 **en-US**
 *    ⇒ 明明系统是中文，却被判成英文（正文与原生 tabBar 全变英文）。
 *    `language` 在鸿蒙上承载系统为本 App 选择的语言，应优先于系统语言；
 *    `osLanguage` / `hostLanguage` 作为系统语言回退。
 *
 * 其它平台（Android/iOS）：`language` 本来就是系统语言，
 * `osLanguage` 与之同源 ⇒ 判定结果不变。
 */
function collectLanguageCandidates(): string[] {
  const out: string[] = []
  const push = (value: unknown) => {
    const tag = normalizeLangTag(value)
    if (tag) out.push(tag)
  }

  // language 是系统提供给当前 App 的首选语言（鸿蒙的「应用语言」）；
  // osLanguage / hostLanguage 是系统级语言，只有首选语言为空时才回退。
  // 不读取 appLanguage / uni.getLocale：uni.setLocale 会把 App 上次采用的
  // locale 写回运行时，不能用它判断「跟随系统」时的系统语言。
  try {
    const info = uni.getSystemInfoSync()
    push(info.language)
    push(info.osLanguage)
    push(info.hostLanguage)
  } catch {
    /* 运行时不支持：忽略 */
  }
  try {
    push(uni.getAppBaseInfo().hostLanguage)
  } catch {
    /* 运行时未实现 getLocale：忽略 */
  }
  return out
}

export function detectSystemLocale(): AppLocale {
  const candidates = collectLanguageCandidates()
  if (!candidates.length) {
    // 一个候选都读不到（极端情况）：保持旧行为，默认中文
    return 'zh-Hans'
  }
  for (const tag of candidates) {
    const hit = localeFromLangTag(tag)
    if (hit) return hit
  }
  return 'en'
}

export function effectiveLocale(pref: LanguagePref): AppLocale {
  return pref === 'system' ? detectSystemLocale() : pref
}

const TAB_TEXT_KEYS = ['events', 'artists', 'following', 'me'] as const

/**
 * 把当前语言的 tabBar 文案下发给**原生** tabBar。
 *
 * ⚠️ App 端 tabBar 是原生控件，pages.json 里的 `%tabBar.xxx%` 由原生层按
 *    运行时语言查 `__uniConfig.locales` 解析；解析不到就回落成英文
 *    （构建产物里 `__uniConfig` 没有 fallbackLocale，默认兜底就是 en）。
 *    ⇒ 这条通路在鸿蒙上不可靠，必须显式下发一次文案。
 */
export function syncTabBarText(): void {
  TAB_TEXT_KEYS.forEach((key, index) => {
    try {
      const text = String(i18n.global.t(`tab.${key}`))
      // t() 解析失败会原样返回 key（'tab.events'）——下发给原生会显示成 "tab.events"
      if (!text || text === `tab.${key}`) return
      uni.setTabBarItem({ index, text })
    } catch (e) {
      console.warn('[locale] setTabBarItem failed:', e)
    }
  })
}

export function applyLocale(locale: AppLocale): void {
  try {
    i18n.global.locale.value = locale
  } catch (e) {
    console.warn('[locale] set vue-i18n locale failed:', e)
  }
  try {
    uni.setLocale(locale)
  } catch (e) {
    console.warn('[locale] uni.setLocale failed:', e)
  }
  // 地区词典换一档（内存里换，不重新下载）。
  // ⚠️ 必须在 i18n.locale 切换**之后**调用：词典按当前语言建表，
  //    顺序反了会拿到上一档语言。
  applyRegionDictLocale(locale)
  // App 端 tabBar 是原生控件，setLocale 不会即时刷新，需要手动更新
  syncTabBarText()
}

export function setLanguage(pref: LanguagePref): void {
  currentPref = pref
  uni.setStorage({
    key: STORAGE_KEY,
    data: pref,
    complete: () => {},
  })
  applyLocale(effectiveLocale(pref))
}

export function getLanguagePref(): LanguagePref {
  return currentPref
}

export function initLocale(): Promise<void> {
  return new Promise((resolve) => {
    uni.getStorage({
      key: STORAGE_KEY,
      success: (res) => {
        const pref = (res.data as LanguagePref) || 'system'
        currentPref = pref
        applyLocale(effectiveLocale(pref))
        logLocaleDiagnostics()
        resolve()
      },
      fail: () => {
        applyLocale(effectiveLocale('system'))
        logLocaleDiagnostics()
        resolve()
      },
    })
  })
}

/**
 * 诊断日志：打印各处语言来源的真实取值。
 *
 * ⚠️ 生产构建开了 terser 的 `drop_console`，这段日志在正式包里会被摇掉
 *    ⇒ 排查线上包要临时把 `VITE_KEEP_CONSOLE=true`（见 .env.prod）再打一个包。
 *    鸿蒙真机日志用 `hdc shell hilog -x | grep JSAPP` 抓。
 */
export function logLocaleDiagnostics(): void {
  try {
    const info = uni.getSystemInfoSync()
    let baseLanguage = ''
    let baseHostLanguage = ''
    try {
      const base = uni.getAppBaseInfo()
      baseLanguage = base.language || ''
      baseHostLanguage = base.hostLanguage || ''
    } catch {
      /* ignore */
    }
    let runtimeLocale = ''
    try {
      runtimeLocale = String(uni.getLocale() ?? '')
    } catch {
      /* ignore */
    }
    console.info(
      '[locale] diagnostics',
      JSON.stringify({
        language: info.language ?? '',
        osLanguage: info.osLanguage ?? '',
        hostLanguage: info.hostLanguage ?? baseHostLanguage,
        baseLanguage,
        runtimeLocale,
        candidates: collectLanguageCandidates(),
        detected: detectSystemLocale(),
        pref: currentPref,
      }),
    )
  } catch (e) {
    console.warn('[locale] diagnostics failed:', e)
  }
}
