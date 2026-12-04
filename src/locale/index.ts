import { createI18n } from 'vue-i18n'
import zh from './zh'
import en from './en'

export type AppLocale = 'zh-Hans' | 'en' | 'ja' | 'ko'

/**
 * ⚠️ ja / ko 语言包**暂不开**（源文件 `ja.ts` / `ko.ts` 已就位，但未注册进
 * `messages`，因此**不会打进 bundle**，省约 16 KB）。
 *
 * 原因：长文案与日/韩字宽未做过真机布局回归；且 `detectSystemLocale()`
 * 对日/韩系统语言一律回落 'en'，设置页的选项也只有 ['system','zh-Hans','en']，
 * 打开后必然出现「tabBar 是日文、正文是英文」的割裂。
 *
 * 启用步骤（三处缺一不可）：
 *   1. 本文件把 `import ja from './ja'` / `import ko from './ko'` 加回来，
 *      并在 `messages` 里注册 'ja' / 'ko'；
 *   2. `src/utils/locale.ts` 的 `detectSystemLocale()` 放行 'ja' / 'ko'；
 *   3. `src/pages/profile/settings.vue` 的 `prefs` 加上 'ja' / 'ko'。
 *
 * 另外启用前要补齐 ja / ko 缺失的顶层 key（submit / submissions / correction），
 * 否则 vue-i18n 会回落到中文。
 */
export const i18n = createI18n({
  legacy: false,
  locale: 'zh-Hans',
  fallbackLocale: 'zh-Hans',
  messages: {
    'zh-Hans': zh,
    en,
  },
})
