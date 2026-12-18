import { defineConfig, loadEnv, type ConfigEnv, type Plugin } from "vite";
import uni from "@dcloudio/vite-plugin-uni";
import { initPreContext } from "@dcloudio/uni-cli-shared";
import { existsSync, readFileSync } from "node:fs";
import { resolve } from "node:path";

/** 是否鸿蒙平台（CLI 的 UNI_PLATFORM 与 UTS 编译链的 UNI_UTS_PLATFORM 两种口径） */
function isHarmonyPlatform(platform: string): boolean {
  return platform === "app-harmony" || platform === "harmony";
}

/**
 * 环境标识归一。
 *
 * 本项目把构建配置规范为 .env.dev / .env.prod（字段一致，仅取值不同），
 * npm scripts 对应传 --mode=dev / --mode=prod。但 HBuilderX GUI 的
 * 「运行 / 发行」不经过 CLI，它写死用 development / production 这两个 mode，
 * 直接沿用会读不到任何 .env.* 文件。
 *
 * 所以把 Vite 内置的两个 mode 名映射到我们的命名，两条入口都能工作：
 *   HBuilderX GUI（mode=development）→ 读 .env.dev
 *   HBuilderX GUI（mode=production）  → 读 .env.prod
 *   npm run build:app（mode=prod）    → 读 .env.prod
 */
const MODE_ALIAS: Record<string, string> = {
  development: "dev",
  production: "prod",
};

function resolveEnvMode(mode: string): string {
  return MODE_ALIAS[mode] ?? mode;
}

/**
 * 注入到**每个产物最前面**的 URL polyfill。
 *
 * ## 为什么需要
 *
 * 鸿蒙（HarmonyOS NEXT 商用版）的 JS 引擎没有全局 `URL`，也没有 `document`，
 * 而 **Vite 的动态 import 预加载助手**里正好有：
 *
 *     new URL("app-service.js", document.baseURI).href
 *
 * 只要产物里存在动态 import（`await import(...)`），这段就会被执行 →
 * `ReferenceError: URL is not defined` → **逻辑层初始化中断**：
 * 页面停在白屏（用户反馈"卡死"）、`initPush()` 没执行 →
 * `uni.onPushMessage` 没注册、cid 取不到、铃铛未读数不刷新。
 *
 * 云真机日志实证（2026-11-17）：
 *   com.idoltrail.app.hm/JSAPP: ReferenceError: URL is not defined
 *
 * ## 为什么放 banner 而不是 main.ts
 *
 * 逻辑层产物是单文件 IIFE（App 平台要求），banner 位于 IIFE 之前，
 * **必然早于所有模块代码执行**；
 * 而写在 main.ts 里要依赖 ESM 的 import 求值顺序，遇到模块提升/摇树就可能失效
 * （实测：独立 polyfill 模块在鸿蒙产物里根本没进去）。
 *
 * ## 实现
 *
 * 只实现 Web 标准 URL 里被实际用到的部分（构造 + 常用只读属性 + toString）。
 * 标准环境（有原生 URL）下**完全不覆盖**。
 */
