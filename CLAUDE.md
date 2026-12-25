# idoltrail-app — Android / iOS 独立 App 前端

演唱会 / 音乐活动信息平台的 **App 端**。uni-app + Vue 3 + TypeScript。

## 技术栈

- uni-app（`@dcloudio/*` 3.0.0-alpha-5030620261106001）+ Vue 3.5.45 + TypeScript
- Pinia 状态管理
- uview-plus **未使用**；UI 组件走 `@dcloudio/uni-ui` 的 easycom
- 构建：Vite 5 / HBuilderX CLI

## 关键约定

### 平台

- 目标平台只有 **App（Android / iOS）**，H5 仅为开发调试用。
- 条件编译一律用 `#ifdef APP-PLUS` / `#ifndef APP-PLUS`，**全仓不存在 `#ifdef MP-WEIXIN`**。
- 微信小程序由**独立代码库**维护，不在本工程内编译，详见 CLAUDE.md 顶部说明。
- 不要引入 `uni.getMenuButtonBoundingClientRect()`（小程序专属），导航栏尺寸统一走 `src/utils/system.ts` 的 `getNavBarMetrics()`。

### 条件编译：`APP-PLUS` 在鸿蒙编译时**不成立**（踩过：鸿蒙推送整段失效）

- 官方条件编译宏表里，鸿蒙（HarmonyOS Next）是 `APP-HARMONY`；
  而**传统 uni-app（uni-app js）的条件编译只认 `APP-PLUS` 系**（Android/iOS）。
  ⇒ 编译 `app-harmony` 时 `#ifdef APP-PLUS` 的代码会被**整段剔除**，
  `#ifndef APP-PLUS` 的代码会被**整段保留**。
- 后果示例（2026-11 修掉的 P0）：`usePush.ts` 把推送初始化包在 `#ifdef APP-PLUS` 里
  ⇒ 鸿蒙产物里 `pluginReady()` 恒为 false（判定「未集成 uni-push 2.0」）、
  `onPushMessage` 不注册、`getPushClientId` 不调用 ⇒ **鸿蒙收不到任何推送，也收不到点击**。
- **规则**：
  - 凡是用 `uni.*` 的**跨端能力**（uni-push 的 `getPushClientId` / `onPushMessage` /
    `createPushMessage`、`uni.getSystemInfoSync` 等）→ **不要包在 `APP-PLUS` 里**，
    改用运行时 `typeof` 判断（这样 Android/iOS/鸿蒙都对）。
  - 只有 `plus.*` 原生 API 才需要 `APP-PLUS` 包裹（鸿蒙没有 plus 运行时）。
  - 被 `#ifdef` 包住的**函数整体消失**时，函数体外若有调用点会直接编译失败 ⇒
    保留函数体、把宏收窄到函数内部（如 `ensurePushChannel` 只留 `#ifdef ANDROID`）。
- **验证手法**（比读源码可靠）：编译后 grep 产物 `dist/build/app-harmony/app-service.js`
  里的关键 API 名字符串（`getPushClientId` / `onPushMessage` / `createPushMessage`）。
  ⚠️ **不能用 `console.log` 的文案做判据**：生产构建开了 `drop_console`，
  console 的参数字面量会被 tree-shake 掉（曾因此误判「代码没编进去」）。
- 本工程还有**一个自定义宏** `DEBUG`（与平台无关，表示「这是测试/开发构建」），
  用于「隐调试页只在测试版本存在」—— 见「隐调试页」章节。

### 逻辑层禁止动态 import（鸿蒙没有 `document`、没有全局 `URL`）

- **现象**（2026-11-17 云真机日志）：鸿蒙商用版（HarmonyOS NEXT）上 App **卡死**，
  日志只有一行：
  ```
  com.idoltrail.app.hm/JSAPP: ReferenceError: URL is not defined
  ```
  连带症状：铃铛未读数不刷新、`initPush()` 没跑、`onPushMessage` 没注册、cid 取不到。
- **根因**：`await import(...)` 会让 Vite 生成动态 import 的**预加载助手**：
  ```js
  new URL("app-service.js", document.baseURI).href
  ```
  而**逻辑层跑在 ArkTS 的 JS 引擎里，既没有 `document` 也没有全局 `URL`**
  （社区版 OpenHarmony 模拟器上有，所以只在真机/云真机暴露）
  ⇒ 逻辑层初始化中断 ⇒ 页面卡死 + 推送全链路失效。
- **官方口径**：App 平台要求单文件（`output.format = iife`），**动态 import 会触发代码分割**，
  本来就不该用 ⇒ 一律静态 import。
- **本工程的处理**：
  - `usePush.ts` / `xiaomiSubscribe.ts` 里原本用 `await import("@/stores/user")`
    判登录态 ⇒ 改为读 `utils/storage.ts` 的 `getAccessToken()`
    （顺带彻底断开 `stores/user ↔ usePush` 的循环依赖）。
  - `vite.config.ts` 注入 `URL` polyfill（**兜底**，正常路径已无 `new URL`）。
  - `vite.config.ts` 的 `verifyHarmonyOutputPlugin()` 增加**构建期守卫**：
    逻辑层产物里出现 `new URL(` / `document.` 就 **fail build**，
    防止将来有人引入动态 import 时只能靠真机日志才发现。
- **红线**：本工程**禁止 `await import(...)`**。需要"避免循环依赖"时，
  用「读 storage」或「调整依赖方向」，不要用动态 import。

### 鸿蒙推送：uni-push 2.0 **支持鸿蒙**（别再按「鸿蒙没有推送」处理）

- 编译器侧已声明鸿蒙的 uni-push extapi
  （`node_modules/@dcloudio/uni-app-harmony/dist/uni.compiler.js` 里
  `plugin: "uni-push"` → `getPushClientId` / `onPushMessage` / `offPushMessage` /
  `createPushMessage` / `setAppBadgeNumber`）。
- App 侧必须勾选 **`app-harmony.distribute.modules.uni-push`**（`src/manifest.json`），
  鸿蒙推送的厂商凭据在 **DCloud 后台**配置（不在 manifest 里）。
- 鸿蒙没有 `plus.*`，所以 `plus.push` 兜底不适用；只走 `uni.onPushMessage`。
- 服务端对鸿蒙 cid 无需特殊处理：厂商判定只看 `push_vendor`（鸿蒙机多为华为/荣耀 ⇒ 非小米）。
- ⚠️ **必须补 `ohos.permission.APP_TRACKING_CONSENT` 权限**，否则鸿蒙上 uni-push
  初始化被拒（读 OAID 失败）⇒ **取不到 cid ⇒ 离线推送完全不通**（日志里连个推
  SDK 的初始化日志都没有）。官方依据：uniapp.dcloud.net.cn/tutorial/harmony/runbuild.html
  （权限写在 `harmony-configs/entry/src/main/module.json5` 的 `module.requestPermissions`）。
- ⚠️ **鸿蒙不需要「订阅弹窗」**（那是 MIUI 特有）：华为侧要求的是在 AGC 后台
  **申请消息类型（自分类）+ 场景说明**，并保证「下发内容与场景一致、下发对象是
  订阅用户」；我们本来就只推给订阅者 ⇒ 天然满足。
  ⚠️ 但 AGC 里写的场景必须与实现一致（写了的「日程提醒/加入系统日历」我们还没做
  ⇒ 要么实现，要么改掉文案，否则审核/核查有风险）。
- ⚠️ **`harmony-configs` 是整文件覆盖**（覆盖发生在 HBuilderX 生成工程之后）：
  - 覆盖 `entry/src/main/module.json5` ⇒ DCloud 自动注入的
    `metadata`（GETUI_APPID / client_id / GETUI_VERIFY_APPID）会被冲掉
    ⇒ **必须在我们那份里写回**（后台换凭据时要同步）。
  - `entry/src/main/resources/base/element/string.json` 是**纯 JSON**（不是 json5）
    ⇒ **不能写注释**（写了报 `11203002 Config Error`）；`.json5` 才允许注释。
  - 覆盖文件要**写全模板原有条目**，少一条 ⇒ `$string:xxx` 解析不到 ⇒ 编译失败。

### 鸿蒙：必须装 `@dcloudio/uni-app-harmony`（缺了就是白屏）

**这是鸿蒙白屏的第一根因，优先级高于本节其它所有条目。**

uni 的平台编译插件是按包的 `uni-app.apply` 字段匹配的
（`@dcloudio/vite-plugin-uni/dist/utils/plugin.js` 的 `resolvePlugins`）：

| 包 | `uni-app.apply` | 命中 `app-harmony`？ |
|---|---|---|
| `@dcloudio/uni-h5` | `["h5"]` | ❌ |
| `@dcloudio/uni-app-plus` | `["app"]` | ❌ |
| `@dcloudio/uni-app-harmony` | `["app-harmony"]` | ✅ **必须装** |

缺了 `@dcloudio/uni-app-harmony` 时，**没有任何平台插件命中** → uni 退回 H5 编译链，
产物是 H5 架构（`index.html` + `assets/index-*.js`），
而鸿蒙 runtime（`@dcloudio/uni-app-runtime`）要的是 **App 架构**
（`app-service.js` / `app-config-service.js` / `uni-app-view.umd.js` / `__uniappview.html`，
入口是 `manifest.json` 的 `launch_path`）。

**表现极具迷惑性**：ArkWeb 正常加载 `www/index.html`（`OnLoadEnd httpStatusCode:200`），
`window.uni` / `globalThis.harmonyChannel` 都在，**但没有任何 JS 报错**，
只是 `document.getElementById('app').innerHTML` 始终为空 → 纯白屏。

- 装上就对了：`npm i --save-exact @dcloudio/uni-app-harmony@<与其余 @dcloudio/* 完全一致的版本>`
  （版本必须与其余 `@dcloudio/*` 一致，当前是 `3.0.0-alpha-5030620261106001`）。
- 装上之后，`vue` runtime 由官方包自己处理（它依赖 `@dcloudio/uni-app-vue`），
  **不需要**再自己 alias vue、不需要 `transform` 补丁
  —— 之前为绕开 `isInSSRComponentSetup` 缺失写的自造补丁已全部删除。
- `vite.config.ts` 的 `verifyHarmonyOutputPlugin()` 是**编译期守卫**：
  产物里缺 `app-service.js` 等 4 个文件就直接 fail build，
  把「白屏」这种最难查的问题挡在编译阶段。
- **白屏排查顺序**（鸿蒙）：① 看 `hilog` 里 ArkWeb 是否 `OnLoadEnd 200`
  → ② 页面里塞 `<script>` 打印 `document.getElementById('app').innerHTML.length`、
  `typeof uni`、`typeof globalThis.harmonyChannel` → ③ 产物里有没有 `app-service.js`。
  ArkWeb 的 console 默认**不进 hilog**，所以只能靠页面内自绘来看错误。

### 鸿蒙平台的 vue runtime（导出鸿蒙本地打包资源）

导出鸿蒙（`app-harmony`）时，**vue 必须换用 DCloud 定制 runtime**，否则构建直接失败：

```
"isInSSRComponentSetup" is not exported by "node_modules/vue/dist/vue.runtime.esm-bundler.js"
```

- **根因**：只有鸿蒙会把 `@dcloudio/uni-app` 打进 bundle，而它的入口首行具名导入了
  `isInSSRComponentSetup` 与 `injectHook` —— 这两个 API **官方 vue 全系都没导出过**
  （3.4.0 / 3.4.21 / 3.5.0 / 3.5.45 实测均无；vue 3.5 起降级为内部 `let` + 只写不读的
  `__VUE_SSR_SETTERS__`）。**降级 vue 解决不了**，`@dcloudio/uni-app` 的三个版本
  （5.26 / 5.32 / 5.36）也都一样 import。
- **现状（2026-11-16）**：装上 `@dcloudio/uni-app-harmony` 后，官方编译包自己处理了
  这个问题，**不需要**再在 `vite.config.ts` 里 alias vue、不需要 `transform` 补丁
  （自造补丁已删除，回归官方路径）。下面这条记录保留作背景：
- **历史解法（已废弃，不要照抄）**：`vite.config.ts` 的 `resolveHarmonyVueAlias()` 在
  `UNI_PLATFORM=app-harmony` 时把 `vue` alias 到
  `@dcloudio/uni-app-vue/dist/vue.runtime.esm.{dev,prod}.js`
  —— DCloud 基于 vue 3.4.21 定制的 App 运行时，两个 API 都导出，还自带
  `createMountPage` / `unmountPage` / `createVueApp` 等页面挂载 API。
- **只对鸿蒙生效**：Android / iOS 的 App 平台不走 `@dcloudio/uni-app` 入口，
  继续用 npm 的 `vue@3.5.45`（已验证构建正常），不要一起换。
- **版本基线**：DCloud runtime 内部 import 了 `@vue/shared` / `@vue/reactivity`
  （与 npm vue 共用同一份 reactivity，不会出现两个 vue 实例）。
  本项目只用到 9 个 vue API（ref / reactive / computed / watch / nextTick / onMounted /
  onUnmounted / shallowRef / toRef），pinia 只用到 effectScope / hasInjectionContext /
  onScopeDispose —— 全是 3.0 时代的老 API，**不依赖任何 vue 3.5 专有 API**，换 3.4.21 基线安全。
- `@dcloudio/uni-app-vue` 已在 `package.json` 的 `dependencies` 里显式声明
  （原本只是 `@dcloudio/uni-app-plus` 的传递依赖，扁平化位置无保证）。

- 鸿蒙产物在 `dist/build/app-harmony/`（完整鸿蒙工程：`hvigorfile.ts` / `oh-package.json5` /
  `entry` / `libs`），`src/manifest.json` 已有 `app-harmony.distribute.bundleName`。
- **导出后必须跑 `npm run fix:harmony`**：DCloud 的鸿蒙工程模板
  （`plugins/launcher-harmony/base/project{,-x}.zip`）里 `products` 写死了两个条目
  （`default` / `release`），但 HBuilderX 只往 `signingConfigs` 填**调试签名**
  （名字固定 `default`）→ `products[].signingConfig` 引用了不存在的 `release`，
  DevEco 打开工程报「无效取值，请修改为 signingConfigs 下设置的名称」。
  `scripts/fix-harmony-build-profile.mjs` 把这类引用对齐到第一个可用签名（幂等）。
- **鸿蒙 `modelVersion` 必须两处都有且相等**（DevEco 26 / hvigor 的硬校验）：
  `hvigor/hvigor-config.json5` **和** 工程根 `oh-package.json5` 都得有 `modelVersion`，
  值必须相同（模板里都是 `5.0.0`）。少一处就直接构建失败：

  ```
  hvigor ERROR: 00303024 Configuration Error
  The project structure and configuration need to be upgraded before use.
  Verify that the modelVersion field in the hvigor-config.json5 or oh-package.json5 file is not empty.
  ```

  判定逻辑在 DevEco 自带的
  `tools/hvigor/hvigor-ohos-plugin/src/utils/validate/validate-util.js` 的
  `modelVersionCheck`：`hvigorConfig.modelVersion` 与 `ohPackage.modelVersion`
  **任一为空就报 `PROJECT_STRUCTURE_AND_CONFIGURATION`**（不是版本不兼容，是字段缺失）。
  ⚠️ 本仓库用 `harmony-configs/oh-package.json5` 覆盖了工程根 `oh-package.json5`
  （把 runtime 依赖换成 ohpm 中央仓版本 `5.36.2026111201`），
  HBuilderX 是**整文件覆盖**（`copyDirectoryEx`），模板自带的 `modelVersion` 会被覆盖掉
  → 覆盖文件里**必须自己写回** `"modelVersion": "5.0.0"`。
  `scripts/fix-harmony-build-profile.mjs` 已同时兜底补齐这两处（幂等）。
  ⚠️ 同理，模板的 `dependencies` 也会被整文件覆盖掉，
  **`hmr-for-uni-app` 必须一起写回**：
  缺了它 ArkTS 的 `import '@uni_modules/hmr-for-uni-app'` 得到 `undefined`，
  `EntryAbility.onWindowStageCreate` 里的 `hmr.init()` 直接抛
  `TypeError: Cannot read property init of undefined` → 应用启动即闪退。
- **鸿蒙的 base 已不再是问题**（2026-11 核对产物后修正旧结论）：
  早期这里写「鸿蒙 base 必须改成 `./`」，是因为当时 uni 在 app-harmony 平台编译出的是
  一份 **H5 产物**（`index.html` + `assets/`），ArkWeb 以 `resource://` 打开
  `www/index.html` 时，`/assets/...` 会解析到容器根目录 → 404 → 白屏。
  但装上 `@dcloudio/uni-app-harmony` 之后，鸿蒙产物已经是 **App 架构**
  （`www/` 下是 `app-service.js` / `app-config-service.js` / `uni-app-view.umd.js` /
  `__uniappview.html`，**没有 index.html、没有 assets/ 目录**，且
  `__uniappview.html` 里引用的是写死的相对路径）⇒ base 对鸿蒙产物不再有任何影响。
  `vite.config.ts` 的 `resolveHarmonyBasePlugin()` 现在是**空 noop 插件**
  （保留它只为少一次 diff 噪音，代码注释里已写明原因）。
  ⚠️ 鸿蒙白屏的正确排查顺序见上面「鸿蒙：必须装 `@dcloudio/uni-app-harmony`」一节，
  **不要**再去改这个 base。
- **不要自造补丁**：曾经试过用 vite `transform` 钩子改写 `@dcloudio/uni-app` 的 import，
  属自研适配，等官方修包后必然要撤；用 DCloud 官方 runtime 没有这层维护负担。

### 隐私弹窗：首启的「同意」发生在原生层，不是自绘弹窗

uni-app 的 **JS 启动比原生晚**，三方 SDK（uni-push / 厂商通道 / WebView 内核）在**原生插件加载时**
就读取 OAID、Android ID、安装列表。若只在 JS 里自绘弹窗，采集必然早于弹窗 →
国内商店判「未经用户同意即收集个人信息」（已真实被打回过，见 `docs/app-store-review.md`）。

**正确链路（不要改回去）**：

| 层 | 做法 |
|----|------|
| 原生 | `src/androidPrivacy.json` 的 `prompt: "template"`：原生模板弹窗在 splash 阶段挡住应用，**用户点同意后才加载原生插件**。`disagreeMode.support=false` + `loadNativePlugins=false` + `backToExit="true"` |
| JS | 启动读 `plus.runtime.isAgreePrivacy()`（`utils/privacy.ts` `isNativePrivacyAgreed()`）：**原生已同意 → 同步本地状态，不再弹自绘弹窗**（自绘弹窗晚于 SDK 初始化，会让检测引擎误判） |
| JS | 降级路径（原生弹窗未生效）：自绘弹窗同意 → `plus.runtime.agreePrivacy()`，拒绝 → `disagreePrivacy()`（`syncNativePrivacyAgree/Disagree()`） |
| 资源 | 原生弹窗的协议链接指向包内 `static/privacy.html` / `static/user-agreement.html`，由 `npm run export:agreements` 与 `constants/agreements.ts` **同源生成** |

> DCloud 官方口径：<https://uniapp.dcloud.net.cn/tutorial/app-privacy-android.html>
> 「目前设置 custom 模式策略，并不能完全避免在弹出隐私提示框之前读取设备信息……
> 碰到此问题的开发者请先使用 template 模式解决」。

### 活动运营态：下沉到场次，客户端只认服务端下发的 `effective_status`（2026-11-30）

**服务端模型**（改完这四仓要同批上线，口径不能撕裂）：

| 层 | 字段 | 含义 |
|----|------|------|
| 活动 | `events.status` | **只剩可见性**：`DRAFT` / `PUBLISHED` |
| 活动 | `effective_status`（接口下发） | **派生**的活动态：按场次聚合 |
| 场次 | `event_sessions.status` | 运营态：`TBD/SCHEDULED/ON_SALE/SOLD_OUT/ENDED/CANCELLED` |

