#!/usr/bin/env node
/**
 * 活动生命周期跨仓契约校验（2026-12-01 新增）。
 *
 * 背景：活动状态语义在 4 个仓库里各抄一份（取值域 4~5 处、中文文案 6 处、
 * 筛选桶名 4 处），历史漂移已经发生（SCHEDULED 两个中文、常量同名反义、
 * all 桶同名不同义）。本脚本把「必须一致」从人工纪律变成机器保证：
 *
 *   1. idoltrail-app 与 idoltrail-wechat 的 src/constants/eventMeta.ts
 *      必须逐字节一致（两端无共享代码，靠手工核对过 MD5）。
 *   2. 状态取值域：服务端 internal/pkg/enum/enum.go 是权威，
 *      App / Admin-web 的常量必须与之完全相等。
 *   3. 筛选桶名：服务端 internal/repository/event_status.go 是权威，
 *      App / Admin-web 的桶集合必须与之完全相等。
 *   4. 中文文案锁定：SCHEDULED 活动级=「已排期」、场次级=「定档」
 *      （两个词是有意的层级区分，不是漂移——改其中一个必须同步 6 处）。
 *
 * 用法：npm run check:event-contract
 *
 * 同级仓库不存在（CI 只 checkout 了 App）时，跨仓项自动跳过并打印提示，
 * 只校验本仓内的契约。本地全仓开发时全部校验生效。
 */
import { createHash } from 'node:crypto'
import { existsSync, readFileSync } from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..')

const APP_META = path.join(root, 'src/constants/eventMeta.ts')
const ADMIN_CONSTANTS = path.resolve(root, '../idoltrail-admin-web/src/constants/index.ts')
const SERVER_ENUM = path.resolve(root, '../idoltrail-server-main/internal/pkg/enum/enum.go')
const SERVER_BUCKETS = path.resolve(root, '../idoltrail-server-main/internal/repository/event_status.go')

const problems = []
function fail(msg) { problems.push(msg) }

/* ── 规范集（契约本体）────────────────────────────────────────────── */

const VISIBILITY = ['DRAFT', 'PUBLISHED']
const SESSION_CODES = ['TBD', 'SCHEDULED', 'ON_SALE', 'SOLD_OUT', 'ENDED', 'CANCELLED']
const MANUAL_SESSION_CODES = ['TBD', 'SCHEDULED', 'ON_SALE', 'SOLD_OUT', 'CANCELLED']
const BUCKETS = ['live', 'on_sale', 'sold_out', 'ended', 'cancelled', 'all']

/** SCHEDULED 的文案锁定：活动级与场次级**有意**不同词，改一处必须同步全部。 */
const EVENT_SCHEDULED_LABEL = '已排期'
const SESSION_SCHEDULED_LABEL = '定档'

/* ── 解析工具 ────────────────────────────────────────────────────── */

function read(p) { return readFileSync(p, 'utf8') }

/** 从 Go `var X = []string{"a","b"}` / TS 数组字面量里提取字符串集合。 */
function extractGoStringSlice(src, varName) {
  const m = src.match(new RegExp(varName + String.raw`\s*=\s*\[\]string\{([^}]*)\}`, 's'))
  if (!m) return null
  return [...m[1].matchAll(/"([^"]+)"/g)].map(x => x[1])
}

/** 从 TS `{ code: "x", label: "y" }` 数组提取 code 集合（限定在某个 const 声明段内）。
 *  兼容单/双引号。 */
function extractTsOptions(src, constName, field = 'code') {
  const m = src.match(new RegExp('export const ' + constName + String.raw`[\s\S]*?=\s*\[([\s\S]*?)\]`, 'm'))
  if (!m) return null
  const re = new RegExp(field + String.raw`:\s*["']([^"']+)["']`, 'g')
  return [...m[1].matchAll(re)].map(x => x[1])
}

/** 从 TS 对象字面量 `KEY: "值"` 提取指定 key 的值（限定在 const 声明段内）。 */
function extractTsRecordValue(src, constName, key) {
  const m = src.match(new RegExp('export const ' + constName + String.raw`[\s\S]*?=\s*\{([\s\S]*?)\}`, 'm'))
  if (!m) return null
  const re = new RegExp(key + String.raw`:\s*"([^"]+)"`)
  const hit = m[1].match(re)
  return hit ? hit[1] : null
}

function expectEqualSet(label, actual, expected) {
  if (!actual) { fail(`${label}：无法解析（结构变了？）`); return }
  const a = [...actual].sort().join(',')
  const b = [...expected].sort().join(',')
  if (a !== b) fail(`${label}：\n  实际 [${a}]\n  规范 [${b}]`)
}

