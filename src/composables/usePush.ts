// uni-push 2.0 接入封装。
//
// 设计约束（重要）：
//   1. 本工程在 **没有安装 uni_modules/uni-push 的情况下也必须能编译、能跑起来**。
//      因此所有 uni-push API 一律通过可选调用访问（`(uni as any).getPushClientId?.()`），
//      并且由 `VITE_PUSH_ENABLED` 环境变量做总开关。插件补齐后把开关打开即可，
//      不需要改动任何业务代码。
//   2. cid 在 App 冷启动 / 切后台回前台时都可能变化，因此 `syncPushToken` 在
//      onLaunch、onShow、登录成功三个时机都会调用，幂等 upsert。
//   3. 通知点击跳转统一复用站内通知的路径约定：`/pages/event/detail?id=<relatedId>`。
//   4. 通知 WebSocket 已下线，本文件是 App 端**唯一**的实时触达通道：
//      后台由系统通知栏承接，前台由 uni.onPushMessage 与 plus.push 的 receive
//      两条回调回查 HTTP 接口（两者会同时触发，已加去重）。

import { pushApi } from "@/api/push";
import { PUSH_ENABLED } from "@/utils/env";
import { getDeviceId, getPushPlatform, getPushVendor } from "@/utils/device";
import { getAccessToken } from "@/utils/storage";
import { isHarmonyRuntime } from "@/utils/privacy";
import { useNotificationStore } from "@/stores/notification";
import { isEventChangeNotification } from "@/api/notification";
import { setAnalyticsSource, track } from "@/utils/analytics";
import { ANALYTICS_EVENTS } from "@/constants/analytics";
import { syncXiaomiSubscribeState } from "@/utils/xiaomiSubscribe";

// 注：本文件与 stores/user.ts 曾相互 import，靠「顶层不执行」侥幸不出错，
// 但 Vite 构建会因此告警 Circular chunk，且 chunk 求值顺序不可控。
//
// 现在**彻底不依赖 user store**：登录态改读 storage 里的 access token
// （见 utils/storage.ts 的 getAccessToken）—— user store 只被 stores/user.ts
// 单向引用，循环彻底断开。
//
// ⚠️ 为什么**不用** `await import("@/stores/user")` 惰性引入：
//   官方口径「App 平台要求单文件（output.format = iife），动态 import 会触发
//   代码分割」，App 端本来就不该有动态 import；
//   而 Vite 为动态 import 生成的预加载助手里有
//   `new URL("app-service.js", document.baseURI)` ——
//   **逻辑层既没有 URL 也没有 document**（鸿蒙 JS 引擎），
//   动态 import 一执行就抛 `ReferenceError` ⇒ 逻辑层初始化中断
//   （页面卡死 + `initPush()` 没跑 ⇒ 推送回调不注册、cid 取不到）。
//   实测（2026-11-17 云真机日志）：
//     com.idoltrail.app.hm/JSAPP: ReferenceError: URL is not defined
//
//   ⇒ 新增代码请保持这个结构：**不要在本工程引入动态 import**。

/** 推送总开关，读取收口在 utils/env.ts。'false' / 未定义 → 全部走 no-op */
function pushEnabled(): boolean {
  return PUSH_ENABLED;
}

/**
 * uni-push 插件是否真的装上了（装了才有这些 API）。
 *
 * ⚠️ 这里**刻意不做条件编译**：
 *   官方条件编译宏表里 `APP-PLUS` 只覆盖 Android/iOS，
 *   鸿蒙（HarmonyOS Next）用 `APP-HARMONY` —— 而 `APP-HARMONY` 在本项目
 *   编译 app-harmony 时**不成立**（uni-app 传统条件编译只认 `APP-PLUS` 系）。
 *   ⇒ 之前用 `#ifdef APP-PLUS` 判断，鸿蒙恒走「未集成」分支：
 *   getPushClientId / onPushMessage 全部不可用（鸿蒙收不到任何推送）。
 *   运行时 typeof 检查对 Android/iOS/鸿蒙/其它端**都正确**。
 */
function pluginReady(): boolean {
  return typeof (uni as any).getPushClientId === "function";
}

/**
 * 推送不可用的原因；返回 null 表示一切正常。
 *
 * 为什么需要它：`initPush()` / `syncPushToken()` 以前在不可用时**一行日志都不打**
 * 就直接 return。真机调试时表现为「App 跑得好好的，后端一条 push-token 都没有」，
 * 完全看不出是包没集成推送模块、还是开关关了、还是真出错了。
 *
 * ⚠️ 别据「基座/包不一样」直接推断这里会命中：
 * 2026-10-29 真机实测，HBuilderX **标准运行基座**里 `uni.getPushClientId` 与
 * `uni.onPushMessage` **都在**，2.0 的 cid 能正常取到并上报成功。
 * 基座缺的是**厂商离线通道**（小米/华为），那属于 offline 的问题，见 docs/unipush-offline.md。
 */
function pushUnavailableReason(): string | null {
  if (!pushEnabled()) {
    return "总开关 VITE_PUSH_ENABLED 已关闭";
  }
  if (!pluginReady()) {
    return (
      "当前安装包未集成 uni-push 2.0（uni.getPushClientId 不存在）：" +
      "需在 manifest 勾选 Push 模块，且用含该模块的自定义基座或云打包安装"
    );
  }
  return null;
}

/**
 * 诊断日志去重：同一个原因只记一次。
 *
 * initPush / syncPushToken 会在 onLaunch、onShow、登录成功三个时机反复调用，
 * 不去重会刷屏；而不打日志又会退化成「完全静默失效」——两者之间只差这一层。
 */
const pushDiagLogged = new Set<string>();

/**
 * 取 cid 的超时时间（毫秒）。
 *
 * 10 秒足够覆盖「SDK 首次向个推注册 → 返回 cid」的正常耗时；
 * 超时后按「取不到 cid」处理并留日志，绝不无限等待。
 */
const PUSH_CID_TIMEOUT_MS = 10000;

/**
 * 前台是否自建通知栏消息。
 *
 * 与服务端 `force_notification` **互斥**：服务端一旦强制建通知栏，
 * 客户端就监听不到消息内容（uni-push 2.0 官方语义），
 * 消息中心列表与角标都不会自动刷新。
 * ⇒ 我们的取舍是：**服务端保持 false，通知栏由 App 端 createPushMessage 建**，
 * 这样「有提示」与「列表刷新」同时成立。
 * 若将来要改成服务端强制，改这里为 false 并让服务端开 force_notification。
 */
