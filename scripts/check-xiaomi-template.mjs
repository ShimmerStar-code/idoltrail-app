// 小米模板参数净化的回归测试。
//
// 为什么要有这个测试：
//   小米对模板填充参数有硬性约束（禁 emoji / 禁 \p{So} / 长度≤128 / 禁纯空格），
//   违反时**整条消息被拒收**，服务端无任何错误日志（表现为「入队成功但设备收不到」）。
//   净化逻辑一旦被改坏，只有真机 + 小米侧才能发现 ⇒ 必须有单测锁住。
//
// 运行：node scripts/check-xiaomi-template.mjs
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { dirname, join } from "node:path";

const __dirname = dirname(fileURLToPath(import.meta.url));
const CF = join(
  __dirname,
  "..",
  "uniCloud-alipay",
  "cloudfunctions",
  "unipush-send",
  "index.js",
);

const src = readFileSync(CF, "utf8");

// 从云函数源码里抽出被测函数的实现，避免整个 index.js 依赖 uniCloud 全局。
function extractConst(name) {
  const re = new RegExp(`const\\s+${name}\\s*=\\s*([^\\n]+)`);
  const m = src.match(re);
  if (!m) throw new Error(`云函数里找不到常量：${name}`);
  return m[1];
}
function extractFn(name) {
  const re = new RegExp(
    `function\\s+${name}\\s*\\([^)]*\\)\\s*\\{[\\s\\S]*?\\n\\}`,
  );
  const m = src.match(re);
  if (!m) throw new Error(`云函数里找不到函数：${name}`);
  return m[0];
}

// 把被测实现整体 eval 到一个作用域里再取出，避免在模块顶层留下
// 「只被 eval 间接引用」的变量（eslint 会报 no-unused-vars）。
// 注意：sanitizeTemplateParam 内部依赖 sanitizeTemplateValue，
// 所以两者必须放在**同一个** eval 作用域里，只导出对外要用到的那个。
const XM_TEMPLATE_PARAM_MAX_LEN = Number(
  extractConst("XM_TEMPLATE_PARAM_MAX_LEN"),
);
const impl = eval(
  `(function () {
     const XM_FORBIDDEN_SO_RE = ${extractConst("XM_FORBIDDEN_SO_RE")}
     const XM_UNASSIGNED_RE = ${extractConst("XM_UNASSIGNED_RE")}
     const XM_TEMPLATE_PARAM_MAX_LEN = ${XM_TEMPLATE_PARAM_MAX_LEN}
     ${extractFn("sanitizeTemplateValue")}
     ${extractFn("sanitizeTemplateParam")}
     return { sanitizeTemplateParam }
   })()`,
);

const { sanitizeTemplateParam } = impl;

let failed = 0;
function check(name, got, want) {
  const ok = JSON.stringify(got) === JSON.stringify(want);
  if (!ok) failed++;
  console.log(
    (ok ? "PASS  " : "FAIL  ") +
      name +
      (ok
        ? ""
        : `\n   got  = ${JSON.stringify(got)}\n   want = ${JSON.stringify(want)}`),
  );
}

const w = [];
// ① emoji（\p{So}）被剔除，随后 trim 首尾空白
check(
  "emoji 被剔除",
  sanitizeTemplateParam(JSON.stringify({ title: "🎤 Live" }), w),
  JSON.stringify({ title: "Live" }),
);
check("emoji 产生告警", w.length, 1);

// ② 纯空格 → 占位符
w.length = 0;
check(
  "纯空格转占位符",
  sanitizeTemplateParam(JSON.stringify({ x: "   " }), w),
  JSON.stringify({ x: "-" }),
);

// ③ 超长截断到 128
w.length = 0;
const r3 = JSON.parse(
  sanitizeTemplateParam(JSON.stringify({ x: "a".repeat(200) }), w),
);
check("超长截断到 128", Array.from(r3.x).length, XM_TEMPLATE_PARAM_MAX_LEN);

// ④ 全是 emoji → 剔除后为空 → 占位符
w.length = 0;
const r4 = JSON.parse(
  sanitizeTemplateParam(JSON.stringify({ x: "🎤".repeat(200) }), w),
);
check("全是 emoji → 占位符", r4.x, "-");

// ⑤ 非法 JSON → 空串 + 告警
w.length = 0;
check("非法 JSON 返回空串", sanitizeTemplateParam("{bad json", w), "");
check("非法 JSON 有告警", w.length, 1);

// ⑥ 数组不是对象 → 空串
w.length = 0;
check("数组返回空串", sanitizeTemplateParam("[1,2]", w), "");
check("数组有告警", w.length, 1);

// ⑦ 空串 → 空串（表示不下发该参数）
w.length = 0;
check("空串返回空串", sanitizeTemplateParam("", w), "");
check("空串无告警", w.length, 0);

// ⑧ 合法值原样保留
w.length = 0;
check(
  "合法值原样保留",
  sanitizeTemplateParam(
    JSON.stringify({ app_name: "演出", order_no: "XM001" }),
    w,
  ),
  JSON.stringify({ app_name: "演出", order_no: "XM001" }),
);
check("合法值无告警", w.length, 0);

// 三个模板的实际变量组合都应原样透传
for (const [name, params] of [
  ["M12865", { keywords1: "某演出", keywords2: "演出时间有调整" }],
  ["M12866", { keywords1: "某偶像", keywords2: "新作品上线" }],
  ["M12867", { keywords1: "某演出", keywords2: "3" }],
]) {
  w.length = 0;
  const raw = JSON.stringify(params);
  check(`${name} 模板参数透传`, sanitizeTemplateParam(raw, w), raw);
  check(`${name} 模板参数无告警`, w.length, 0);
}

// ⑨ 换行/控制字符 → 空格
w.length = 0;
check(
  "换行被替换",
  JSON.parse(sanitizeTemplateParam(JSON.stringify({ x: "a\nb" }), w)).x,
  "a b",
);

// ⑩ 中文标点保留（\p{So} 不含 \p{P}）
w.length = 0;
check(
  "中文标点保留",
  JSON.parse(sanitizeTemplateParam(JSON.stringify({ x: "你好，世界！" }), w)).x,
  "你好，世界！",
);

// ⑪ 代理对残留（未分配码点）被剔除
w.length = 0;
check(
  "代理对残留被剔除",
  JSON.parse(sanitizeTemplateParam(JSON.stringify({ x: "a\uD800b" }), w)).x,
  "ab",
);

console.log("");
if (failed === 0) {
  console.log("ALL_PASS");
} else {
  console.log(`${failed} FAILED`);
  process.exit(1);
}