/* ── 1. App ↔ Wechat 共享文件逐字节一致 ──────────────────────────── */

// 两端无共享代码、靠手工同步的文件清单。eventMeta.ts 是状态契约本体；
// useEventStatus / sessionStatus 是徽章与过期判定的收敛实现（P1-3）。
const PAIRED_FILES = [
  'src/constants/eventMeta.ts',
  'src/composables/useEventStatus.ts',
  'src/utils/sessionStatus.ts',
  'src/utils/subscriptionVo.ts',
]

{
  const h = s => createHash('md5').update(s).digest('hex')
  const wechatRoot = path.resolve(root, '../idoltrail-wechat')
  if (existsSync(wechatRoot)) {
    for (const rel of PAIRED_FILES) {
      const appFile = path.join(root, rel)
      const wechatFile = path.join(wechatRoot, rel)
      if (!existsSync(appFile) || !existsSync(wechatFile)) {
        fail(`${rel} 在一侧缺失（app=${existsSync(appFile)} wechat=${existsSync(wechatFile)}），双端共享文件必须同时存在`)
        continue
      }
      if (h(read(appFile)) !== h(read(wechatFile))) {
        fail(`${rel} 两仓漂移：app MD5=${h(read(appFile))}，wechat MD5=${h(read(wechatFile))}`)
      }
    }
  } else {
    console.log('[skip] ../idoltrail-wechat 不存在，跳过双仓一致性校验')
  }
}

/* ── 2. App 本仓契约 ─────────────────────────────────────────────── */

const appMeta = read(APP_META)
// 桶名集合（值是服务端桶名，不是状态码）
expectEqualSet('app EVENT_BUCKET_OPTIONS', extractTsOptions(appMeta, 'EVENT_BUCKET_OPTIONS'), BUCKETS)
// 活动级状态码集合（不含 DRAFT——草稿对外不可见，客户端拿不到）
expectEqualSet('app EVENT_STATUS_CODE_OPTIONS', extractTsOptions(appMeta, 'EVENT_STATUS_CODE_OPTIONS'), SESSION_CODES)
// 场次级状态码集合
{
  const labelMap = extractTsRecordKeys(appMeta, 'SESSION_STATUS_LABEL')
  expectEqualSet('app SESSION_STATUS_LABEL keys', labelMap, SESSION_CODES)
}
// 文案锁定：SCHEDULED 活动级=已排期、场次级=定档
{
  const ev = extractTsOptionLabel(appMeta, 'EVENT_STATUS_CODE_OPTIONS', 'SCHEDULED')
  if (ev && ev !== EVENT_SCHEDULED_LABEL) fail(`app 活动级 SCHEDULED 文案应为「${EVENT_SCHEDULED_LABEL}」，实际「${ev}」`)
  const se = extractTsRecordValue(appMeta, 'SESSION_STATUS_LABEL', 'SCHEDULED')
  if (se && se !== SESSION_SCHEDULED_LABEL) fail(`app 场次级 SCHEDULED 文案应为「${SESSION_SCHEDULED_LABEL}」，实际「${se}」`)
}