const PUSH_FOREGROUND_NOTIFICATION = true;

/**
 * Android 8+ 通知渠道 id。
 *
 * ⚠️ **这是 App 与服务端/厂商侧的一个硬契约**：
 *   Android 8 起，通知必须归属某个已创建的渠道；若厂商通道通知携带的
 *   channelId 在 App 里没创建过，系统会归到默认渠道（并可能按「营销」分类限量）。
 *   ⇒ 将来申请到小米「消息分类」通知类别 id 后，**这里必须与云函数的
 *     `UNIPUSH_XM_CHANNEL_ID` 取同一个值**，否则小米侧登记与 App 侧渠道对不上。
 */
const PUSH_CHANNEL_ID = "idoltrail_push";

/**
 * OPPO 公信渠道 id（内容与营销 - 内容推荐）。
 *
 * ⚠️ 这是 App 与 OPUSH 后台的硬契约：OPPO 要求**客户端创建与后台登记
 *   同名的通知渠道**，离线消息携带的 /channel_id 才会落到该渠道上
 *   （分类、提醒级别才生效）。渠道 id 变更必须两侧同步改：
 *   云函数侧走环境变量 UNIPUSH_OP_CHANNEL_ID（默认值与本常量一致）。
 */
const OPPO_CHANNEL_ID = "push_oplus_category_content";

/**
 * OPPO 私信渠道 id（通讯与服务，notify_level 2：通知栏+锁屏+铃声+振动）。
 *
 * ⚠️ 与 OPPO_CHANNEL_ID 同一个硬契约：服务端（云函数 unipush-send）对
 *   OPPO 私信批次下发的 /channel_id 就是这个值，客户端必须创建同名渠道，
 *   否则分类与提醒等级不生效。渠道 id 变更必须两侧同步改：
 *   服务端走环境变量 UNIPUSH_OP_CHANNEL_SERVICE（默认值与本常量一致）。
 */
const OPPO_CHANNEL_SERVICE_ID = "push_oplus_category_service";

/**
 * OPPO 弱提醒渠道 id（授权通道，notify_level 1：仅通知栏）。
 *
 * ⚠️ **预留**：授权通道需用户在 OPPO 侧授权后才能送达，
 *   当前没有任何通知类型路由到它（服务端未下发该 channel_id）。
 *   提前建渠道是为将来启用做准备 —— 渠道一旦创建不可改配置，
 *   早建比晚建好。importance 刻意低于其它渠道（弱提醒语义）。
 */
const OPPO_CHANNEL_MILD_ID = "push_oplus_category_mild";

/**
 * 创建 Android 通知渠道。
 *
 * 只在 Android 执行：iOS 无渠道概念，鸿蒙（HarmonyOS Next）用系统通知，
 * 没有这套 channel API。
 * 幂等：Android 侧重复 setPushChannel 不会重建渠道（官方说明渠道一旦建立不可改配置），
 * 所以每次启动调用是安全的。
 *
 * ⚠️ **平台判定必须放在运行时（`plus.os.name`），不能用 `#ifdef ANDROID`。**
 *   本工程的编译管线**不认 `ANDROID` 这个宏**（只认 `APP`/`APP-PLUS`/`APP-HARMONY`
 *   与 `APP-ANDROID`，后者只有 `-p app-android` 平台才成立，而发版用的是 `-p app`）：
 *   `#ifdef ANDROID` 在 **Android 与鸿蒙两端都是 false** ⇒ 整段被剔除
 *   ⇒ **Android 从未创建过通知渠道**，厂商通道携带的 channelId 落到默认渠道
 *   （并可能被按「营销」分类限量）。
 *   踩坑记录：2026-11-20 产物 grep 实测，`getChannelManager`/`setPushChannel`
 *   在 Android 产物里同样 ABSENT。
 *
 *   运行时判定的写法与 privacy.ts / xiaomiSubscribe.ts 一致：
 *   `plus.os.name` 是 HTML5+ 的运行时分流依据，与条件编译宏无关。
 */
function ensurePushChannel() {
  // #ifdef APP-PLUS
  try {
    // iOS 没有 Android 的通知渠道概念（鸿蒙也没有），先分流掉。
    if (plus.os.name !== "Android") return;
    const manager = (uni as any).getChannelManager();
    if (!manager || typeof manager.setPushChannel !== "function") return;
    manager.setPushChannel({
      channelId: PUSH_CHANNEL_ID,
      channelDesc: "活动通知",
      importance: 4,
    });
    // OPPO 公信渠道：与 OPUSH 后台登记的渠道 id 同名（OPPO 硬性要求），
    // 其它 Android 机型上多建一个渠道无害。
    manager.setPushChannel({
      channelId: OPPO_CHANNEL_ID,
      channelDesc: "内容推荐",
      importance: 4,
    });
    // OPPO 私信渠道（通讯与服务）：订阅类/账号类消息的落地渠道。
    manager.setPushChannel({
      channelId: OPPO_CHANNEL_SERVICE_ID,
      channelDesc: "服务通知",
      importance: 4,
    });
    // OPPO 弱提醒渠道（授权通道，预留）：低优先级聚合提醒的落地渠道。
    manager.setPushChannel({
      channelId: OPPO_CHANNEL_MILD_ID,
      channelDesc: "弱提醒",
      importance: 2,
    });
  } catch (e) {
    console.warn("[push] 创建通知渠道失败", e);
  }
  // #endif
}

/**
 * 本地缓存的 cid（登录前「预注册」阶段写入）。
 *
 * 为什么要有这个缓存：
 *   uni-push 的 SDK 注册与「用户是否登录」无关，但它需要时间
 *   （厂商通道注册 + 向个推换取 cid，通常几秒，弱网更久）。
 *   以前只在登录后才去取 cid，于是「登录那一刻 SDK 还没注册完」→
 *   取不到 → 不上报 → 要等下一次冷启动才补上 ⇒ 用户登录后一段时间内收不到推送。
 *   现在改成：**启动即注册（登录前）→ cid 落缓存 → 登录后绑定上报**。
 *
 * ⚠️ cid 是**设备级**凭据（不是账号级），所以换账号/登出都不该清缓存；
 *   需要清的是「绑定关系」，由 unbindPushToken 走后端解绑。
 */
const KEY_PUSH_CID = "fans:push:cid:v1";