- 活动聚合优先级：`DRAFT > 全取消CANCELLED > 全结束ENDED > ON_SALE > SOLD_OUT > SCHEDULED > TBD`。
- `ENDED` **只**由服务端定时任务按举办地当地时区自动置（单向，不会自动改回售票中）；
  人工可改的只有 `TBD/SCHEDULED/ON_SALE/SOLD_OUT/CANCELLED`。
- **没有「延期」**：延期 = 改场次日期。
- C 端列表/搜索的筛选值是**桶名**（`live/on_sale/sold_out/ended/cancelled/all`），不是状态码；
  服务端把老的 `PUBLISHED/ENDED/CANCELLED` 兼容映射到桶，`POSTPONED` 直接 400。

**客户端红线**：

- ❌ 不要用 `events.status` / `end_date` 自己推导「售票中 / 已结束」——那是两端口径漂移的来源。
  一律读服务端下发的 `effective_status`（`constants/eventMeta.ts` 的 `effectiveEventStatus()`）。
  该函数在字段缺失时（服务端未升级 / 旧缓存）**回落**到旧口径自派生，只是兜底，不是主路径。
- ❌ 不要在客户端把 `effective_status` 当成「可见性」用：活动是否可见由服务端决定
  （`DRAFT` 对外不可见，接口 404）。
- 徽章文案/配色：`EVENT_EFFECTIVE_STATUS_OPTIONS`（活动）+ `SESSION_STATUS_LABEL`（场次），
  都在 `src/constants/eventMeta.ts`；**不要**在页面里另写一份映射表。
- 场次行要显示状态标签（`sessionStatusTag()`）：售票中不标（常态），售罄/结束/取消/定档才标。
- `idoltrail-app` 与 `idoltrail-wechat` 的 `src/constants/eventMeta.ts` **必须完全一致**
  （两端无共享代码）：改完用 hash/diff 校验（历史上小程序漏过场次 `CANCELLED` 分支）。

**三库现状与优化路线**：[`docs/event-lifecycle-architecture.md`](docs/event-lifecycle-architecture.md)
—— 记录了活动生命周期在 server / app / admin-web 三仓的完整实现现状、
**「改一处必须同步几处」对照表**（状态语义散落 4~7 处）、问题清单与 P0/P1/P2 优化路线，
以及「面向对象理念是否适用」的判断。
§10 是**第三方审计报告的逐条核验结果**（含 12 条误判清单）。
**改动状态语义前先读该文档的 §5.1 对照表与 §9 红线。**

### 权限：必须由用户主动触发才申请

- **定位**：首页与首屏**只走 IP 粗定位**（不申请任何系统权限）；
  精确位置权限**只有**用户点「城市选择器 → 重新定位」时申请（`location.ts` 的 `precise: true`）。
  首启 / 进首页就弹位置授权框会被判「强制、频繁、过度索取权限」。
- 通知、相册、相机同理由用户主动操作触发。
- `manifest.json` 不申请 `READ_PHONE_STATE`。

### 城市定位与筛选：城市码由后端说了算

**别再用 `constants/cities.ts` 的静态映射表反查城市码。** 它和库内真实写法对不上，
拿它筛活动会一条都筛不出来（实测：`Xian`→0 而 `Xi'an`→38、`HongKong`→0 而
`Xianggang`→18、`Macau`→0 而 `Aomen`→15、`Hohhot`→0 而 `Huhehaote`→8、
`Urumqi`→0 而 `Wulumuqi`→5、`NewYork`→0 而 `New York`→591、
`LosAngeles`→0 而 `Los Angeles`→337、`KualaLumpur`→0 而 `Kuala Lumpur`）。

链路：

```
设备 → https://ip.idolact.cn/api（直连，自建）→ { country, city, region }（英文原值）
     → 后端 GET /city/normalize → { name(中文), code, codes[] }
     → /events?city=codes.join(',')
```

| 层 | 位置 | 职责 |
|----|------|------|
| IP 服务直连 | `src/api/ipGeo.ts` | 设备**直连** `ip.idolact.cn`。该服务只返回调用方自己的位置（传 `?ip=` 与各种 `X-Forwarded-For` / `CF-Connecting-IP` 实测全部无效），所以**不能由后端代理**（代理只能拿到服务器自己的位置）。必须走 HTTPS（Android 9+ 禁明文） |
| 归一化 | `src/api/geo.ts` 的 `normalizeCity` | 问后端要「这个城市在库里有哪几种写法」。后端口径 = `regions` ∪ `region_names`（Meilisearch 别名搜索）→ 别名闭包 → `event_sessions.city` 里的真实写法集合 |
| 筛选参数 | `src/utils/cityFilter.ts` | `resolveCityCodes()` 取写法集合、`cityQueryValue()` 拼逗号分隔串。后端 `/events?city=` 支持逗号多值（单值退化为 `col = ?` 以保住函数索引 `idx_sessions_city_lower`） |
| 定位主链路 | `src/utils/location.ts` | 返回**结构化**结果 `LocatedCity{ name, code, codes[], country, regionId }`；缓存 key `fans:locate:city:v3`（v2 是字符串结构、v1 曾缓存过「景山」这类街道名） |

红线：

- **同一个城市在库里有多种写法**（香港 = `Hong Kong` + `Xianggang`、西安 = `Xi'an` + `xian`），
  筛选时必须带上**全部**写法，漏一个就漏一批场次。`codes` 就是这个集合。
- `constants/cities.ts` 现在只用于**展示**（中文名 ↔ 英文名的本地映射）与热门城市名单，
  **不再用于请求参数**。改它不会影响筛选结果，改后端数据才会。
- `CityPicker` 的 `select` 事件带 `{ name, id, code }`：`name` 中文（展示）、
  `id` 是 region.id（订阅用）、`code` 是英文写法（筛活动用）。
- 城市未命中站内（`matched: false`）时按定位失败处理（首页回落全国视图），
  **不要**静默塞一个筛不出活动的假城市进缓存。

### 地区多语言：地区词典（服务端下发 + App 本地建表）

**展示名的唯一数据源是服务端下发的「地区词典」，不是包内静态表。**

> ⚠️ **词典是数据库的直接投影，服务端不做任何名称加工。**
> 译名一律取 `region_names` 的 display 行，**不许**在服务端做「州名 vs 市名谁优先」
> 「大小写归一」「拼写纠错」之类的合并/改写 —— 那样词典就会和后台看到的数据对不上。
> 同一个规范化 key 撞车时（州名与市名完全相同，如 New York / Akita，实测 76 组），
> 以库里先出现的那个地区为准，**这就是数据库的实际显示**。
> 要改显示，改库里的 `regions` / `region_names`，不要改代码。

```
服务端 regions + region_names ──► GET /dictionaries/region ──► App 落 storage
                                     （names / countries，4 语）      │
                                                                    ▼
                                          App 内存建表（只留当前语言那一档）
                                                                    │
                              formatCity(city) / formatCountry(iso) ─┘
```

| 层 | 位置 | 职责 |
|----|------|------|
| 服务端词典 | `internal/service/region_dict.go` | 从 `regions` + `region_names` 产出 `{version, names{}, countries{}}`；主名 + **全部别名**都写进 `names`（库内写法 `Xianggang` 只有靠别名才查得到）；`version` = 内容哈希，支持 `If-None-Match` 条件请求 |
| key 归一化 | 服务端 `internal/regionkey/key.go` ⇄ App `src/utils/regionDict.ts` | **两侧必须逐字一致**（小写 / 弯引号 / NFD 去组合音标 / NFC / 空白折叠）。不一致 ⇒ 查表**静默失配**（不报错、不白屏，界面退回原始写法） |
| App 词典模块 | `src/utils/regionDict.ts` | 下载 → 落 storage（`fans:region:dict:v1`）→ 内存只解析**当前语言**那一档；切语言时从 storage 重新解析（**不重新下载**） |
| App 查询出口 | `src/constants/cities.ts` 的 `formatCity()`、`src/constants/countries.ts` 的 `formatCountry()` | 词典优先 → 回落包内静态表（中文） |
| 守卫 | `npm run check:region-dict` / `check:region-dict-coverage` | 跨端 key 契约 + 词典覆盖率（已接进全部 `build:*` 脚本） |

**红线**：

- **App 与服务端不可能同时升级**（项目已上线有用户）。因此：
  - 新版 App + 老版本服务端 ⇒ 词典接口返回 400 ⇒ App **静默降级**到包内静态表
    （界面行为与升级前完全一致：中文界面正常，英文界面仍是中文）。
  - 老版本 App + 新版服务端 ⇒ 老 App 不调用词典接口 ⇒ 完全不受影响。
  - ⇒ **服务端先上线、App 后上线，或反过来，都不会坏。**
- 词典请求必须带 `silent: true`（老服务端返回 400 时不该弹 toast）。
- `formatCity()` 里读 `dictRevision.value` 是**刻意的响应式依赖**：
  词典加载完成 / 用户切语言时界面上的地名会自动重渲染。不读它的话，
  模板里的 `formatCity(...)` 只会被求值一次，首屏用什么就永远是什么。
- `formatCountry()` 里 **HK/MO/TW 折叠成「中国」是产品口径不是翻译问题** ⇒
  折叠时仍走中文静态表，不查词典；需要区分港澳台的地方（首页「全国」tab）用 `countryTabLabel()`。
- 内存占用实测（V8 堆增量）：不常驻 0 KB / 单语约 260 KB / 四语约 280 KB。
  差值只有 20 KB，不值得为省它引入惰性补全的复杂度 ⇒ **只常驻当前语言那一档**。

**已知缺口**（实测 2026-12-11，线上 917 个 distinct 写法命中 906 = 98.8%）：
11 个写法查不到 —— 9 个是美国缩写写法（`Ft Lauderdale` / `St. Augustine` / `N Las Vegas` …），
2 个是**场馆名误填成城市**（`Auburn University` / `Belmont Park`）。
修复脚本见服务端 `scripts/fix-region-city-writings-20261211.sql`。

### 登录

App 端无免密登录能力，登录链路固定为：

```
LoginModal → authApi.sendSms → authApi.phoneLogin → userStore.loginWithPhone
```

- 后端接口：`POST /auth/sms/send`、`POST /auth/phone-login`、`POST /auth/refresh`
- 未注册手机号自动注册
- 这两个接口在 `src/api/auth.ts` 里必须传 `silent: true`（原因见下）
- 「账号管理」页的手机号是登录凭证本身，只能更换，不能解绑

### 一键登录（uni univerify）

登录页**不放一键登录按钮**，交互链路：

```
LoginModal 打开 → preLoginOneKey() 后台探测（成功才可能在勾选协议后弹授权页）
用户勾选《用户协议》《隐私政策》 → requestOneKeyAuth() 自动弹出运营商授权页
→ authApi.oneKeyLogin → userStore.loginWithOneKey
```

- **协议勾选是一键登录的硬门槛**，由 `toggleAgree()` 触发拉起；探测与勾选互为兜底触发点
  （探测先回 → 勾选时弹；勾选先回 → 探测成功时补弹），`oneKeyAutoTriggered` 保证只弹一次
- 手机号由服务端经 uniCloud 云函数换取，**客户端拿不到也不传手机号**；
  换出的是 `user_auths.identity_type='phone'` 的**同一个账号**，与短信登录互通
- **能力不可用时整段静默降级**。无 SIM 卡、未开移动数据、机型不支持、服务未开通时
  一键登录不参与，登录页只剩协议 + 手机号 + 验证码，探测失败不是错误，不给用户任何提示
- 状态文案全部走 `oneKeyHint` 内联提示（探测中 / 待勾选 / 取消后怎么回来），
  不用 `uni.showToast`（会被 popup mask 遮住）
- 用户关闭授权页 → 不报错，置 `oneKeyCancelled` 停止自动重试；**取消勾选再勾上**可重来一次
- 后端 `40027` → 永久隐藏一键登录；`40028` → 提示「改用短信验证码登录」
- 一键登录**必须走移动数据**，Wi-Fi 下取不到本机号码，UI 文案不要误导
- `src/manifest.json` 的 `app-plus.modules` 必须含 `"OAuth": {}`，
  且要用**包含该模块的自定义基座或云打包**安装才有该能力
- H5 / 小程序端 `isOneKeyLoginSupported()` 恒 false，`#ifdef APP-PLUS` 与
  `#ifndef APP-PLUS` 两个分支都要写全（vue-tsc 直接检查源文件，两条分支都过一遍）
- 改一键登录交互时，`src/constants/agreements.ts` 的隐私政策正文要同步，
  文案里不能再出现已删除的「点击『本机号码一键登录』」表述（合规红线：政策须与实际行为一致）

### 隐私政策 / 用户协议（服务端统一下发）

协议正文的**权威来源是服务端**，App 内置的那份只是离线兜底：

| 层 | 位置 | 作用 |
|----|------|------|
| 包内兜底 | `src/constants/agreements.ts` | 断网 / 后端未部署时用；同时是导出来源 |
| 服务端 | `GET /api/v1/public/agreements` | 运行时权威来源，返回正文 + 版本号 |
| 本地缓存 | `fans:agreements:cache` | 缓存服务端正文，下次启动离线可用 |

- **版本号强制锁定 `v1.0.0`，不递增**。三处硬约束：
  1. 服务端 `content.json` 是「当前生效版本」的唯一真源，登录时用它查 `user_agreements`
     签署记录，App 上报版本必须与服务端**完全一致**，否则查不到那条记录 →
     表现为「每次登录都判定未签协议并要求重新勾选」（这条链路历史上踩过一次）；
  2. `user_agreements` 唯一键是 `(user_id, agreement_type, version)`，版本漂移 = 历史记录全部失配；
  3. 递增版本会让存量用户的隐私同意失效（`hasPrivacyConsent` 比对「当前生效版本」），
     下次启动集体重新弹窗。

  **正文可以修订，版本号不动。** 要改版本 = 显式声明「协议版本变更」，必须同时改
  `src/constants/agreements.ts` 的 `PRIVACY_VERSION` / `AGREEMENT_VERSION`、
  `src/androidPrivacy.json` 的 `version`、后端 `../idoltrail-server/internal/agreements/content_test.go`
  的 `lockedVersion`，并重跑导出。
- **版本号是唯一的刷新判据**：`src/utils/agreementContent.ts` 的 `compareVersion()`，
  只有服务端版本**严格高于**当前生效版本才替换正文；相同或更低一律忽略（防回滚）。
- 启动时 `src/App.vue` 的 `onLaunch` 调 `syncAgreementsFromServer()`：
  **不 await、不阻塞启动**，失败静默降级到包内版本（`silent: true`，不弹 toast）。
- 生效版本 = 服务端版本 > 包内版本时用服务端，否则用包内。
  对外统一走 `getEffectiveAgreement()` / `getEffectiveVersion()`，**不要直接读常量**。
- 同意状态比较的是**生效版本**（`src/utils/privacy.ts`），不是包内常量：
  服务端发了新隐私政策 → 旧版本同意失效 → `invalidatePrivacyConsent()` → 重新弹
  `PrivacyPopup`（reason = `policy_updated`）。用户同意后存的是当前生效版本。
- 协议详情页、隐私弹窗、登录弹窗上报给后端的版本号都取生效版本，
  后端据此判断 `missing_agreements`（用户协议补签走这条既有链路）。
- **改了 `src/constants/agreements.ts` 必须跑 `npm run export:agreements`**，
  把正文同步到 `../idoltrail-server/internal/agreements/content.json`；
  后端 `go:embed` 编译进镜像，**不导出 + 不重新部署后端，线上正文不会变**。
- **`npm run check:agreements` 是版本锁 + 三处同源的守卫**（CI 已接入）：
  版本号必须是 `v1.0.0`；包内 `src/static/*.html`（原生弹窗落地页）必须与正文同源；
  有后端仓时还会逐字比对服务端 `content.json`。
  渲染逻辑在 `scripts/lib/agreements.mjs`，导出与校验共用同一份，避免两边漂移。
- 政策正文的红线：不写内部字段名、双令牌机制、密钥管理、源码路径、
  不存在的 UI 入口；但法定 SDK 名称、包名、权限、用途、隐私链接、采集字段、存储期限必须保留。
  改 SDK 清单时按 DCloud 官方口径写全包名
  （`io.dcloud` 基础模块、`com.igexin`、`com.zx`、`com.bun.miitmdid`、
  `com.zui.opendeviceidlibrary`、`com.netease.nis`、`com.samsung.android`、`com.huawei.hms`）。

#### 协议正文的四处快照与发布顺序

**「服务端统一下发」实际只下发了版本号；正文是四份各自构建期的快照。**
`getEffectiveAgreement()` 只在服务端版本**严格高于**包内版本时才采用服务端正文，
而两端都锁在 `v1.0.0` → 比较结果恒为 0 → **服务端正文永远不生效**。
所以正文一致性靠**发布**保证，不靠运行时拉取。

| 快照 | 载体 | 什么时候生成 | 改正文后如何生效 |
|------|------|------------|----------------|
| App 包内 | `src/constants/agreements.ts` + `src/static/*.html` | `npm run build:app` | 重新打包 App（已上架则需重新提审） |
| 服务端 | `../idoltrail-server/internal/agreements/content.json`（`go:embed`） | `npm run export:agreements` + 重新构建镜像 | 部署后端：服务端仓打 `v*.*.*` 标签 → `deploy-prod.yml` → 只重建 `api2` 容器 |
| 生产官网 | `www.idoltrail.com/privacy` | 官网 `npm run build`（从 App 仓真源导出） | 部署官网：`idoltrail-web/scripts/install-prod-site.sh` |
| 运营后台 | `admin.idoltrail.com/privacy` | 运行时读 v2 API | 跟随 v2 API 发布 |

**改协议正文的发布顺序**（漏一步就是「网页版与 App 不一致」，商店会以此打回）：

1. 改 `src/constants/agreements.ts`（**版本号不动**，只改正文）
2. `npm run export:agreements` → 同步服务端 `content.json` + 包内静态 HTML
3. `npm run check:agreements` → 版本锁 + 三处同源守卫
4. **先提交 App 仓**：官网 CI 会 checkout App 仓 main 取正文，
   **App 仓不先提交，官网 CI 会构建出旧正文**（`source_hash` 断言仍会通过，因为它比的是自洽性）
5. 提交服务端仓 → 在含新 `content.json` 的提交上打 `v*.*.*` 标签 → 触发服务端仓的
   `deploy-prod.yml` → 只重建 `api2`（部署只由标签触发，没有手动触发入口）
6. 构建并部署生产官网 → 冒烟里「协议页与发布包逐字一致」通过才算完成
7. 复验四处正文一致（发布日期 / 字节数 / 关键条款）

> **官网发布用 `rsync` 保目录 inode，不要换目录**（2026-12-21 起）：
> 站点目录 `/home/dev/idoltrail-web` 是被 nginx 容器 **bind mount** 的
> （→ `/var/www/idoltrail-web`，ro）。**目录 inode 变了容器就还挂着旧目录** ——
> 2026-10-28 踩过：脚本全绿、冒烟也过，线上返回的还是上一版正文
> （发布包 36055 字节 vs 线上 29407 字节）。
> 现在 `idoltrail-web/scripts/install-prod-site.sh` 改为
> `rsync -a --delete` **同步目录内容**（目录 inode 不变）⇒ 容器 bind mount 继续有效
> ⇒ **不需要重建容器、不需要改 vhost、不需要动 compose、不碰任何后端/数据库容器**。
> 回滚：`cp -a /home/dev/.idoltrail-web.bak.<时间戳>/. /home/dev/idoltrail-web/`。
>
> ⛔ **旧版安装脚本的行为已在 2026-12-21 移除**，不要再照抄：
> 它会重写 vhost 的 `/api/` 指向 `idoltrail-backend-api2`（该容器已停机，
> 现网 vhost 早已切回 `idoltrail-backend-api1`）、修改 `fans-backend/docker-compose.yml`、
> 并 `docker compose up -d --force-recreate nginx`（现网 `nginx-idoltrail` 是手工
> `docker run` 起的、无 compose 标签 ⇒ compose 会把它删掉重建）。

**商店审核的隐私政策 URL 只能是 `https://www.idoltrail.com/privacy`**：

