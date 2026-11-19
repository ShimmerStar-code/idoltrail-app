# 小米订阅消息适配（2026 消息分类新规）

> 依据：DCloud 公告 <https://ask.dcloud.net.cn/article/42695> ＋ 小米《小米推送订阅消息接入指南》
> <https://dev.mi.com/xiaomihyperos/documentation/detail?pId=2320>

## 一句话说清

小米原「个人订阅」通道 **2026-12-31 关停**。本 App 使用「资讯订阅」类目，
必须**用户主动订阅**后才可下发，且下发必须带 `channel_id` + 模板参数。
当前接入 channel `164658`，并按内容使用 M12865/M12866/M12867 三个模板。

## 涉及的三层

| 层       | 位置                                                                     | 职责                                          |
| -------- | ------------------------------------------------------------------------ | --------------------------------------------- |
| App 原生 | `src/uni_modules/uts-xiaomi-subscribe/`                                  | 调小米原生 `requestSubscribeChannel` 弹授权窗 |
| App 业务 | `src/utils/xiaomiSubscribe.ts` ＋ `src/components/XiaomiSubscribeEntry/` | 能力探测、频控、状态持久化与补报、UI          |
| 服务端   | `../idoltrail-server-main`                                               | 选择模板、生成参数 ＋「未订阅不推」过滤       |
| 云函数   | `uniCloud-alipay/cloudfunctions/unipush-send/index.js`                   | 签名参数透传 ＋ 模板参数净化                  |

## 一、当前接入值

| 值                | 配置位置                                                    | 当前值                                       |
| ----------------- | ----------------------------------------------------------- | -------------------------------------------- |
| 订阅 channel id   | `src/constants/xiaomiSubscribe.ts` → `SUBSCRIBE_CHANNEL_ID` | `164658`（资讯订阅-订阅提醒）                |
| 单条更新模板      | `TEMPLATE_ID`                                               | `M12865`：您订阅的对象更新了                 |
| 热点资讯模板      | `HOT_TEMPLATE_ID`                                           | `M12866`：您订阅的对象有热点                 |
| 合并更新模板      | `SUMMARY_TEMPLATE_ID`                                       | `M12867`：您订阅的对象有 N 条更新            |
| 模板变量名        | `TEMPLATE_PARAM_KEYS`                                       | 三个模板共用 `keywords1/keywords2`           |
| 服务端 channel id | 后端 `.env.prod` → `UNIPUSH_XM_CHANNEL_ID`                  | `164658`，必须与云函数同名变量一致           |
| 服务端默认模板 id | 后端 `.env.prod` → `UNIPUSH_XM_TEMPLATE_ID`                 | `M12865`，具体消息由后端覆盖为热点或合并模板 |

所有 7 类通知（新活动、信息/场地/时间/阵容/取消/场次变更）都会生成模板参数。
单条更新使用 M12865；明确标记的热点内容使用 M12866；合并场次更新且更新条数大于 1 时使用 M12867，其中 `keywords2` 为实际条数。其余消息的 `keywords2` 为正文。**模板参数由后端动态生成，不需要配置环境变量。**

> ⚠️ **服务端与云函数的 channel id、模板 id 必须同源**：
> 两端对「这条消息算不算订阅类」的理解必须一致，否则会出现
> 「服务端按订阅过滤了、云函数却按普通私信发了」或反之。
> 后端有守卫测试 `config.TestKnownEnvVarsCoverGetenvCalls` 会检查清单与模板。

### 填错的后果（都不是崩溃，是「推了没反应」）

| 填错项            | 表现                                   |
| ----------------- | -------------------------------------- |
| channel id        | 小米回 `-10002`（所有 channelId 无效） |
| template id       | 小米侧模板校验失败，消息被静默丢弃     |
| 模板变量个数/顺序 | 同上，静默丢弃                         |

## 二、为什么客户端要用「反射」而不是直接 import 小米类

`requestSubscribeChannel` **只在 `com.getui.opt:xmp ≥ 3.3.7` 存在**。
DCloud 云打包默认注入的是 xmp **3.3.3**（小米 6.0.1-C），不含该接口。

- 若在 UTS/Kotlin 里**静态 import** 并调用它：
  标准运行基座（内置 xmp 3.3.3）**编译期**就会 `unresolved reference`，
  整个 App 编译失败 —— 开发期完全没法调。
- 官方明确「引入/变更三方 sdk 需**云打包**才生效」，本地基座永远是旧版。

所以本插件的做法是：

