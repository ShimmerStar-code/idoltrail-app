#!/usr/bin/env node
/**
 * 版本号守卫：manifest.json 与 appInfo.ts 的版本号必须完全一致。
 *
 * ── 为什么需要这个脚本 ───────────────────────────────────────────────
 *
 * `scripts/ci/set-release-version.mjs` 已经会在**打 tag 发版**时统一改写
 * manifest.json（4 处）+ appInfo.ts（1 处）并回读断言。
 * 但它**只在发版流水线里跑** —— 日常手工改版本号（例如为了赶一个热修复包
 * 直接改 manifest.json）时没有任何东西会拦下来，于是出现：
 *
 *   manifest.json  versionName = 0.1.5 / versionCode = 1005
 *   appInfo.ts     APP_VERSION_NAME = '0.1.4'   ← 落后一个版本
 *
 * 症状：「关于我们」页显示的版本号与安装包实际版本对不上；
 * 后台 app_versions 录入的是 0.1.5，App 内报 0.1.4，运营排查时对不上号。
 * 这类漂移**构建期完全不会报错**，只能靠人眼发现。
 *
 * 所以本脚本是**常驻守卫**：构建前跑一次，任何一处对不上就 fail build。
 *
 * ── 校验项 ───────────────────────────────────────────────────────────
 *
 *   1. manifest.json 顶层 versionName / versionCode
 *   2. manifest.json app-plus.distribute.android.versionname / versioncode
 *      （**小写**，云打包真正读的字段；历史上一直是陈旧值的重灾区）
 *   3. src/constants/appInfo.ts 的 APP_VERSION_NAME
 *   4. versionCode 必须等于 major*1_000_000 + minor*1_000 + patch
 *      （与后端 internal/service/app_version.go 的 DeriveVersionCode 同一公式）
 *
 * ⚠️ manifest.json 是 JSONC（含注释），**不能** JSON.parse，只能正则提取。
 */
import { readFileSync, existsSync } from 'node:fs'
import { dirname, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..')
const manifestPath = resolve(root, 'src/manifest.json')
const appInfoPath = resolve(root, 'src/constants/appInfo.ts')

const problems = []

if (!existsSync(manifestPath) || !existsSync(appInfoPath)) {
  console.error('[version-check] src/manifest.json 或 src/constants/appInfo.ts 不存在')
  process.exit(1)
}

const manifest = readFileSync(manifestPath, 'utf8')
const appInfo = readFileSync(appInfoPath, 'utf8')

/** 取 manifest 里的字符串字段（大小写敏感，用来区分 versionName / versionname）。 */
function strField(key) {
  const hit = manifest.match(new RegExp(`"${key}"\\s*:\\s*"([^"]*)"`))
  return hit ? hit[1].trim() : ''
}

/** 取 manifest 里的数字字段（允许写成字符串）。 */
function numField(key) {
  const hit = manifest.match(new RegExp(`"${key}"\\s*:\\s*"?(\\d+)"?`))
  return hit ? Number(hit[1]) : Number.NaN
}

const versionName = strField('versionName')
const versionCode = numField('versionCode')
const androidVersionName = strField('versionname')
const androidVersionCode = numField('versioncode')
const appInfoVersion = (appInfo.match(/export const APP_VERSION_NAME\s*=\s*'([^']*)'/) || [])[1] || ''

// ── 1) 四处版本名必须一致 ────────────────────────────────────────────
const nameChecks = [
  ['manifest.versionName', versionName],
  ['manifest.android.versionname', androidVersionName],
  ['appInfo.APP_VERSION_NAME', appInfoVersion],
]
for (const [name, actual] of nameChecks) {
  if (!actual) {
    problems.push(`${name} 读取不到（字段缺失或格式变了）`)
  } else if (actual !== versionName) {
    problems.push(`${name} = ${actual}，与 manifest.versionName = ${versionName || '(空)'} 不一致`)
  }
}

// ── 2) 两处 versionCode 必须一致 ─────────────────────────────────────
for (const [name, actual] of [
  ['manifest.versionCode', versionCode],
  ['manifest.android.versioncode', androidVersionCode],
]) {
  if (!Number.isFinite(actual)) {
    problems.push(`${name} 读取不到（字段缺失或不是数字）`)
  } else if (actual !== versionCode) {
    problems.push(`${name} = ${actual}，与 manifest.versionCode = ${versionCode} 不一致`)
  }
}

// ── 3) versionCode 必须等于推导公式的结果 ────────────────────────────
const seg = /^(\d+)\.(\d+)\.(\d+)$/.exec(versionName)
if (!seg) {
  problems.push(`versionName = ${versionName || '(空)'} 不是 x.y.z 格式`)
} else {
  const [major, minor, patch] = seg.slice(1).map(Number)
  const expected = major * 1000000 + minor * 1000 + patch
  if (expected !== versionCode) {
    problems.push(
      `versionCode = ${versionCode}，但按 major*1e6 + minor*1e3 + patch 推导应为 ${expected}（${versionName}）`
    )
  }
}

if (problems.length) {
  console.error('[version-check] 版本号检查未通过：\n')
  problems.forEach((p) => console.error('  ' + p))
  console.error(
    '\n  手动改版本号时必须同步四处：\n' +
      '    src/manifest.json 顶层 versionName / versionCode\n' +
      '    src/manifest.json app-plus.distribute.android.versionname / versioncode\n' +
      '    src/constants/appInfo.ts 的 APP_VERSION_NAME\n' +
      '  （打 tag 发版时由 scripts/ci/set-release-version.mjs 统一改写，无需手动）'
  )
  console.error('')
  process.exit(1)
}

console.log(`[version-check] 版本号一致：${versionName}（versionCode ${versionCode}），四处对齐`)