- `https://idoltrail.com/privacy` 是**生产正式栈**的后台页，其 API 指向
  `apitest.idoltrail.com`（正式栈，**禁改红线**），而正式栈没有 `/public/agreements` 路由
  → 页面正文空白。不要提交这个 URL。
- `https://api.idoltrail.com/api/v1/public/agreements` 返回 JSON，只适合机器抓取。


### 请求层

页面**不得**直接调用 `uni.request`，一律走 `src/utils/request.ts`。

`request.ts` 的 `RequestOptions` 有 `silent?: boolean`：

- `silent: true` → 业务失败时**不弹全局 toast**，只 `reject`
- 用于「弹窗打开期间」的场景，此时自定义弹窗的 mask（`z-index: 9999`）会完全遮住 H5 的 `uni-toast`（`z-index: 999`），表现为「日志有错、界面没反应」
- **非静默时依然弹 toast**，全局兜底不丢

业务失败 reject 的 `Error` 上带 `code`（后端 errno，见 `bizError()`）。
需要按错误类型分流的调用方读 `e.code`，**不要再匹配文案**（后端改文案就失效）。

### 统一升级：uni-upgrade-center-app（全量升级 / 整包 APK）

**插件已装**：`src/uni_modules/uni-upgrade-center-app`（0.11.3），
依赖 `uts-openSchema` / `uts-progressNotification` 两个 UTS 原生插件
（编译需要 `@dcloudio/uni-uts-v1`，已进 devDependencies，版本与 `@dcloudio/*` 对齐）。

**当前阶段只做全量升级**（`type = 'native_app'`，整包 APK），**不做 wgt 热更新**：
本项目的改动普遍涉及 manifest / 原生模块 / 分包结构，热更新后行为不可预期。

**版本数据源仍在自研后端，不用插件的 uniCloud 云函数**：

| 层 | 位置 | 职责 |
|----|------|------|
| 版本真源 | 后端 `app_versions` 表（MySQL）+ `GET /public/app-versions/latest` | 运营在 admin 后台「App 版本与下载」录入；官网下载区 / 二维码 / App 内提示**同源** |
| 升级入口 | `src/utils/appUpdate.ts` | 取版本 → 比对 → 组装插件的 `UniUpgradeCenterResult` → `updateManager.showUpdate()` |
| 升级 UI | 插件 `pages/upgrade-popup.vue` | 更新说明、强制/非强制、下载进度、原生安装器唤起 |
| 手动入口 | `src/pages/profile/about.vue` 的「检查更新」 | 之前是 `openExternalUrl(download_url)` 跳浏览器下载（要用户自己找文件再点安装，还要处理"允许安装未知来源"）→ 已换成插件升级页 |
| 启动自动检查 | `App.vue` 的 `afterPrivacyConsent()` → `scheduleStartupUpdateCheck()` | 延迟 3s、静默失败、同一版本不重复打扰（`fans:upgrade:prompted:v1`） |

**发版录入已简化**（2026-11-29，服务端 v0.3.25 + admin-web）：

后台「App 版本与下载」录入一条版本，从「填 13 个字段」变成「贴链接 → 点一下 → 写说明」：

| 环节 | 现在怎么做 |
|------|-----------|
| 文件大小 | 点「读取安装包信息」，服务端**只发一个 HEAD** 问源站要 `Content-Length`（`POST /admin/app-versions/probe`）。源站不支持 HEAD 时退回 `Range: bytes=0-0` 取 1 个字节、从 `Content-Range` 解析总长 |
| 版本号 | 从下载地址的文件名反推（CI 的对象名是 `app-releases/idoltrail-app-<版本号>.apk`）；推不出来就人工填 |
| 升级策略四件套 | 新建版本时自动继承当前版本那套（`GET /admin/app-versions/template`），后台折叠面板里可改 |
| CI 发布 | `scripts/ci/sync-app-version.mjs` 幂等（先查后写，同 tag 重跑不再 40951）+ 自动套用策略模板 + notes 取提交标题 |

⚠️ **不再计算安装包 SHA256**（2026-11-29 决定）：

- 摘要只有「安装提醒」那条路径（插件的 `notifyApkDownloaded`）会用来校验完整性，
  而那条路径默认是关的；弹窗页直接下载那条路径插件**根本不校验**
  （传统 uni-app 上的已知限制，见插件 `update-manager.ts`）。
- ⇒ 为一个当前没启用的校验，把几十 MB 拉过境（实测香港→国内 OSS 拉 24MB 要
  十几到一分钟）不值当；而且同步等待会被服务端 30s 写超时与 nginx 60s 读超时
  掐断（客户端只看到 `Empty reply from server`）。
- 客户端侧安全：`toPackageInfo` 只在摘要合法时才开 `verify_sha256`，
  摘要为空 ⇒ 不开 ⇒ 插件跳过校验（不报错、不卡死）。
- `app_versions.sha256` **列保留**（历史数据 + 客户端仍读该字段），但不再自动填充；
  后台表单里改为**只读展示**历史值，提交时不带这个字段（PUT 语义是「缺省 = 不改」）。
- **发布流程里 APK 文件还被用在哪**（都是「校验」或「文件属性」，不是内容计算）：
  | 位置 | 干什么 | 性质 |
  |------|--------|------|
  | `release.yml` 的 `aapt dump badging` | 包名 / versionName / versionCode 与已知值比对 | 校验 |
  | `release.yml` 的 `apksigner verify --print-certs` | 签名证书指纹与 `EXPECTED_APK_CERT_SHA256` 比对 | 校验 |
  | `release.yml` 的 `stat -c %s` | 文件字节数 | 文件属性 |
  | `release.yml` 的 `oss cp` | 上传安装包 | 传输（必须有文件本体） |

**为什么不用插件自带的 `checkUpdate()`**：它硬编码调 uniCloud 云函数 `uni-upgrade-center`，
版本记录放在 uniCloud 集合 `opendb-app-versions`。若再引入一套，
运营就要在**两个地方**录版本、官网下载区还得单独维护 —— 那不是「统一」，是又多一个源。
插件的 `showUpdate(packageInfo)` 明确支持**显式传入包信息**，所以不需要云函数、
不需要 uniCloud 数据库、不需要第二个服务空间。

**官方 Admin 管理端为什么不搬进来**（2026-11 评估结论）：
官方的 `uni-upgrade-center` 管理页面是 **uni-app(Vue3) 工程**（`uni-forms` /
`uni-file-picker` / `uniCloud.database()` / `onLoad` / `getOpenerEventChannel`），
而 `idoltrail-admin-web` 是**纯 Web SPA**（Vue3 + Element Plus + axios）——
底座不兼容，无法「作为组件嵌入」。真正可行的是**按官方的功能与字段规格**在
admin-web 用 Element Plus 等价实现（数据仍落 Go 后端 `app_versions`），
已落地：最低强制版本、应用市场列表、安装提醒、鸿蒙平台。
官方页面**不作为代码搬运**，只作为功能规格参考。

红线：

- **检查更新要发网络请求 → 必须在隐私同意之后**。`appUpdate.ts` 自己再查一次
  `hasPrivacyConsent()`，不依赖调用方的正确性。
- **升级页路由必须注册在 `src/pages.json` 的主包**：插件的 `showUpdate` 用的是
  写死的绝对路径 `/uni_modules/uni-upgrade-center-app/pages/upgrade-popup`，
  放进分包会 navigateTo 失败（uni_modules 的页面**不会**自动进路由表）。
- **iOS 不走整包升级**：分发是 App Store / TestFlight，App 内没有可直装的整包，
  `appUpdate.ts` 返回 `unsupported_platform`，UI 提示去商店。
- **鸿蒙不走插件的升级弹窗页**（`appUpdate.ts` 的 `promptHarmonyUpdate` 自实现）：
  插件的 `#ifdef APP-HARMONY` 分支要求传**页面内组件**（全局 util 拿不到），
  且传统 uni-app 的鸿蒙既没有 `plus.runtime.install` 也没有 `uni.installApk`
  ⇒ 插件在鸿蒙上**不具备整包安装能力**；加上华为 AppGallery 不允许外部覆盖安装，
  ⇒ 鸿蒙的「整包升级」唯一正确形态是**跳应用市场**（`uts-harmony-openurl`）。
- `manifest.json` 需要 `REQUEST_INSTALL_PACKAGES` 权限（Android 8+ 安装 APK 必需，
  属功能性权限，不在启动时申请）。
- **版本号要对齐**（口径统一为 `major*1e6 + minor*1e3 + patch`）：
  `manifest.json` 顶层 `versionName`/`versionCode`、
  `manifest.json` 的 `app-plus.distribute.android.versionname`/`versioncode`、
  `src/constants/appInfo.ts` 的 `APP_VERSION_NAME`（关于页展示）、
  后台 `app_versions` 的 `version_name`。
  ⚠️ **CI 的 `scripts/ci/set-release-version.mjs` 会一次性改前四处并回读断言**
  （2026-11 修：原脚本只认字符串 versionCode、且只改顶层 ⇒ 打 tag 直接失败，
  且 `android.versioncode` 永远是陈旧值）。后端 `DeriveVersionCode` 用同一公式。
  ⚠️ 但那个脚本**只在打 tag 发版时跑** ⇒ 手工改 manifest.json 不会有任何东西拦下来。
  所以另有常驻守卫 **`npm run check:version`**（`scripts/check-version.mjs`）：
  构建前校验 manifest 四处 + appInfo.ts 全部一致、且 versionCode 等于推导公式的结果，
  任何一处漂移就 fail build（已串进全部 `build:*` 脚本）。
  「关于我们」页显示的是**运行时**版本（`getAppVersion()`），不是包内常量 ——
  常量是发版快照，会与实际安装版本脱节。
- **版本渠道标签（正式版 / 测试版）是运行期判定的，不是编译期常量**：
  - 实现见 `src/utils/versionChannel.ts` 的 `getVersionLabel()`，
    依据 `src/utils/apiBase.ts` 的 `isProductionApiBase()`：
    **当前生效的接口地址**指向正式环境（host 属于 `idoltrail.com`）⇒ 正式版；
    其余（测试环境 `api.idolact.cn`、本机、其它自建域名）⇒ 测试版。
  - ⚠️ **不要再往 `src/constants/appInfo.ts` 里加标签常量**：
    曾经有过 `APP_VERSION_LABEL = '内部测试版'`，是编译期硬编码 ⇒
    字符串在打包那一刻就烧进包里 ⇒ **每次云打包发版，页面标签都还是「内部测试版」**，
    改一次标签要重新发一次版。
  - 运行期判定的好处：调试包里连点版本号切到测试服，标签会自己变成「测试版」，
    切回正式环境又变回「正式版」，不用改代码、不用发版。
  - ⚠️ 取 host **不能用 URL 构造器**（鸿蒙逻辑层没有全局 URL，且
    `vite.config.ts` 的 `verifyHarmonyOutputPlugin()` 会因此 fail build）⇒
    `apiBase.ts` 里用正则手写。
  - 与服务端 `app_versions.channel` 是**两回事**：那个是分发渠道（华为/小米/官网…），
    由运营在后台录入；这里是环境标识，描述「这个包连的是哪套数据」。
- **插件的 TS 源码不参与本项目的类型检查**（它是按 uni-app x + 条件编译写的，
  自身在传统 uni-app 的 TS 环境里就编译不过）。做法见 `tsconfig.json`：
  `exclude` 排掉 `src/uni_modules` + `paths` 把插件的两个模块指向
  `src/types/uni-upgrade-center.d.ts`（本地维护的声明）。运行时不受影响
  （vite 用自己的 alias 解析，仍加载插件真实源码）。
- ⚠️ `src/uni_modules/uni-upgrade-center-app/utils/update-manager.ts` 第 1 行有**本地补丁**
  （类型导入改成 `import type`），消掉每次构建的两条 "is not exported by" 警告。
  插件升级覆盖后需重新打。

#### 升级策略四件套（后端下发，插件已实现）

官方 `uni-upgrade-center` 的**客户端**能力我们全吸收了，**插件代码一行都没改** ——
缺的只是「后端把字段下发下来」（后端 migration 0092）：

| 字段 | 含义 | 客户端效果 |
|------|------|-----------|
| `min_version` | 最低强制版本 | 客户端版本**低于**它时按强制更新处理。**服务端**用 `app_version` query 比对后下发 `effective_is_mandatory`（客户端只负责按结果弹窗） |
| `store_list` | 应用市场列表 | 安卓优先按 `priority` 降序跳商店，**全部失败才回落下载 APK**（插件 `checkStoreScheme`） |
| `update_prompt` | 安装提醒 | 安卓走**通知栏后台下载**，完成后弹窗提示安装，不打断当前操作 |
| `update_prompt_content` | 提醒内容 | 空串用客户端默认文案 |

⚠️ **SHA256 校验只在「安装提醒」那条路径生效**：插件的 `verifyPackageSha256`
只在 `notifyApkDownloaded`（通知栏下载）里被调用；弹窗页直接下载那条路径
**不校验**（插件在传统 uni-app 上的已知限制，官方 changelog 也写明
「uni-app 客户端忽略该开关」）。所以开了 `update_prompt` 才有完整性校验，
UI 上**不要**宣称「已校验」。`toPackageInfo` 只在摘要格式合法时才开
`verify_sha256`（摘要非法会让插件判「校验失败」且**不可重试**）。

⚠️ `min_version` 初始一律留空（= 不启用）。一开就会把门槛以下的旧客户端
全部拦死，必须先在内部测试包验证再对正式渠道开启。

### 弹层与提示

- 弹窗打开期间的错误提示一律**内联展示**，不要用 `uni.showToast`：`LoginModal` / `PrivacyPopup` / `CityPicker` / `PushRemindEntry` 均已改为内联文案。
- `src/App.vue` 里 `uni-toast` / `uni-modal` 被提升到 `z-index: 10000`，高于所有 popup 的 9999。新增全局弹层时注意层级顺序。
- 弹窗关闭动画结束再弹 toast 时，加 `setTimeout`（约 350–400ms）。
- ⛔ **uni-app App 端不支持 Vue 的事件修饰符**（`.stop` / `.prevent` / `.self` / `.capture`）——
  这是本工程最隐蔽的一个坑，**编译期不报错、运行时静默失效**。
  - 证据（编译产物 `dist/build/app/app-service.js`）：`withModifiers` 出现 **0** 次、
    `preventDefault` 出现 **0** 次；模板里的 `@click.stop` 编译成 `onClick: () => {}`。
  - 后果：弹层的通用结构「遮罩 `@click="close"` + 内容 `@click.stop`」**从来没生效过**
    ⇒ 点内容里的 input 时 click 一路冒泡到遮罩 ⇒ 弹层被关、刚聚焦的 input 立刻失焦
    ⇒ 用户看到「点搜索框就闪退」（真机：Redmi Note 12 Pro / Android 14，
    **不是鸿蒙特有**，Android/iOS 一样）。
  - ⇒ **不要用 `@click.stop`**：
    - 「点子元素不要触发父元素」→ `src/utils/event.ts` 的 `stopProp(fn)`（在 script 里包好，
      模板绑 `@click="onXxxTap"`；不要在模板里写内联箭头函数）；
    - 「只有点遮罩空白处才关弹层」→ **把遮罩与弹层改成平级元素**，
      遮罩只覆盖弹层以上的区域（`bottom: 76vh`），弹层内部的 click 自然到不了遮罩。
  - ⛔ **也不能用 `e.target === e.currentTarget` 判断「点的是不是遮罩自己」**：
    uni-view 的 onClick 收到的事件对象里 `currentTarget` 是 undefined、
    `target` 是**绑定 handler 的元素本身**（不是真实点击目标）⇒ 那个判据恒为 false，
    会导致「点遮罩空白也关不掉」。
- ⚠️ **底部弹层的高度必须写死（`height`），不能用 `max-height`**：
  弹层是底部对齐的，高度跟着内容变 ⇒ 搜索结果一变、弹层顶部就上下跳 ⇒
  正在获取焦点的 `input` 被移动 ⇒ 失焦 ⇒ 键盘收起 ⇒ 视口变化 ⇒ 再跳，死循环。
  修法：`height: 76vh` 写死，长内容在内部 `scroll-view` 里滚；
  **不要**自己监听 `@keyboardheightchange` 去改 `marginBottom`
  （键盘弹起瞬间改高度同样会让 input 丢焦点，见 `CityPicker` 里的注释）。
- ⛔ **带 input 的底部弹层打开时，必须锁住页面滚动**（`<page-meta :page-style="... overflow: hidden" />`）：
  App 端的 `input` 是**原生控件**，键盘弹起时原生 `adjust-position` 会**滚动页面**
  把输入框顶上来 —— 而弹层是 `position: fixed`，原生层不知道这一点
  ⇒ 页面一滚，弹层里的原生 input 被推出可视区 ⇒ Android 收起键盘 ⇒ 页面滚回
  ⇒ **死循环**，用户看到「点搜索框就闪退」。
  页面不可滚时 `adjust-position` 无处可滚，输入框不会被动。
  - 现状：`home/index.vue` / `event/list.vue` 早已加锁（`cityPickerVisible || filtersPickerVisible`）；
    **2026-12 补齐** `event/submit-detail.vue`（上传情报向导：城市 / 偶像 / 场馆 / 活动选择器）、
    `correction/index.vue`（信息修正）、`subscribe/index.vue`（订阅加城市）。
  - ⇒ **新增带输入框的底部弹层时，所在页面必须同时加这条 page-meta**，
    否则一定复现「点搜索框闪退」。
- ⛔ **页面 + 内层 scroll-view 双滚动 = 滑动失效**（2026-12-13 修）：
  症状是「偶尔上下滑动失效、卡在半路」—— 页面本身能滚（`min-height: 100vh`，
  内容超出视口时），内层 `scroll-view` 又是一个滚动容器，
  **触摸手势被两套容器抢走**，用户怎么滑都滑不动。
  修法（与 `event/list.vue`、`home/index.vue`、`artist/by-country.vue` 同一口径）：
  ```css
  .page { height: 100vh; box-sizing: border-box; overflow: hidden; display: flex; flex-direction: column; }
  .nav { flex-shrink: 0; }
  .scroll-body { flex: 1; min-height: 0; overflow: hidden; }
  ```
  - ⚠️ `min-height: 0` 不能省：flex 子项默认 `min-height: auto`，
    内容一高就把 `scroll-view` 顶出视口 ⇒ 双滚动照旧。
  - ⚠️ `box-sizing` 只针对 view，**本项目的 border-box 禁令只针对 input / textarea**。
  - ⚠️ 底部有**固定定位**的操作条时，`scroll-body` 要留 `padding-bottom`，
    否则最后一项永远被压在操作条底下。
  - 已修：`event/submit-detail.vue` / `event/submit.vue` / `profile/submissions.vue`
    / `correction/index.vue`（2026-12-13）。
  - ⇒ **凡是「页面里再套一个纵向 scroll-view」的页面，`.page` 都要这么写**，
    否则一定复现「滑动卡住」。

### 启动只弹一个窗：隐私同意

启动阶段**只允许有一个必须打断用户的弹窗：隐私同意**（原生模板弹窗 / 降级自绘弹窗）。
协议补签、登录框都属于「用户本来就要操作才能用」的流程，可以弹；
其余凡是「只是告知、不需要授权」的内容，**一律不得在启动时弹窗**。

数据免责声明原来在启动时弹（`DisclaimerPopup`），已撤掉：

- 组件 `src/components/DisclaimerPopup/`、store `src/stores/app.ts`、
  storage 的 `hasDisclaimerShown/setDisclaimerShown` 全部删除，别再复活。
- 文案与举报邮箱统一在 `src/constants/disclaimer.ts`（`DISCLAIMER_FULL` /
  `DISCLAIMER_SHORT` / `REPORT_EMAIL`）。
- 现在下沉到三处**常驻**位置：
  1. 「关于我们」页 → 数据说明与侵权举报区块（完整正文 + 可复制举报邮箱）
  2. 活动详情页底部 → 一行免责小字 + 「侵权举报」（点击复制邮箱）
  3. 上传情报页提交栏 → 贡献者须知（发布即代表已核实）