const URL_POLYFILL_BANNER = `;(function(){if(typeof globalThis.URL==="function")return;function p(i,b){var h=String(i==null?"":i).trim();if(b&&!/^[a-zA-Z][a-zA-Z0-9+.-]*:/.test(h)){var B=String(b).trim();var M=/^([a-zA-Z][a-zA-Z0-9+.-]*:)\\x2f\\x2f([^/?#]*)([^?#]*)(\\?[^#]*)?(#.*)?$/.exec(B);if(M){var s=M[1],a=M[2],p=M[3]||"",q=M[4]||"",r=M[5]||"";if(h.charAt(0)==="/")h=s+"//"+a+h;else if(h.charAt(0)==="?")h=s+"//"+a+p+h;else if(h.charAt(0)==="#")h=s+"//"+a+p+q+h;else h=s+"//"+a+p.replace(/[^/]*$/,"")+h;}}var m=/^([a-zA-Z][a-zA-Z0-9+.-]*:)\\x2f\\x2f([^/?#]*)([^?#]*)(\\?[^#]*)?(#.*)?$/.exec(h);if(!m){var hi=h.indexOf("#"),hf=hi>=0?h.slice(hi):"",hn=hi>=0?h.slice(0,hi):h,qi=hn.indexOf("?"),qs=qi>=0?hn.slice(qi):"",pa=qi>=0?hn.slice(0,qi):hn;return{protocol:"",host:"",hostname:"",port:"",pathname:pa,search:qs,hash:hf,origin:"null",username:"",password:""};}var pr=m[1],au=m[2],pth=m[3]||"",se=m[4]||"",ha=m[5]||"",us="",pw="",ho=au,at=au.lastIndexOf("@");if(at>=0){var cr=au.slice(0,at);ho=au.slice(at+1);var ci=cr.indexOf(":");us=ci>=0?cr.slice(0,ci):cr;pw=ci>=0?cr.slice(ci+1):"";}var hn2=ho,po="",co=ho.lastIndexOf(":");if(co>=0&&ho.indexOf("]")<co){hn2=ho.slice(0,co);po=ho.slice(co+1);}return{protocol:pr,host:ho,hostname:hn2,port:po,pathname:pth||"/",search:se,hash:ha,origin:pr+"//"+ho,username:us,password:pw};}function U(i,b){this._p=p(i,b);}Object.defineProperties(U.prototype,{protocol:{get:function(){return this._p.protocol}},host:{get:function(){return this._p.host}},hostname:{get:function(){return this._p.hostname}},port:{get:function(){return this._p.port}},pathname:{get:function(){return this._p.pathname}},search:{get:function(){return this._p.search}},hash:{get:function(){return this._p.hash}},origin:{get:function(){return this._p.origin}},username:{get:function(){return this._p.username}},password:{get:function(){return this._p.password}},href:{get:function(){return this.toString()}}});U.prototype.toString=function(){var x=this._p,s=x.protocol?x.protocol+"//"+x.host:"";if(x.username)s+=x.password?x.username+":"+x.password+"@":x.username+"@";s+=x.pathname||"";s+=x.search||"";s+=x.hash||"";return s;};U.createObjectURL=function(){return"";};U.revokeObjectURL=function(){};try{globalThis.URL=U;}catch(e){console.warn("[polyfill] URL install failed",e);}})();`;

/**
 * 注入 URL polyfill + 关闭 modulepreload polyfill。
 *
 * ⚠️ 必须用 plugin 的 `config` 钩子（而不是直接写在 build 里）：
 *   uni-app 的 vite 插件会**接管 build 配置**，写在用户 config 的
 *   `build.rollupOptions.output.banner` / `build.modulePreload` 会被它覆盖掉
 *   （实测：直接写在 build 里，产物里既没有 polyfill，`new URL(` 也仍在）。
 *
 * `enforce: "post"` ⇒ 本插件的配置在 uni 插件之后合并 ⇒ 后者覆盖前者 ✓。
 */
function urlPolyfillPlugin(): Plugin {
  return {
    name: "idoltrail:url-polyfill",
    enforce: "post",
    config() {
      return {
        build: {
          // 逻辑层没有 document ⇒ Vite 的 modulepreload polyfill
          // （new URL("app-service.js", document.baseURI)）会抛 ReferenceError。
          modulePreload: {
            polyfill: false,
          },
          rollupOptions: {
            output: {
              banner: URL_POLYFILL_BANNER,
            },
          },
        },
      };
    },
  };
}

/**
 * 是否「发布构建」（= mode=prod）。
 *
 * ⚠️ **不要用 NODE_ENV 判断「是不是生产构建」**（2026-12-12 修正）：
 * Vite 在 resolveConfig 里把 build 命令的 `defaultNodeEnv` 硬编码为 'production'，
 * 与 `--mode` 无关 ⇒ `process.env.NODE_ENV === 'production'` 在
 * `uni build --mode=dev` 时**同样为真**。
 *
 * 后果（实测 2026-12-12）：`.env.dev` 改成测试域名（api.idolact.cn）之后，
 * `npm run build:app:debug` 被「测试域名不许进生产包」那条守卫误杀
 * ⇒ 调试构建直接 fail（"failed to load config"），本地联调完全没法做。
 *
 * 正确口径：**看 mode 本身** ——
 *   · 只有 `--mode=prod`（以及 HBuilderX GUI 的「发行」）才是发布构建；
 *   · `--mode=dev`（以及 GUI 的「运行」）是调试构建，读 `.env.dev`，
 *     测试域名是**应该**的（CLAUDE.md：dev 构建打测试环境，不误写生产库）。
 */
