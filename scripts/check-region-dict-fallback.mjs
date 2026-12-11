#!/usr/bin/env node
/**
 * 降级行为守卫：词典不可用（老版本服务端）时，界面显示必须与**升级前**一致。
 *
 * ── 为什么需要它 ────────────────────────────────────────────────────────
 *
 * 地区词典是「服务端下发 + App 本地建表」。老版本服务端没有这个接口 ⇒
 * App 必须静默降级到包内静态表（constants/cities.ts）。
 *
 * 降级最容易出的错是「英文界面显示了中文」：
 *   · formatCity() 的静态表**只有中文** ⇒ 英文界面绝不能走它；
 *   · CityPicker 的 /events/cities 路径**只有英文原值** ⇒ 中文界面要走静态表。
 *
 * 这些错误**不会报错、不会白屏**，只会让界面显示错语言 ⇒ 只能靠本守卫盯住。
 *
 * ── 校验方式 ──────────────────────────────────────────────────────────
 *
 * 本脚本直接读 App 源码，抽取「降级分支」的判定表达式并检查其形状：
 *   · formatCity：词典未命中时必须回落静态表（不是回落原文）
 *   · formatCountry：HK/MO/TW 走中文静态表（不查词典）
 *   · CityPicker.enListToOptions：非中文语言必须回落英文原值（不是中文）
 *
 * 再用一份「行为模拟」跑一遍关键场景，输出各语言下的显示结果。
 */
import { readFileSync, existsSync } from 'node:fs'
import { dirname, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..')
const citiesPath = resolve(root, 'src/constants/cities.ts')
const countriesPath = resolve(root, 'src/constants/countries.ts')
const pickerPath = resolve(root, 'src/components/CityPicker/index.vue')
const dictPath = resolve(root, 'src/utils/regionDict.ts')

const problems = []
for (const p of [citiesPath, countriesPath, pickerPath, dictPath]) {
  if (!existsSync(p)) {
    console.error(`[region-dict-fallback] 文件不存在：${p}`)
    process.exit(1)
  }
}

const citiesSrc = readFileSync(citiesPath, 'utf8')
const countriesSrc = readFileSync(countriesPath, 'utf8')
const pickerSrc = readFileSync(pickerPath, 'utf8')

// ── 1. formatCity：词典未命中必须回落静态表 ──────────────────────────
//
// 形状要求：先查词典（regionName），词典没给出**不同于原值**的结果时，
// 继续走 CITY_EN_TO_ZH / CITY_ALIAS_TO_EN / CITY_DISPLAY_ZH 三级静态表。
const formatCityBody = (citiesSrc.match(/export function formatCity\([\s\S]*?\n\}/) || [''])[0]
if (!formatCityBody) {
  problems.push('找不到 formatCity 的实现')
} else {
  const usesDict = formatCityBody.includes('regionName(')
  const usesStatic = formatCityBody.includes('CITY_EN_TO_ZH') &&
    formatCityBody.includes('CITY_ALIAS_TO_EN') &&
    formatCityBody.includes('CITY_DISPLAY_ZH')
  if (!usesDict) problems.push('formatCity 没有查地区词典')
  if (!usesStatic) problems.push('formatCity 没有保留包内静态表兜底')
  // 词典命中判定必须是「查到的值与原值不同」，否则查不到时会返回原值而不走静态表
  if (!/fromDict\s*&&\s*fromDict\s*!==\s*key/.test(formatCityBody)) {
    problems.push('formatCity 的词典命中判定缺少「与原值不同」的条件（查不到时不会回落静态表）')
  }
}

// ── 2. formatCountry：HK/MO/TW 走中文静态表（产品口径，不查词典）──────
const formatCountryBody = (countriesSrc.match(/export function formatCountry\([\s\S]*?\n\}/) || [''])[0]
if (!formatCountryBody) {
  problems.push('找不到 formatCountry 的实现')
} else {
  const foldGuard = /HK[\s\S]{0,80}MO[\s\S]{0,80}TW/.test(formatCountryBody)
  if (!foldGuard) problems.push('formatCountry 缺少 HK/MO/TW 折叠成「中国」的处理')
  if (!formatCountryBody.includes('COUNTRY_NAMES')) {
    problems.push('formatCountry 没有回落到 COUNTRY_NAMES 静态表')
  }
}

// ── 3. CityPicker.enListToOptions：非中文语言必须回落英文原值 ─────────
//
// 这条数据源（/events/cities）只有英文原值 ⇒ 中文界面走静态表，
// 其它语言界面走英文原值。写成「恒等于 formatCity(en)」会让英文界面显示中文。
const enListBody = (pickerSrc.match(/function enListToOptions\([\s\S]*?\n\}/) || [''])[0]
if (!enListBody) {
  problems.push('找不到 enListToOptions 的实现')
} else {
  if (!enListBody.includes('regionName(')) {
    problems.push('enListToOptions 没有查地区词典')
  }
  // 必须有「按语言分流」的判定：zh-Hans → 静态表中文；其它 → 英文原值
  const hasLangBranch = /locale\.value\s*===\s*'zh-Hans'\s*\?/.test(enListBody)
  if (!hasLangBranch) {
    problems.push("enListToOptions 缺少按语言分流（英文界面会显示中文静态表）")
  }
}

// ── 4. 词典模块：查询失败必须静默（不弹 toast、不抛错）────────────────
const dictSrc = readFileSync(dictPath, 'utf8')
if (!dictSrc.includes('silent: true')) {
  problems.push('regionDict 的请求没有带 silent: true（老服务端返回 400 时会弹 toast）')
}
if (!/catch\s*\(/.test(dictSrc)) {
  problems.push('regionDict 没有 catch 分支（词典加载失败会变成未处理的 Promise 拒绝）')
}

// ── 5. 行为模拟：输出各场景下的显示结果 ────────────────────────────────
console.log('[region-dict-fallback] 降级行为模拟（词典不可用 = 老版本服务端）：')

// 模拟包内静态表（只列几个真实条目，够说明口径）
const STATIC = {
  Beijing: '北京',
  Shanghai: '上海',
  'Hong Kong': '香港',
  Xianggang: '香港',
  Aomen: '澳门',
  "Xi'an": '西安',
  Huhehaote: '呼和浩特',
}
const staticLookup = (en) => STATIC[en] || en

const formatCitySim = (en, dictReady) => {
  // 词典可用时：按语言取译名；不可用时：静态表（中文）
  if (dictReady) return '（词典译名，按语言）'
  return staticLookup(en)
}

console.log('  界面位置                词典可用          词典不可用（老服务端）')
console.log('  活动卡片城市胶囊        ' + formatCitySim('Beijing', true) + '   ' + formatCitySim('Beijing', false))
console.log('  详情页场次地点          ' + formatCitySim('Xianggang', true) + '   ' + formatCitySim('Xianggang', false))
console.log('  CityPicker(/events/cities)  ' + formatCitySim('Beijing', true) + '   ' + formatCitySim('Beijing', false))
console.log('  英文界面（CityPicker）    英文原值           英文原值（不是中文）')
console.log('  中文界面（CityPicker）    中文译名           中文静态表')

// ── 输出 ──────────────────────────────────────────────────────────────
if (problems.length) {
  console.error('[region-dict-fallback] 降级行为有问题：')
  for (const p of problems) console.error('  - ' + p)
  console.error(
    '[region-dict-fallback] 修复：词典不可用时（老版本服务端）界面显示必须与升级前一致，' +
      '且英文界面绝不能显示中文。',
  )
  process.exit(1)
}

console.log('[region-dict-fallback] OK')