理由：启动弹窗每多一层就掉一截留存，而免责声明不需要用户授权任何能力。

### 启动图（splashscreen）

Android 启动图是**原生层**资源（Activity 的 `windowBackground`），不是前端页面。

- `windowBackground` 的 Bitmap 被系统按 **fill** 铺满窗口 → 普通 PNG 图比例 ≠ 屏幕比例就**必然拉伸变形**。
  实测（Redmi K40 / 1080×2460 / Android 14 / MIUI）：旧整屏图 1080×1882 被纵向拉伸
  **1.307 倍**（2460/1882）铺满全屏，logo 与文字明显拉长 —— 这就是「启动图畸变」的根因。
- **解法：`.9.png`（九宫格）**，官方明确支持
  （<https://uniapp.dcloud.net.cn/tutorial/app-splashscreen.html>「Android平台同时支持使用.9.png图片…
  可以指定特定的区域进行拉伸而不失真」）。
  - 固定区 = 品牌锁定图 `splash_brand.png`（原件，200dp，**不缩放不重采样**）→ 1:1 不变形；
  - 可拉伸区 = 品牌区之外的渐变底 → 多余空间只由可拉伸区按各自源尺寸比例瓜分；
  - 上下留白相等 ⇒ 品牌在**任何**机型上都居中（K40 实测居中偏差 x 0.0px / y ≤0.5px）。
  - 数值：品牌形变 **0%**、品牌像素 Δ0、渐变接缝 Δ1/255（普通 PNG 方案是 2.5%~5% 形变）。
- **底色按 AOSP `GradientDrawable` 语义从 res 渲染**（`res/drawable/splash_background.xml`）：
  - `angle=315` → `Orientation.TL_BR`（渐变线 = 矩形对角线 `(0,0)→(w,h)`，
    `t = (x·w + y·h)/(w²+h²)`）；
  - `centerColor` 停靠点 = `mCenterX != 0.5 ? mCenterX : mCenterY` = **0.30**。
  - 底色只取交付视觉里真实出现的 `#FFE39A → #FCA8B3`（粉位仍在 30%）。
    设计师交付图（`preview/android_layerlist_1080x1920.png` 与 `fullscreen/` 天空区）
    的底色**深紫占比 0.0%**，`#9C5B87` 只出现在底部插画里；
    若按 XML 字面再叠 `endColor=#9C5B87`，右下角会铺满深紫（实测「亮度 < 140」的像素
    占 **17.3%**，平均亮度从 200.6 掉到 175.5），与交付视觉不符 —— 别再加蒙层/调色去救。
- **文件组织（云打包约定）**：`app-icons/splash-9patch/{hdpi,xhdpi,xxhdpi}/splash.9.png`
  - 文件名必须以 **`.9.png` 结尾**：aapt2 只对 `*.9.png` 编译 nine-patch chunk（资源名仍是
    `drawable/splash`）；改名成 `splash.png` 会丢 chunk → 露出 1px 黑边并被拉伸。
  - 与官方离线打包约定一致（`res/drawable-xxxhdpi/splash.9.png`）。
  - ⚠️ **云打包取的不是 `app-icons/`，而是 HBuilderX 的工作缓存**
    `dist/cache/wgt/<appid>/.manifest/splash-android-<桶>.9.png`。
    该缓存**只在 manifest 里的路径变化时才会重新拷贝**——同路径文件内容改了它不刷新，
    于是「明明改了启动图，云打包还是用旧文件」（本次就是这样：修好边框后云打包仍报
    `too many padding sections on bottom border`）。
    **改完启动图必须手动同步**：
    ```bash
    for b in hdpi xhdpi xxhdpi; do cp "app-icons/splash-9patch/$b/splash.9.png" \
      "dist/cache/wgt/__UNI__F1F9279/.manifest/splash-android-$b.9.png"; done
    ```
    （appid 以 `src/manifest.json` 的 `appid` 为准；同步后用 md5 核对缓存里的文件。）
    `npm run build:app`（CLI）**不产** `.manifest`，这个目录只有 GUI 打包流程才会生成。
- **九宫格边框语义（aapt2 规则，踩过坑）**：
  - **上边**黑段 = 水平可拉伸的**列**（stretchX），**左边**黑段 = 垂直可拉伸的**行**（stretchY）
    —— 这两边**允许多段**（品牌图居中，左右/上下各一段）；
  - **下边/右边**黑段 = 内容区 **padding**，aapt2 **最多允许 1 段**；
    本图内容铺满整张、没有 padding，所以这两边**一个黑像素都不能画**。
  - ⚠️ 早期版本把黑段同时画在「顶+底 / 左+右」四边 → **云打包直接失败**：
    `error: too many padding sections on bottom border.` + `error: file failed to compile.`
    （底边两段黑 = 两段 padding，aapt2 拒绝）
- **字节级锁定是硬红线**，`npm run check:splash` 校验：manifest 三档路径 + PNG 实际尺寸
  （内容 + 2px 边框）+ md5 + **九宫格边框标记**（上边黑段 = 水平可拉伸列、
  左边黑段 = 垂直可拉伸行，且恰好等于「品牌区之外」；下边/右边必须无黑；角点透明）。任何改动非零退出。
  - md5：`2f06bd1d80c280b193bea368df9db372`（hdpi 482×802）/
    `6142ee671c292047e148f4ff535ffe7b`（xhdpi 722×1442）/
    `828d45347d6f48190345f0d3a0dc2723`（xxhdpi 1082×2402）
  - ⚠️ **整圈描黑 = 整张图都变可拉伸区** → 品牌图跟着变形。边框黑段只能画在「品牌区之外」。
  - **产物由脚本生成**：`python scripts/build-splash-9patch.py --design "<交付素材根目录>"`
    （需 Pillow；素材目录含 `android/app/src/main/res/drawable-{hdpi,xhdpi,xxhdpi}/splash_brand.png`）。
    脚本内置 aapt2 等价自检（底/右黑段数、顶/左黑段、角点透明），并打印新 md5 → 填回
    `scripts/check-splash.mjs` 的 `EXPECTED`。**改启动图必须走脚本，不要手改 PNG**。
- `androidStyle` 必须 `"default"`（取 `"common"` 时按密度配的组图**整个不生效**）；
  iOS 必须保持 `"common"`（自定义启动图自 2020-06-30 起无法提交 App Store）。
- `androidNavigationBarColor: "#FCA8B3"` 取启动图底部主色，防启动时导航栏闪白。
- ⚠️ **启动图只在云打包后生效**（官方原文：「启动界面设置需提交云端打包后才能生效」）。
  本地运行与 `npm run build:app` 都看不到效果，验证必须走**云打包 APK + 真机冷启动**。
  真机验收点：①无 1px 黑边 ②品牌不变形 ③品牌居中 ④底色与设计稿一致。
  若出现黑边 → 云打包把文件改名成了 `splash.png`，改回 `.9.png` 命名即可。
- 九宫格版对应设计交付包的**方案 B**（渐变底 + 居中锁定图，**不含底部插画**）；
  含插画的整屏图属方案 A，只能靠 JS 层自绘启动页（cover 裁切）落地。

### 页面结构

- `src/pages.json` **声明原生 tabBar**（4 个 tab：演出 / 偶像 / 订阅 / Me），
  图标是 `src/static/icons/tabbar/*.png`（原生只认位图，SVG 不渲染）。
  - 原生 tabBar 由**原生层**渲染：底层引擎在 JS 初始化前就渲染好，
    且 tab 页展现过一次后**保留在内存**，再次切换只触发 `onShow` 不再触发 `onLoad`
    —— 不销毁重建 webview，这是「切 tab 卡顿」的根治办法。
  - 跳 tab 页**只能**用 `uni.switchTab`（封装在 `src/utils/pages.ts` 的
    `switchTabPage()`）。`navigateTo` / `redirectTo` 到 tab 页会直接报错
    「can not navigateTo a tabbar page」；`reLaunch` 能跳但会清空页面栈并重建
    tab 页，把保活优势全丢掉。
  - `switchTab` 的 url **不能带参数**（query 会被静默裁掉），`switchTabPage()`
    已统一剥掉。
  - **原生 tabBar 的高度不在页面视口里** —— 内容区止于 tabBar 上沿，
    `getWindowInfo().windowHeight` 已经减掉了它。
    所以页面**不需要**加 tabBar 高度的底部 padding（除非给 tabBar 配 `blurEffect`，
    那会进入 cover 模式，此时才需要自己垫）。
  - 非 tabBar 页（`navigateTo` 上去的二级页）**不显示** tabBar。
  - 图标由 `scripts/gen-tabbar-icons.mjs` 从 SVG 生成（改 SVG 造型后需重跑）：
    ```bash
    npm i @resvg/resvg-js --no-save
    node scripts/gen-tabbar-icons.mjs
    ```
    产物已入库，正常开发不需要跑。
- **新页面必须用 `<PageLayout>` 包裹**。`LoginModal` / `PrivacyPopup` 由 `PageLayout` 挂载，不在 `App.vue` 的 template 里。
- 分包：`pages/event`、`pages/place`、`pages/search`、`pages/agreement`。
- 情报上报有三个页面：`submit`（快速上报）与 `submit-detail`（结构化上报向导）
  同在 `pages/event` 分包；`correction`（信息修正）在 `pages/correction` 分包。
  详见「用户情报上传」一节。

### 国际化（vue-i18n + 原生 tabBar 文案）

- **两套 i18n，各管各的**：
  - `src/locale/index.ts`（vue-i18n，`.ts` 文件）管**页面正文**；
  - `src/locale/*.json`（uni 内置 i18n，编译进 `__uniConfig.locales`）管
    **pages.json 里 `%key%` 形式的原生 tabBar 文案**。
  - `src/utils/locale.ts` 是两者的粘合层：`detectSystemLocale()` / `applyLocale()` /
    `syncTabBarText()`；语言偏好存 storage `fans:language_pref`（`system` / `zh-Hans` / `en`）。
  - ja / ko 语言包**已就位但暂不开放**（`src/locale/index.ts` 有说明），
    `detectSystemLocale()` 对日/韩系统语言一律回落英文。
- ⚠️ **鸿蒙上 `getSystemInfoSync().language` 不是系统语言，是「应用首选语言」**
  （运行时 `uni-getSystemInfo` 模块写死 `language: appLanguage`，
  `appLanguage = I18n.System.getAppPreferredLanguage()`）。
  HarmonyOS 的优先级是「应用语言设置 > 系统语言 > 应用默认语言」，
  应用没匹配到系统语言的语言资源时回落 **en-US**
  ⇒ 明明系统是中文，却被判成英文（**正文 + 原生 tabBar 全变英文**，Android 正常）。
  - 真·系统语言要读 `osLanguage` / `hostLanguage`（= `I18n.System.getSystemLanguage()`）。
  - `detectSystemLocale()` 因此**同时**取「应用首选语言」与「系统语言」两路候选，
    任一路判定为中文即用中文（`src/utils/locale.ts`）。
- ⚠️ **原生 tabBar 的 `%key%` 解析在原生层做，解析不到就回落英文**
  （构建产物 `__uniConfig` 里**没有** `fallbackLocale`，默认兜底就是 `en`）。
  ⇒ 兜底手段有两层：
  1. `src/locale/` 里除 `zh-Hans.json` 外，另有 **`zh-CN.json` / `zh-Hans-CN.json` /
     `zh.json`** 三个**内容完全相同**的别名文件 —— 覆盖 HarmonyOS 可能报出的
     `zh-CN` / `zh-Hans-CN` / `zh` 三种标签，让原生层的语言键查找能命中。
     （改中文文案时这四个文件要**一起改**。）
  2. `syncTabBarText()` 用 `uni.setTabBarItem` **显式下发**一次文案：
     启动时（`applyLocale`）、首页 `onShow`、`switchTabPage()` 切 tab 时各下发一次。
- 排查手法：鸿蒙真机日志 `hdc shell hilog -x | grep JSAPP` 看 `[locale] diagnostics`
  （打印 language / appLanguage / osLanguage / hostLanguage / uni.getLocale() / 判定结果）。
  ⚠️ 生产构建开了 `drop_console`，这段日志在正式包里会被摇掉
  ⇒ 要看日志得用 `VITE_KEEP_CONSOLE=true` 的构建。

### 头像：统一入口 + 两级兜底

**头像只有一条取值路径：`src/utils/avatar.ts` 的 `getArtistAvatarSrc()` / `getUserAvatarSrc()`。**
模板里禁止写 `item.avatar_url || '...'`。

⚠️ **库里有一批「看着是地址、实际不是图」的脏头像**（2026-12 实测）：

| 脏数据 | 实际返回 | 后果 |
|---|---|---|
| `https://commons.wikimedia.org/wiki/File:X.jpg`（**维基百科文件说明页**） | HTML 页面 | `<image>` 加载失败 ⇒ **头像空白**（刘德华、TAEYEON、Bachman–Turner Overdrive 等都中招） |
| `http://…`（明文） | — | Android 9+（targetSdk 34）默认禁止明文流量 ⇒ 必然失败 |
| `/static/xxx.jpg`（相对路径） | — | 会被当成 App 包内资源解析，包里没有 ⇒ 失败 |
| path 不带图片扩展名 | 网页/专辑页 | 不是图片 |

⇒ `isRenderableImageUrl()` 判定「能不能直接渲染」，不通过的一律**按没录入头像处理**，
交回 `kindByTypeGender(type, gender)` 选的**本地默认头像**
（`boy / girl / group / virtual_persona` 四张，随包下发、零网络请求）。
默认头像分类与后端 `model.ResolveAvatar` 同口径，但**以客户端的 type/gender 为准**
（线上服务端版本更老，会把 `gender=Female` 填成 `boy.png`，客户端能纠正回来）。

**两级兜底，缺一不可**：

| 级 | 触发 | 实现 |
|---|---|---|
| ① 地址级 | 地址本身不可渲染 | `getArtistAvatarSrc()` 里 `isRenderableImageUrl()` 判定 ⇒ 直接给默认头像 |
| ② 运行时级 | 地址合法但拉不到（404 / 弱网） | `<image>` 上绑 `@error="markAvatarFailed(数据)"` ⇒ 记住该地址，后续渲染换成默认头像 |

⚠️ **② 是最容易漏的一环**：漏了 `@error` 就是一块空白（原来只有 3 处有，
其余 10 处渲染点都是破图）。新增头像渲染点**必须**同时绑 `@error`。
`markAvatarFailed` 用 `reactive(new Set())` 按 URL 精确追踪依赖，
失败一个地址只重渲染用到它的那几个头像，不会刷新整屏。

⚠️ **失败标记的 key 要去掉 query**（`avatarKey()`）：同一个图会以
「原始地址」和「`?x-oss-process=…` 缩略图地址」两种形态出现，
不去掉 query 两边对不上，运行时兜底会失效。

⚠️ 组合成员（`pages/artist/detail.vue`）的头像要在**模板里现算**
（`memberAvatar(m)`），不能预先存成解析好的字符串 ——
预先解析就脱离了渲染作用域，`markAvatarFailed` 写入后不会触发重渲染。

**服务端侧仍需治理**：`artist_urls` 里 `url_type='image'` 的行存着维基百科页面地址，
覆盖了 `artists.avatar_url` 的默认值（`service/artist.go` 的 `batchArtistURLAvatars`）。
根因在爬虫，客户端只是不再显示空白。真正的修法是把这些行清洗成
可直接访问的图片地址（或删掉），否则后台与小程序端也会显示破图。

### 样式红线

- **`input` / `textarea` 禁止设置 `box-sizing: border-box`**（H5 端会导致无法聚焦、无法输入）。
- 组件文件名与注册名用 PascalCase，如 `ArtistCard.vue`。
- 业务数据走 Pinia store，禁止用 `globalData` / storage 跨页面传状态。
- 所有接口响应类型必须在 `src/types/` 定义。
- 源文件统一 **UTF-8 无 BOM**；`.gitignore` 已忽略 `.hbuilderx/`，不要提交本地工具状态。

## 目录结构

```
src/
├── api/          # 接口封装，按模块拆分（auth/user/event/artist/subscription/...）
├── components/   # 公共组件，PascalCase 目录
├── composables/  # usePush（uni-push）/ useNotificationSocket
├── constants/    # cities / genres / eventMeta / agreements
├── pages/        # 页面，PageLayout 包裹
├── stores/       # Pinia store
├── types/        # TypeScript 类型
└── utils/        # env / request / upload / privacy / system / location / storage / pages / device
```

## 环境变量

命名规范为 **`.env.dev` / `.env.prod`** 两份对称配置，**字段集合必须完全一致**（仅取值不同），
由 `npm run check:env` 在构建期校验（单边字段、非 `VITE_` 变量、UTF-8 BOM 都会被拦下）：

| 文件 | 入库 | 说明 |
|------|------|------|
| `.env.dev` / `.env.prod` | 是 | 构建配置，只允许 `VITE_*`，UTF-8 无 BOM |
| `.env.dev.local` / `.env.prod.local` | 否 | 个人覆盖，优先级高于同名文件 |
| `.env` | 否 | **不是给 Vite 用的**，是 uniCloud 云函数的环境变量（见下） |

```bash
VITE_API_BASE_URL=https://api.idolact.cn/api/v1     # .env.dev：**测试环境**（DNS 指向 47.113.177.46，
                                                #   Caddy 自动签发 Let's Encrypt 证书）；必填，
                                                #   生产构建缺失或指向 localhost 会 fail build
VITE_API_BASE_URL=https://api.idoltrail.com/api/v1  # .env.prod：生产 v2 隔离栈
```

> ⚠️ **`.env.dev` 指向测试环境、`.env.prod` 指向生产**（2026-12-11 起分开）。
> 改造前 `.env.dev` 与 `.env.prod` 同指生产 v2（`api.idoltrail.com`），
> 现在 dev 构建打**测试环境**，dev 包不会再误写生产库。
> 联调想打别处，建 `.env.dev.local` 覆盖（优先级更高），不要改入库的 `.env.dev`。
> ⚠️ 测试域名 `*.idolact.cn` 被 `vite.config.ts` 的 `checkApiBaseUrl()` 列入
> **禁止进生产包**名单 —— 生产构建指向测试机 = 上架后全部请求打到测试服。
> 排查「设备上的 App 到底连的哪个后端」别靠记忆，**看设备上的编译产物**：
>
> ```bash
> adb shell "grep -o -E 'https?://[a-zA-Z0-9.:/_-]*api[a-zA-Z0-9.:/_-]*' \
>   /storage/emulated/0/Android/data/io.dcloud.HBuilder/apps/HBuilder/www/app-service.js | sort -u"
> ```
>
> 详见 [`docs/device-push-test.md`](docs/device-push-test.md) 的 §2。

开关字段的实际取值（**dev / prod 两列都要照抄当前 .env 文件**，下表随文件改动同步更新）：

| 字段 | `.env.dev` | `.env.prod` | 说明 |
|------|-----------|------------|------|
| `VITE_PUSH_ENABLED` | `true` | `true` | uni-push 2.0 总开关；关掉则只剩应用内通知 |
| `VITE_DONATE_ENABLED` | `false` | `false` | 捐赠入口总闸，关闭时入口整个隐藏。**支付通道未接入前两个环境都关**（dev 也关 —— 内测包同样不能给用户看一个点不动的入口）；接入并验收后再改 `true` |
| `VITE_DONATE_IOS_ENABLED` | `false` | `false` | iOS 需 StoreKit IAP，默认关 |
| `VITE_DONATE_NATIVE_READY` | `false` | `false` | Android 微信 App 支付；`wx_app` 配置、`Payment` 模块和真机验收完成前必须关 |
| `VITE_APPLE_LOGIN_ENABLED` | `false` | `false` | Apple 登录入口，默认关（见「一键登录」章节的启用条件） |
| `VITE_DEBUG_ENABLED` | `true` | `false` | 隐调试页（调试面板）是否进包；发布构建必须 false，否则 `checkDebugGate()` 直接 fail build（见「隐调试页」章节） |
| `VITE_KEEP_CONSOLE` | `true` | `false` | 构建期开关：是否保留 `console.*`（terser 的 `drop_console`）。生产默认 false（包体更小、不刷屏）；排查「线上包没反应」时临时改 true 发一版 —— 鸿蒙真机/云真机的 JS console 会进 hilog（tag `JSAPP`），能直接读到 `[push]` 系列诊断 |

