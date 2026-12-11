#!/usr/bin/env node
/**
 * 地区词典覆盖率守卫：确认词典能覆盖线上真实的库内城市写法。
 *
 * ── 为什么需要它 ────────────────────────────────────────────────────────
 *
 * 词典的 key 来自 regions / region_names（主名 + 别名），
 * 而 App 端查表用的是**库内实际写法**（event_sessions.city）。
 * 两者不完全重合：
 *
 *   库里 "Xianggang"（拼音）  地区表 "Hong Kong"   → 靠别名命中
 *   库里 "Kofu"（无变音符）   地区表 "K\u014dofu"        → 靠归一化命中
 *   库里 "Ft Lauderdale"（缩写）地区表 "Fort Lauderdale" → 两者都不命中
 *
 * ⇒ 覆盖率一旦下滑，界面就会**静默**退回显示原始写法（不报错、不白屏）。
 *   这个守卫把覆盖率变成构建期可见的数字。
 *
 * ── 数据来源 ────────────────────────────────────────────────────────────
 *
 * 优先用服务端仓里的地区数据快照（region-qa-20261210/region-sync-expected.json，
 * 含 regions + region_names 全量）；没有快照时用仓库里的
 * scripts/data/region-city-writings.json（线上 event_sessions.city 的 distinct 写法）。
 */
import { readFileSync, existsSync } from 'node:fs'
import { dirname, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..')
const qaDir = resolve(root, '../region-qa-20261210')
const snapPath = resolve(qaDir, 'region-sync-expected.json')
const writingsPath = resolve(root, 'scripts/data/region-city-writings.json')

const problems = []
const notes = []

// 覆盖率下限：低于此值认为词典与库内写法脱节了
const MIN_COVERAGE = 0.9

if (!existsSync(writingsPath)) {
  console.error(
    `[region-dict-coverage] 缺少 ${writingsPath}\n` +
      '  （线上 event_sessions.city 的 distinct 写法快照）',
  )
  process.exit(1)
}
const writings = JSON.parse(readFileSync(writingsPath, 'utf8'))
const dbCities = Array.isArray(writings) ? writings : writings.cities
if (!Array.isArray(dbCities) || dbCities.length === 0) {
  console.error('[region-dict-coverage] 写法快照为空或格式不对')
  process.exit(1)
}

// ── App 端归一化（与 src/utils/regionDict.ts 逐字一致）────────────────
function normalizeRegionKey(raw) {
  if (!raw) return ''
  let s = raw.trim().toLowerCase()
  s = s.replace(/[\u2018\u2019]/g, "'").replace(/[\u201c\u201d]/g, '"')
  s = s.replace(/[\uff0d]/g, '-').replace(/[\u3000]/g, ' ')
  s = s.normalize('NFD').replace(/[\u0300-\u036f]/g, '')
  s = s.normalize('NFC')
  return s.replace(/\s+/g, ' ').trim()
}

// ── 服务端 buildRegionDict 的等价实现（用于本地复核覆盖率）────────────
function buildDict(snap) {
  const regs = snap.regions
  const rn = snap.region_names
  const display = new Map()
  for (const r of rn) {
    if (r[4] !== 'display') continue
    if (!display.has(r[1])) display.set(r[1], {})
    display.get(r[1])[r[2]] = r[3]
  }
  const aliasBy = new Map()
  for (const r of rn) {
    if (r[4] !== 'alias') continue
    if (!aliasBy.has(r[1])) aliasBy.set(r[1], [])
    aliasBy.get(r[1]).push(r[3])
  }
  const byId = new Map(regs.map((r) => [r[0], r[5]]))
  const entry = (id) => {
    const t = display.get(id) || {}
    const e = {
      zh: t['zh-Hans'] || '',
      en: t['en-US'] || (byId.get(id) || ''),
      ja: t['ja-JP'] || '',
      ko: t['ko-KR'] || '',
    }
    return e
  }
  const names = new Map()
  for (const r of regs) {
    const e = entry(r[0])
    const k = normalizeRegionKey(r[5])
    if (k && !names.has(k)) names.set(k, e)
  }
  for (const r of regs) {
    const e = entry(r[0])
    for (const a of aliasBy.get(r[0]) || []) {
      const k = normalizeRegionKey(a)
      if (k && !names.has(k)) names.set(k, e)
    }
  }
  return names
}

if (!existsSync(snapPath)) {
  console.log(
    `[region-dict-coverage] SKIP：没有地区数据快照（${snapPath}），无法本地复核覆盖率`,
  )
  process.exit(0)
}

const snap = JSON.parse(readFileSync(snapPath, 'utf8'))
const names = buildDict(snap)
notes.push(`词典 names = ${names.size}`)

for (const lang of ['zh', 'en', 'ja', 'ko']) {
  const table = new Map()
  for (const [k, v] of names) {
    const val = v[lang] ? v[lang] : v.en
    if (val) table.set(k, val)
  }
  const misses = dbCities.filter((c) => !table.get(normalizeRegionKey(c)))
  const coverage = 1 - misses.length / dbCities.length
  notes.push(
    `  ${lang.padEnd(2)} 覆盖 ${dbCities.length - misses.length}/${dbCities.length} (${(coverage * 100).toFixed(1)}%)`,
  )
  if (coverage < MIN_COVERAGE) {
    problems.push(
      `${lang} 覆盖率 ${(coverage * 100).toFixed(1)}% 低于下限 ${(MIN_COVERAGE * 100).toFixed(0)}%`,
    )
  }
  if (misses.length && misses.length <= 30) {
    notes.push(`     未覆盖: ${misses.join(', ')}`)
  } else if (misses.length) {
    notes.push(`     未覆盖 ${misses.length} 个，前几个: ${misses.slice(0, 8).join(', ')}`)
  }
}

// 关键城市必须命中（这几处是历史踩坑点，回归了要立刻知道）
const MUST_HIT = [
  ['Xianggang', '香港别名'],
  ['Aomen', '澳门别名'],
  ["Xi'an", '撇号写法'],
  ['Huhehaote', '呼和浩特拼音'],
  ['haerbin', '哈尔滨小写'],
]
for (const [raw, why] of MUST_HIT) {
  if (!names.get(normalizeRegionKey(raw))) {
    problems.push(`关键写法「${raw}」（${why}）在词典里查不到`)
  }
}

console.log('[region-dict-coverage] ' + notes.join('\n[region-dict-coverage] '))
if (problems.length) {
  console.error('[region-dict-coverage] 地区词典覆盖不足：')
  for (const p of problems) console.error('  - ' + p)
  console.error(
    '[region-dict-coverage] 修复：在服务端补 region_names 别名，或在 region-qa 目录的 ' +
      'apply-*.sql 里补齐库内写法对应的别名行。',
  )
  process.exit(1)
}
console.log('[region-dict-coverage] OK')