/** 读取本地缓存的 cid；无缓存返回空串 */
function readCachedCid(): string {
  try {
    const v = uni.getStorageSync(KEY_PUSH_CID);
    return typeof v === "string" ? v : "";
  } catch {
    return "";
  }
}

/**
 * 进行中的取 cid 请求（single-flight）。
 *
 * 为什么需要：initPush 的预注册与 syncPushToken 的取 cid 若各调一次 SDK，
 * 会拿到两个不同的回调时机，个别机型上只回调一次 ⇒ 另一个 Promise 永远挂到超时。
 * 共享同一个 Promise ⇒ 本次启动只有一份「注册结果」。
 *
 * 空结果（失败 / 超时）会把这里置回 null，允许下次重试。
 */
let pendingCid: Promise<string> | null = null;

/**
 * 本次启动已上报给后台的 cid（避免同一 cid 反复请求）。
 *
 * ⚠️ 这个去重**必须随登录态一起失效**：
 *   登出 / 换号时后端的绑定行会被 unbindPushToken 删掉，若这里的 cid 不复位，
 *   下次登录 reportCid 会走 `reportedCid === cid` 短路直接 return true，
 *   **根本不发 POST** ⇒ 后端没有该账号的设备记录 ⇒ 该账号再也收不到系统推送。
 *   复位入口见 resetPushTokenBinding()。
 */
let reportedCid = "";
let bindingGeneration = 0;
let unbinding = false;
const pendingReports = new Map<string, Promise<boolean>>();

/**
 * 清空「已上报 cid」的去重状态。
 *
 * 调用点：stores/user.ts 的 clear()（登出 / 换号 / 401 清会话）、
 * unbindPushToken()（解绑后必须允许重新绑定）。
 */
export function resetPushTokenBinding(): void {
  bindingGeneration++;
  reportedCid = "";
  pendingReports.clear();
}

/** 写入本地缓存的 cid */
function writeCachedCid(cid: string): void {
  if (!cid) return;
  try {
    uni.setStorageSync(KEY_PUSH_CID, cid);
  } catch {
    // 存储失败不影响主流程
  }
}

function pushDiagOnce(key: string, message: string, ...args: unknown[]) {
  if (pushDiagLogged.has(key)) return;
  pushDiagLogged.add(key);
  console.warn(`[push] ${message}`, ...args);
}

/** 自检用：把当前推送能力状态导出给调试面板/日志 */
export function pushCapability(): {
  enabled: boolean;
  pluginReady: boolean;
  reason: string | null;
} {
  return {
    enabled: pushEnabled(),
    pluginReady: pluginReady(),
    reason: pushUnavailableReason(),
  };
}

interface RawPushMessage {
  type?: string;
  title?: string;
  content?: string;
  payload?: string | Record<string, unknown>;
  data?: string | Record<string, unknown>;
}

interface PushPayload {
  /** 通知类型，与站内通知一致：venue_change / time_change / ... */
  type?: string;
  /** 关联实体类型：event / artist / place */
  relatedType?: string;
  /** 关联实体 ID */
  relatedId?: string | number;
  changeId?: string;
  /** 点击后要跳的页面路径，留空则由 relatedType 推导 */
  url?: string;
}

/** 解析 uni-push 的 payload：后端约定 payload 为 JSON 字符串 */
export function parsePushPayload(raw: RawPushMessage): PushPayload {
  const source = raw?.payload ?? raw?.data;
  if (!source) return {};
  if (typeof source === "object") return source as PushPayload;
  try {
    const parsed = JSON.parse(source);
    return typeof parsed === "object" && parsed ? (parsed as PushPayload) : {};
  } catch (e) {
    console.warn("[push] payload 解析失败", e);
    return {};
  }
}

/**
 * 消息中心页面路径（推送无法定位到具体内容时的**唯一**出口）。
 *
 * ⚠️ 为什么兜底是「消息中心」而不是「猜一个活动详情」：
 *   厂商通道的点击不一定带得到 payload（鸿蒙 startapp、部分安卓 ROM 丢 extras），
 *   此时若去猜「最新一条未读」⇒ 会把用户带到**另一条**通知的活动上（误导），
 *   而且那个活动还可能已下架 ⇒ 用户看到的是打不开的详情页。
 *   ⇒ 定位不到就进消息中心，让用户自己选要看哪一条。
 */
const NOTIFICATION_CENTER_PATH = "/pages/profile/messages";

/**
 * 依据 payload 计算跳转路径，与站内通知点击保持一致。
 *
 * ⚠️ 常态走**第一段**（payload.url）：服务端对活动变更类通知一律下发
 *   pages/event/detail?id=xxx（2026-11-27 产品决策：一律跳活动详情页）。
 *   下面的 relatedType 分派只是**兜底**——payload 丢了 url 时才用得上
 *   （订阅回执 related_type=artist/place/city 等）。
 */
export function resolvePushUrl(payload: PushPayload): string {
  const raw = payload.url || '';
  // ⚠️ 服务端下发的 url 是**相对路径**（"pages/event/detail?id=1"，
  //   这是微信订阅消息 page 字段的格式，服务端两处共用一个生成器）。
  //   而 uni.navigateTo 要求 url 以 "/" 开头 —— 直接透传会报
  //   "navigateTo:fail page pages/event/detail not found"，
  //   点击通知**跳不动**（降级 reLaunch 同样失败，只留一行 warn）。
  //   ⇒ 这里统一补前导斜杠。
  if (raw) return raw.startsWith('/') ? raw : `/${raw}`;
  // 投稿审核结果（通过 / 驳回）→ 「我的情报」回执页。
  //
  // ⚠️ 放在 id 早退**之前**：回执页是列表，不需要 relatedId 定位单条。
  // ⚠️ 这里**不要**自己带 source=notification —— navigateByPush 会统一追加。
  //
  // 早前这里落到 default（消息中心），注释写「relatedType 未知（投稿审核结果…）」——
  // 那是「我的情报」页还不存在时写的；现在收到「已收录」应该直接看到回执与落地记录。
  if (payload.relatedType === "submission") {
    return '/pages/profile/submissions';
  }
  const id = payload.relatedId;
  if (id === undefined || id === null || id === "") {
    // 没有任何可定位信息 ⇒ 消息中心（不是空字符串，也不是瞎猜的活动详情）
    return NOTIFICATION_CENTER_PATH;
  }
  switch (payload.relatedType) {
    case "event":
      return `/pages/event/detail?id=${id}`
        + (payload.changeId && /^[1-9]\d*$/.test(payload.changeId) ? `&changeId=${payload.changeId}` : "");
    case "artist":
      return `/pages/artist/detail?id=${id}`;
    case "place":
      return `/pages/place/detail?id=${id}`;
    default:
      // relatedType 未知（平台公告等）⇒ 消息中心
      return NOTIFICATION_CENTER_PATH;
  }
}