> ⚠️ 捐赠入口当前**完全关闭**（`VITE_DONATE_ENABLED=false`，dev/prod 都是）。
> 开关机制保留在 `src/utils/env.ts` 的 `DONATE_ENABLED`，个人中心的赞助 banner
> 受它控制（`pages/profile/index.vue`）—— 支付链路接入并真机验收通过后，
> 把该开关改回 `true` 即可恢复入口，**不要**去删 banner 或改页面结构。
> `pages/profile/donate.vue` 页面本身也有三重降级（总闸 / iOS 开关 / Android 开关），
> 即使有人直接输 URL 也只会看到「通道暂未开放」而不会误下单。

npm scripts 已带 `--mode=dev` / `--mode=prod`。**HBuilderX GUI 的运行/发行不经过 CLI**，
它写死用 `development` / `production` 这两个 mode，因此 `vite.config.ts` 里的
`MODE_ALIAS` 把它们映射到 `dev` / `prod`，保证 GUI 与 CLI 两条入口都能读到配置。

判定「是否生产构建」必须用 `isProduction(mode)`（看 `NODE_ENV` + 归一后的 mode），
**不要写 `mode === "production"`** —— 改用 `--mode=prod` 后那种写法恒为假，
会导致生产 API 地址守卫失效。

根目录 `.env` 的文件名是 DCloud 的约定，不能改：HBuilderX 本地运行
`univerify-exchange` / `unipush-send` 时会把它作为云函数环境变量注入。
里面的 `UNIVERIFY_SECRET` / `UNIPUSH_SECRET` 必须与 Go 后端一致。
Vite 也会加载该文件，但只取 `VITE_` 前缀，而这些变量没有该前缀，所以对构建无影响。

**所有 `import.meta.env.*` 的读取必须收口到 `src/utils/env.ts`**，不要在业务代码里裸写。配置校验分两层：`env.ts` 运行期 `console.error` 告警，`vite.config.ts` 的 `checkApiBaseUrl()` 在构建期直接拦截。

包管理器**统一用 npm**（只保留 `package-lock.json`），不要再引入 `pnpm-workspace.yaml`。

## 隐调试页（调试面板）

真机联调时需要把 App 指向**测试环境**（`https://api.idolact.cn`，DNS 指向 47.113.177.46）。
入口是隐藏的（「关于我们」页连点 5 次版本号）。

> ⚠️ **2026-12 口径变更**：「切换后端地址」的能力**不再区分构建模式** ——
> 调试版与发布版**都带**（路由始终注册、覆盖值始终生效、隐藏入口始终可用）。
> 原红线「发布包不能带切后端地址的能力」已被推翻。
> 保留的门禁只有一条：**深度调试区块**（构建模式 / 系统信息 / 登录账号）
> 不进发布包。

| 层 | 位置 | 作用 |
|----|------|------|
| 构建开关 | `.env.dev` / `.env.prod` 的 `VITE_DEBUG_ENABLED` | **只控制深度调试区块的显示**：dev=`true`（全显示）／prod=`false`（只显示地址切换） |
| 条件编译宏 | `vite.config.ts` 的 `applyDebugPreContext()` | 把自定义宏 `DEBUG` 注入 uni 的条件编译上下文（用于剔除深度调试区块） |
| 路由 | `src/pages.json` | **始终注册**（不再被 `#ifdef DEBUG` 剔除） |
| 页面 | `src/pages/debug/index.vue` | 地址切换（始终显示）+ 连通性测试 / 构建信息 / 清登录态（`#ifdef DEBUG` 整段剔除） |
| 隐藏入口 | `src/pages/profile/about.vue` 的 `onVersionTap()` | 「关于我们」页**连点 5 次版本号**（2 秒内），调试版与发布版都可用 |
| 运行期地址 | `src/utils/apiBase.ts` | `getApiBaseUrl()` 每次请求读一次；覆盖值存在 `fans:debug:api_base_url`（**所有构建都生效**） |
| 探测接口 | `src/api/debug.ts` | `probeApi()` 向**任意**地址发一个 `GET /events/cities`（公开只读） |
| 环境标签 | `src/utils/versionChannel.ts` | 按当前地址判定「正式版 / 测试版」，「关于我们」页显示 |

### 为什么要分两层（地址切换 vs 深度调试区块）

- **地址切换**是**功能**：用户/测试者要能自己把 App 指向测试服。
  它对所有构建一视同仁，所以路由常驻、覆盖值常驻、入口常驻。
- **深度调试区块**是**内部信息**（构建模式、系统机型、当前登录账号）：
  只对开发/测试有意义，上架包里不该出现 ⇒ 用条件编译 `<!-- #ifdef DEBUG -->`
  整段剔除（**不是**运行时 `v-if` —— 那样模板文本仍会打进包）。

验证方式（别只看代码，要看产物）：

```bash
npm run build:app          # 发布构建
# 期望：路由在、切换能力在、深度调试区块 0 命中
grep -c "pages/debug/index"    dist/build/app/app-config-service.js   # >0
grep -c "测试服 69"             dist/build/app/app-service.js          # >0
grep -c "连通性测试"            dist/build/app/app-service.js          # 0
grep -c "清除登录态"            dist/build/app/app-service.js          # 0
grep -c "构建模式"              dist/build/app/app-service.js          # 0

npm run build:app:debug    # 测试构建（--mode=dev）
# 期望：以上「0 命中」的三项都能命中
```

### 自定义条件编译宏 `DEBUG` 是怎么来的

官方宏只有平台维度（`APP-PLUS` / `APP` / `H5` …），没有「开发 vs 发布」这一维。
uni 的条件编译上下文由 `initPreContext(platform, userPreContext, …)` 构造，
`userPreContext` 取自环境变量 `UNI_CUSTOM_CONTEXT`（JSON），里面的 key 就是额外宏。
`pages.json` 走 `parseJson → preJson`，`.vue` 模板走预处理器 —— **两者都会被条件编译预处理**
⇒ `// #ifdef DEBUG`（pages.json）与 `<!-- #ifdef DEBUG -->`（模板）都能剔掉整段。

⚠️ `initEnv()`（uni CLI 入口）会**先于** vite.config 调一次 `initPreContext`，
那时 `UNI_CUSTOM_CONTEXT` 还没设 ⇒ 必须在 `vite.config.ts` 里**再初始化一次**，
且参数要与 `initEnv` 完全一致（platform / `UNI_UTS_PLATFORM` / `UNI_APP_X`），
否则会把平台宏覆盖掉 —— 那样 `#ifdef APP-PLUS` 之类的既有代码会整段失效。

### 发布构建守卫

`vite.config.ts` 的 `checkDebugGate()`：`--mode=prod` 且 `VITE_DEBUG_ENABLED=true`
⇒ **直接 fail build**（那会让上架包显示构建模式 / 系统信息 / 登录账号等内部信息）。

⚠️ 它**不再**拦「调试页进包」—— 那是允许的（切换环境是功能）。
需要「prod 模式下也显示深度调试区块的内部测试包」时，显式放行
（构建机环境变量，不入库）：

```bash
ALLOW_DEBUG_IN_RELEASE=1 npm run build:app   # 构建资源
ALLOW_DEBUG_IN_RELEASE=1 cli pack --project . --platform android ...  # 云打包
```

⚠️ **HBuilderX GUI 与 `cli pack` 都会自己重新编译**（production 模式 ⇒ 读 `.env.prod`），
所以「本地 `npm run build:app:debug` 的产物」不会被云打包直接使用 ——
需要带深度调试区块的云打包包，必须靠上面的环境变量让**云打包那一次编译**也带上。
发布流水线（`release.yml`）不会设这个变量 ⇒ 上架包不会显示深度调试区块。

### 运行期切换地址的坑

- `request.ts` 早期是 `const BASE_URL = API_BASE_URL`（模块加载时捕获一次）⇒ 运行期改不动。
  现在改成每次请求调 `getApiBaseUrl()`（`src/utils/apiBase.ts`）。
  `api/user.ts`（头像上传）、`api/submission.ts`（投稿上传）同理。
- ⚠️ **覆盖值在所有构建里都生效**（调试包与发布包同一个 appid ⇒ storage 共享，
  升级后仍保留上次选择）。这不是 bug —— 是「用户自己选的服务器」。
  且**不会静默**：当前地址指向非正式环境时，「关于我们」页的版本标签
  会显示「**测试版**」（`utils/versionChannel.ts`），一眼能看出连的是哪套数据。
- 换服务器后旧 token 不被认可 ⇒ 调试面板提供「清除登录态」（调试版才有）。
- 切到 `https://api.idolact.cn/api/v1`（测试环境域名，HTTPS + 自动续期证书）
  是**默认路径**，不再依赖 DCloud 打包模板放开明文 HTTP。
  真要填 `http://47.113.177.46:8081/api/v1` 这种明文 IP 地址才需要那项放开。
- ⚠️ **误触风险**（已知取舍）：连点 5 次版本号即可切到任意地址，
  正式用户也能做到。上架前评估是否要再加一道二次确认。

## 后端

Go 服务在 `../idoltrail-server`，当前对接的测试环境为 `47.113.177.46`（香港，**全 Docker 化**，无 systemd 单元、无裸二进制部署），对外域名 `https://api.idolact.cn`（DNS 指向该机，TLS 由 Caddy 自动签发）。部署一律走 `../idoltrail-server/deploy/test-server.sh` 或打 `dev-v*.*.*` 标签触发 GitHub Actions；服务器信息、部署方式、回滚步骤见 `../idoltrail-server/DEPLOY.md`；业务与 API 规范见同目录 `CLAUDE.md`。

一键登录的手机号换出链路横跨两端（App → 本服务 → uniCloud 云函数），改任一侧都要同步另一侧，密钥必须三处一致。

### 详情页场次不是全量（服务端过滤，2026-12-07）

`GET /api/v1/events/:id` 返回的 `sessions` **服务端已过滤**，客户端拿到的就是最终集合：

- 结束超过 **1 周**的场次**不下发**（连 `times` 一起不下发）；
- 「最近一周内结束」的场次最多保留 **10 条**（取结束时间最近的）；
- 待定场次（一个具体时间都没有）一律保留。

起因：巡演类活动动辄几十上百场（实测「周杰伦 Summer Tour 2026」**72 场**，全量下发时 payload 40KB+）。实现见服务端 `internal/service/event_detail_sessions.go`。

⇒ **客户端不要自己再按日期裁剪场次**（App 端 `detail.vue` 的 `SESSIONS_MAX = 30` 是**展示**上限，与服务端的**下发**过滤是两件事）；也不要假设 `sessions` 里有"某场一定存在"（最近更新里的场次名走 `change.session_name` 兜底）。

⚠️ 活动有效态 `effective_status` 仍按**全部**场次聚合（服务端算好），与下发的过滤集合无关 —— 客户端**只读**这个字段，不要自己从 `sessions` 推导。

## ⛔ 服务器红线：禁止修改 47.94.165.221

平台有两台后端，**只有一台允许改**：

| 主机 | 定位 | 允许的操作 |
|------|------|-----------|
| `47.113.177.46`（香港） | **测试服务器**（对外域名 `api.idolact.cn` / `admin.idolact.cn`） | 可部署、可改代码、可重启服务 |
| `47.94.165.221`（阿里云） | **线上正式服务器** | **仅只读排查** |

`47.94.165.221` 同时是 `idoltrail.com` / `apitest.idoltrail.com` / `admintest.idoltrail.com` 的解析目标，承载生产流量与生产数据库。

**禁止对该主机的任何写操作**：部署、发布、`docker compose up/down/restart`、`docker build/load`、改 `/home/dev/**` 下任何文件、改或重载 Nginx/容器/systemd、执行 `../idoltrail-server/scripts/` 下的任何脚本（**它们全部以 221 为目标**）。

> 例外：`api.idoltrail.com` / `admin.idoltrail.com` 是该主机上的 **v2 隔离栈**独立 vhost
> （`/api/` → `idoltrail-backend-api2`，`/` → `idoltrail-admin-v2`），
> 数据落在独立库 `idoltrail`（容器 `idoltrail-mysql2`），与生产库无交集。
> 对 `/home/dev/idoltrail-backend-v2/`、`/home/dev/idoltrail-admin-v2/` 的写操作已获逐次授权，
> 但**不得触碰**同机上的生产目录、生产容器与生产 nginx 站点。
> App 的生产包（`.env.prod`）当前指向 `https://api.idoltrail.com/api/v1`，即这条 v2 通道。

允许的只有只读排查：`ls`、`cat`、`docker ps`、`docker inspect`、`systemctl status`、`ss -lntp`、`curl` 只读探测。

**未经用户逐次明确授权，不得以任何理由写入该主机。** 若误改，立即停止、用备份回滚并知会负责人。

> 已发生过一次误部署：admin-web 曾按 `../idoltrail-admin-web/scripts/upload-and-deploy.sh` 里的 `SERVER="47.94.165.221"` 被部署到正式机（该脚本会清空并覆盖 `/home/dev/idoltrail-admin`），已从备份 `/home/dev/idoltrail-admin.bak.<ts>` 回滚。**不要照搬脚本里的主机常量，先确认该主机定位。**

> ⚠️ **该脚本已于 2026-12 删除**（它按「宿主级 nginx」预检，与现在的容器化测试机拓扑脱节，
> 失败提示还会诱导人装第二个 nginx 去抢 80 端口）。
> **admin-web 的发布一律走 CI**（`deploy-dev.yml` → `scripts/install-test-site.sh`）。

测试前端 admin-web 部署在 **`47.113.177.46`** 的容器 `idoltrail-admin`（nginx:alpine，站点文件 `/home/dev/idoltrail-admin`，`/api/`、`/static/` 反代 `idoltrail-backend-api:8081`），对外入口 **`https://admin.idolact.cn/`**（Caddy 按 Host 分流，TLS 自动签发），连的是 69 的后端。

> ⚠️ **2026-12-18 测试机已更换**：测试环境由 `103.24.218.69` 换到 `47.113.177.46`
> （下文沿用的「69」这个简称现在指的是新机）。
> ⚠️ **换机只同步了 admin-web 单仓**，下面这些必须人工确认，否则会出现
> 「后台写的库 ≠ App 读的库」这种极难定位的问题：
> ① GitHub secret `TEST_SERVER_HOST` 是否已改；
> ② `admin.idolact.cn` / `api.idolact.cn` 的 A 记录是否都指向新机；
> ③ 旧机是否已下线。
> ⇒ 服务端仓与 App 仓的部署脚本（`deploy/test-server.sh`、`docker-compose.test.yml`、
> `deploy/Caddyfile.test`）**都是按旧机写的，新机是否一致尚未核对**。

v2 隔离环境的 admin-web 部署在同机的 v2 vhost（`https://admin.idoltrail.com/` 为后台主入口，`https://api.idoltrail.com/` 根路径也挂同一份，站点文件 `/home/dev/idoltrail-admin-v2/`，`/api/` 反代 `idoltrail-backend-api2`），连的是 v2 隔离库。

## 推送（uni-push 2.0）

- `manifest.json` 勾选 `Push` 模块 + `sdkConfigs.push.unipush{version:"2",offline:true}` 即完成集成，**不需要把 uni-push 放进 `src/uni_modules`**，HBuilderX 构建时内置 SDK 会带上。
- 取 cid 走 `uni.getPushClientId()`，拿到后经 `/api/v1/user/devices/push-token` 上报后端。
- **服务端下发必须经 uniCloud 云函数**（官方只有 `uni-cloud-push` 扩展库），自建 Go 服务无法直连，也**不存在 AppKey**。详见 `../idoltrail-server/CLAUDE.md` 的 uni-push 章节。
- **云函数源码以本仓库 `uniCloud-alipay/cloudfunctions/` 为准**（关联支付宝云服务空间
  `idoltrail`，HBuilderX 上传部署的就是这份）；`idoltrail-server/unicloud/cloudfunctions/`
  里那份是**随服务端仓库存档的副本**，只用于阅读/评审。
  ⚠️ 改云函数只改本仓库这份，或改完立即同步两边；**只改服务端仓库的副本不会被部署**
  （2026-11-26 踩坑实录：华为安卓 category 支持改了服务端仓库副本，
  连续上传 3 次本仓库旧副本，线上一直是旧代码）。`univerify-exchange` 同理。
- 点击跳转由本端解析 `payload` 处理：`resolvePushUrl()` 支持 `payload.url` 直达，
  或 `relatedType` + `relatedId` 组合（与站内通知路径约定一致）。后端传的 `ClickURL` 会落在 `payload.url`。
- 真机验证**离线通知**必须用**含 uni-push 模块的自定义基座或云打包**安装，标准 HBuilder 运行基座没有厂商通道。
  但基座**能**取到 2.0 的 cid、能上报后端（`uni.getPushClientId` / `uni.onPushMessage` 都在），
  所以「库里没有该设备」不能直接归因为「基座不支持」。
- `offline:true` 还需在 DCloud 后台配置厂商通道（华为/小米/OPPO/vivo），未配置时 App 被回收后基本收不到。
- **云函数返回 `errCode:0` ≠ 设备已收到**：它只代表任务入队。判断送达要看 logcat 里有没有
  uni-push **2.0** 的连接建立日志、以及系统通知栏里有没有对应通知。
- `usePush.ts` 现在**不静默失效**：`initPush()` / `getPushClientId()` / `syncPushToken()`
  都会打出失败原因（同一原因只打一次），启动时还会打一行 `[App] push capability`。
  排查推送先看这几行日志，不要靠猜。
- 完整的真机联调方法、证据链与当前阻塞点见
  **[`docs/device-push-test.md`](docs/device-push-test.md)** 与
  **[`docs/unipush-offline.md`](docs/unipush-offline.md)**。
- `stores/user.ts` ↔ `composables/usePush.ts` 的循环依赖已断开：后者改为
  `await import('@/stores/user')` 惰性引入。新增代码保持这个结构，不要在顶部静态 import。


### 推送修复要点（鸿蒙 / 安卓，2026-11-20）

