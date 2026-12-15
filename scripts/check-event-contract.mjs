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
const APP_SUBMISSION_META = path.join(root, 'src/constants/submissionMeta.ts')
const ADMIN_CONSTANTS = path.resolve(root, '../idoltrail-admin-web/src/constants/index.ts')
// ⚠️ 服务端仓目录名有两个历史叫法（idoltrail-server / idoltrail-server-main）。
//    只写死一个的话，另一种布局下 existsSync 会**静默跳过**跨仓校验 ——
//    「可修正字段白名单」那道安全边界等于没有任何机器保障（历史上就踩过一次）。
//    这里两个名字都试，谁存在用谁；都不存在才跳过（CI 只 checkout App 时）。
const SERVER_ROOTS = ['../idoltrail-server', '../idoltrail-server-main'].map((p) =>
  path.resolve(root, p),
)
const serverRoot = SERVER_ROOTS.find((p) => existsSync(p))
const SERVER_ENUM = serverRoot ? path.join(serverRoot, 'internal/pkg/enum/enum.go') : ''
const SERVER_BUCKETS = serverRoot ? path.join(serverRoot, 'internal/repository/event_status.go') : ''
const SERVER_SUBMISSION_FIELDS = serverRoot
  ? path.join(serverRoot, 'internal/pkg/enum/submission_fields.go')
  : ''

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
  // ⚠️ 用 * 而不是 +：取值域里有空串（如 target_type 的 "" = 快速上报），
  //    用 + 会把空串整条漏掉，两边比对时数量对不上。
  return [...m[1].matchAll(/"([^"]*)"/g)].map(x => x[1])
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
//
// ⚠️ 允许**两端路径不同**（[app 路径, wechat 路径]）：
//   sessionStatus 在小程序端被挪进了 pages/event 分包 ——
//   它只被分包页面引用，留在 src/utils/ 会被微信扫描判成
//   「主包内不应存在主包未使用的JS文件」（上传被拦）。
//   内容仍必须**逐字节一致**，只是放的位置不同。
const PAIRED_FILES = [
  ['src/constants/eventMeta.ts', 'src/constants/eventMeta.ts'],
  ['src/composables/useEventStatus.ts', 'src/composables/useEventStatus.ts'],
  ['src/utils/sessionStatus.ts', 'src/pages/event/utils/sessionStatus.ts'],
  ['src/utils/subscriptionVo.ts', 'src/utils/subscriptionVo.ts'],
]