/**
 * 跳转前的保护：App 刚启动时页面栈还没就绪，直接 navigateTo 会失败，
 * 退化成 switchTab / reLaunch 也可能失败，这里统一延迟一拍并做兜底。
 */
export function navigateByPush(payload: PushPayload) {
  const url = resolvePushUrl(payload);
  if (!url) return;
  // 统一带上 source=notification：活动详情页据此区分「从推送进来」，
  // 站内消息点击也用同一个值 ⇒ 两条通路的来源归因口径一致（P1-9）。
  const focus = /^\/pages\/event\/detail\?/.test(url) && isEventChangeNotification(payload.type) ? "&focusChanges=1" : "";
  const target = url.includes("?")
    ? `${url}&source=notification${focus}`
    : `${url}?source=notification`;
  setTimeout(() => {
    uni.navigateTo({
      url: target,
      fail: () => {
        uni.reLaunch({ url: target, fail: () => console.warn("[push] 跳转失败", target) });
      },
    });
  }, 600);
}

/**
 * 前台收到推送：**弹一条本地通知**（`uni.createPushMessage`）+ 回查一次通知接口刷新角标 / 列表。
 *
 * 为什么要自己弹：
 *   Getui 的语义是「**当应用在线时，不会创建通知栏消息**，此时客户端会立即监听到消息内容」
 *   （uni-push 2.0 官方文档）。也就是说**在线（个推长连接）通道天然没有系统通知**，
 *   只有离线走厂商通道时才会由厂商 SDK 建通知栏。
 *   ⇒ 用户「App 开着的时候收不到任何推送提示」，体感就是「订阅了却什么都没收到」。
 *
 *   官方给的正解是「方案一」：监听到消息内容后自己判断要不要创建通知栏消息，
 *   用 `uni.createPushMessage` 手动创建。
 *   这里采用该方案，好处是**通知栏有提示的同时回调不丢**
 *   （消息中心列表、角标仍会刷新）——
 *   而服务端开 `force_notification` 是**互斥**的：一旦强制建通知栏，
 *   客户端就监听不到消息内容，列表与角标都不会刷新。
 *   ⇒ 因此服务端保持 `force_notification=false`，前台提示由 App 端负责。
 *
 * 后台（厂商通道）到达时无需本函数：厂商 SDK 自己会建通知栏。
 */
function handleForeground(raw: RawPushMessage) {
  console.log("[push] 前台收到消息", raw?.type);
  if (PUSH_FOREGROUND_NOTIFICATION) {
    try {
      createLocalNotification(raw);
    } catch (e) {
      console.warn("[push] 前台创建本地通知失败", e);
    }
  }
  // ⚠️ 必须判登录态：登出后厂商通道仍在 OS 层注册着，仍会收到离线推送。
  //   此时 refreshAfterPush → GET /notifications/unread → 401 →
  //   request.ts 走 refresh 失败分支 → 弹**强制登录 modal**，
  //   用户没做任何事就被要求登录。
  if (getAccessToken()) {
    try {
      useNotificationStore().refreshAfterPush();
    } catch (e) {
      console.warn("[push] 刷新通知失败", e);
    }
  }
}

/**
 * 前台自建一条本地通知。
 *
 * payload 统一传 JSON 字符串：uni.createPushMessage 的 payload 支持
 * string | Object，但点击本地通知时 plus.push 的 click 回调里拿到的是字符串，
 * 传字符串可与 parsePushPayload 的解析口径保持一致（点击后能正常跳转）。
 *
 * channelId 只在 Android 传：iOS 不支持该参数（官方文档标注 iOS 不支持设置）。
 */
function createLocalNotification(raw: RawPushMessage) {
  const title = String(raw?.title || "").trim();
  const content = String(raw?.content || "").trim();
  if (!title && !content) return;
  const payload = raw?.payload;
  const payloadText =
    typeof payload === "string" ? payload : JSON.stringify(payload || {});
  const options: Record<string, unknown> = {
    title: title || "活动提醒",
    content: content || "你有新的活动消息",
    payload: payloadText,
    sound: "system",
    cover: false,
    delay: 0,
  };
  // ⚠️ 平台判定同样必须放在运行时：`#ifdef ANDROID` 在 Android 与鸿蒙两端都是
  //   false（编译管线不认这个宏），用它会导致 Android 上本地通知**不带 channelId**
  //   ⇒ 落到默认渠道。详见 ensurePushChannel 的注释。
  // #ifdef APP-PLUS
  try {
    if (plus.os.name === "Android") {
      options.channelId = PUSH_CHANNEL_ID;
    }
  } catch (e) {
    console.warn("[push] 设置通知渠道失败", e);
  }
  // #endif
  (uni as any).createPushMessage(options);
}

/** 点击系统通知：跳转 + 刷新未读数与列表 */
function handleClick(raw: RawPushMessage) {
  const payload = parsePushPayload(raw);
  console.log("[push] 通知点击", payload);
  // 来源渠道标记：本次会话是「从推送进来的」。
  // 必须在 track 之前设置 —— source 是**事件发生时**读的，
  // 顺序反了这条 notification_click 事件就带上旧渠道。
  setAnalyticsSource("push");
  // 埋点：推送点击（判断推送是否真的带来回访）
  //
  // ⚠️ type 必须取 payload 的**消息类型**（venue_change / time_change / …），
  //   不是 relatedType（活动变更类恒为 event，那是关联实体类型）。
  //   早前这里记的是 relatedType ⇒ 两种通路的埋点都分不出 7 种消息类型，
  //   后台看到的「notification_click.type=event」没有任何分析价值。
  track(ANALYTICS_EVENTS.NOTIFICATION_CLICK, {
    channel: "push",
    type: String(payload.type || ""),
    entity: String(payload.relatedType || ""),
  });
  try {
    useNotificationStore().refreshAfterPush();
  } catch (e) {
    console.warn("[push] 刷新通知失败", e);
  }
  navigateByPush(payload);
}

