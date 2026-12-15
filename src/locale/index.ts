import { createI18n } from 'vue-i18n'
import zh from './zh'
import en from './en'
import ja from './ja'
import ko from './ko'

export type AppLocale = 'zh-Hans' | 'en' | 'ja' | 'ko'

export const i18n = createI18n({
  legacy: false,
  locale: 'zh-Hans',
  fallbackLocale: { ja: ['en'], ko: ['en'], default: ['zh-Hans'] },
  messages: {
    'zh-Hans': zh,
    en,
    ja,
    ko,
  },
})