function isReleaseMode(mode: string): boolean {
  return resolveEnvMode(mode) === "prod";
}

/**
 * 调试页（隐调试面板）是否进包。
 *
 * 口径来自 .env.dev / .env.prod 的 VITE_DEBUG_ENABLED：
 *   .env.dev  = true  → 开发/测试构建带调试页
 *   .env.prod = false → 发布构建不带调试页
 */
function resolveDebugBuild(env: ConfigEnv): boolean {
  return (env.VITE_DEBUG_ENABLED || "").trim().toLowerCase() === "true";
}

/**
 * 发布构建守卫：发布包里不允许显示**调试信息区块**。
 *
 * ⚠️ 口径在 2026-12 改过一次：
 *   「切换后端地址」的能力现在**调试版与发布版都带**（调试页路由始终注册，
 *   见 src/pages.json），所以这个守卫拦的**不是**调试页本身，
 *   而是 VITE_DEBUG_ENABLED=true 时调试面板上会显示的那几块内部信息
 *   （构建模式 / 系统信息 / 当前登录账号）——
 *   那些是内部信息，不该出现在上架包里。
 *
 * 逃生口：`ALLOW_DEBUG_IN_RELEASE=1`（**构建机环境变量**，不入库、不是 VITE_ 变量）
 * 可以显式放行，用于「就是要出一个带调试信息区块的 prod 模式内部测试包」这种场景。
 */
function checkDebugGate(mode: string, debugEnabled: boolean) {
  if (!debugEnabled) return;
  if (!isReleaseMode(mode)) return;
  if (process.env.ALLOW_DEBUG_IN_RELEASE === "1") {
    console.warn(
      "[build] 已通过 ALLOW_DEBUG_IN_RELEASE=1 放行：本次发布构建会显示**调试信息区块**，" +
        "仅可用于内部测试包，切勿上传应用商店。"
    );
    return;
  }
  throw new Error(
    `[build] 发布构建（--mode=prod）不允许显示调试信息区块：VITE_DEBUG_ENABLED=true。\n` +
      "  调试面板本身（切换后端地址）在发布版里是允许的，本守卫拦的是它上面的\n" +
      "  构建模式 / 系统信息 / 登录账号等内部信息。\n" +
      "  测试包请用 `npm run build:app:debug`（--mode=dev，读 .env.dev）；\n" +
      "  确实需要 prod 模式的内部测试包时，显式设置 ALLOW_DEBUG_IN_RELEASE=1 再构建。"
  );
}

/**
 * 注入自定义条件编译宏 `DEBUG`。
 *
 * ## 为什么需要自定义宏
 *
 * 官方条件编译宏只有**平台**维度（APP-PLUS / APP / H5 / MP-WEIXIN …），
 * 没有「开发构建 / 发布构建」这一维。将来要「某段页面/组件只在测试版本存在」
 * 就需要一个与平台无关、与构建模式相关的开关。
 *
 * ## 当前状态（2026-12）
 *
 * 「切换后端地址」的能力改成**调试版与发布版都带**之后，
 * src/pages.json 里已经没有 `#ifdef DEBUG` 了（调试页路由始终注册）。
 * 这个宏机制保留着：将来要按构建模式条件编译页面/区块时直接可用，
 * 不用重新研究一遍 uni 的条件编译上下文怎么构造。
 *
 * ## 原理
 *
 * uni 的条件编译上下文由 `initPreContext(platform, userPreContext, …)` 构造，
 * 其中 userPreContext 取自环境变量 `UNI_CUSTOM_CONTEXT`（JSON），
 * 里面的 key 会作为**额外宏**注入（uni-cli-shared/dist/preprocess/context.js）。
 * 而 pages.json 走 `parseJson → preJson`，**同样会被条件编译预处理**，
 * 所以 `// #ifdef DEBUG` 能把路由整段从 pages.json 里剔掉 ——
 * 这才是「该版本不生成该页面」的字面意思（路由不存在 ⇒ 页面组件不编译 ⇒ 不进包）。
 *
 * ## 为什么必须自己再调一次 initPreContext
 *
 * `initEnv()`（uni CLI 入口）会先调一次 initPreContext，**早于** vite.config 加载，
 * 那时 UNI_CUSTOM_CONTEXT 还没设 ⇒ 上下文里没有 DEBUG。
 * 所以这里用完全相同的参数再初始化一次，把 DEBUG 补进去。
 * 参数必须与 initEnv 一致（platform / UNI_UTS_PLATFORM / UNI_APP_X），
 * 否则会把平台宏覆盖掉 —— 那样 `#ifdef APP-PLUS` 之类的既有代码会整段失效。
 */