/**
 * 归一化 `uni.onPushMessage` 的回调结果。
 * 官方回调形如 `{ type: 'receive' | 'click', data: { title, content, payload } }`，
 * 消息体在 data 里再嵌一层，直接丢给 parsePushPayload 会取不到 payload。
 *
 * ⚠️ 只认 `data.payload`，**不拿 `data.data` 兜底**：那是臆测字段，
 *    万一它承载的是别的业务数据会被误当 payload 解析出错误的跳转地址。
 *    取不到 payload 就让它取不到 —— parsePushPayload 兜底返回空对象，
 *    后续按「无可跳转内容」处理，比猜错链接安全得多。
 */
function normalizeOnPushMessage(res: any): RawPushMessage {
  const data = res?.data;
  if (data && typeof data === "object") {
    return {
      type: res?.type,
      title: data.title,
      content: data.content,
      payload: data.payload,
    };
  }
  return {
    type: res?.type,
    payload: typeof data === "string" ? data : undefined,
  };
}

/**
 * 前台收到消息的去重。
 *
 * 与点击去重同源的问题：`uni.onPushMessage` 的 receive 与 `plus.push` 的 receive
 * 在部分基座上会同时触发，不去重会导致同一条消息连续回查两次 HTTP 接口。
 * 1s 窗口足够——两条回调的到达间隔在毫秒级。
 */
let lastReceiveKey = "";
let lastReceiveAt = 0;

function handleForegroundOnce(raw: RawPushMessage) {
  const key = raw?.title
    ? `${raw.type}|${raw.title}|${raw.content || ""}`
    : String(raw?.type);
  const now = Date.now();
  if (key === lastReceiveKey && now - lastReceiveAt < 1000) {
    console.log("[push] 重复前台消息，已忽略", key);
    return;
  }
  lastReceiveKey = key;
  lastReceiveAt = now;
  handleForeground(raw);
}

/**
 * 点击去重：`onPushMessage` 的 click 与 plus.push 的 click 在厂商通道下会
 * 同时触发，不去重会导致同一条通知连续跳转两次。
 */
let lastClickKey = "";
let lastClickAt = 0;

function handleClickOnce(raw: RawPushMessage) {
  const payload = parsePushPayload(raw);
  const key = `${payload.url || ""}|${payload.relatedType || ""}|${payload.relatedId || ""}`;
  const now = Date.now();
  if (key === lastClickKey && now - lastClickAt < 2000) {
    console.log("[push] 重复点击事件，已忽略", payload);
    return;
  }
  lastClickKey = key;
  lastClickAt = now;

  // 冷启动时 cid / 页面栈都还没就绪，缓存一拍等 onShow 补跳。
  // ⚠️ click_action_type 只在 plus.push 的原始消息上，onPushMessage 归一化后没有这层
  if (
    !payload.relatedId &&
    !payload.url &&
    (raw as any)?.data?.click_action_type
  ) {
    handleClick(raw);
    return;
  }
  if (!payload.relatedId && !payload.url) {
    // 通知点击没有带定位信息 ⇒ 进消息中心（见 fallbackToNotificationCenter）
    fallbackToNotificationCenter();
    return;
  }
  handleClick(raw);
}

/**
 * 通知点击拿不到定位信息时的**唯一**出口：消息中心。
 *
 * 场景（2026-11-20 实测，鸿蒙与安卓**都**存在）：
 *   厂商通道（离线通知）点击后，系统只负责把 App 拉起来，
 *   **通知里的 payload 不一定能回到 JS**：
 *   · 鸿蒙：uni-push 鸿蒙不支持 intent 形态，点击形态固定为 startapp；
 *   · 安卓：部分 ROM 对 intent:// 的 extras 解析不一致，payload 会丢；
 *   ⇒ onPushMessage 的 click 回调里既没有 relatedId 也没有 url。
 *
 * ⚠️ 这里**不猜**「跳最新一条未读」：
 *   那样会把用户带到**另一条**通知的活动上（误导），
 *   且那个活动可能已下架 ⇒ 落到一个打不开的详情页。
 *   ⇒ 统一进消息中心，由用户自己选要看哪一条。
 */
function fallbackToNotificationCenter(): void {
  console.log("[push] 通知点击无定位信息，跳转消息中心");
  // ⚠️ 这条路径在鸿蒙/部分安卓 ROM 上是**常态**（厂商通道点击拿不到 payload），
  //   不是边缘分支 ⇒ 埋点与未读刷新必须在这里也做一遍。
  //   早期实现只在 handleClick（有 payload）里做，鸿蒙推送点击量因此恒为 0。
  try {
    track(ANALYTICS_EVENTS.NOTIFICATION_CLICK, {
      channel: "push",
      type: "",
      entity: "",
    });
  } catch (e) {
    console.warn("[push] 点击埋点失败", e);
  }
  try {
    useNotificationStore().refreshAfterPush();
  } catch (e) {
    console.warn("[push] 刷新通知失败", e);
  }
  navigateByPush({ url: NOTIFICATION_CENTER_PATH });
}

// ── 鸿蒙通知栏点击的「启动参数」通路 ──────────────────────────────

/**
 * 鸿蒙（HarmonyOS NEXT）点击通知后的补跳入口。
 *
 * 背景（2026-11-20 真机问题）：
 *   鸿蒙端 uni-push 的厂商通道通知点击形态固定为「拉起应用」，
 *   `uni.onPushMessage` 的 click 回调**拿不到通知 payload**（详见
 *   fallbackToNotificationCenter 的注释）⇒ 点击只打开 App，不跳活动页。
 *
 * 修复方案：
 *   云函数 unipush-send 对鸿蒙通道下发 `click_type: 'want'`，want 的
 *   parameters 里塞 `{ gttask, payload }`（payload 即通知 JSON 字符串）。
 *   鸿蒙系统点击通知后会用这个 want 拉起 EntryAbility
 *   （冷启动走 onCreate，热启动走 onNewWant），parameters 随之进入
 *   uni 的启动参数，JS 侧用 `uni.getLaunchOptionsSync()` /
 *   `uni.getEnterOptionsSync()` 读取。
 *
 * ⚠️ want.parameters 在 JS 侧的确切挂载位置官方没有文档承诺
 *   （launchOptions 结构为 { path, query, referrerInfo, ... }），
 *   所以下面的 extractWantPayload 对 query.payload / query.parameters.payload /
 *   顶层 parameters.payload 等多种形态做防御式查找，找不到就只留日志、
 *   不影响正常启动。真机联调时用 VITE_KEEP_CONSOLE=true 出包，
 *   过滤 "[push] 鸿蒙启动参数" 即可看到原始结构。
 */