- **通知权限（2026-11-20 终版策略：启动不申请，常驻卡片按需申请）**：
  uni-push 的 `uni.onPushMessage(cb, { requestPermission: true })` 只在
  **Android 13+** 有效，鸿蒙上是空操作（实测注册后 `notificationAuthorized`
  仍是 `'not determined'`、系统弹窗从未出现）。
  ⇒ 现已**不在启动/登录时申请任何通知权限**（不传 requestPermission、
  也没有站内授权弹窗），统一由常驻的「系统推送提醒」卡片
  `components/PushRemindEntry`（首页 / 活动详情 / 订阅管理 / 个人中心）
  承担提醒与申请：
    · 卡片按三项判定「全部满足」：系统通知权限（`getSystemPermission`）、
      App 内推送总开关（后端 pushEnabled）、小米订阅提醒
      （仅小米/红米/POCO 设备，`isSubscribed()`）；
    · 点击时按缺口逐个补：权限走 `ensureSystemPermission`
      （可申请 → 系统弹窗；鸿蒙用 UTS 插件 `uts-harmony-notify` 的
      `notificationManager.requestEnableNotification`；已永久拒绝 → 「去设置」），
      后端开关 → `updatePushEnabled(true)` + `syncPushToken()`，
      小米订阅 → `requestXiaomiSubscribeWithConfirm`（先弹预告 modal
      说明「系统将弹授权框、拒绝也烧额度」，用户确认后才真正发起；
      每月 2 次额度，用完引导去设置）；
    · 系统通知权限若在**本次点击中**刚被授予，流程到此为止、提示
      「再点一次开启」—— 不在同一次点击里连环弹小米授权框
      （两个系统弹窗连出，用户极易在第二个框习惯性点拒绝而白烧额度）。
    · 小米设备判定在 `isXiaomiSubscribeSupported()` 里（平台 Android +
      品牌含 xiaomi/redmi/poco）：⚠️ 只看 Android 不够 —— unipush 全量
      内置 xmp，OPPO/vivo/华为机上 native 能力探测一样是 true，
      但发起订阅只会回 -100，且 `readSystemSubscribeState` 在非 MIUI 上
      查不到 mipush 渠道会误报 disabled（卡片永远显示缺小米订阅、
      还会把假状态上报服务端）。
    · 通知管理页（`pages/profile/notifications.vue`）除系统权限行外，
      小米设备还有「订阅提醒（小米）」渠道状态行：可申请时按钮为
      「开启」（同样走 WithConfirm 预告），已开/额度用完/老基座为
      「去设置」（`openXiaomiReminderSettings` 自动选跳渠道设置或 App 权限页）。
    · 全满足 ⇒ 内容页整块隐藏（`hide-when-satisfied`），
      **个人中心常驻**并显示「管理提醒」进通知管理页；
    · 组件必须始终挂载（内部 v-if 隐藏），onShow 时调 `refreshState()`
      同步系统设置里的改动。
  ⚠️ 鸿蒙系统授权弹窗**终身只弹一次**，denied 后只有「去设置」一条路，
  不要在任何启动路径上浪费这次机会。
  ⚠️ 原 `NotificationPromptModal` / `promptIfNeeded` / `hasNotifPrompted`
  已随本策略删除，不要再加回启动/登录弹窗。
- **点击通知不跳转**：厂商通道的 `click_type=startapp` 语义是「只启动应用、不带跳转参数」
  ⇒ 点通知只打开 App，跳不到活动详情（**鸿蒙与安卓都中招**）。
  云函数默认点击形态已改为 `both`（intent + payload 双写）；⚠️ 云端环境变量
  `UNIPUSH_CLICK_TYPE` 优先级更高，云端若配着 `startapp` 会覆盖默认值
  （云函数会在 warnings 里提示）。鸿蒙段额外带 `payload`（鸿蒙不支持 intent）。
  客户端兜底：`handleClickOnce` 拿不到 payload 时**进消息中心**
  （`fallbackToNotificationCenter`），覆盖所有品牌与所有通道形态。
  ⚠️ 消息中心路径是 `/pages/profile/messages`（**不是** `/pages/profile/notifications`
  —— 那是「通知管理」开关页，进去只有一堆开关、看不到任何通知正文，
  正好让「丢了 payload 的推送点击」这个主场景落空）。
  ⚠️ **不要**改成「跳最新一条未读」：那会把用户带到**另一条**通知的活动上（误导），
  且那个活动可能已下架 ⇒ 落到打不开的详情页。
  `resolvePushUrl` 在「无 relatedId」或「relatedType 未知」时同样返回消息中心路径。
- **活动已下架**：推送指向的活动可能已下架 ⇒ 详情页取不到数据。
  活动详情页新增空态 + 「查看消息中心」按钮
  （`pages/event/detail.vue` 的 `goNotificationCenter`），不留空白页。
  ⚠️ 空态**只能渲染一处**：旧的 `v-else`「活动信息不存在」与新空态曾**同时**出现
  ⇒ 屏幕上两段互相矛盾的文案 + 一个按钮。现在合并进同一个 `v-else` 块
  （`loading` → "加载中..."；否则 → "活动不存在或已下架" + 按钮）。
  ⚠️ 文案不下「已下架」的定论：接口失败（网络抖动）也会走到同一个空态。
- **角标只增不减**：服务端每条消息都带 badge +1（云函数安卓 HW 段 / 鸿蒙段各一处），
  而 App 内「清空全部消息」只删服务端数据 ⇒ 系统角标不降。
  现由 App 端用**服务端未读数**覆盖：鸿蒙 `uni.setAppBadgeNumber(n)`（仅鸿蒙支持，0 = 清除）、
  安卓/iOS `plus.setBadgeNumber(n)`；在 `fetchUnreadCount` 成功后、`unreadCount` 变化、
  `clearAll` / `markAllRead` 成功后同步。
- **云函数的布尔开关一律写死，不做环境变量**（2026-11-20）：
  `DIRECT_NOTIFICATION` / `USE_TASK_MODE` / `FORCE_NOTIFICATION` /
  `ALLOW_LEGACY_FALLBACK` / `PAYLOAD_ENCODE` 五个技术开关的正确值是**唯一**的，
  配错就是「日志全绿 + 回执 successed_offline + 用户啥也收不到」的静默故障
  ⇒ 直接写成代码常量（云函数 `unipush-send/index.js` 的常量区）。
  只保留多值调试开关的环境变量入口：`UNIPUSH_STRATEGY_DEFAULT`（默认 1）、
  `UNIPUSH_CLICK_TYPE`（默认 both）。
  ⚠️ **部署时必须删掉云端残留的 `UNIPUSH_CLICK_TYPE=startapp`**：环境变量优先级
  高于代码默认值，不删的话本次 `both` 修复不生效（只会在 warnings 里留一行提示）。
  云函数侧真正必填只有 **APPID / SECRET**（+ 调试用的 DEBUG_SECRET）；
  `UNIPUSH_XM_CHANNEL_ID` / `UNIPUSH_XM_TEMPLATE_ID` 可留作兜底
  （服务端每次都会带这两个值 ⇒ 云函数侧兜底实际不触发）。
- **小米模板参数不要用环境变量配**（2026-11-20 更正）：
  `UNIPUSH_XM_TEMPLATE_PARAM` **不该配**，同理
  `UNIPUSH_XM_TEMPLATE_ARTIST/VENUE/CANCEL/UPDATE/SUMMARY/HOT/AUDIT_*` 也不用配。
  原因：**服务端已经按模板形状自动生成配套参数**
  （`../idoltrail-server/internal/service/notification_xiaomi.go` 的 `resolveXMTemplateVars` /
  `BuildXMTemplateVars`）：M 开头模板用 `{$keywords1$}{$keywords2$}`，
  P 开头用 `{$name$}{$date$}` / `{$msg$}{$reason$}` 等**具名**形状，
  模板 id 本身也有内置默认（`xmTemplateID(envValue, fallback)`，
  默认值全是小米后台已报备过的 id）。
  ⇒ 配一个通用 env 兜底反而危险：选到 P 开头模板时**变量名对不上**，
  小米侧照样拒收（比"缺参数"更隐蔽：看着配了却无效），
  而且 env 兜底**不经过**云函数的 `sanitizeTemplateParam` 净化（去 emoji / 长度 1~128）。
  ⇒ 分工原则：**凭据/报备 ID 走 env；行为开关写死；模板变量由服务端按模板形状生成。**
- **旧 cid 堆积**：鸿蒙上 device_id 每次冷启动都可能变 ⇒ 同一台设备在 `user_devices` 里堆多行，
  下发时旧 cid 全被当目标（实测一次 `target_n=11`，其中 7 个是同一台机器的历史 cid）。
  现：App 上报 push-token 时补设备指纹（device_type/device_model/os_version/app_version），
  服务端 `SavePushToken` 作废「同指纹且超 1 小时未活跃」的旧 cid，
  `ListPushTargets` 同指纹只保留最近活跃的一条；存量由 migration `0086` 清理。
  ⚠️ **指纹去重只对鸿蒙生效，且必须带 1 小时活跃窗口**（2026-11-20 修正）：
  指纹 = 机型 + 系统版本 + 平台 + 设备类型，而「同型号 + 同系统版本」的两台手机
  指纹**完全相同**（家庭共用/双机很常见）⇒ 无差别去重会让另一台**静默收不到**推送
  （且与 `SavePushToken` 的窗口口径不一致，属于对旧行为的回归）。
  安卓/iOS 恢复旧行为（每台设备都推）；鸿蒙侧同指纹的另一条若仍在活跃窗口内
  ⇒ 判为「另一台此刻正在用」⇒ 两台都推。判定收敛在 `shouldSkipSameFingerprint()`。
  ⚠️ **鸿蒙上 `device_model` 取不到**（`getSystemInfoSync().model` 为空，鸿蒙无 plus 运行时），
  指纹靠 `os_version`（如 `OpenHarmony-7.0.0.105`）区分 ⇒ 同版本双机指纹相同，
  靠上面的活跃窗口兜底。发版后查 `user_devices` 的 `device_model` / `os_version`
  两列确认非空。

### 鸿蒙通知权限：为什么安卓有「申请弹窗」而鸿蒙没有（2026-11-20 修）

**现象**（云真机日志 `2026-11-20 13_30_08.log`）：
- 全日志 `requestEnableNotification` / `requestNotificationPermission` **0 命中**
  ⇒ App 从未调用过鸿蒙的通知授权 API；
- 用户是**自己手动**去设置里开的：
  `13:29:24 Settings → systemui_notification_settings` →
  `13:29:25 通知管理` → `13:29:29 NumBadgeManager onEnabledNotificationChanged … enable: true`
  （同一时刻还有 `Ans: BannerControl com.idoltrail.app.hm, notification not allowed.`）
- 推送链路本身**没问题**：13:29:55 HMS 推送正常展示、13:30:00 点击拉起 App
  ⇒ 缺的只是「通知权限」。

**根因**：`src/utils/privacy.ts` 里通知权限的三件套
（`requestNotificationPermission` / `ensureSystemPermission` / `openAppAuthorizeSetting`）
**全部被 `#ifdef APP-PLUS` 包住**，而 `APP-PLUS` 在鸿蒙编译时**不成立**
⇒ 鸿蒙编译后：
- `ensureSystemPermission` 走 `#ifndef APP-PLUS` 分支 → **恒 `resolve(true)`**
  ⇒ 「开启通知」按钮点了等于「已授权」，既不弹系统框、也不弹那句
  「未授予通知权限，将无法收到提醒」的 toast；
- `openAppAuthorizeSetting` 整个函数体被剔除 → **空函数** ⇒ 「去设置」点了没反应；
- `querySystemPermission` 同理恒 `null` ⇒ 状态也查不到。

**⇒ 结论：不是「鸿蒙没有这个逻辑」，是这段逻辑被条件编译整块剔除了。**