function applyDebugPreContext(debugEnabled: boolean) {
  const platform = process.env.UNI_PLATFORM;
  if (!platform) {
    // 拿不到平台就不注入：宁可这次构建没有调试页，
    // 也不能用错的平台宏污染整个工程（会把 APP 段的代码整段剔掉）。
    console.warn(
      "[build] 未取到 UNI_PLATFORM，跳过 DEBUG 条件编译注入（本次构建不含 DEBUG 宏）"
    );
    return;
  }
  const custom = JSON.stringify({ DEBUG: debugEnabled });
  process.env.UNI_CUSTOM_CONTEXT = custom;
  initPreContext(
    platform as any,
    custom,
    process.env.UNI_UTS_PLATFORM,
    process.env.UNI_APP_X === "true"
  );
}

/**
 * 构建期环境校验。
 *
 * 漏配 VITE_API_BASE_URL 时，运行时兜底会静默指向 localhost，真机表现为全站空白 +
 * 控制台 network error，排查成本极高。所以放到构建这一步就 fail 掉：
 * 打包机上立刻能看到红色提示，而不是等到装机、启动、测试才暴露。
 */
function checkApiBaseUrl(mode: string, env: ConfigEnv) {
  const hint =
    "  请在 .env.dev（开发）或 .env.prod（生产）中填入真机可访问的后端地址" +
    "（手机无法访问 localhost）。";
  const baseUrl = (env.VITE_API_BASE_URL || "").trim();
  // ⚠️ 判定用 isReleaseMode（看 mode），不是 NODE_ENV：
  //   build 命令里 NODE_ENV 恒为 'production' ⇒ 用它会把调试构建
  //   （--mode=dev，读 .env.dev = 测试域名）也当生产构建 ⇒ 守卫误杀。
  const prod = isReleaseMode(mode);

  if (!baseUrl) {
    if (prod) {
      throw new Error(`[build] 生产构建缺少 VITE_API_BASE_URL。${hint}`);
    }
    console.warn(`[build] 未配置 VITE_API_BASE_URL，接口将回退到 localhost。${hint}`);
    return;
  }

  if (!prod) return;

  if (/^https?:\/\/(localhost|127\.0\.0\.1)/i.test(baseUrl)) {
    throw new Error(
      `[build] 生产构建的 VITE_API_BASE_URL 指向本机地址 ${baseUrl}，真机必然连不通。${hint}`
    );
  }

  // 隐私政策正文（src/constants/agreements.ts）明确承诺「全程 HTTPS」，
  // 且上架审核会核对实际行为。生产包里出现明文 HTTP 就是与承诺不符，
  // 属于合规问题，不只是"不推荐"。
  if (!/^https:\/\//i.test(baseUrl)) {
    throw new Error(
      `[build] 生产构建的 VITE_API_BASE_URL 必须是 https，当前为 ${baseUrl}。` +
        `隐私政策已承诺全程 HTTPS，明文 HTTP 会造成合规风险。`
    );
  }

  // 测试服地址绝不能进生产包。此前守卫只拦 localhost，103.24.218.69 直接放行，
  // 于是 npm run build:app 产出的包会连测试数据库——真机上表现为
  // 「数据都是测试数据」或直接连不上，很难第一时间联想到构建配置。
  // 测试环境地址一律不许进生产包：只认 localhost、测试机直连 IP、测试域名
  // （*.idolact.cn，DNS 指向测试机）与 apitest/admintest 三个域名。
  // 误进 npm run build:app 的后果是「把 App 发到应用市场，却连着测试服/本机」：
  // 线上 App 全部请求失败，而本地构建日志一切正常，很难第一时间定位。
  //
  // ⚠️ **换测试机时必须同步这个名单**（新机裸 IP + 旧机裸 IP 都要留着，
  //    直到旧机彻底下线）：漏了新机 ⇒ 生产包可以直连测试机 ⇒ 上架后全部流量打测试库。
  const TEST_HOSTS = [
    "47.113.177.46", // 当前测试机
    "103.24.218.69", // 旧测试机（下线后可移除）
    "apitest.idoltrail.com",
    "admintest.idoltrail.com",
    "idolact.cn",
  ];
  const hit = TEST_HOSTS.find((h) => baseUrl.includes(h));
  if (hit) {
    throw new Error(
      `[build] 生产构建的 VITE_API_BASE_URL 指向测试环境（${hit}）：${baseUrl}。` +
        `请在 .env.prod 中改为生产域名。`
    );
  }
}

