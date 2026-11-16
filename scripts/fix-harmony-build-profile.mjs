/**
 * 修复鸿蒙工程的两处配置问题：
 *
 *   1. build-profile.json5 的「无效取值」（signingConfig 指向不存在的签名名）
 *   2. 根 oh-package.json5 缺 modelVersion（DevEco 26+ 报 00303024）
 *
 * 问题 1：signingConfig 指向不存在的签名名
 * -------------------------------------------
 * 现象：HBuilderX 导出/运行鸿蒙工程后，DevEco Studio 打开工程报
 *
 *   build-profile.json5 第 34 行无效取值，请修改为 signingConfigs 下设置的名称。
 *
 * 根因：DCloud 的鸿蒙工程模板（plugins/launcher-harmony/base/project{,-x}.zip）里写死了：
 *
 *   "products": [
 *     { "name": "default", "signingConfig": "default", ... },
 *     { "name": "release", "signingConfig": "release", ... }   ← 模板自带
 *   ]
 *
 * 而 HBuilderX 只往 `signingConfigs` 里填**调试签名**（名字固定叫 `default`），
 * 不会生成名为 `release` 的签名配置 → `products[].signingConfig` 引用了一个
 * 不存在的名字，DevEco 的 schema 校验直接报错。
 *
 * 这不是工程配置写错，是模板缺陷；官方模板不改的情况下，只能在产物侧对齐。
 *
 * 问题 2：根 oh-package.json5 缺 modelVersion
 * -------------------------------------------
 * 现象：DevEco 26（hvigor）构建直接失败：
 *
 *   hvigor ERROR: 00303024 Configuration Error
 *   The project structure and configuration need to be upgraded before use.
 *   Verify that the modelVersion field in the hvigor-config.json5 or
 *   oh-package.json5 file is not empty.
 *
 * 根因：hvigor 的 modelVersionCheck 要求 **hvigor/hvigor-config.json5 与根
 * oh-package.json5 两处都有 modelVersion 且完全相等**（DevEco 自带
 * hvigor-ohos-plugin/src/utils/validate/validate-util.js）：
 *
 *   const t = hvigorConfig.modelVersion
 *   const n = parseJsonFile(oh-package.json5).modelVersion
 *   if (t && n) { ...校验一致性与版本区间... }
 *   else { printErrorExit("PROJECT_STRUCTURE_AND_CONFIGURATION") }   ← 命中这里
 *
 * 模板两处都带 "modelVersion": "5.0.0"，但本仓库用 `harmony-configs/oh-package.json5`
 * 覆盖了工程根 oh-package.json5（为了把 runtime 依赖换成 ohpm 中央仓版本），
 * 覆盖文件若漏写 modelVersion，字段就没了 → 构建失败。
 *
 * 做法
 * ----
 * 1. products 里引用了「不存在签名名」的条目，改成指向 signingConfigs 里第一个
 *    可用签名（通常是调试签名 default）。
 * 2. 根 oh-package.json5 / hvigor/hvigor-config.json5 缺 modelVersion 时补上，
 *    两处取值保持一致（以 hvigor-config.json5 为准，都没有则用 "5.0.0"）。
 *
 * 幂等：已是合法值则不动文件。
 *
 * 用法
 * ----
 *   node scripts/fix-harmony-build-profile.mjs                # 扫默认目录
 *   node scripts/fix-harmony-build-profile.mjs <dir> [<dir>…]  # 指定鸿蒙工程目录
 */
import { readFileSync, writeFileSync, existsSync, readdirSync, statSync } from "node:fs";
import { join, resolve } from "node:path";

const DEFAULT_DIRS = ["dist/dev/app-harmony", "dist/build/app-harmony"];

/** 收集 signingConfigs 数组里的所有 name */
function readSigningNames(text) {
  const block = text.match(/"signingConfigs"\s*:\s*\[([\s\S]*?)\]/);
  if (!block) return [];
  const names = [];
  const re = /"name"\s*:\s*"([^"]+)"/g;
  let m;
  while ((m = re.exec(block[1])) !== null) names.push(m[1]);
  return names;
}

/**
 * 把 products[].signingConfig 指向不存在的签名名的条目，改成第一个可用签名。
 * 用正则而非 JSON5 解析：文件里带注释与尾逗号，JSON.parse 读不了；
 * 改动范围也只限这一处字符串字面量，不动其它格式。
 */
function patch(text, signingNames) {
  if (signingNames.length === 0) return { text, changed: false, fixes: [] };

  const fallback = signingNames[0];
  const fixes = [];
  const patched = text.replace(
    /"signingConfig"\s*:\s*"([^"]*)"/g,
    (match, name) => {
      if (signingNames.includes(name)) return match;
      fixes.push({ from: name, to: fallback });
      return `"signingConfig": "${fallback}"`;
    }
  );
  return { text: patched, changed: fixes.length > 0, fixes };
}

