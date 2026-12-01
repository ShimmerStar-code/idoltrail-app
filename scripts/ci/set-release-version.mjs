import { readFileSync, writeFileSync } from 'node:fs'
import { resolve } from 'node:path'

/**
 * 从发布 tag 推导版本号，并写进 manifest.json 与 appInfo.ts。
 *
 * ── 版本号口径（唯一） ─────────────────────────────────────────────────
 *
 * versionCode = major * 1_000_000 + minor * 1_000 + patch
 *
 *   0.1.4   → 1004
 *   0.1.10  → 1010     （不是 1010 vs 109 的字典序陷阱）
 *   0.10.0  → 10000
 *   1.0.0   → 1000000
 *
 * 这套口径与后端 `internal/service/app_version.go` 的 `DeriveVersionCode`
 * **完全一致** ⇒ 后台按版本号推导的 version_code 与 APK 内的一致，
 * App 端比较新旧不会错位。
 *
 * 每段上限 999（脚本校验），保证 major ≤ 999 时 versionCode < 2_100_000_000，
 * 不超 Android 的 versionCode 上限。
 *
 * ── 为什么改这个脚本（2026-11 修） ─────────────────────────────────────
 *
 * ① 原正则 `/"versionCode"\s*:\s*"(\d+)"/` 只认**字符串**，
 *    而 manifest 顶层写的是**数字** `104`
 *    ⇒ 脚本抛「无法读取 manifest.json 的 versionCode」
 *    ⇒ **打 tag 发版直接中断**（release workflow 的第一步就挂）。
 *
 * ② 原脚本 `String.replace` 只替换**首个**匹配（非全局），
 *    且只匹配大小写为 `versionName` / `versionCode` 的顶层字段
 *    ⇒ `app-plus.distribute.android.versionname` / `versioncode`
 *    （**小写**，云打包真正读的字段）**永远不会被更新**
 *    ⇒ 版本号「三处对齐」实际只有两处生效，第三处一直是陈旧值。
 *
 * 本脚本改为：四处一起写 + 写完**回读断言**，任何一处没对上就 fail。
 */

const tag = process.argv[2] || process.env.RELEASE_TAG || ''
const root = resolve(process.argv[3] || process.cwd())
const matched = tag.match(/^v(\d+)\.(\d+)\.(\d+)$/)
if (!matched) throw new Error(`发布 tag 必须为 v主版本.次版本.修订号，当前为 ${tag || '(空)'}`)

const parts = matched.slice(1).map(Number)
if (parts.some((value) => value > 999)) throw new Error('版本号的每一段不能超过 999')
const versionName = parts.join('.')
const versionCode = parts[0] * 1000000 + parts[1] * 1000 + parts[2]
const manifestPath = resolve(root, 'src/manifest.json')
const appInfoPath = resolve(root, 'src/constants/appInfo.ts')
let manifest = readFileSync(manifestPath, 'utf8')
let appInfo = readFileSync(appInfoPath, 'utf8')

// ── 读取当前 versionCode（顶层 + android 两处，取较小值做单调性校验） ──
//
// 顶层可能是数字也可能字符串（历史上两种写法都出现过），
// 两种都要认，否则脚本会因为"格式变了"而误报失败。
const readNumberField = (text, key) => {
  const hit = text.match(new RegExp(`"${key}"\\s*:\\s*"?(\\d+)"?`))
  return hit ? Number(hit[1]) : Number.NaN
}

const currentTopCode = readNumberField(manifest, 'versionCode')
const currentAndroidCode = readNumberField(manifest, 'versioncode')
if (!Number.isFinite(currentTopCode) || !Number.isFinite(currentAndroidCode)) {
  throw new Error('无法读取 manifest.json 的 versionCode（顶层 versionCode 或 android.versioncode 缺失）')
}
const currentCode = Math.min(currentTopCode, currentAndroidCode)
// 等于是允许的：CI 重跑同一个 tag 时 manifest 可能已经被写过，
// 抛错会让「重试发布」变成「必须手动改号」的死路。
if (versionCode < currentCode) {
  throw new Error(`versionCode 不能倒退：当前 ${currentCode}，${tag} 计算为 ${versionCode}`)
}

// ── 写 manifest（四处） ──
//
// 注意大小写：顶层是 `versionName`/`versionCode`，
// app-plus.distribute.android 里是 `versionname`/`versioncode`。
// 正则大小写敏感 ⇒ 两组互不干扰，各自替换各自的。
// 引号风格保持原样：顶层 versionCode 是数字，android.versioncode 是字符串。
const replacements = [
  [/"versionName"\s*:\s*"[^"]*"/, `"versionName" : "${versionName}"`],
  [/"versionCode"\s*:\s*"?\d+"?/, `"versionCode" : ${versionCode}`],
  [/"versionname"\s*:\s*"[^"]*"/, `"versionname" : "${versionName}"`],
  [/"versioncode"\s*:\s*"?\d+"?/, `"versioncode" : "${versionCode}"`],
]
for (const [pattern, replacement] of replacements) {
  if (!pattern.test(manifest)) throw new Error(`manifest.json 缺少字段：${pattern}`)
  manifest = manifest.replace(pattern, replacement)
}

// ── 写 appInfo.ts ──
const appVersionPattern = /export const APP_VERSION_NAME\s*=\s*'[^']*'/
if (!appVersionPattern.test(appInfo)) throw new Error('appInfo.ts 缺少 APP_VERSION_NAME')
appInfo = appInfo.replace(appVersionPattern, `export const APP_VERSION_NAME = '${versionName}'`)

// ── 回读断言：四处必须全部对上，否则 fail（宁可发版失败也不要版本号漂移） ──
const verifyManifest = (text, key) => {
  const hit = text.match(new RegExp(`"${key}"\\s*:\\s*"?([^",]+)"?`))
  return hit ? hit[1].trim() : ''
}
const checks = [
  ['manifest.versionName', verifyManifest(manifest, 'versionName'), versionName],
  ['manifest.versionCode', verifyManifest(manifest, 'versionCode'), String(versionCode)],
  ['manifest.android.versionname', verifyManifest(manifest, 'versionname'), versionName],
  ['manifest.android.versioncode', verifyManifest(manifest, 'versioncode'), String(versionCode)],
]
const appInfoHit = appInfo.match(/export const APP_VERSION_NAME\s*=\s*'([^']*)'/)
checks.push(['appInfo.APP_VERSION_NAME', appInfoHit ? appInfoHit[1] : '', versionName])
const failed = checks.filter(([, actual, expected]) => actual !== expected)
if (failed.length) {
  throw new Error(
    `版本号写入校验失败：\n${failed.map(([name, actual, expected]) => `  · ${name}: 期望 ${expected}，实际 ${actual || '(空)'}`).join('\n')}`
  )
}

writeFileSync(manifestPath, manifest)
writeFileSync(appInfoPath, appInfo)

function publish(name, value) {
  const text = `${name}=${value}\n`
  for (const file of [process.env.GITHUB_OUTPUT, process.env.GITHUB_ENV]) {
    if (file) writeFileSync(file, text, { flag: 'a' })
  }
}
publish('RELEASE_VERSION', versionName)
publish('RELEASE_VERSION_CODE', String(versionCode))
publish('name', versionName)
publish('code', String(versionCode))
console.log(`发布版本：${versionName}（versionCode ${versionCode}），四处版本号已对齐`)