1. `utssdk/app-android/config.json` 声明 `com.getui.opt:xmp:3.3.7`
   —— **同一 Maven 坐标的更高版本**，Gradle 依赖仲裁自动取高版本，
   不会产生重复类（往 `libs/` 塞 jar 才会）。
2. Kotlin 混编用**反射**调用（`XiaomiSubscribeNative.kt`）：
   编译期零三方依赖，运行时按能力探测优雅降级。

反射目标：

```
com.xiaomi.mipush.sdk.MiPushClient#requestSubscribeChannel(Context, ArrayList, Callback)  [static]
com.xiaomi.mipush.sdk.MiPushClient#checkSubscribeChannelSupport(Context)                   [static]
com.xiaomi.mipush.sdk.SubscribeRemindManager$Callback#onResult(int, Bundle)
```

小米回调的逐 channel 结果在 Bundle 的 **`open_channel_result`** 键里，
值是 **JSON 字符串**：

```json
[{ "channelId": "ch-1", "code": 100 }]
```

## 三、编译期守卫

UTS → Kotlin 的那一段编译发生在**云打包**阶段（本地 `npm run build:app` 只产 Kotlin 源码）。
类型不匹配（例如 `UTSArray<String>` 传给 Kotlin 的 `Array<String>`）本地看不出来，
要等云打包才炸 —— 那是发版窗口。

所以有：

```bash
npm run build:app
npm run check:xiaomi-subscribe   # 用 HBuilderX 自带 kotlinc 真编译一遍
```

它会编译 `dist/build/app/uni_modules/uts-xiaomi-subscribe/utssdk/app-android/src/*.kt`，
类型错、语法错、API 用错都会在这里暴露。
**改了插件的 Kotlin 或 UTS 代码后必须跑一遍。**

## 四、真机验证清单

前置：①小米后台已申请 channel/template 并填入配置；②**云打包**或含 xmp 3.3.7 的自定义基座。

| #   | 步骤                 | 期望                                                         |
| --- | -------------------- | ------------------------------------------------------------ |
| 1   | 扫 APK 确认 xmp 版本 | dex 里有 `requestSubscribeChannel`（说明 3.3.7 顶版成功）    |
| 2   | 进活动详情页         | 出现「系统推送提醒」入口（三重门槛全过才显示）               |
| 3   | 点「开启」           | **弹出小米系统原生授权窗**（不是 App 自绘）                  |
| 4   | 同意                 | 通知栏出现「已开启活动提醒」；`user_devices.xm_subscribed=1` |
| 5   | 杀进程，触发活动变更 | 通知栏收到推送（订阅类消息未订阅时收不到）                   |
| 6   | 服务端日志           | 未订阅设备出现 `unipush skip: xiaomi device not subscribed`  |

### logcat 抓包

```bash
adb logcat | grep -iE "uts-xiaomi-subscribe|XiaomiSubscribe|Assist_XM|MiPush"
```

### 验证「未订阅不推」

1. 设备 A 订阅并授权 → 改活动时间 → A 收到，B（未授权）收不到；
2. 服务端 `push_delivery_receipts` 里只有 A 的 cid。

### 状态读取与申请顺序

App 通过 Android `NotificationManager` 读取 `mipush|<包名>|164658` 的真实开关。
已开启时直接更新页面并同步服务端，不调用订阅弹窗；未开启时才进入频控和
`requestSubscribeChannel` 申请。该读取不消耗小米每月 2 次的订阅调用额度。

### 什么时候会弹订阅窗（2026-11 调整）

⚠️ **不在 App 启动时自动弹**（这是刻意的）：

小米的订阅授权**每月只有 2 次机会**，用完就没了（小米不提供恢复接口）。
「每次打开 App 就申请一次」会把用户的额度**白白耗掉** —— 用户可能只是来翻一眼活动，
并没有要开启提醒的意思，等他真正想开时反而没机会了。

⇒ 改为**用户主动触发**，三个位置：

| 触发点 | 代码位置 | 说明 |
|---|---|---|
| **用户订阅任何内容**（艺人/城市/场馆/活动） | `stores/subscribe.ts` 的 `toggleArtist/toggleCity/toggleVenue/toggleEvent` | 新增订阅成功 ⇒ 立刻申请。这是**最明确的主动订阅意图**，转化最高 |
| **入口卡片「开启」按钮** | `components/XiaomiSubscribeEntry` | 常驻在活动详情页、**首页**、**个人中心**、**订阅管理页**，写明「本 App 的主要提醒方式」与「每月只能申请 2 次」 |
| 取消订阅 | — | 不申请（此时再问「要不要授权推送」自相矛盾） |