/** 在目录树里找出所有 build-profile.json5（跳过构建中间产物目录） */
function findProfiles(dir, acc = []) {
  let entries;
  try {
    entries = readdirSync(dir);
  } catch {
    return acc;
  }
  for (const name of entries) {
    if (name === "node_modules" || name === "oh_modules" || name === "build" || name === ".hvigor") continue;
    const full = join(dir, name);
    let st;
    try {
      st = statSync(full);
    } catch {
      continue;
    }
    if (st.isDirectory()) findProfiles(full, acc);
    else if (name === "build-profile.json5") acc.push(full);
  }
  return acc;
}

const MODEL_VERSION_RE = /"modelVersion"\s*:\s*"([^"]*)"/;

/**
 * 保证文本里有 modelVersion 字段，取值与 want 一致。
 * 已有但不同 → 改值；没有 → 在第一个 '{' 之后插入。
 */
function ensureModelVersion(text, want) {
  const m = text.match(MODEL_VERSION_RE);
  if (m) {
    if (m[1] === want) return { text, changed: false };
    return { text: text.replace(MODEL_VERSION_RE, `"modelVersion": "${want}"`), changed: true };
  }
  const brace = text.indexOf("{");
  if (brace === -1) return { text, changed: false };
  const head = text.slice(0, brace + 1);
  const tail = text.slice(brace + 1);
  const isEmpty = /^\s*\}/.test(tail);
  const inserted = isEmpty ? `\n  "modelVersion": "${want}"` : `\n  "modelVersion": "${want}",`;
  return { text: head + inserted + tail, changed: true };
}

/** 在目录树里找出所有鸿蒙工程根（含 hvigor/hvigor-config.json5 的目录） */
function findProjectRoots(dir, acc = []) {
  // 目录自身就是工程根（含 hvigor/hvigor-config.json5），不再往里找
  if (existsSync(join(dir, "hvigor", "hvigor-config.json5"))) {
    acc.push(dir);
    return acc;
  }
  let entries;
  try {
    entries = readdirSync(dir);
  } catch {
    return acc;
  }
  for (const name of entries) {
    if (name === "node_modules" || name === "oh_modules" || name === "build" || name === ".hvigor") continue;
    const full = join(dir, name);
    let st;
    try {
      st = statSync(full);
    } catch {
      continue;
    }
    if (!st.isDirectory()) continue;
    findProjectRoots(full, acc);
  }
  return acc;
}

/**
 * 修 modelVersion：hvigor 要求 hvigor/hvigor-config.json5 与根 oh-package.json5
 * 两处都有 modelVersion 且相等，缺一个就报 00303024 Configuration Error。
 */
function fixModelVersion(root) {
  const hvigorConfigPath = join(root, "hvigor", "hvigor-config.json5");
  const ohPackagePath = join(root, "oh-package.json5");
  const fixes = [];

  // 以 hvigor-config.json5 的取值为准；它自己缺字段时按 5.0.0 补
  let version = "5.0.0";
  if (existsSync(hvigorConfigPath)) {
    const text = readFileSync(hvigorConfigPath, "utf8");
    const m = text.match(MODEL_VERSION_RE);
    if (m) version = m[1];
    else {
      const { text: next, changed } = ensureModelVersion(text, version);
      if (changed) {
        writeFileSync(hvigorConfigPath, next, "utf8");
        fixes.push(`hvigor/hvigor-config.json5 → modelVersion "${version}"`);
      }
    }
  }

  if (existsSync(ohPackagePath)) {
    const text = readFileSync(ohPackagePath, "utf8");
    const { text: next, changed } = ensureModelVersion(text, version);
    if (changed) {
      writeFileSync(ohPackagePath, next, "utf8");
      fixes.push(`oh-package.json5 → modelVersion "${version}"`);
    }
  }

  return fixes;
}

const args = process.argv.slice(2);
const dirs = args.length ? args : DEFAULT_DIRS.filter((d) => existsSync(d));

if (dirs.length === 0) {
  console.log("[harmony-fix] 未找到鸿蒙工程目录，跳过。");
  process.exit(0);
}

let totalFixed = 0;
for (const dir of dirs) {
  const abs = resolve(dir);
  if (!existsSync(abs)) {
    console.log(`[harmony-fix] 目录不存在，跳过：${dir}`);
    continue;
  }
  for (const file of findProfiles(abs)) {
    const text = readFileSync(file, "utf8");
    const signingNames = readSigningNames(text);
    const { text: next, changed, fixes } = patch(text, signingNames);
    if (!changed) continue;
    writeFileSync(file, next, "utf8");
    totalFixed += fixes.length;
    const detail = fixes.map((f) => `${f.from} → ${f.to}`).join(", ");
    console.log(`[harmony-fix] ${file}\n              signingConfig 已修正：${detail}`);
  }
  for (const root of findProjectRoots(abs)) {
    const fixes = fixModelVersion(root);
    if (fixes.length === 0) continue;
    totalFixed += fixes.length;
    console.log(`[harmony-fix] ${root}\n              modelVersion 已修正：${fixes.join("；")}`);
  }
}

console.log(
  totalFixed > 0
    ? `[harmony-fix] 完成，共修正 ${totalFixed} 处。`
    : "[harmony-fix] 无需修正（signingConfig 与 modelVersion 均已合法）。"
);