**修法**（已落地）：
1. 「所有 App 端都要跑」的逻辑一律用 `#ifdef APP`
   （`APP-PLUS` 只给 `plus.*` 原生 API 用）。⚠️ 官方宏表确认：
   `APP` = 安卓/iOS/**鸿蒙**，`APP_HARMONY` = 仅鸿蒙，`APP_PLUS` = 仅安卓/iOS。
   编译器实现见 `node_modules/@dcloudio/uni-cli-shared/dist/preprocess/context.js`
   （`platform === 'app-harmony'` → `APP = true; APP_HARMONY = true; APP_PLUS = false`）。
2. `querySystemPermission` 去掉 `#ifdef APP-PLUS`：`uni.getAppAuthorizeSetting`
   **鸿蒙也有实现**（内部用 `notificationManager.isNotificationEnabledSync()` 填
   `notificationAuthorized`）。⚠️ DCloud 那个实现有 bug：通知关闭时返回的是
   `'not determined'` 而不是 `'denied'` ⇒ 我们的判定必须按「是否等于 'authorized'」，
   不能按「是否等于 'denied'」。
3. 新增 UTS 插件 `src/uni_modules/uts-harmony-notify`：
   鸿蒙的通知权限**不是** abilityAccessCtrl 的 user_grant 权限，
   `uni.requestSystemPermission` 对它无效；唯一入口是
   `notificationManager.requestEnableNotification(context)`（系统「允许通知」弹窗）。
   插件的 app-harmony 实现直接调它，安卓/iOS/H5 是空实现。
   插件的 `@dcloudio/uni-app-runtime` 依赖由编译器自动写进
   `build-profile.json5` 的 `arkOptions.runtimeOnly`，不用手写。
4. `openAppAuthorizeSetting` 去掉 `#ifdef APP-PLUS`：
   鸿蒙**也有** `uni.openAppAuthorizeSetting`（DCloud 运行时实现：拉起
   「设置 → 应用信息 → 本应用」页，页里有通知开关）⇒ 鸿蒙用户被拒绝后仍有自救路径。
   安卓的 plus.android 兜底单独抽成 `openAndroidAppSettingFallback()`
   （**避免条件编译嵌套**）。

**⚠️ 鸿蒙的系统弹窗一辈子只弹一次**：用户点「禁止」后系统不再弹
（错误码 1600004）⇒ 申请失败时**只能**引导去系统设置，不能反复重试。

**验证手法**（编译产物 grep，别看 console 文案——生产构建开了 `drop_console`）：
```bash
uni build -p app-harmony --mode=prod
# 期望：harmonyos / requestHarmonyNotifyPermission / uts-harmony-notify 都 >0，
#      POST_NOTIFICATIONS = 0（安卓分支被正确剔除）
```

## 消息推送逻辑（站内消息 + 系统推送）

- **站内消息与系统推送共用一张 `notifications` 表，但口径完全不同**：
  站内消息（消息中心）不限量、只限本人可见；系统推送（uni-push 通知栏）**默认也不限量**
  （`UNIPUSH_DAILY_LIMIT` 默认 **0 = 不限**；限流按用户计数，会把用户最关心的
  偶像改期一并丢掉，2026-11-10 已取消默认限流，确需限流时用环境变量显式开启）。
- 城市订阅**只推** `new_event` + `event_cancel`；时间/场地/信息变更只推给**活动订阅者**。
  未发布（`DRAFT`）活动不发通知，`event_cancel` 豁免。
- App 端「清空全部消息」依赖后端新接口 `DELETE /notifications`，
  **后端没部署前该按钮会失败并回滚**（不会丢数据）。发布顺序见
  **[`docs/message-push.md`](docs/message-push.md)**。

## 开票提醒（场次开售时间 + 站内/系统推送 + 本机闹钟）

一条活动可以有**多轮开票**（预售 / 补票 / 二次开售）。开票时间挂在**场次**上。

### 数据与口径

| 层 | 位置 | 说明 |
|---|---|---|
| 表 | `event_session_sales`（migration 0120） | `local_minute` = **场馆当地时间** `YYYY-MM-DD HH:mm`；`sale_at` = UTC Unix 秒（调度用） |
| 时区 | 服务端 `timezone.ForPlace(place_id, country, city)` | 场馆当地时间 → 绝对时刻；跨时区活动不偏移 |
| 载荷 | `SubmissionSessionPayload.sale_times` | **session 级**的 `[]string`，与 `sessions[].times[]`（演出时间点）**不是一回事** |
| 通知类型 | `ticket_sale_reminder` | 站内 + 系统推送 + 本机闹钟共用 |

⚠️ **本地时间 ↔ 绝对时刻必须双向写清**：
`local_minute` 是给运营/用户看的墙上时间，`sale_at` 是给调度用的绝对时刻。
两者**不经过设备时区**（App 端 `ticketAlarmPlan` 只用 `sale_at`）。

### 服务端的两轮提醒与可靠性

- 触发时刻：开票前 **24 小时**（`day_done`）与 **1 小时**（`hour_done`）。
- ⚠️ **站内信与系统推送的完成标记是分开的**（2026-12-18 上线前修）：
  | 列 | 含义 | 何时写 |
  |---|---|---|
  | `day_done` / `hour_done` | 站内信**已写入** | 与写站内信**同一事务** ⇒ 天然不重复 |
  | `day_pushed` / `hour_pushed` | 系统推送**已外发** | 外发**完成之后**写 |
  ⇒ 进程在「站内信已写」与「推送已发出」之间挂掉时，`*_pushed` 仍是 false，
  下一轮 worker 的 `retryPending` 会**只重发推送**（不重写站内信）。
  ⇒ 改这两个字段的语义前先读 `internal/repository/ticket_reminder.go` 的注释。
- 触发窗口容差 **10 分钟**（`saleTolerance`）：窗口 `[end-10min, end]` **只向后延、不提前**
  （`end = now + lead`）⇒ worker 抖动漏跑一分钟不会永久错过，也不会提前打扰。

### 本机闹钟（UTS 插件 `uts-sale-alarm`）

- App 端入口：`src/utils/ticketAlarms.ts`
  （`setAlarmOwner(uid)` / `syncTicketAlarms()` / `clearTicketAlarms()` / `openAlarmSettings()`）。
- ⚠️ **排程窗口必须 ≥ 1 天**（服务端 `alarmWindow = 24h`）：
  设备闹钟要**提前排好**，App 关闭后系统闹钟才会响。
  若后端只在「开票前 5 分钟内」才把这轮开票发给设备，
  用户必须**恰好在那 5 分钟内打开过 App**，闹钟才排得上 ⇒ 功能形同虚设。
- 三端实现与条数上限：
  | 端 | 实现 | 上限 | 权限 |
  |---|---|---|---|
  | Android | `AlarmManager.setAlarmClock`（无精确闹钟权限时降级 `setAndAllowWhileIdle`） | 100 | `SCHEDULE_EXACT_ALARM`（**特殊权限**，要去设置授权）+ `RECEIVE_BOOT_COMPLETED`；`POST_NOTIFICATIONS` 在 `src/manifest.json` |
  | 鸿蒙 | `reminderAgentManager.publishReminder`（`REMINDER_TYPE_TIMER`） | 30 | `ohos.permission.PUBLISH_AGENT_REMINDER`（在 `harmony-configs/entry/src/main/module.json5`） |
  | iOS | AlarmKit（iOS 26+），回落 `UNUserNotificationCenter` | 64 | 系统通知授权 |
- 状态值：`ok` / `partial`（超出上限）/ `permission`（缺精确闹钟权限）/ `error` / `notification`（iOS 走本地通知）。
  `src/pages/profile/notifications.vue` 按状态给对应文案与「去授权 / 同步」按钮。
- ⚠️ **iOS 的原生混编绑定方式尚未验证**（本机无 macOS，跑不了 iOS 云打包）：
  上架 iOS 前必须先做一次 iOS 云打包，确认 `TicketSaleNative` 能被链接。

### 守卫

- `npm run check:ticket-alarms`（`scripts/check-ticket-alarms.mjs`）校验
  `src/utils/ticketAlarmPlan.ts` 的时刻计算（提前 5 分钟、去重、已过期不排）。
  **已串进 `build:app` / `build:app:debug` / `build:app-android` / `build:app-ios`**。


## 用户情报上传（快速上报 / 结构化上报 / 信息修正）

用户上报演出线索有**三条通道**，并存：

| 通道 | 页面 | 载荷 | 审核落地 |
|---|---|---|---|
| **快速上报**（老通道，给赶时间的用户） | `/pages/event/submit` | ≤3 张海报图 + 标题(选填) + 说明(≤500 字) | 运营点「转为活动草稿」→ 建 `events` 草稿 → 运营补齐场次与偶像后发布 |
| **结构化上报**（分步向导） | `/pages/event/submit-detail` | 偶像 / 场馆 / 场次等结构化字段 | 运营点「通过并入库」→ **按类型**落到对应业务表 |
| **信息修正**（字段级 diff） | `/pages/correction/index` | 勾选要改的字段 + 新值 + 原因 + 证据 | 运营在审核台逐项勾选采纳 → 写回被修正记录 + 记变更历史 |

**五种情报对象类型**（`target_type`）：

| 值 | 含义 | 审核通过后 |
|---|---|---|
| `''` | 快速上报（legacy） | 建活动草稿（`DRAFT`），运营再发布 |
| `event` | 新建活动 | 建 `events`（**草稿**）+ 偶像 + 场次 + 时间点 |
| `event_session` | 给**已有活动**加场次 | 挂到目标活动上，**立即生效** + 通知订阅者 |
| `artist` | 新建偶像 | 建 `artists` + `artist_detail`，立即可见 |
| `venue` | 新建场馆 | 建 `places`，立即可见 |
| `correction` | 改一条**已有记录**的字段（活动 / 场次 / 偶像 / 场馆） | 按 `record_type` 写回对应表 + 通知订阅者 |

### 信息修正的字段白名单是安全边界

- 权威在**服务端** `../idoltrail-server/internal/pkg/enum/submission_fields.go`；App 侧副本是
  `src/constants/submissionMeta.ts` 的 `CORRECTION_FIELDS`；admin-web 只维护字段**中文标签**
  （`constants/index.ts` 的 `CORRECTION_FIELD_LABELS`）。
- 白名单**刻意不含** `events.status`（发布是运营红线）、各表主键、`sort_score`、
  参演偶像列表（列表型改动要走「新建活动 / 加场次」）。
- 三份必须一致，由 `npm run check:event-contract` 逐字段机器校验。
  脚本会依次探测 `../idoltrail-server` 与 `../idoltrail-server-main`；本机使用后者，
  CI 只 checkout App 时会明确提示跨仓检查跳过。

### 审核结果回执（App ↔ 运营后台闭环）

- 运营三条动作（`convert` / `apply` / `reject`）**都会通知投稿人**（站内 + 系统推送），
  驳回必带原因；小米走独立「情报进度提醒」channel `167030` + 审核进度模板 `M12854`/`M12855`。
- 通知 `relatedType="submission"` ⇒ App 跳「我的情报」回执页。
  ⚠️ 服务端 `noticePagePath` 会下发 `payload.url=pages/profile/submissions`，而客户端
  `resolvePushUrl` **优先用 `payload.url`** ⇒ 只改客户端的 `relatedType` 分支不生效，
  两端必须一起改。
- `GET /submissions/mine` 对**场次级修正**会反查 `event_sessions.event_id` 下发 `event_id`
  ⇒ App「查看这条记录」必须读 `event_id`，**不能**拿 `target_id`（那是场次 id）当活动 id。

- **可见性红线**：未审核前用户数据只进服务端 `event_submissions` 表，
  **不进** `events` / `artists` / `places` ⇒ 其他用户看不到。审核通过才写正式表。
- **入口**（2026-12 收敛）：
  - **所有「上传情报」入口统一进 `/pages/event/submit-detail` 的「类型选择页」**
    （个人中心「上传情报」、贡献榜、友人帐主页都改指这里）；
    那页第一屏就是「新建活动 / 给已有活动加场次 / 新建偶像 / 新建场馆」四个入口，
    外加一张「快速上报」卡（进 `submit.vue`，拍海报那条路）与一张「我的情报」卡。
  - **「我的情报」（回执列表 `/pages/profile/submissions`）的入口只在上传情报链路里**
    （两个上传页的导航栏 + 类型选择页首屏卡片）。个人中心一级菜单**刻意不放** ——
    那里只留高频操作，避免把「上传情报」这类转化入口挤下去；
    代价是用户必须先点「上传情报」才看得到自己的历史情报。
  - **提交成功后一律 `uni.redirectTo` 到「我的情报」**（三条通道一致）。
    ⛔ 不能用 `goBackOrTab`：它是「页面栈 >1 就 `navigateBack`」，而用户几乎总是
    从别的页面 navigateTo 进来的（栈 ≥2）⇒ 提交后只会退回上一页，永远看不到回执。
  - ⚠️ **`submit.vue` 顶部不再有「想填得更详细？」的入口卡**：
    两页互相指向、职责重叠，用户要绕一圈才知道该填哪种；现在改成单向
    （类型选择页 → 快速上报）。
  - 活动详情页底部的「发现遗漏？补充这场活动的其他场次」→
    `/pages/event/submit-detail?type=event_session&eventId=<id>`（直达「选择活动」那步）；
  - 向导页内也能搜已有活动（`EntityPicker`）。

### 从库选择：能看详情，偶像重名不再靠猜（2026-12）

`EntityPicker` 的结果行右侧有「详情」按钮，点开在行内展开：

| kind | 详情来源 | 展示 |
|---|---|---|
| `artist` | `GET /artists/{id}`（`relations: 'none'`） | 头像、国别、类型、性别、活动地区、别名、简介 |
| `venue` | **没有单查接口** ⇒ 按城市列一次（`venueApi.listByCity`）再从里面挑 | 城市、国别、类型、地址、相关演出数 |
| `event` | `GET /events/{id}` | 城市、活动类型、演出日期范围 |

- ⚠️ **偶像重名是常态**（不同国家 / 同名的不同组合 / 本名 vs 艺名）⇒
  只看「名字 + 国别 · 类型」没法确认是哪一个 ⇒ 必须能展开看头像与别名。
- 「详情」按钮的点击**不能触发行选中** ⇒ 用 `utils/event.ts` 的 `stopProp` 在脚本里
  挡冒泡（App 端没有 `.stop` 修饰符）。
- 详情拉不到**不影响选中**（面板显示「暂无更多资料」，照样能点行选中）。

### 新建场馆：城市 → 名称 → 地址（2026-12）

- **表单顺序改成「城市 → 名称 → 地址」**（`VenueFieldCard`）：场馆的唯一键是
  「名称 + 城市」，城市又是活动筛选的那把钥匙 ⇒ 先定城市再填名称，
  也避免先写完名称才发现城市选错。
- **地址必填**（`addNewVenue` + `validateStep` 的 `venue` 分支）：同名场馆靠地址区分，
  没有地址运营无法判断是不是同一个场馆。
- ⚠️ 校验顺序必须与表单顺序一致，否则用户填完地址被拦在「城市没选」上。

### 新建偶像：必填项 + 默认值 + 颜色 + 风格标签（2026-12）

`ArtistFieldCard`（`target_type=artist` 步骤）的表单口径：

| 字段 | 必填 | 默认值 | 说明 |
|---|---|---|---|
| 名称 | ✅ | — | |
| 国籍 | ✅ | `CN`（中国） | `CountryPickerField` 选的是 ISO 两位码 |
| 类型 | ✅ | `Person`（个人） | `ARTIST_TYPE_OPTIONS` |
| 性别 | ✅ | `Female` | `ARTIST_GENDER_OPTIONS` |
| 主题色 | — | 空串 = **自动** | 12 色预设板（`ARTIST_THEME_PALETTE`，与后台 Web 同一组）；空串 ⇒ 服务端/客户端按 `artist_id` 哈希自动分配浅色 |
| 风格（tag） | — | 空 | **多选**；取值 = 活动的风格同一套 code（App 侧 `src/constants/genres.ts` 的 `GENRES`），服务端落 `artist_genres` 表 |

- ⚠️ **「tag」= 偶像的风格（genres），不是 `artist_detail.tags`**：
  `artist_detail.tags` 是历史遗留的自由文本列，本工程**不用它**；
  偶像的 tag 与活动的 `event_genres` 同源（同一套 code 白名单 `event_genre_ref`），
  后台已有 `PUT /admin/artists/:id/genres` 整表覆盖接口。
- **校验顺序必须与表单顺序一致**：名称 → 国籍 → 类型 → 性别（`validateStep` 的 `artist` 分支）。
- **默认值只在服务端「宽松」**：服务端 `validateArtistPayload` 仍允许 type/gender/country 为空
  （老版本 App 还在投稿，强校验会打断它们）；必填只在新版 App 端做。
- 老草稿（`fans:submission:draft:v2:*`）没有 `theme_color` / `genres` ⇒
  恢复草稿时要补默认值，否则 `modelValue.genres.includes` 会炸。

### 向导的步骤编排（2026-12 重构，第二次）

用户视角的顺序：**选类型 → 活动基础信息 → 场次数据 → 预览 → 提交**。

| `target_type` | 步骤（`STEPS`，见 `submit-detail.vue`） |
|---|---|
| `event` | `event`（活动基础信息）→ `sessions`（场次数据）→ `preview` |
| `event_session` | `target`（选活动）→ `sessions`（场次数据）→ `preview` |
| `artist` | `artist` → `preview` |
| `venue` | `venue` → `preview` |

**为什么这么排**：与 **admin-web 的「新建活动」录入**对齐 —— 运营那边是
「基础信息（含参演偶像 / 流派标签）一张表 → 场次管理」，App 端曾经多插了一步
「偶像与场馆」，用户要先备实体才能填活动，顺序与运营的直觉相反。

**「偶像与场馆」这一步已删除**，两块内容各自归位：

| 原位置 | 现位置 | 理由 |
|---|---|---|
| 参演偶像 | `event` 步（活动基础信息里） | admin-web 的新建表单里偶像与基础信息同屏提交 |
| 流派标签 | `event` 步（活动基础信息里） | 同上；载荷走 `payload.genre_codes`（服务端已支持，留空则按参演偶像推导） |
| 场馆清单 | **场次里直接选** | admin-web 的场次弹窗里场馆就在场次表单内（`place_id` 下拉 + 场馆名称 + 地址） |

⚠️ **场馆清单的数据结构没变**：选中的场馆仍然收进 `payload.venues[]`、
场次仍然用 `venue_index` 引用（载荷契约与服务端完全不变）。
只是「清单」从**独立一步**变成**藏在场次里**（`upsertVenue()` 按 `place_id` 去重），
用户不用再单独备一遍，同一新场馆被多场引用时也照样只建一次档，
不会撞 `uk_places_name_city`（同城同名唯一键）。

⚠️ **场次里选场馆时不要排除已选过的场馆**：巡演常见「同一场馆连演好几场」，
排除掉就选不到同一个场馆了（去重交给 `upsertVenue`）。

### 购票入口（活动级，2026-12 新增）

App 的情报向导在「场次数据」步多了一块**购票入口**（名称 + 链接，可多条）。

⚠️ 它是**活动级**的，不是场次级：服务端 `event_tickets` 挂��活动上
（一活动多行：大麦 / 猫眼 / 主办方小程序同时开票），App 详情页也是一张平铺列表。
巡演多城各用各的链接时，**把场次名写进 name**（「北京站 · 大麦」）。

| 层 | 位置 | 说明 |
|---|---|---|
| 载荷 | `payload.tickets[]` | `{name, url}`，与 `event_tickets` 同构 |
| 校验 | 服务端 `service/submission_payload.go` 的 `normalizeSubmissionTickets` | 名称与链接**成对**、链接必须 http(s)、超长按**字符**裁剪（`name` 64 / `url` 500，utf8mb4 按字节裁会乱码）；**不合法的条目丢弃而不报错**（一条坏链接不该把整条情报拒掉） |
| 落库 | 服务端 `repository/submission_apply.go` 的 `createTicketsTx` | 写 `event_tickets` |
| 合并 | `model.MergeSubmissionPayload` | 运营没改 ⇒ 保留用户提交的；运营改了 ⇒ 整体替换 |
| 审核台 | admin-web `views/crawler` 的「购票入口」区块 | **必须可编辑**：服务端会跳过不合法条目，运营要能在这里改对 |

⚠️ App 端提交前也要校验（名称/链接成对 + 链接必须 http(s)），
否则用户填错要到审核台才看得见。

### 载荷形状：场馆在「素材层」，场次只引用下标

| 字段 | 含义 |
|---|---|
| `payload.venues[]` | **已备场馆清单**：`place_id` 非空 = 库里已有的；空 = 用户本地新建的（审核通过才建档）。下标即 `venue_index` 的取值范围 |
| `payload.sessions[].venue_index` | 场次引用 `venues` 的下标；`-1` = 未选场馆 |

⚠️ **场次上不再有 `place_id` / `place_name` / `new_venue`**（2026-12 移除）：
场馆名写在 `places` 表里，`event_sessions.place_name` 只是冗余列；
把场馆名放在场次里会出现「两个场次填了同一个新场馆 → 建两次 → 撞唯一键」。

- **服务端**：`../idoltrail-server/internal/model/submission_payload.go`（载荷结构）、
  `../idoltrail-server/internal/repository/submission_apply.go`（单事务落地）、
  `../idoltrail-server/internal/service/submission_apply.go`（缓存/索引/通知副作用）、
  migration `0106_add_submission_structured_payload`（`target_type` / `target_id` / `payload` 等 7 列）。
  审核入口：`POST /api/v1/admin/submissions/:id/apply`（admin-web「投稿审核」页 `/crawler`）。
- **App 端**：
  - 向导页 `src/pages/event/submit-detail.vue`：**单页 + 步骤条**（不是多页路由），
    切步不丢数据；步骤条 `src/components/SubmitSteps`；
  - 选已有偶像/场馆/活动：`src/components/EntityPicker`（走公开的 `/search/*` 接口）；
  - 场馆表单：`src/components/VenueFieldCard`（新建场馆 / 「新建场馆」情报共用）；
  - 预览：**直接复用活动详情页**（`/pages/event/detail?preview=1`）——
    详情页识别 `preview=1` ⇒ 从本地快照取草稿 ⇒ 映射成详情页的数据结构渲染，
    **不请求服务端、不埋点**，服务端相关的区块（收藏/点赞/最近更新/购票/须知/
    通知入口/免责声明）自动隐藏。
    ⚠️ **不要另写一个「像详情页」的预览卡片** —— 那样预览跟真实效果不一致，
    预览就失去意义（曾写过 `EventPreviewCard`，已删）。
    ⚠️ **例外**：`artist` / `venue` 两类**没有活动详情页可预览** ⇒ 就地渲染资料卡
    （硬套活动详情页会渲染出一个无场次、无艺人的空活动）。
    映射逻辑：`src/utils/submissionPreview.ts`（草稿的场次是扁平的
    `{date, start_time}`，详情页的场次是 `times: [...]`，在这里抹平）。
    ⚠️ **购票入口在预览里要显示**（草稿填了就得看得见），
    但**不可点**（点了会跳出 App，用户还以为提交了）—— 见 `detail.vue` 的购票区块。
  - 场次卡：`src/components/SessionFieldCard`（字段顺序 **城市 → 场馆 →
    演出时间 → 地址 → 状态**；场馆用**可点行**打开 `EntityPicker` 从库里挑，
    挑完自动带出城市与地址）；
  - 草稿：`src/utils/kv.ts`（**异步** `uni.setStorage`，App 端禁同步 API），
    key `fans:submission:draft:v2:<userId>`（**按用户分区**：草稿里有证据图与
    用户填的内容，不分区则同设备换账号能看到上一个人的情报），
    切步/退出时保存，下次进入自动恢复；
  - 查重：同活动同日期已有场次 → 橙色提示（不硬拦），服务端 apply 时再兜底拦一次。
- ⚠️ **城市一律走 `CityPicker`**：只有它产出的英文写法才是库内真实写法，
  手打城市名会让 `?city=` 筛选一条都筛不出来。
- ⚠️ **场次的城市必须与场馆所在城市一致**：`event_sessions.city` 决定这场演出
  出现在哪个城市的筛选里，而场馆（`places.city_id`）是另一套字段、不会互相纠正
  ⇒ **选了场馆之后，城市直接被锁定成场馆所在城市**（`SessionFieldCard` 的
  `venueLocked`：只读展示、不给 CityPicker 入口）。
  与其事后提醒「场馆在 A 城，这场填的是 B 城」，不如**不给改出冲突的机会**；
  没选场馆时城市才可手选。
  挑场馆时城市是从**搜索命中的 `city`** 带出来的（服务端保证命中带 `city`/`city_id`，
  索引陈旧时会现查 MySQL 补）。
- ⚠️ **场次名默认由城市名推导，但允许改写**（2026-12-13 起只读 → **2026-12-18 改为可改**）：
   提交时 `session_name = 草稿里的 session_name || city_label || city`
   （见 `src/utils/submissionSession.ts` 的 `toPayloadSession`）。
   用户认知里「上海那一场」就是场次名；但巡演时「第 1 场 / 第 2 场」这类**分场名**
   是真实需求（同一城市多场），只给城市名会全部撞名 ⇒ 允许**选填**改名，
   留空则回落城市名（老草稿里残留的 `session_name` 也会被用上）。
   ⇒ **场次卡的标题仍然是城市名**（不是「场次名 1」/「场次 1」——
   那是数据库的自增序号，对用户毫无意义）；改名入口是卡片里的可编辑字段。
- ⚠️ **结束时间默认按时长推算，但允许改写**（2026-12-18）：
   默认仍是「开始时间 + 时长」（时长 picker，60/90/120/150/180/240，
   见 `src/utils/sessionTime.ts` 的 `SESSION_DURATION_OPTIONS`），
   结束时间在**客户端推算**（`endTimeFromDuration(start, duration)`），
   载荷里仍然只送 `start_time` / `end_time`（HH:mm）⇒ **服务端契约不变**。
   ⇒ 新增 `DraftSessionTime.end_override`：用户手填的结束时间**优先**于推算值
   （`toPayloadSession` 里 `tm.end_override || endTimeFromDuration(...)`）。
   清空「散场时间」即回到按时长推算。
   ⚠️ `end_override` 只在**信息修正**模式出现（向导模式 `fields` 为空 ⇒ 全字段表单，
   修正模式 `fields` 非空 ⇒ 只显示勾选的字段）。
- ⚠️ **入场时间（`door_time`）**（2026-12-18 新增）：可选字段，
   载荷 `times[].door_time`（HH:mm），服务端 `event_times.door_time` 落库 ✓。
   同样只在信息修正模式出现。
- ⚠️ **开票时间（`sale_times` / `sale_slots`）**（2026-12-18 新增）：
   - 向导模式：`SaleSlotsEditor`（`src/components/SaleSlotsEditor/index.vue`）填
     `sale_slots[] = {date, time}`，提交时转成 `sale_times[] = 'YYYY-MM-DD HH:mm'`
     （**场馆当地时间**，字符串不经设备时区转换），见 `utils/submissionSession.ts` 的
     `saleMinutes()`；
   - 信息修正模式：`correction/index.vue` 用同一个 `SaleSlotsEditor`，
     提交时 `values.sale_times = saleMinutes(...).join(',')`（逗号分隔，服务端同口径 ✓）；
   - 校验：`saleIssue()` 拦「格式不全」与「同一场次内重复」（正则要求补零 `HH:mm`）；
   - 载荷字段名是 **`sale_times`**（不是 `sale_slots`）⇒ 与服务端
     `SubmissionSessionPayload.SaleTimes` 一致；
   - 服务端会按**场馆时区**（`timezone.ForPlace`）把当地时间解析成绝对时刻存储。
- ⚠️ **时间点以日期为主**：标题行直接写日期（没选写「未选日期」），
  **不再用「第 N 天」**（「第几天」同样是数据库的自增序号）。
- ⚠️ **参演偶像只能从库里选**（2026-12-13）：
  提示词写明「搜索中不存在，请通过 个人中心-上传情报-新建偶像 添加」，
  `EntityPicker` 里的「新建一个偶像」**死按钮已删**
  （`create` 事件全仓无监听 ⇒ 点了什么也不会发生）。
  搜不到时弹层里给的是**指向真实路径的文字指引**，不是假按钮。
- ⚠️ **偶像搜索历史**（2026-12-13）：本地存、上限 **20 条**
  （`src/utils/artistSearchHistory.ts`，key `fans:search:artist:history`）。
  与全局搜索历史（`utils/searchHistory.ts`，上限 10）**分开**：
  全局那份混着活动/场馆的搜索词，偶像页与情报向导要用的是「只含偶像」的。
  `EntityPicker`（kind==='artist'）顶部展示两块快捷区：
  **最近添加过的偶像**（一键加，key `fans:pick:artist:recent`）+
  **最近搜过的词**（一键回填并搜索）。
- ⚠️ **搜索框共用组件**：`src/components/SearchInput`（偶像页 + `EntityPicker` 共用），
  两处长得一样、用起来也一样。⚠️ 输入框必须**常驻 DOM**
  （App 端原生 EditText 不会被立刻回收，残留控件会吃掉整条搜索框的点击）。
- ⚠️ **场次数上限 10**（与服务端 `model.SubmissionMaxStructuredSessions` 对齐），
  前端先拦一道，别让用户填到第 11 个才被服务端拒。
- ⚠️ **提交失败必须看得见**：错误横幅在滚动区顶部 ⇒ 预览步内容长时横幅在屏幕外
  ⇒ 失败要同时给 toast + 把滚动区拉回顶部（`scrollToTop`）。
- ⚠️ 新增枚举/状态文案要**四处同步**（server×2 / admin-web×2 / app+wechat×2），
  由 `scripts/check-event-contract.mjs` 锁住。
- ⚠️ **文案中英双语**：`src/locale/zh.ts` 与 `src/locale/en.ts` 的 `submit.*` 键集必须完全一致
  （ja/ko 不补，vue-i18n 回落 zh-Hans）。

## 埋点（自研轻量 SDK，不引第三方分析 SDK）

链路：`src/utils/analytics.ts` → `src/api/analytics.ts` → `POST /api/v1/analytics/events`
→ 后端 `analytics_events` 表 → admin-web「数据埋点」看板（`/analytics`）。

### 为什么自研

- **隐私合规**：国内应用商店要求「同意隐私政策前不得采集任何数据」。
  第三方 SDK 常在初始化时就上报设备信息，我们没法卡住它的开关；
  自研能对「同意之前一个字节都不上报」给出确定性保证。
- **离线补报**：弱网 / 进程被杀时事件留在本地队列，下次启动再送。

### 硬约束（改代码前先读）

| 约束 | 原因 |
|------|------|
| **同意前不落盘、不上报** | 同意前只允许 `app_launch` / `privacy_consent` 暂存在**内存**，其余事件直接丢弃 |
| **事件名白名单双写** | App 端 `src/constants/analytics.ts` 与后端 `../idoltrail-server/internal/model/analytics_event.go` 的 `AnalyticsEventTypes` 必须一一对应；后端是权威，不在白名单的事件被静默丢弃 |
| **props 只放业务 id 与枚举** | 禁止放手机号、昵称、坐标、完整 IP、画像标签；搜索词只记长度与命中数，不记原文 |
| **上报走统一请求层** | 必须带 `silent: true` + `skipAuthRedirect: true`：埋点失败不弹 toast，token 失效也**不能**弹强制登录框（未登录是常态） |
| **禁止 `await import()`** | App 平台打包要求单文件（`output.format = iife`），动态 import 会触发代码分割，构建直接失败：`UMD and IIFE output formats are not supported for code-splitting builds` |
| **耗时上报用注入式** | `utils/request.ts` ↔ `utils/analytics.ts` 用 `setLatencyReporter()` 注入连接，静态 import 会成环 |
| **上报路径排除自身** | `request.ts` 里 `/analytics/events` 与 `/auth/refresh` 不计耗时，否则自我放大 |

### 事件清单（当前 22 个）

启动与合规：`app_launch`、`privacy_consent`、`session_end`；
首页：`home_view`、`home_refresh`、`region_switch`、`sort_change`、`category_select`；
内容消费：`list_view`、`event_card_click`、`event_detail_view`、`share_click`、`agenda_add`；
转化：`subscribe_click`、`search_submit`、`search_result_click`、`login_result`；
其它：`city_locate`、`city_select`、`notification_click`、`xiaomi_subscribe_result`、`api_latency`。

### 活跃口径

用**去重 session_id**，不用去重 user_id：未登录用户没有账号，
按用户算会把首启未登录的流量整个漏掉（那正是最需要观测的一段）。

### 发布顺序

1. **先部署后端**（`migrations/0073_create_analytics_events` 由 `pkg/migrator` 启动时自动执行，
   `analytics_events` 表 + `/api/v1/analytics/events` + `/admin/analytics/*` 一并上线）；
2. 再部署 admin-web（看板依赖后端接口，后端没上看板会 404）；
3. 最后发 App 包（App 端上报失败会静默重试，不影响主流程，早发晚发都不会丢数据）。

## 依赖版本锁定

本项目的 Vue 版本**必须精确锁定**，且**必须是 3.5.x**：

- `vue` 与 `@vue/runtime-core` 锁 `3.5.45`，`pinia` 锁 `2.2.8`。
- **为什么必须 ≥ 3.5**：`@dcloudio/*` 全家桶把 `@vue/shared`、
  `@vue/compiler-sfc` 等声明为 **dependencies**（不是 peer）且钉在 `3.4.21`，
  会被提升到顶层；Vite 的 dedupe 于是让 `@vue/runtime-core@3.5.x` 拿到
  `@vue/shared@3.4.21`，编译报
  `"normalizeCssVarValue" is not exported by "@vue/shared"`。
  **解法是 `package.json` 的 `overrides`**：把所有 `@vue/*` 与 `vue` 一起钉到 `3.5.45`，
  让 runtime-core / shared / compiler-sfc 同版本。
  改版本时 `overrides` 要同步改，否则又是一轮版本错配。
- ⚠️ **`isInSSRComponentSetup` 不是「Vue 3.5 才公开导出」**（旧版本文档写错过）：
  实测 3.4.0 / 3.4.21 / 3.5.0 / 3.5.45 的 esm-bundler 产物**全都没有**这个具名导出
  （3.5 起它降级成 runtime-core 内部的 `let` + 只写不读的 `__VUE_SSR_SETTERS__` 全局 setter）。
  而 `@dcloudio/uni-app` 的 `dist/uni-app.es.js` 首行**一直**具名导入它
  （5.26 / 5.32 / 5.36 三个版本都一样），**降级 vue 解决不了这个报错**。
  真正导出它的只有 DCloud 自定的 `@dcloudio/uni-app-vue`（Vue 3.4.21 定制 runtime）。
  影响面只有**鸿蒙**（只有它把 `@dcloudio/uni-app` 打进 bundle），
  处理方式见下面「鸿蒙平台的 vue runtime」。
- `pinia@2.2.6+` 的 peer 要求 `vue ^3.5.11`（2.2.4 是最后一个兼容 3.3+ 的版本），
  跟着 vue 走 3.5 就必须 ≥ 2.2.6。
- **TypeScript 必须 ≥ 5**：Vue 3.5 的类型定义需要 TS 5。
  `typescript` 用 `^5.6.3`、`vue-tsc` 用 `^2.1.10`（vue-tsc 1.x 是 Vue 3.4 时代的工具）。
  `@vue/tsconfig` 必须升到 `0.7.0` —— `0.1.3` 带 `importsNotUsedAsValues` /
  `preserveValueImports`，在 TS 5.9 下直接报
  `TS5102: Option 'importsNotUsedAsValues' has been removed`（这两个选项在继承里，
  本地 tsconfig 覆盖不掉，只能升级包）。
  `0.7.0` 默认开了 `verbatimModuleSyntax: true`，会让全项目「类型未用 `import type`」
  报 TS1484，本地 `tsconfig.json` 里显式覆盖 `"verbatimModuleSyntax": false` 保持原行为。
- 改版本后必须清 `node_modules/.vite` 并重启 HBuilderX 的运行进程，
  Vite 依赖图只在进程启动时解析，热更新不会生效。

### 升级 @dcloudio/* 的正确姿势

**不要用 `npx @dcloudio/uvm@latest` 的默认 merge 流程。** 它按官方模板重写整个
`package.json`，对本工程有三重破坏：

- 写入 `vue: ^3.4.21` / `@vue/runtime-core: ^3.4.21`（caret）→ 解析到 3.5.x，
  但**不会**带上 `overrides`，于是 `@vue/shared` 被 `@dcloudio` 钉在 3.4.21，
  直接踩上面那条 `@vue/shared` 编译失败。
- 引入 16 个 `uni-mp-*` 平台包 + `vue-i18n` + `@dcloudio/uni-automator` + `rollup`。
  本工程是 App-only（微信小程序在 `idoltrail-wechat` 独立代码库），这些包纯属体积与噪音。
- `@dcloudio/types` 会被写成 `^3.4.8`，而新 `uni-app` 的 peer 是**精确** `3.4.31`，
  `^` 会解析到 3.4.32 造成 peer 冲突。

正确做法：**手工精确 bump** `package.json` 里 8 个 `@dcloudio/*` 包到同一版本
（`uni-app` / `uni-app-plus` / `uni-components` / `uni-h5` / `uni-push` /
`uni-cli-shared` / `uni-stacktracey` / `vite-plugin-uni`），
`@dcloudio/types` 钉到与 `uni-app` peer 一致的精确版本，
`vue` / `@vue/runtime-core` / `pinia` 保持精确锁不动（并同步 `overrides`），
然后 `npm install` + 清 `.vite` + 跑自检。

版本号与 HBuilderX 的对应关系（`@dcloudio/vite-plugin-uni` 的 `uni-app.compilerVersion` 字段）：

| npm 版本 | compilerVersion | 对应 HBuilderX |
|----------|-----------------|-----------------|
| `3.0.0-5020620260917001` | 5.26 | release 稳定版（当前） |
| `3.0.0-alpha-5030220261016001` | 5.32 | alpha 通道（对应 5.32.2026101609-alpha） |

`uvm` 只能识别**uni-app CLI 工程**（`package.json` 的 `devDependencies` 含
`@dcloudio/vite-plugin-uni`），在 `idoltrail-web`（纯 Vue3+Vite 官网）里跑会报
`Error: Invalid project`。真要用它查版本，`--project` **只能传绝对路径**
（`path.join` 相对 CWD 解析会失败）：

```bash
npx.cmd @dcloudio/uvm@latest --project "C:\Users\trunk\Desktop\shimmer-star\idoltrail\idoltrail-app" --manager manual
```

`--manager manual` 只打印解析出的目标依赖集，不改文件。官网 `idoltrail-web` 的依赖升级
用 `npm outdated` / `npx npm-check-updates`，不要用 uvm。

## 自检命令

```bash
npm run type-check   # vue-tsc --noEmit
npm run lint         # eslint .
npm run build:app    # App 资源构建，产物 dist/build/app
```

> `npm run build:app` 会**自动串跑**三个构建期守卫（任一不过直接 fail build）：
> `check:env`（.env.dev/.env.prod 字段集合一致）、`check:agreements`（协议版本锁 + 三处同源）、
> `check:version`（manifest 四处 + appInfo.ts 的版本号一致）。
> 需要单独跑时：`npm run check:env` / `npm run check:agreements` / `npm run check:version`。

### Serena MCP 直连客户端（内置 serena 卡死 / 想避开宿主实例时）

内置 serena MCP 报 `MCP error -32001: Request timed out`，或不想用宿主托管的常驻实例时，
改用 **monorepo 根 `serena/` 目录里的直连客户端**（同一套 serena，自己新起一个短生命周期进程，
用完即退；项目根 / 语言服务器都在命令行里显式控制，多仓联调互不干扰）：

```bash
pip install mcp   # 一次性依赖
python ..\serena\serena_mcp.py find \
  --file src/pages/event/detail.vue --name loadChanges --body
```

子命令：`overview` / `find` / `find-refs` / `grep` / `read` / `diagnostics` / `list-dir` /
`find-file` / `replace` / `batch`（单进程跑多个操作，省启动开销；单次调用约 4s）
以及两个本地命令：`setup`（写目标仓的语言服务器开关）、`health`（确认语言服务器起来了）。

**两个必须的前提**（缺了会直接报错，不是静默降级）：

1. **必须显式传 `--agent-interface tools`**（脚本已内置）：
   serena 2.x 默认是 `repl` 接口，MCP 只暴露 3 个工具
   （`activate_project` / `initial_instructions` / `serena_repl`），
   直接调 `get_symbols_overview` 会报 `Unknown tool: get_symbols_overview`。
2. **项目必须启用语言服务器**：
   `.serena/project.yml` 里 `language_servers: []` 时，所有符号类工具
   （`find_symbol` / `get_symbols_overview` / `find_referencing_symbols`）会报
   `No language servers available in the manager`。
   本仓库在 `.serena/project.local.yml`（被 `.serena/.gitignore` 忽略，不入库）里开了：

   ```yaml
   language_servers:
     - typescript   # *.ts / *.tsx
     - vue          # *.vue SFC（Volar）；不需要 .vue 符号能力时删掉这一行
   ```

   首次调用时 solidlsp 会自动 npm 安装 `typescript` / `typescript-language-server` /
   `@vue/language-server`（一次性，装到 serena 自己的资源目录）。
   ⚠️ 开了 `vue` 后单次调用从 ~4s 涨到 ~14s（Volar 要拉起自己的 tsserver）；
   只查 `.ts` 时把 `vue` 那行删掉更划算。

其它注意：

- **`grep` 的 `--include` 要写 `**/*.ts`**：写 `*.ts` 匹配不到子目录（会静默返回 0 个文件）。
- **内置 serena MCP 的项目根是 monorepo 根**（不是本仓库），
  用它查本仓库文件时相对路径要带 `idoltrail-app/` 前缀；
  直连客户端默认按 cwd 自动探测仓根，路径不用加前缀。
- 完整说明见 `../serena/README.md`（含各仓语言服务器对照表与故障排查表）。
- ⚠️ **server 仓那份 `../idoltrail-server-main/scripts/tools/serena_mcp.py` 不是「早期副本」**
  （2026-12-21 实测修正）：它是**另一套实现** —— 直连 MCP stdio 协议自己发 `tools/call`，
  不走 `serena start-mcp-server` 子进程，因此**没有** `--agent-interface tools` 参数，
  也**不会**报 `Unknown tool`（实测能正常调通 `get_symbols_overview`）。
  两套都能用；`../serena/` 那份带 `--agent-interface tools`、参数更全，**优先用它**。
  ⚠️ 它的路径是 `idoltrail-server-main`（不是 `idoltrail-server`）。

### Go 后端改动的验证

**macOS / Linux 直接用本机 Go**（已验证 go1.26.3 darwin/arm64，`-race` 可用）：

```bash
export GOPROXY=https://goproxy.cn,direct GOTOOLCHAIN=auto
gofmt -l ./cmd ./config ./internal ./pkg && go vet ./... && go test ./... && go build ./...
```

**Windows 开发机没有 Go、没有 Docker** ⇒ 走 WSL（Ubuntu-24.04，自带 gcc，`-race` 可用）：

```bash
wsl.exe -e bash -lc "cd '/mnt/c/Users/trunk/Desktop/shimmer-star/idoltrail/idoltrail-server' \
  && export GOPROXY=https://goproxy.cn,direct GOTOOLCHAIN=auto \
  && gofmt -l ./cmd ./config ./internal ./pkg \
  && go vet ./... \
  && CGO_ENABLED=1 go test -race ./... \
  && go build ./..."
