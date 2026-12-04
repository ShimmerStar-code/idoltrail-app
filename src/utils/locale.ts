import { i18n, type AppLocale } from '@/locale'

export type LanguagePref = 'system' | AppLocale

const STORAGE_KEY = 'fans:language_pref'

let currentPref: LanguagePref = 'system'

export function detectSystemLocale(): AppLocale {
  try {
    const lang = String(uni.getSystemInfoSync().language || '').toLowerCase()
    if (lang.startsWith('zh')) return 'zh-Hans'
    // ja/ko 语言包已就位但**暂不开放**：长文案与日/韩字宽未做过真机布局回归，
    // 先统一回落英文，验证通过后再恢复（同时恢复设置页的选项）。
    return 'en'
  } catch {
    return 'zh-Hans'
  }
}

export function effectiveLocale(pref: LanguagePref): AppLocale {
  return pref === 'system' ? detectSystemLocale() : pref
}

const TAB_TEXT_KEYS = ['events', 'artists', 'following', 'me'] as const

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
  // App 端 tabBar 是原生控件，setLocale 不会即时刷新，需要手动更新
  TAB_TEXT_KEYS.forEach((key, index) => {
    try {
      uni.setTabBarItem({ index, text: String(i18n.global.t(`tab.${key}`)) })
    } catch (e) {
      console.warn('[locale] setTabBarItem failed:', e)
    }
  })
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
        resolve()
      },
      fail: () => {
        applyLocale(effectiveLocale('system'))
        resolve()
      },
    })
  })
}
