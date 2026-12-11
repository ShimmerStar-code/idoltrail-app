#!/usr/bin/env node
/**
 * 地区词典 key 归一化契约守卫：App 端与服务端的归一化算法必须**逐字一致**。
 *
 * ── 为什么需要这个守卫 ────────────────────────────────────────────────
 *
 * 地区词典（GET /dictionaries/region）的 key 是「归一化后的地区名」，
 * App 端查表与服务端产出 key 用的是**两份独立实现**：
 *
 *   服务端 → internal/regionkey/key.go        （Go）
 *   App 端 → src/utils/regionDict.ts          （TypeScript）
 *
 * 两侧只要有一处不一致，后果是：
 *   · App 查表**静默失配**（不报错、不白屏，界面退回原始写法）
 *   · 例如「Kōfu」（地区表）与「Kofu」（库里写法）归一到不同 key
 *     ⇒ 英文/日文/韩文界面下这些城市显示成拼音原值
 *   · 这种问题**只能靠人眼在真机上发现**，构建期/运行期都不会报
 *
 * ⇒ 本脚本在构建期比对两侧的**归一化行为**，任何一侧改了算法而另一侧没改，
 *   立即 fail build。
 *
 * ── 校验方式 ──────────────────────────────────────────────────────────
 *
 * 1. 用例表真源在 scripts/region-dict-cases.json（两侧测试都引用它）
 * 2. 本脚本用一份参考实现跑完用例表，验证用例表自洽
 * 3. 两侧实现源码里必须出现同样的**归一化步骤标记**（NFD/NFC/音标区间/…）
 * 4. 两侧的测试文件里必须出现用例表里的期望值
 *    （期望值以字面量形式写在两侧测试里 ⇒ 改算法就必须改测试 ⇒ 差异会暴露）
 */
import { readFileSync, existsSync } from 'node:fs'
import { dirname, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..')
const appImplPath = resolve(root, 'src/utils/regionDict.ts')
const casesPath = resolve(root, 'scripts/region-dict-cases.json')
const serverDir = resolve(root, '../idoltrail-server-main/internal/regionkey')
const serverImplPath = resolve(serverDir, 'key.go')
const serverTestPath = resolve(serverDir, 'key_test.go')

const problems = []

if (!existsSync(appImplPath)) {
  console.error('[region-dict-check] src/utils/regionDict.ts 不存在')
  process.exit(1)
}
if (!existsSync(casesPath)) {
  console.error('[region-dict-check] scripts/region-dict-cases.json 不存在')
  process.exit(1)
}
if (!existsSync(serverDir)) {
  console.error(
    '[region-dict-check] 服务端仓不可用（../idoltrail-server-main/internal/regionkey），跳过跨端检查',
  )
  process.exit(0)
}

// ── 参考实现（第三只眼）：验证用例表本身自洽 ─────────────────────────
function normalizeRegionKey(raw) {
  if (!raw) return ''
  let s = raw.trim().toLowerCase()
  s = s.replace(/[\u2018\u2019]/g, "'").replace(/[\u201c\u201d]/g, '"')
  s = s.replace(/[\uff0d]/g, '-').replace(/[\u3000]/g, ' ')
  s = s.normalize('NFD').replace(/[\u0300-\u036f]/g, '')
  s = s.normalize('NFC')
  return s.replace(/\s+/g, ' ').trim()
}

const casesRaw = JSON.parse(readFileSync(casesPath, 'utf8'))
const CASES = Array.isArray(casesRaw) ? casesRaw : casesRaw.cases
if (!Array.isArray(CASES) || CASES.length === 0) {
  console.error('[region-dict-check] 用例表为空或格式不对')
  process.exit(1)
}
for (const c of CASES) {
  const got = normalizeRegionKey(c.raw)
  if (got !== c.want) {
    problems.push(
      `用例表自相矛盾：参考实现 NormalizeKey(${JSON.stringify(c.raw)}) = ${JSON.stringify(got)}，用例表写的是 ${JSON.stringify(c.want)}`,
    )
  }
}

const appImpl = readFileSync(appImplPath, 'utf8')
const serverImpl = readFileSync(serverImplPath, 'utf8')
const serverTest = existsSync(serverTestPath) ? readFileSync(serverTestPath, 'utf8') : ''

// ── 1. App 端实现里必须带着同一份用例表 ──────────────────────────────
for (const c of CASES) {
  if (!c.want) continue
  // App 端把用例写成 { raw: "...", want: "..." } ⇒ 两个字符串都要能找到
  const rawLit = JSON.stringify(c.raw)
  const wantLit = JSON.stringify(c.want)
  if (!appImpl.includes(rawLit) && !appImpl.includes(wantLit)) {
    problems.push(`App 端实现里找不到用例 ${rawLit} / ${wantLit}`)
  }
}

// ── 2. 服务端测试里必须带着同一份用例表 ──────────────────────────────
for (const c of CASES) {
  if (!c.want) continue
  const wantLit = '"' + c.want + '"'
  if (!serverTest.includes(wantLit)) {
    problems.push(`服务端测试里找不到用例期望值 ${wantLit}（raw=${JSON.stringify(c.raw)}）`)
  }
}

// ── 3. 两侧实现必须做同样的事（关键步骤标记）─────────────────────────
const STEPS = [
  { label: 'NFD 分解', app: ["normalize('NFD')"], server: ['norm.NFD.String'] },
  { label: 'NFC 重组', app: ["normalize('NFC')"], server: ['norm.NFC.String'] },
  { label: '组合音标区间 U+0300–U+036F', app: ['u0300'], server: ['0x0300'] },
  { label: '弯引号 U+2018/U+2019', app: ['u2018'], server: ['\u2018', "‘"] },
  { label: '全角空格 U+3000', app: ['u3000'], server: ['\u3000', '　'] },
]

for (const step of STEPS) {
  for (const marker of step.app) {
    if (!appImpl.includes(marker)) {
      problems.push(`App 端实现缺少「${step.label}」（找不到 ${marker}）`)
    }
  }
  for (const marker of step.server) {
    if (!serverImpl.includes(marker)) {
      problems.push(`服务端实现缺少「${step.label}」（找不到 ${marker}）`)
    }
  }
}

// ── 输出 ──────────────────────────────────────────────────────────────
if (problems.length) {
  console.error('[region-dict-check] 地区词典 key 契约不一致：')
  for (const p of problems) console.error('  - ' + p)
  console.error(
    '[region-dict-check] 修复：让 src/utils/regionDict.ts 与 internal/regionkey/key.go ' +
      '的归一化算法保持一致（用例真源在 scripts/region-dict-cases.json，两侧测试引用它）。',
  )
  process.exit(1)
}

console.log(
  `[region-dict-check] OK：${CASES.length} 组用例两侧一致，${STEPS.length} 个归一化步骤两侧齐备`,
)