```

`GOTOOLCHAIN=auto` 会按 `go.mod`（go 1.26.1）自动下载 toolchain，WSL 自带的 1.22.2 不用管。
完整说明与坑见服务端仓 `CLAUDE.md` 的「本地工具链：Go 编译验证走 WSL」一节。

> **WSL 挂掉时的兜底**（2026-12 遇到过 `execvpe(bash) failed: I/O error`）：
> 本机装了 Windows 版 Go（`C:\Users\trunk\go-sdk\go\bin\go.exe`），
> 可以直接跑 `gofmt` / `go build` / `go vet` / `go test`（**没有 `-race`**）。
> 临时用：

> ```bash
> $env:GOPROXY="https://goproxy.cn,direct"; $env:GOTOOLCHAIN="auto"
> gofmt -l ./cmd ./config ./internal ./pkg
> go build ./... && go vet ./... && go test ./...
> ```

> ⚠️ 竞态检测（`-race`）仍然只有 WSL 能跑 ⇒ WSL 恢复后要补跑一次
> `CGO_ENABLED=1 go test -race ./...`。

### 真机测试走 Mobilerun CLI

本机装了 **Mobilerun CLI v0.7.4**（`C:\Users\trunk\.local\bin\mobilerun.exe`，Python/uv），
可以驱动**本机 USB 连着的 Android 真机**（serial `HMEUPN8XLJT8XWXS`，Android 14 / 1080×2460）。

- 改完代码 → 推设备 → 上手点一遍 → 和服务端对账的完整流程、命令速查、
  24 个功能点的测试步骤与服务端核对点，全部在
  **[`docs/mobilerun-device-test.md`](docs/mobilerun-device-test.md)**。
- 三个必记的坑：**控制台必须先设 `PYTHONUTF8=1`（否则 GBK 崩）**、
  **测试期间必须 `adb shell svc power stayon true`（息屏后所有点击静默失效）**、
  **测之前先 grep 设备上的 app-service.js 确认推的是最新代码**。

## 构建与发布

CI 与发版流程见 **[DEPLOY.md](./DEPLOY.md)**：普通推送只构建与测试；`v*.*.*` tag
调用 HBuilderX CLI 云打包 Android APK，转存 OSS 后同步后台并创建 GitHub Release。
发布凭据只放在 GitHub `production` Environment，普通 CI 不读取。

## 管理后台

管理功能统一使用独立的 `idoltrail-admin-web`，App 不内置管理页面：

- 管理代码与路由已从 App 删除，不再提供入口开关
- 发布流程不再依赖管理入口开关

## 上线前必做

1. `src/manifest.json` 的 `appid` 已是真实 DCloud AppID `__UNI__F1F9279`（已与 DCloud 后台核对），**不要再改成占位符**。
   ⚠️ 同一文件里有 Android 签名配置（`storeFile` / `storePassword` / `keyPassword`）——
   它是**本机打包的必要输入**，但提交前要确认这些值是否该入库（别无脑 `git commit -a`）。
2. 管理页面、路由和管理 token 均已从 App 删除，运营统一使用独立 admin-web。
3. 隐私政策正文已与 App 实际采集数据对齐（不再声明微信 openid / unionid），上架前仍需人工复核一遍 `privacyDescription` 与实际 SDK 采集行为是否一致。
4. Android 微信 App 支付的客户端与服务端链路已实现（`POST /donations` 使用 `channel=wx_app`，
   客户端 `requestWxAppPay` 调起微信，服务端回调入账并提供订单查询）。支付宝 `alipay_app` 尚未开放服务端下单。
   当前 `VITE_DONATE_NATIVE_READY` 保持 `false`，需先补 `Payment` 模块，并完成微信移动应用 AppID、
   包名与正式签名登记、商户号绑定、支付证书配置及真机验收。
5. 一键登录依赖 3 件外部条件，缺一则入口静默消失（不会崩，但功能等于没上线）：
   DCloud 后台已为 `__UNI__F1F9279` 开通一键登录服务、云函数 `univerify-exchange`
   已上传并 URL化、后端已填 `UNIVERIFY_*`。真机验证必须用**含 OAuth 模块的基座或云打包**，
   且设备处于移动数据下。
6. **开票闹钟的原生代码必须经云打包验证**（`src/uni_modules/uts-sale-alarm`）：
   `npm run build:app` **只产 JS 资源、不编译 UTS 原生码** ⇒ 本地构建通过
   **不代表** `TicketAlarmNative.kt` / `SaleTimers.ets` / `TicketSaleNative.swift`
   被打进包。上架前必须各做一次 Android / 鸿蒙 / iOS 云打包，并确认：
   ① 闹钟能被排上（通知管理页「同步」后状态为 `ok`）；
   ② 到点真的响（Android 用 `AlarmManager.setAlarmClock`，鸿蒙用代理提醒）。
   ⚠️ iOS 侧的 Swift 混编绑定方式**本机无法验证**（无 macOS）⇒ iOS 必须单独验证。
7. **开票提醒依赖服务端 migration 0120 / 0121**：
   表不存在时活动详情接口会 500 ⇒ **必须先发后端**（`pkg/migrator` 启动时自动执行）。
   ⚠️ 0121 会改 `events` 表的索引，而该表挂着函数索引 `idx_events_score_start_func`
   ⇒ 迁移必须按 `0114` 的三段式（先 DROP 函数索引 → 改表 → 原样重建）执行，
   否则在 Percona MySQL 8.0 上报 1067 且**永久 crash-loop**。
8. **隐私政策正文的「星光致谢墙」章节已随榜单改口径同步**（2026-12-18）：
   榜单从「被收录的情报条数 / 名次」改成「发布的公开活动数」，**名次不再展示**。
   改政策正文后必须跑 `npm run export:agreements`（服务端 `content.json` + 包内静态 HTML），
   并用 `npm run check:agreements` 验证跨仓同源（该脚本现在**同时**校验
   `../idoltrail-server` 与 `../idoltrail-server-main` 两个仓）。