let lastWantKey = "";
let lastWantAt = 0;

/** 从启动参数对象里防御式地找推送 payload（string 或 object），找不到返回 undefined */
function extractWantPayload(
  options: any,
): string | Record<string, unknown> | undefined {
  if (!options || typeof options !== "object") return undefined;
  const candidates: unknown[] = [
    // 形态一：parameters 被平铺进 query（path 查询串解析而来）
    options.query?.payload,
    // 形态二：parameters 作为对象挂在 query.parameters
    options.query?.parameters?.payload,
    // 形态三：want 的 parameters 直接挂在启动参数顶层
    options.parameters?.payload,
  ];
  for (const c of candidates) {
    if (typeof c === "string" && c.trim().startsWith("{")) return c;
    if (c && typeof c === "object") return c as Record<string, unknown>;
  }
  return undefined;
}

/**
 * 读取鸿蒙启动 / 回前台参数，若其中带有推送 payload 则按「通知点击」处理。
 *
 * 调用时机（App.vue）：
 *   afterPrivacyConsent()（initPush 之后）—— 覆盖冷启动；
 *   onShow —— 覆盖热启动（onNewWant 拉起已在后台的 App）。
 *
 * 合规：只读启动参数，不触碰设备标识；且调用点都在隐私同意之后。
 */
export function handleHarmonyLaunchWant(): void {
  if (!isHarmonyRuntime()) return;
  try {
    const uniAny = uni as any;
    const launch =
      typeof uniAny.getLaunchOptionsSync === "function"
        ? uniAny.getLaunchOptionsSync()
        : undefined;
    const enter =
      typeof uniAny.getEnterOptionsSync === "function"
        ? uniAny.getEnterOptionsSync()
        : undefined;
    // 热启动（onNewWant）的参数优先：它才是本次点击带进来的那份
    const payload = extractWantPayload(enter) ?? extractWantPayload(launch);
    if (!payload) return;
    const parsed = parsePushPayload({ payload });
    console.log("[push] 鸿蒙启动参数含推送 payload", parsed);

    // 去重：冷启动时 afterPrivacyConsent 与随后的 onShow 都会读到同一份
    // launchOptions，不去重会连跳两次。10s 窗口覆盖这个间隔；
    // 之后用户再次点击同一条通知（新的 want）仍能正常跳转。
    const key = `${parsed.url || ""}|${parsed.relatedType || ""}|${parsed.relatedId || ""}`;
    const now = Date.now();
    if (key === lastWantKey && now - lastWantAt < 10000) {
      console.log("[push] 重复鸿蒙启动参数，已忽略", parsed);
      return;
    }
    lastWantKey = key;
    lastWantAt = now;

    // 复用通知点击的完整链路：埋点 + 刷新未读 + 跳转（自带 600ms 延迟与兜底）。
    // 注意：个推对鸿蒙通道没有点击回执，这里的 NOTIFICATION_CLICK 埋点
    // 是鸿蒙推送点击量的唯一数据来源。
    if (!parsed.relatedId && !parsed.url) {
      fallbackToNotificationCenter();
      return;
    }
    handleClick({ payload });
  } catch (e) {
    console.warn("[push] 鸿蒙启动参数处理失败", e);
  }
}

let inited = false;

/**
 * 初始化推送监听。App.vue onLaunch 调用一次。
 * 幂等：重复调用直接返回。
 */
export function initPush() {
  // 不可用时**必须**留下原因：以前这里直接 return，App 照常运行但推送整条链路
  // （取 cid → 上报 → 收消息）全部失效，现场无法区分「基座不支持」和「后端故障」。
  const reason = pushUnavailableReason();
  if (reason) {
    pushDiagOnce("init", `[push] 推送未初始化：${reason}`);
    return;
  }
  if (inited) return;
  inited = true;

  // 依赖前提（各端各自勾选）：
  //   Android/iOS：manifest.json → app-plus.distribute.sdkConfigs.push.unipush
  //                = { version:"2", offline:true }，编译器才会注入 @dcloudio/uni-push
  //   鸿蒙：      manifest.json → app-harmony.distribute.modules.uni-push
  //   缺任一项，initPush 会在上面的 pluginReady() 处直接静默 return。
  //
  // ⚠️ 下面这段**不能**包在 `#ifdef APP-PLUS` 里：
  //   鸿蒙编译时 APP-PLUS 宏不成立（鸿蒙用 APP-HARMONY），
  //   整块被剔除 ⇒ 鸿蒙既不注册 onPushMessage、也不取 cid（收不到任何推送）。
  //
  // uni.onPushMessage 是 uni-push 2.0 的官方消息回调：
  //   type=receive —— App 在前台时收到消息（在线推送，不依赖厂商通道）
  //   type=click   —— 用户点击通知
  // uni-push 1.0 时代的 pushMessageReceived / pushMessageClicked 事件在 2.0 下
  // 不再触发，不要再注册它们。
  const uniPush = uni as unknown as {
    onPushMessage?: (
      cb: (res: any) => void,
      options?: { requestPermission?: boolean | null } | null,
    ) => void;
  };
  if (typeof uniPush.onPushMessage !== "function") {
    // 有 cid 但没有 2.0 的事件 API：说明是 uni-push 1.0 形态的包，
    // 前台消息只能靠 plus.push 兜底，行为与 2.0 不一致，必须留痕。
    pushDiagOnce(
      "noOnPushMessage",
      "[push] uni.onPushMessage 不存在：当前包不是 uni-push 2.0，仅靠 plus.push 兜底",
    );
  }
  try {
    // ⚠️ **不传 requestPermission**（2026-11-20 产品决策）：
    //   传 `{ requestPermission: true }` 会让 uni-push 在注册监听时弹出
    //   Android 13+ 的 POST_NOTIFICATIONS 系统授权框 —— 启动即弹窗太打扰，
    //   且鸿蒙上该选项根本无效（空操作）。
    //   现在统一策略：启动不申请任何权限，由常驻的「系统推送提醒」卡片
    //   （components/PushRemindEntry）按需申请 —— 可申请则拉起系统弹窗，
    //   已被永久拒绝则引导去系统设置（ensureSystemPermission 一条链路）。
    uniPush.onPushMessage?.((res: any) => {
      const raw = normalizeOnPushMessage(res);
      console.log("[push] onPushMessage", res?.type);
      if (res?.type === "click") handleClickOnce(raw);
      else handleForegroundOnce(raw);
    });
  } catch (e) {
    console.warn("[push] onPushMessage 注册失败", e);
  }

  // #ifdef APP-PLUS
  // plus.push 兜底：与上面的 onPushMessage 互为补充，由 handleClickOnce /
  // handleForegroundOnce 去重后不会重复处理。
  // 刻意保留是因为 onPushMessage 并非在所有基座 / ROM 上都稳定派发，
  // 一旦只有它而没有兜底，前台消息与被杀后拉起的点击都会静默丢失，且无从排查。
  //
  // ⚠️ 这一段只在 Android/iOS 生效：plus.push 是 5+ App 的原生 API，
  //   鸿蒙没有 plus 运行时（鸿蒙走上面的 uni.onPushMessage）。
  try {
    plus.push.addEventListener("receive", (msg: any) =>
      handleForegroundOnce(msg),
    );
    plus.push.addEventListener("click", (msg: any) => handleClickOnce(msg));
  } catch (e) {
    console.warn("[push] plus.push 事件注册失败", e);
  }
  // #endif

  // 通知渠道（Android 8+）：必须先建好渠道，厂商通道通知才不会落到默认渠道。
  // 内部有 ANDROID 宏与 try/catch，鸿蒙/iOS 调用是安全的空操作。
  ensurePushChannel();

  // ── 注册前置：登录之前就把 uni-push 的 SDK 注册跑起来 ──────────────
  //
  // uni.getPushClientId() 会触发 uni-push 2.0 的 SDK 注册流程
  // （厂商通道注册 → 向个推换取 cid），这与「用户是否登录」无关。
  // 以前只在登录后取 cid，于是「登录那一刻 SDK 还没注册完」就会取空，
  // 导致登录后一段时间内既拿不到 cid 也上报不了后台，
  // 表现为「刚登录的用户收不到任何订阅通知」。
  //
  // 现在拆成两段：
  //   登录前（这里）：注册 + 把 cid 落本地缓存
  //   登录后（syncPushToken）：读缓存绑定上报
  //
  // ⚠️ 预注册拿到 cid 后要**补一次绑定上报**：
  //   冷启动时 onShow 的 syncPushToken 可能跑在 SDK 注册完成之前
  //   （那时缓存还是空的，上报不了）⇒ 注册完成后必须自己补报，
  //   否则「本次启动拿到的 cid」要等到下一次回前台才上报。
  //
  // 合规：initPush 在隐私政策同意之后才调用（App.vue afterPrivacyConsent），
  // 取 cid 会读设备标识，不能挪到同意之前。
  void getPushClientId().then((cid) => {
    if (!cid) return;
    console.log("[push] 预注册完成，cid 已缓存");
    // 已登录时立即绑定；未登录则等登录成功后由 notifyLoginSuccess 补报。
    // syncPushToken 内部会判登录态，未登录时是 no-op。
    void syncPushToken();
  });
}