### 入口的展示规则（2026-11）

| 状态 | 首页 | 活动详情页 | 订阅管理页 | 个人中心 |
|---|---|---|---|---|
| **未订阅** | 显示（转化位） | 显示 | 显示 | 显示 |
| **已订阅** | **隐藏** | **隐藏** | **隐藏** | **显示**（管理提醒） |

- 入口在未订阅时是「提醒用户去开」的转化位；用户开了之后通知栏有通知、铃铛有未读数，
  入口继续占位只是噪音 ⇒ **只在个人中心保留**「管理提醒」入口（那是合理的管理位置）。
- 实现：组件加 `hideWhenSubscribed` prop，在**组件内部**判断（不是宿主 `v-if`）——
  组件必须始终挂载，才能在 `onShow` 时同步状态（用户可能刚在系统设置里把开关关了，回来入口要重新出现）。
- 四个页面都在 `onShow` 里调 `refreshState()`，从系统设置返回后状态立即正确。

四条硬约束：

1. **额度用完 ⇒ 引导去系统设置手动开启**（`openXiaomiReminderSettings`）：
   申请窗弹不出去了，但用户可以自己去系统设置里打开「订阅提醒」这个通知渠道的开关 ——
   **那条路不消耗小米的授权额度**。跳转按需分流：通知权限总开关被关 ⇒ 跳 App 权限设置；
   总开关开着只是渠道开关被关 ⇒ 跳通知渠道设置。
2. **入口在 Android 上常显**（不再要求包内 SDK 版本够）：
   这个入口承担着「告诉用户提醒怎么开、额度还剩几次」的职责，
   在标准基座（xmp 3.3.3）上如果整块不渲染，用户就完全不知道还有「每月 2 次申请机会」这回事。
   ⇒ SDK 版本不够时按钮置灰并提示「请更新 App」。
3. **不申请通知权限**（除用户主动订阅内容外）：启动阶段只允许有「隐私同意」一个必须打断用户的弹窗。
4. **全程静默**：结果提示用卡片内的**内联文案**，不弹 toast ——
   小米的授权窗是**系统弹窗**，我们的 App 会退到后台，此时弹 `uni.showToast`
   在部分 ROM 上根本显示不出来。

> ⚠️ 本地频控严格按小米额度（每月 2 次，`FREQ_LIMIT_PER_MONTH`）：
> 本地拦一次 = 省下一次系统额度；放宽只会让系统侧默默把额度吃掉，
> 而小米不提供恢复接口 ⇒ 用户下次想申请时就没机会了。
> 30 秒窗口（`FREQ_LIMIT_WINDOW_MS`）保留，防连点。

## 五、已知限制

| 限制                         | 说明                                                                                                                                                                      |
| ---------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| **取消订阅没有 API**         | 小米不提供取消接口。App 跳转系统 channel 设置，返回后读取真实状态并同步，不在本地伪造取消结果                                                                             |
| **iOS / 鸿蒙 / H5 无此功能** | 入口整体不渲染（小米订阅是 MIUI 厂商通道能力）                                                                                                                            |
| **标准基座看不到入口**       | 基座内置 xmp 3.3.3，`hasNativeSubscribeApi()` 返回 false                                                                                                                  |
| **热点模板需要显式标记**     | 普通新活动不会自动使用 M12866；只有业务确认属于热点资讯时才使用该模板                                                                                                     |
| **设备厂商判定不精确**       | `isXiaomiDevice` 目前按 `platform == android` 判定；订阅状态对非小米设备恒为 false，会被一起拦掉。等 App 上报时带上厂商信息后可精确化（见 `docs/push-contract.md` 的 R8） |

## 六、发布顺序

1. **先部署后端**（migration 0080/0081 由 `pkg/migrator` 启动时自动执行）
   —— 分别包含小米订阅状态与推送任务字段；
2. **再部署云函数**（模板参数净化已在线上，需与后端签名参数保持 8-key 一致）；
3. **最后发 App 包**（新包才有原生订阅入口；老包不受影响）。

> ⚠️ 云函数与后端的签名参数集必须**逐字节一致**：
> `appid, clientids, content, payload, title, xm_channel_id, xm_template_id, xm_template_param`。
> 两端版本不一致 ⇒ 推送全部 `code=-1 非法访问`。