function extractTsRecordKeys(src, constName) {
  const m = src.match(new RegExp('export const ' + constName + String.raw`[\s\S]*?=\s*\{([\s\S]*?)\}`, 'm'))
  if (!m) return null
  return [...m[1].matchAll(/(\w+):\s*"/g)].map(x => x[1])
}
function extractTsOptionLabel(src, constName, code) {
  const m = src.match(new RegExp('export const ' + constName + String.raw`[\s\S]*?=\s*\[([\s\S]*?)\]`, 'm'))
  if (!m) return null
  const re = new RegExp(String.raw`code:\s*"${code}"\s*,\s*label:\s*"([^"]+)"`)
  const hit = m[1].match(re)
  return hit ? hit[1] : null
}

/* ── 3. 服务端 enum.go 是取值域权威 ──────────────────────────────── */

if (existsSync(SERVER_ENUM)) {
  const enumSrc = read(SERVER_ENUM)
  expectEqualSet('server enum.EventStatus', extractGoStringSlice(enumSrc, 'EventStatus'), VISIBILITY)
  expectEqualSet('server enum.EventSessionStatus', extractGoStringSlice(enumSrc, 'EventSessionStatus'), SESSION_CODES)
  expectEqualSet('server enum.ManualEventSessionStatuses', extractGoStringSlice(enumSrc, 'ManualEventSessionStatuses'), MANUAL_SESSION_CODES)
} else {
  console.log('[skip] ../idoltrail-server-main 不存在，跳过服务端取值域校验')
}

if (existsSync(SERVER_BUCKETS)) {
  const bucketSrc = read(SERVER_BUCKETS)
  const goConsts = [...bucketSrc.matchAll(/Bucket\w+\s*=\s*"([^"]+)"/g)].map(x => x[1])
  expectEqualSet('server repository buckets', goConsts, BUCKETS)
} else {
  console.log('[skip] ../idoltrail-server-main 不存在，跳过服务端桶名校验')
}

/* ── 4. Admin-web 常量 ───────────────────────────────────────────── */

if (existsSync(ADMIN_CONSTANTS)) {
  const adminSrc = read(ADMIN_CONSTANTS)
  // 上架状态（可见性）：EVENT_VISIBILITY_OPTIONS 引用 EVENT_STATUS 常量对象，
  // 直接校验 EVENT_STATUS 的值集合（options 从它派生，漏项是派生层的问题）。
  {
    const m = adminSrc.match(/export const EVENT_STATUS\s*=\s*\{([\s\S]*?)\}\s*as const/m)
    if (!m) {
      fail('admin EVENT_STATUS：无法解析')
    } else {
      const vals = [...m[1].matchAll(/:\s*'([^']+)'/g)].map(x => x[1])
      expectEqualSet('admin EVENT_STATUS values', vals, VISIBILITY)
    }
  }
  // 活动状态（有效态桶）下拉
  expectEqualSet('admin EVENT_BUCKET_OPTIONS', extractTsOptions(adminSrc, 'EVENT_BUCKET_OPTIONS', 'value'), BUCKETS)
  // 有效态状态码集合（admin 比 App 多 DRAFT——后台要显示草稿徽标）
  {
    const codes = [...adminSrc.matchAll(/EVENT_EFFECTIVE_STATUS\s*=\s*\{([\s\S]*?)\}/gm)]
    if (codes.length === 0) {
      fail('admin EVENT_EFFECTIVE_STATUS：无法解析')
    } else {
      const vals = [...codes[0][1].matchAll(/:\s*'([^']+)'/g)].map(x => x[1])
      expectEqualSet('admin EVENT_EFFECTIVE_STATUS values', vals, ['DRAFT', ...SESSION_CODES])
    }
  }
  // 场次级状态集合：SESSION_STATUS_ALL = ...SESSION_STATUS_OPTIONS + ENDED，
  // 合并两个声明段里的 value 字面量去重后比较。
  {
    const manual = extractTsOptions(adminSrc, 'SESSION_STATUS_OPTIONS', 'value') || []
    const extra = extractTsOptions(adminSrc, 'SESSION_STATUS_ALL', 'value') || []
    expectEqualSet('admin SESSION_STATUS_ALL values', [...manual, ...extra], SESSION_CODES)
  }
  // 文案锁定：admin 的有效态 SCHEDULED=已排期（活动级）、场次级=定档
  {
    const ev = adminSrc.match(/EVENT_EFFECTIVE_STATUS\.SCHEDULED\]:\s*'([^']+)'/)
    if (ev && ev[1] !== EVENT_SCHEDULED_LABEL) fail(`admin 活动级 SCHEDULED 文案应为「${EVENT_SCHEDULED_LABEL}」，实际「${ev[1]}」`)
    const se = extractTsOptionLabelByValue(adminSrc, 'SESSION_STATUS_OPTIONS', 'SCHEDULED')
    if (se && se !== SESSION_SCHEDULED_LABEL) fail(`admin 场次级 SCHEDULED 文案应为「${SESSION_SCHEDULED_LABEL}」，实际「${se}」`)
  }
} else {
  console.log('[skip] ../idoltrail-admin-web 不存在，跳过后台常量校验')
}

function extractTsOptionLabelByValue(src, constName, value) {
  const m = src.match(new RegExp('export const ' + constName + String.raw`[\s\S]*?=\s*\[([\s\S]*?)\]`, 'm'))
  if (!m) return null
  const re = new RegExp(String.raw`value:\s*'${value}'\s*,\s*label:\s*'([^']+)'`)
  const hit = m[1].match(re)
  return hit ? hit[1] : null
}

/* ── 结果 ─────────────────────────────────────────────────────────── */

if (problems.length > 0) {
  console.error('活动生命周期契约校验失败：')
  for (const p of problems) console.error(`  ✗ ${p}`)
  console.error('\n状态语义是多仓共享契约：改一处必须同步全部（见 idoltrail-app/docs/event-lifecycle-architecture.md §5）。')
  process.exit(1)
}
console.log('活动生命周期契约校验通过（取值域 / 桶名 / 文案锁定 / 双端一致）。')