/**
 * 取本机 cid（uni-push 客户端 ID）。插件缺失时返回空串。
 *
 * ⚠️ 必须带超时：uni-push 2.0 在厂商通道注册未完成时，SDK 可能**既不调 success
 * 也不调 fail**（2026-11-13 真机实测：Getui 2.0 注册从未成功 → getPushClientId
 * 永久无回调）。没有超时的话这个 Promise 永不 resolve，
 * syncPushToken() 会一直挂着 → cid 静默不上报 → 后端查不到设备 →
 * 厂商通道无「cid ↔ 小米 token」映射 → 离线推送彻底不通，
 * 而现场**一行错误日志都没有**。超时的作用就是把这种静默失效变成可观测的失败。
 *
 * ⚠️ 单例（single-flight）：initPush 的预注册与 syncPushToken 的取 cid
 *   若是各调一次 SDK，会拿到两个不同的回调时机，甚至只有一个回调
 *   （另一个 Promise 永远挂到超时）。⇒ 共享同一个 Promise，
 *   保证「本次启动的注册结果」只有一个来源。
 */
export function getPushClientId(): Promise<string> {
  if (pendingCid) return pendingCid;
  pendingCid = requestPushClientId().then((cid) => {
    // 空结果（失败 / 超时）不缓存，允许下次重试；
    // 有结果则一直复用（同一次安装内 cid 稳定）。
    if (!cid) pendingCid = null;
    return cid;
  });
  return pendingCid;
}

/** 真正发起一次 SDK 取 cid（带超时保护） */
function requestPushClientId(): Promise<string> {
  return new Promise((resolve) => {
    const reason = pushUnavailableReason();
    if (reason) {
      pushDiagOnce("cid", `[push] 取不到 cid：${reason}`);
      resolve("");
      return;
    }
    let settled = false;
    const finish = (cid: string) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      resolve(cid);
    };
    const timer = setTimeout(() => {
      if (settled) return;
      pushDiagOnce(
        "cidTimeout",
        `[push] getPushClientId 超时（${PUSH_CID_TIMEOUT_MS}ms 无回调）：uni-push SDK 未完成注册` +
          "（厂商通道注册未成功时 SDK 不回调）。此时拿不到 cid，App 无法上报推送通道",
      );
      finish("");
    }, PUSH_CID_TIMEOUT_MS);
    try {
      (uni as any).getPushClientId({
        success: (res: any) => {
          console.log("[push] getPushClientId 成功");
          if (!res?.cid) {
            pushDiagOnce(
              "cidEmpty",
              "[push] getPushClientId 返回空 cid：SDK 可能未完成注册",
            );
            finish("");
            return;
          }
          // 落缓存：登录前取到的 cid 也要留着，等登录后直接绑定上报
          writeCachedCid(res.cid);
          finish(res.cid);
        },
        fail: (e: any) => {
          console.warn("[push] getPushClientId 失败", e);
          finish("");
        },
      });
    } catch (e) {
      console.warn("[push] getPushClientId 异常", e);
      finish("");
    }
  });
}