/**
 * 鸿蒙产物结构守卫。
 *
 * 鸿蒙 runtime（@dcloudio/uni-app-runtime）要的是 **App 架构**：
 *   app-service.js / app-config-service.js / uni-app-view.umd.js / __uniappview.html
 * 只有装了官方编译包 `@dcloudio/uni-app-harmony`（apply 含 "app-harmony"）才会产出这套。
 *
 * 一旦这个依赖缺失，uni 会退回 H5 编译链，产出 index.html + assets/index-*.js，
 * ArkWeb 能加载（OnLoadEnd 200）但 uni 框架不会挂载页面 —— 表现为**纯白屏且无任何报错**，
 * 排查成本极高（曾在此浪费大量时间）。
 *
 * 所以这里在 writeBundle 阶段直接 fail build，把问题挡在编译期。
 */
function verifyHarmonyOutputPlugin(): Plugin {
  const platform =
    process.env.UNI_PLATFORM || process.env.UNI_UTS_PLATFORM || "";
  return {
    name: "idoltrail:harmony-output-verify",
    writeBundle: () => {
      if (!isHarmonyPlatform(platform)) return;
      const outputDir = process.env.UNI_OUTPUT_DIR;
      if (!outputDir) return;
      const required = [
        "app-service.js",
        "app-config-service.js",
        "uni-app-view.umd.js",
        "__uniappview.html",
      ];
      const missing = required.filter(
        (name) => !existsSync(resolve(outputDir, name)),
      );
      if (missing.length) {
        throw new Error(
          `[harmony] 产物缺少 ${missing.join("、")} —— ` +
            "说明 uni 编译 app-harmony 时没走 App 架构，" +
            "请确认已安装 @dcloudio/uni-app-harmony 且版本与其余 @dcloudio/* 完全一致。",
        );
      }

      // ── 逻辑层不能引用 document / new URL ────────────────────────
      //
      // 逻辑层跑在 ArkTS 的 JS 引擎里：**没有 document，也没有全局 URL**
      // （鸿蒙商用版；社区版模拟器上有，所以问题只在真机/云真机暴露）。
      //
      // 一旦产物里出现 `new URL(...)` / `document.xxx`，来源几乎必然是
      // **Vite 为动态 import 生成的预加载助手**：
      //
      //     new URL("app-service.js", document.baseURI).href
      //
      // 它一执行就抛 `ReferenceError: URL is not defined` ⇒ 逻辑层初始化中断
      // ⇒ 页面卡死 + initPush() 没跑（推送回调不注册、cid 取不到）。
      //
      // 官方口径「App 平台要求单文件（output.format = iife），动态 import
      // 会触发代码分割」⇒ **本工程不允许出现动态 import**，
      // 这里在构建期直接拦住，避免回归时只能靠真机日志才发现。
      const logicLayer = resolve(outputDir, "app-service.js");
      if (existsSync(logicLayer)) {
        const code = readFileSync(logicLayer, "utf8");
        const offenders: string[] = [];
        if (/new\s+URL\s*\(/.test(code)) offenders.push("new URL(");
        if (/\bdocument\s*\./.test(code)) offenders.push("document.");
        if (offenders.length) {
          throw new Error(
            `[harmony] 逻辑层产物引用了 ${offenders.join(" / ")} —— ` +
              "鸿蒙逻辑层没有 document 与全局 URL，执行到就会抛 ReferenceError " +
              "（表现为页面卡死 + 推送全链路失效）。" +
              "来源通常是动态 import（Vite 的 modulepreload 预加载助手）：" +
              "请改用静态 import（本工程禁止 await import(...)）。",
          );
        }
      }

    },
  };
}

/**
 * 鸿蒙平台的资源 base。
 *
 * ⚠️ 历史遗留，现已**不再需要**（2026-11 核对产物后确认）：
 *   早期这里把鸿蒙的 base 改成 "./"，是因为当时 uni 在 app-harmony 平台
 *   编译出的是一份 **H5 产物**（index.html + assets/），而 ArkWeb 以
 *   resource:// 打开 www/index.html 时，`/assets/...` 会解析到容器根目录 → 404 → 白屏。
 *
 *   但装上 `@dcloudio/uni-app-harmony` 之后，鸿蒙产物已经是 **App 架构**：
 *     www/ 下是 app-service.js / app-config-service.js / uni-app-view.umd.js /
 *     __uniappview.html（**没有 index.html、没有 assets/ 目录**），
 *     且 __uniappview.html 里引用的是写死的相对路径（app.css / uni-app-view.umd.js）。
 *   ⇒ base 对鸿蒙产物不再产生任何影响，这个插件是死配置。
 *
 *   保留它反而有害：注释与现实相反，会误导后来排查「鸿蒙白屏」的人
 *   去改一个根本不起作用的 base。鸿蒙白屏的正确排查顺序见 CLAUDE.md
 *   「鸿蒙：必须装 @dcloudio/uni-app-harmony」一节。
 */
function resolveHarmonyBasePlugin(): Plugin {
  // 保留空插件以免改动 plugins 数组顺序（顺序本身无意义，但少一次 diff 噪音）。
  return {
    name: "idoltrail:harmony-base-noop",
  };
}

// https://vitejs.dev/config/
export default defineConfig(({ mode }) => {
  // HBuilderX GUI 传的 development/production 归一到 dev/prod，
  // 保证 GUI 运行时也能读到 .env.dev / .env.prod。
  const envMode = resolveEnvMode(mode);
  const env = loadEnv(envMode, process.cwd(), "VITE_");
  // Vite 自己只会按它拿到的 mode（即 development/production）去加载
  // .env.[mode]，找不到就是空。这里把归一后的结果补进 process.env，
  // 让 import.meta.env 拿到配置——CLI 已传 --mode 时这一步是幂等的。
  if (envMode !== mode) {
    Object.assign(process.env, env);
  }
  checkApiBaseUrl(mode, env);

  // 调试页（隐调试面板）：只在测试/开发构建里存在。
  // 顺序很重要 —— 必须在 uni() 之前把条件编译宏准备好。
  const debugEnabled = resolveDebugBuild(env);
  checkDebugGate(mode, debugEnabled);
  applyDebugPreContext(debugEnabled);

  return {
    define: {
      __VUE_I18N_FULL_INSTALL__: true,
      __VUE_I18N_LEGACY_API__: false,
      __INTLIFY_DROP_MESSAGE_COMPILER__: false,
      __INTLIFY_PROD_DEVTOOLS__: false,
    },
    plugins: [
      uni(),
      resolveHarmonyBasePlugin(),
      verifyHarmonyOutputPlugin(),
      urlPolyfillPlugin(),
    ],
    build: {
      minify: "terser",
      // 关掉 Vite 的 modulepreload polyfill。
      //
      // ⚠️ 必须关：那段 polyfill 会用 `new URL("app-service.js", document.baseURI)`
      // 预加载动态 import 的依赖，而**逻辑层既没有 URL 也没有 document**
      // （鸿蒙 JS 引擎）⇒ 动态 import 一执行就抛 ReferenceError，逻辑层初始化中断。
      // App 端本来也不需要 modulepreload（没有 <link rel=modulepreload>）。
      modulePreload: {
        polyfill: false,
      },
      rollupOptions: {
        output: {
          // 注入 URL polyfill（必须在所有模块之前执行）。
          // 详见 URL_POLYFILL_BANNER 的注释。
          banner: URL_POLYFILL_BANNER,
        },
      },
      terserOptions: {
        compress: {
          // 生产包去掉 console.log/warn。
          //
          // ⚠️ VITE_KEEP_CONSOLE=1 时保留（默认关闭，行为不变）：
          //   排查「线上包为什么没反应」时需要看日志，而鸿蒙真机/云真机上
          //   JS console **会进 hilog**（tag JSAPP）⇒ 带日志的包能直接读到
          //   `[push] 预注册完成` / `[push] 取不到 cid` 这类诊断。
          //   只在需要排查时临时打开，别常态化打开（包体会变大、日志会刷屏）。
          // ⚠️ env 的值是**字符串**，"false" 也是真值 ⇒ 必须显式比较。
          drop_console: env.VITE_KEEP_CONSOLE !== "true",
          drop_debugger: true,
        },
      },
    },
  };
});