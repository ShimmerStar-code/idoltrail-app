#!/usr/bin/env node
/**
 * 小米订阅插件（uts-xiaomi-subscribe）的编译期自检。
 *
 * ── 为什么需要它 ───────────────────────────────────────────────────────
 *
 * 这个插件的 UTS 代码会调用 Kotlin 混编对象，两者的**类型必须严格对齐**。
 * 而 UTS → Kotlin 的这一段编译发生在**云打包**阶段（本地 `npm run build:app`
 * 只产出 Kotlin 源码，不编译），于是类型不匹配（例如 UTSArray<String> 传给
 * Kotlin 的 Array<String>）在本地完全看不出来，要等云打包才炸 —— 那是发版窗口。
 *
 * 本脚本用 HBuilderX 自带的 Kotlin 编译器，把
 *   dist/build/app/uni_modules/uts-xiaomi-subscribe/utssdk/app-android/src/*.kt
 * 真正编译一遍。类型不匹配、语法错误、API 用错都会在这里暴露。
 *
 * ⚠️ 前置：先跑 `npm run build:app`（生成 index.kt）。
 * ⚠️ 只校验 Android 平台；iOS 的 Swift 产物由 HBuilderX 生成，无本地编译链路。
 *
 * ── 环境 ───────────────────────────────────────────────────────────────
 *
 * 需要 HBuilderX 自带的工具链（kotlinc / android.jar / utsplugin-release.jar）。
 * 查找顺序：
 *   1. 环境变量 HBUILDERX_HOME
 *   2. Windows 默认安装路径 C:\Users\<user>\Downloads\HBuilder\HBuilderX
 *   3. Linux/macOS 常见路径
 *
 * 找不到时**跳过并打印醒目提示**（退出码 0），不阻塞 CI ——
 * 云打包本身也会编译这段 Kotlin，编译不过会当场失败。
 * 需要「找不到就失败」时设环境变量 REQUIRED=1（release 流水线用）。
 *
 * 用法：node scripts/check-xiaomi-subscribe.mjs
 */
import { execFileSync } from 'node:child_process'
import { existsSync, readdirSync } from 'node:fs'
import { homedir } from 'node:os'
import { delimiter, dirname, join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..')
const REQUIRED = process.env.REQUIRED === '1'

/** 候选的 HBuilderX 安装根目录 */
function hbuilderRoots() {
  const list = []
  if (process.env.HBUILDERX_HOME) list.push(process.env.HBUILDERX_HOME)
  const home = homedir()
  list.push(join(home, 'Downloads', 'HBuilder', 'HBuilderX'))
  list.push(join(home, 'Applications', 'HBuilderX.app', 'Contents', 'HBuilderX'))
  list.push('/opt/HBuilderX')
  list.push('/usr/local/HBuilderX')
  return list.filter((p) => p && existsSync(p))
}

/** 找到 HBuilderX 根目录（要求里面确实有 uts-development-android 插件） */
function findHBuilder() {
  for (const r of hbuilderRoots()) {
    if (existsSync(join(r, 'plugins', 'uts-development-android'))) return r
  }
  return null
}

const hx = findHBuilder()

if (!hx) {
  const msg =
    '[xiaomi-subscribe-check] 跳过：找不到 HBuilderX 工具链（用于编译 Kotlin 混编代码）。\n' +
    '      查找位置：HBUILDERX_HOME / ~/Downloads/HBuilder/HBuilderX 等。\n' +
    '      设置 HBUILDERX_HOME 后本检查才会真正执行。'
  if (REQUIRED) {
    console.error(msg)
    process.exit(1)
  }
  console.log(msg)
  process.exit(0)
}

/** 找 java：优先 JAVA_HOME，其次 PATH，最后 HBuilderX 自带 */
function findJava() {
  if (process.env.JAVA_HOME) {
    const p = join(process.env.JAVA_HOME, 'bin', process.platform === 'win32' ? 'java.exe' : 'java')
    if (existsSync(p)) return p
  }
  const bundled = join(hx, 'plugins', 'amazon-corretto', 'bin', process.platform === 'win32' ? 'java.exe' : 'java')
  if (existsSync(bundled)) return bundled
  return 'java' // 交给 PATH 解析
}

const JAVA = findJava()
const KOTLIN_COMPILER = join(hx, 'plugins', 'uniapp-runextension', 'kotlinc', 'lib', 'kotlin-compiler.jar')
const ANDROID_JAR = join(hx, 'plugins', 'uts-development-android', 'static', 'android.jar')
const UTS_JAR = join(hx, 'plugins', 'uniapp-runextension', 'lib', 'utsplugin-release.jar')
const COROUTINES = join(hx, 'plugins', 'uniapp-runextension', 'kotlinc', 'lib', 'kotlinx-coroutines-core-jvm.jar')

const SRC_DIR = join(
  root,
  'dist', 'build', 'app', 'uni_modules', 'uts-xiaomi-subscribe', 'utssdk', 'app-android', 'src'
)

const problems = []
const missing = []

for (const [label, p] of [
  ['kotlin-compiler.jar', KOTLIN_COMPILER],
  ['android.jar', ANDROID_JAR],
  ['utsplugin-release.jar', UTS_JAR],
  ['kotlinx-coroutines-core-jvm.jar', COROUTINES],
]) {
  if (!existsSync(p)) missing.push(`${label}: ${p}`)
}

if (missing.length) {
  const msg =
    '[xiaomi-subscribe-check] 跳过：HBuilderX 工具链不完整（缺少编译所需 jar）。\n' +
    missing.map((m) => '      ' + m).join('\n')
  if (REQUIRED) {
    console.error(msg)
    process.exit(1)
  }
  console.log(msg)
  process.exit(0)
}

// 产物必须存在（先跑 npm run build:app）
if (!existsSync(SRC_DIR)) {
  problems.push(`未找到编译产物：${SRC_DIR}\n      请先执行 npm run build:app`)
}

if (problems.length === 0) {
  const ktFiles = readdirSync(SRC_DIR)
    .filter((f) => f.endsWith('.kt'))
    .map((f) => join(SRC_DIR, f))

  if (ktFiles.length === 0) {
    problems.push(`${SRC_DIR} 下没有任何 .kt 文件，构建产物异常`)
  } else {
    const outDir = join(root, 'node_modules', '.cache', 'xiaomi-subscribe-ktc')
    try {
      execFileSync(
        JAVA,
        [
          '-cp', KOTLIN_COMPILER,
          'org.jetbrains.kotlin.cli.jvm.K2JVMCompiler',
          '-classpath', [ANDROID_JAR, UTS_JAR, COROUTINES].join(delimiter),
          '-d', outDir,
          '-nowarn',
          ...ktFiles,
        ],
        { stdio: 'pipe', encoding: 'utf8', cwd: root }
      )
      console.log(`[xiaomi-subscribe-check] Kotlin 混编编译通过（${ktFiles.length} 个文件）`)
    } catch (e) {
      const out = [e.stdout, e.stderr].filter(Boolean).join('\n')
      problems.push('Kotlin 混编编译失败：\n' + out.split('\n').map((l) => '      ' + l).join('\n'))
    }
  }
}

if (problems.length) {
  console.error('[xiaomi-subscribe-check] 检查未通过：\n')
  problems.forEach((p) => console.error('  ' + p))
  console.error('')
  process.exit(1)
}

console.log('[xiaomi-subscribe-check] 检查通过')