/**
 * 把 cid 绑定到当前账号（上报后端）。必须在**已登录**状态下调用，否则 401。
 *
 * cid 来源：优先用本地缓存（上一��启动取到的），缓存为空才现场取。
 *
 * ⚠️ **每次启动都会上报**（这正是「登录后是否每次启动都上报 cid」的答案）：
 *   App.vue onLaunch → initPush（预注册，落缓存）
 *   App.vue onShow   → syncPushToken（回前台就补报）
 *   登录成功 / 协议补签 → syncPushToken
 *   bootstrapSession（冷启动带 token 进来）→ syncPushToken
 *   ⇒ 冷启动、登录、回前台、订阅成功，四条路径都会走到这里。
 *
 * ⚠️ **缓存里的 cid 可能是旧的**：
 *   cid 由厂商 SDK 在注册时分配，换机/重装/重新注册都会变。
 *   若只上报缓存里的旧 cid，后台就一直持有一个失效通道 ⇒ 通知永远到不了。
 *   ⇒ 这里的做法是：**先读缓存快速上报（保证有通道）**，
 *     再等 SDK 的本次注册结果，**若与缓存不同则再上报一次**覆盖。
 *     后台按 (user_id, device_id) 覆盖写，不需要 App 传 prev_cid。
 *
 * 幂等：后台按 (user_id, device_id) 覆盖同一行，重复上报不会产生脏数据。
 */
export async function syncPushToken(): Promise<boolean> {
  if (!pushEnabled()) return false;
  // 登录态判定：读 storage 里的 access token（不依赖 user store，避免循环依赖
  // 与动态 import —— 动态 import 会让 Vite 注入 document.baseURI 的预加载代码，
  // 在鸿蒙逻辑层直接抛 ReferenceError，详见本文件顶部注释）。
  //
  // ⚠️ 口径比 user store 的 isLoggedIn 略宽（store 还要求已拉到 user 信息、
  //   且不需要补签协议）：这里只要有有效 access token 就允许上报 cid。
  //   上报接口本身带 token、由后端鉴权，多上报一次不会串号。
  if (!getAccessToken()) {
    // 未登录是正常状态（游客浏览）。注册已在 initPush 时前置完成，
    // 这里只是「不绑定」—— 等用户登录成功后会自动补一次绑定。
    pushDiagOnce("anon", "[push] 跳过 cid 绑定：当前未登录");
    return false;
  }

  // 先用缓存快速上报：保证后台**马上**有一个通道可用。
  const generation = bindingGeneration;
  const cached = readCachedCid();
  let ok = false;
  if (cached) {
    ok = await reportCid(cached, generation);
  }

  // 再取一次本次启动的真实 cid（single-flight，与 initPush 预注册共享同一个 Promise）。
  // 缓存为空时这一步就是唯一来源；缓存非空时这一步用于发现「cid 已变」。
  const fresh = await getPushClientId();
  if (generation !== bindingGeneration || unbinding) return false;
  if (fresh && (fresh !== cached || !ok)) {
    ok = (await reportCid(fresh, generation)) || ok;
  }
  if (!ok && !cached && !fresh) {
    pushDiagOnce("noCid", "[push] cid 绑定跳过：未取到 cid");
  }
  return ok;
}

/**
 * 上报一次 cid 绑定。
 *
 * 同一 cid 已经上报成功过就跳过：避免每次 onShow 都打一次网络请求
 * （onShow 在切后台/回前台时高频触发）。
 */
function reportCid(cid: string, generation: number): Promise<boolean> {
  if (!cid || unbinding || generation !== bindingGeneration || !getAccessToken()) {
    return Promise.resolve(false);
  }
  if (reportedCid === cid) return Promise.resolve(true);
  const existing = pendingReports.get(cid);
  if (existing) return existing;

  const task = submitCid(cid, generation);
  pendingReports.set(cid, task);
  void task.finally(() => {
    if (pendingReports.get(cid) === task) pendingReports.delete(cid);
  });
  return task;
}

async function submitCid(cid: string, generation: number): Promise<boolean> {
  try {
    await pushApi.reportPushToken(cid, getDeviceId(), getPushPlatform(), getPushVendor());
    if (generation !== bindingGeneration || unbinding) return false;
    reportedCid = cid;
    await syncXiaomiSubscribeState();
    console.log("[push] cid 绑定成功", { platform: getPushPlatform(), vendor: getPushVendor() });
    return true;
  } catch (e) {
    console.warn("[push] cid 绑定失败", e);
    return false;
  }
}

/**
 * 登出 / 切换账号时解绑，避免把上一个账号的通知推给本机用户。
 *
 * ⚠️ 解绑与去重状态复位必须成对：后端绑定行被删掉后，
 *   若 reportedCid 不清空，重新登录时 reportCid 会短路、不再上报。
 */
export async function unbindPushToken(): Promise<void> {
  unbinding = true;
  try {
    // 等已发送的绑定完成再解绑，避免旧请求晚于解绑写回设备记录。
    await Promise.allSettled([...pendingReports.values()]);
    if (pushEnabled() && getAccessToken()) {
      await pushApi.unbindPushToken(getDeviceId());
    }
  } catch (e) {
    console.warn("[push] 解绑失败", e);
  } finally {
    // 无论解绑成功与否都要复位：解绑失败时后端可能还留着旧绑定行，
    // 此时重新登录仍需重新上报一次，让服务端以新账号为准。
    resetPushTokenBinding();
    unbinding = false;
  }
}

/**
 * Android 13+ 需要运行时申请 POST_NOTIFICATIONS 权限，否则系统通知不展示。
 * uni-push 在 Android 13 上会自动弹窗，这里只做兜底：拿 cid 失败时主动提示。
 * iOS 通知权限由用户在系统设置授予，App 内无法再次拉起弹窗。
 *
 * 鸿蒙（HarmonyOS NEXT）另有一说：通知权限是
 * `notificationManager` 管的（不是 abilityAccessCtrl 的 user_grant 权限），
 * 这里打一行真实状态，真机排查「为什么收不到通知栏」时第一眼就能看到。
 */
export function checkNotifyPermissionHint(): void {
  // #ifdef APP
  if (isHarmonyRuntime()) {
    const authorized = (uni.getAppAuthorizeSetting?.() as any)?.notificationAuthorized
    console.log(
      "[push] 鸿蒙通知权限状态",
      authorized ?? "unknown",
      "（未开启时用户需到「设置 - 应用和元服务 - idoltrail - 通知」手动打开）",
    )
    return
  }
  // #endif
  // #ifdef APP-PLUS
  const sys = (() => {
    try {
      return uni.getSystemInfoSync() as any;
    } catch {
      return {};
    }
  })();
  const isAndroid13 =
    /android/i.test(sys.platform || "") &&
    Number(sys.osVersionMajor || 0) >= 13;
  if (isAndroid13 && pushEnabled()) {
    console.log(
      "[push] Android 13+ 需确保已授予通知权限（首次调用 getPushClientId 时系统会弹窗）",
    );
  }
  // #endif
}