{
  const h = s => createHash('md5').update(s).digest('hex')
  const wechatRoot = path.resolve(root, '../idoltrail-wechat')
  if (existsSync(wechatRoot)) {
    for (const [appRel, wechatRel] of PAIRED_FILES) {
      const appFile = path.join(root, appRel)
      const wechatFile = path.join(wechatRoot, wechatRel)
      if (!existsSync(appFile) || !existsSync(wechatFile)) {
        fail(`${appRel} ↔ ${wechatRel} 在一侧缺失（app=${existsSync(appFile)} wechat=${existsSync(wechatFile)}），双端共享文件必须同时存在`)
        continue
      }
      if (h(read(appFile)) !== h(read(wechatFile))) {
        fail(`${appRel} ↔ ${wechatRel} 两仓漂移：app MD5=${h(read(appFile))}，wechat MD5=${h(read(wechatFile))}`)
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
  console.log('[skip] ../idoltrail-server 不存在，跳过服务端取值域校验')
}

if (existsSync(SERVER_BUCKETS)) {
  const bucketSrc = read(SERVER_BUCKETS)
  const goConsts = [...bucketSrc.matchAll(/Bucket\w+\s*=\s*"([^"]+)"/g)].map(x => x[1])
  expectEqualSet('server repository buckets', goConsts, BUCKETS)
} else {
  console.log('[skip] ../idoltrail-server 不存在，跳过服务端桶名校验')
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

/* ── 5. 情报契约：target_type + 可修正字段白名单 ────────────────────── */

//
// 情报有两条共享契约：
//
//  1. target_type 的取值域（DB CHECK 约束的镜像）
//     —— 服务端 enum.go 是权威，App 的 SUBMISSION_TARGET_TYPES 必须一致。
//     漏一个 ⇒ 用户提交的类型被服务端拒（"不支持的情报类型"）。
//
//  2. **可修正字段白名单**（信息修正的**安全边界**）
//     —— 服务端 internal/pkg/enum/submission_fields.go 是权威。
//     白名单外的字段（events.status 之类）一旦放行，
//     用户就能通过打接口改不该由他改的列 ⇒ 草稿活动被直接发布到线上。
//     所以这一项必须**逐字段**比对，不是「差不多就行」。

/** 从 TS 的字符串数组字面量里提取元素（兼容单/双引号）。 */
function extractTsStringArray(src, constName) {
  const m = src.match(
    new RegExp('export const ' + constName + String.raw`[^=]*=\s*\[([\s\S]*?)\]`, 'm'),
  )
  if (!m) return null
  // ⚠️ 用 * 而不是 +：取值域里有空串（如 target_type 的 "" = 快速上报）。
  //    用 + 时 `''` 会被跨匹配成下一个分隔符（","），两边数量对不上。
  return [...m[1].matchAll(/['"]([^'"]*)['"]/g)].map((x) => x[1])
}

/**
 * 从 TS 的 `Record<Scope, {field: string}[]>` 里提取 scope → 字段集合。
 *
 * 结构形如：
 *   export const CORRECTION_FIELDS: Record<CorrectionScope, CorrectionFieldDef[]> = {
 *     event: [
 *       { field: 'title', kind: 'text', maxLength: 128 },
 *     ],
 *   }
 */
function extractTsScopeFields(src, constName) {
  const m = src.match(
    new RegExp('export const ' + constName + String.raw`[^=]*=\s*\{([\s\S]*?)\n\}`),
  )
  if (!m) return null
  const out = {}
  const re = /(\w+):\s*\[([\s\S]*?)\]/g
  let mm
  while ((mm = re.exec(m[1]))) {
    out[mm[1]] = [...mm[2].matchAll(/field:\s*['"]([^'"]+)['"]/g)].map((x) => x[1])
  }
  return out
}

/**
 * 从 Go 的 `map[string][]string{...}` 里提取 scope → 字段集合。
 *
 * 结构形如：
 *   var SubmissionCorrectionFields = map[string][]string{
 *     "event": {
 *       "title", "type",
 *     },
 *   }
 */
function extractGoScopeFields(src, varName) {
  const m = src.match(
    new RegExp('var ' + varName + String.raw`\s*=\s*map\[string\]\[\]string\{([\s\S]*?)\n\}`),
  )
  if (!m) return null
  const out = {}
  const re = /"(\w+)":\s*\{([\s\S]*?)\}/g
  let mm
  while ((mm = re.exec(m[1]))) {
    out[mm[1]] = [...mm[2].matchAll(/"([^"]+)"/g)].map((x) => x[1])
  }
  return out
}

/** 从 Go 的 `[]string{...}` 里提取元素（已有 extractGoStringSlice 复用）。 */
function expectEqualScopeFields(label, actual, expected) {
  if (!actual || !expected) {
    fail(`${label}：无法解析（结构变了？）`)
    return
  }
  const scopes = new Set([...Object.keys(actual), ...Object.keys(expected)])
  for (const scope of scopes) {
    const a = [...(actual[scope] || [])].sort().join(',')
    const b = [...(expected[scope] || [])].sort().join(',')
    if (a !== b) {
      fail(`${label}（scope=${scope}）：\n  App    [${a}]\n  Server [${b}]`)
    }
  }
}

/**
 * 提取 scope → 字段 → 标签 的**扁平**映射（键 = "scope.field"）。
 *
 * TS（admin-web）：
 *   export const CORRECTION_FIELD_LABELS = {
 *     event: { title: '活动名称', ... },
 *   }
 * Go（服务端）：
 *   var SubmissionCorrectionFieldLabels = map[string]map[string]string{
 *     "event": { "title": "活动名称", ... },
 *   }
 */
function extractTsScopeLabelsFlat(src, constName) {
  const m = src.match(
    new RegExp('export const ' + constName + String.raw`[^=]*=\s*\{([\s\S]*?)\n\}`),
  )
  if (!m) return null
  const out = {}
  const re = /(\w+):\s*\{([^}]*)\}/g
  let mm
  while ((mm = re.exec(m[1]))) {
    for (const f of mm[2].matchAll(/(\w+):\s*'([^']*)'/g)) {
      out[`${mm[1]}.${f[1]}`] = f[2]
    }
  }
  return out
}

function extractGoScopeLabelsFlat(src, varName) {
  const m = src.match(
    new RegExp(
      'var ' + varName + String.raw`\s*=\s*map\[string\]map\[string\]string\{([\s\S]*?)\n\}`,
    ),
  )
  if (!m) return null
  const out = {}
  const re = /"(\w+)":\s*\{([^}]*)\}/g
  let mm
  while ((mm = re.exec(m[1]))) {
    for (const f of mm[2].matchAll(/"([^"]+)":\s*"([^"]*)"/g)) {
      out[`${mm[1]}.${f[1]}`] = f[2]
    }
  }
  return out
}

if (existsSync(APP_SUBMISSION_META)) {
  const appSub = read(APP_SUBMISSION_META)
  // target_type 取值域（服务端 enum.go 权威）
  //
  // ⚠️ 这里原来直接 read(SERVER_ENUM)，**没有** existsSync 保护：
  //    服务端仓不在同级目录时，脚本不是「跳过」而是**崩溃**（ENOENT），
  //    连带把下面更重要的「可修正字段白名单」校验一起拖掉。
  if (existsSync(SERVER_ENUM)) {
    expectEqualSet(
      'app SUBMISSION_TARGET_TYPES',
      extractTsStringArray(appSub, 'SUBMISSION_TARGET_TYPES'),
      extractGoStringSlice(read(SERVER_ENUM), 'SubmissionTargetType') || [],
    )
  } else {
    console.log('[skip] ../idoltrail-server 不存在，跳过 target_type 取值域校验')
  }

  // 可修正字段白名单（服务端 submission_fields.go 权威）
  if (existsSync(SERVER_SUBMISSION_FIELDS)) {
    const serverFields = read(SERVER_SUBMISSION_FIELDS)
    expectEqualScopeFields(
      'correction field whitelist',
      extractTsScopeFields(appSub, 'CORRECTION_FIELDS'),
      extractGoScopeFields(serverFields, 'SubmissionCorrectionFields'),
    )

    // 字段中文标签：服务端 ↔ admin-web 必须一致。
    //
    // ⚠️ 为什么也要锁标签：服务端要自己拼变更记录与通知文案
    //    （「《活动名》的活动名称已更新」），它不读客户端传的标签
    //    ⇒ 两边各有一份中文标签，不锁就会漂移：
    //    审核台写「活动类型」，推送里写「活动种类」。
    if (existsSync(ADMIN_CONSTANTS)) {
      const adminLabels = extractTsScopeLabelsFlat(
        read(ADMIN_CONSTANTS),
        'CORRECTION_FIELD_LABELS',
      )
      const serverLabels = extractGoScopeLabelsFlat(
        serverFields,
        'SubmissionCorrectionFieldLabels',
      )
      if (!adminLabels || !serverLabels) {
        fail('correction field labels：无法解析（结构变了？）')
      } else if (Object.keys(adminLabels).length === 0 || Object.keys(serverLabels).length === 0) {
        // ⚠️ 空映射 = 解析失败（结构变了），不是「两边都没标签」——
        //    不拦的话这个校验会**静默通过**，等于没做。
        fail(
          `correction field labels：解析结果为空（admin=${Object.keys(adminLabels).length} server=${Object.keys(serverLabels).length}）`,
        )
      } else {
        const keys = new Set([...Object.keys(adminLabels), ...Object.keys(serverLabels)])
        for (const k of keys) {
          if (adminLabels[k] !== serverLabels[k]) {
            fail(
              `correction field label（${k}）：\n  admin  「${adminLabels[k]}」\n  server 「${serverLabels[k]}」`,
            )
          }
        }
      }
    } else {
      console.log('[skip] ../idoltrail-admin-web 不存在，跳过修正字段标签校验')
    }
  } else {
    console.log('[skip] 服务端 submission_fields.go 不存在，跳过修正字段白名单校验')
  }
} else {
  fail('缺少 src/constants/submissionMeta.ts（情报契约的 App 侧副本）')
}

/* ── 结果 ─────────────────────────────────────────────────────────── */

if (problems.length > 0) {
  console.error('活动生命周期契约校验失败：')
  for (const p of problems) console.error(`  ✗ ${p}`)
  console.error('\n状态语义是多仓共享契约：改一处必须同步全部（见 idoltrail-app/docs/event-lifecycle-architecture.md §5）。')
  process.exit(1)
}
console.log('活动生命周期契约校验通过（取值域 / 桶名 / 文案锁定 / 双端一致）。')
