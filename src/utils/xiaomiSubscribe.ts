// 小米订阅授权（2026 消息分类新规）的 App 侧封装。
//
// ⚠️ 这个文件是**业务层**，不直接碰原生 API：
//   真正的原生调用在 src/uni_modules/uts-xiaomi-subscribe（UTS 插件 + Kotlin 混编）。
//   本文件负责：能力探测、频控、状态持久化、错误语义化、埋点。
//
// 为什么要有这一层（而不是页面直接调插件）：
//   1. 小米对订阅弹窗有**硬频控**：30 秒最多 1 次、单 channel 每月最多 2 次。
//      页面直接调的话，用户连点两下就会吃到 -500，表现为「点了没反应」。
//      本地预判 + 明确文案，比让用户撞系统的静默频控好得多。
//   2. 插件只在 App 平台存在，H5 / 小程序端要能编译通过 → 平台分支收在这里。
//   3. 「订阅状态」要跨页面、跨进程保留（用户订阅后，下拉刷新活动详情不应再弹窗）。
//
// ⚠️ 合规：小米要求「订阅/取消订阅在同一页面、默认关闭、订阅状态可见」。
//   本文件只提供能力，不负责 UI 呈现 —— UI 在 pages/event/detail.vue。

import {
  SUBSCRIBE_CHANNEL_ID,
  AUDIT_CHANNEL_ID,
  ACCOUNT_CHANNEL_ID,
  MAX_CHANNELS_PER_REQUEST,
  FREQ_LIMIT_WINDOW_MS,
  FREQ_LIMIT_PER_MONTH,
} from "@/constants/xiaomiSubscribe";
import { track } from "@/utils/analytics";
import { ANALYTICS_EVENTS } from "@/constants/analytics";
import { pushApi } from "@/api/push";
import {
  ensureSystemPermission,
  getSystemPermission,
  openAppAuthorizeSetting,
} from "@/utils/privacy";
import { getAccessToken } from "@/utils/storage";

// UTS 插件只在 App 平台存在，H5 / 小程序端 import 不到 → 用条件编译隔离。
// 类型声明见 src/types/xiaomi-subscribe.d.ts。
//
// ⚠️ 只用 `#ifdef APP-PLUS`（本项目编译管线唯一可靠识别的平台标识）。
//   `#ifdef APP-ANDROID` 在本项目会被**整块剔除**（见 src/utils/privacy.ts 的说明），
//   Android / iOS 分流一律走运行时的 plus.os.name。
// #ifdef APP-PLUS
import {
  requestSubscribeChannel as nativeRequestSubscribeChannel,
  hasSubscribeChannelSupport as nativeHasSubscribeChannelSupport,
  getSubscribeChannelState as nativeGetSubscribeChannelState,
  openSubscribeChannelSettings as nativeOpenSubscribeChannelSettings,
} from "@/uni_modules/uts-xiaomi-subscribe";
// #endif

// ─── 本地存储 ───
//
// key 独立于 token 体系（fans:auth:*），退登不清除 —— 订阅状态是**设备级**的
// （小米侧的开关存在系统里，与账号无关）。
const KEY_SUBSCRIBED = "fans:xiaomi:sub:subscribed";
/** 上次发起订阅弹窗的时间戳（ms），用于 30 秒频控 */
const KEY_LAST_REQUEST_AT = "fans:xiaomi:sub:last_request_at";
/** 本月已发起的订阅弹窗次数（单 channel 每月最多 2 次） */
const KEY_MONTH_COUNT = "fans:xiaomi:sub:month_count";
/** 月份标识，形如 202611，用于跨月重置计数 */
const KEY_MONTH_MARK = "fans:xiaomi:sub:month_mark";

/** 订阅结果（业务语义，屏蔽插件的原始码） */
export type SubscribeOutcome = {
  /** 是否成功（订阅已开启） */
  ok: boolean;
  /** 本地是否已是「开关为开」的状态 */
  alreadySubscribed: boolean;
  /** 用户可读的提示 */
  message: string;
  /** 原始码：小米弹窗码 或 插件自定义码，排查用 */
  code: number;
};

/** 插件返回的原始结果形状 */
type NativeResult = {
  code: number;
  channels: Array<{ channelId: string; code: number }>;
  alreadySubscribed: boolean;
  message: string;
};

// ─── 能力探测 ───

/** 是否配置了小米订阅 channel id（没配置就整体不启用） */
export function isXiaomiSubscribeConfigured(): boolean {
  return SUBSCRIBE_CHANNEL_ID.trim().length > 0;
}

/**
 * 小米系 ROM 的品牌关键词（与 uni.getSystemInfoSync().brand 小写包含比对）。
 *
 * 小米系设备上报：小米 = "Xiaomi"、红米 = "Redmi"、POCO = "POCO"。
 */
const XIAOMI_BRAND_KEYWORDS = ["xiaomi", "redmi", "poco"];

/**
 * 是否小米系设备（小米 / 红米 / POCO）。
 *
 * 依据 uni.getSystemInfoSync().brand（Android 上即 Build.BRAND），
 * 用包含匹配兜住定制机的非标上报（如 "xiaomi xxx"）。
 *
 * ⚠️ 取不到 brand 时按**非小米**处理：宁可少提醒小米用户（他仍能在
 *   系统设置里手动开渠道），也不给 OPPO/vivo/华为用户看无关的引导。
 */
export function isXiaomiDevice(): boolean {
  // #ifdef APP-PLUS
  try {
    const brand = String(uni.getSystemInfoSync().brand || "").toLowerCase();
    if (!brand) return false;
    return XIAOMI_BRAND_KEYWORDS.some((k) => brand.includes(k));
  } catch (e) {
    return false;
  }
  // #endif
  return false;
}

/**
 * 当前环境是否支持小米订阅（平台 + 设备双重判定）。
 *
 * 两层：
 *   - 平台：仅 Android（iOS / 鸿蒙 / H5 小米无对应 API）；
 *   - 设备：仅小米系 ROM。
 *
 * ⚠️ 只看 Android **不够**（2026-11 修复）：
 *   unipush 全量内置 xmp，OPPO/vivo/华为机上 hasNativeSubscribeApi 一样是 true，
 *   但发起订阅只会回 -100（设备不支持），还白烧一次本地频控计数；
 *   且 readSystemSubscribeState 在非 MIUI 上查不到 mipush 渠道会误报 disabled，
 *   导致 PushRemindEntry 永远显示「小米订阅提醒未开启」、
 *   syncXiaomiSubscribeState 还会把这个假状态上报服务端。
 *
 * ⚠️ Android / iOS 分流走**运行时**的 plus.os.name，不用条件编译 ——
 *   `#ifdef APP-ANDROID` 在本项目会被整块剔除（见 src/utils/privacy.ts）。
 */
export function isXiaomiSubscribeSupported(): boolean {
  // #ifdef APP-PLUS
  try {
    if (plus.os.name !== "Android") return false;
  } catch (e) {
    return false;
  }
  return isXiaomiDevice();
  // #endif
  return false;
}

/**
 * 运行时探测包内是否有小米订阅 API（xmp ≥ 3.3.7）。
 *
 * 与「环境支持」的区别：这是**包**的能力，不是环境的。
 * 标准运行基座 / 旧云包里的 xmp 是 3.3.3，没有 requestSubscribeChannel。
 */
export function hasNativeSubscribeApi(): boolean {
  // #ifdef APP-PLUS
  try {
    return nativeHasSubscribeChannelSupport() === true;
  } catch (e) {
    return false;
  }
  // #endif
  return false;
}

// ─── 状态持久化 ───

export type XiaomiSystemSubscribeState =
  "enabled" | "disabled" | "unsupported" | "unknown";

/** 读取系统状态；unknown/unsupported 不得覆盖本地或服务端状态。 */
export function readSystemSubscribeState(): XiaomiSystemSubscribeState {
  if (
    !isXiaomiSubscribeConfigured() ||
    !isXiaomiSubscribeSupported() ||
    !hasNativeSubscribeApi()
  ) {
    return "unsupported";
  }
  // #ifdef APP-PLUS
  try {
    const state = nativeGetSubscribeChannelState(SUBSCRIBE_CHANNEL_ID.trim());
    if (
      state === "enabled" ||
      state === "disabled" ||
      state === "unsupported" ||
      state === "unknown"
    ) {
      return state;
    }
  } catch (e) {
    console.warn("[xiaomiSubscribe] 读取系统订阅状态失败", e);
  }
  // #endif
  return "unknown";
}

export function isSubscribed(): boolean {
  const state = readSystemSubscribeState();
  if (state === "enabled" || state === "disabled") {
    setSubscribed(state === "enabled");
    return state === "enabled";
  }
  return uni.getStorageSync(KEY_SUBSCRIBED) === "1";
}

function setSubscribed(v: boolean) {
  if (v) {
    uni.setStorageSync(KEY_SUBSCRIBED, "1");
  } else {
    uni.removeStorageSync(KEY_SUBSCRIBED);
  }
}

function currentMonthMark(): string {
  const d = new Date();
  return `${d.getFullYear()}${String(d.getMonth() + 1).padStart(2, "0")}`;
}

function lastRequestAt(): number {
  return Number(uni.getStorageSync(KEY_LAST_REQUEST_AT)) || 0;
}

/** 本月已发起的弹窗次数（跨月自动归零） */
function monthCount(): number {
  if (uni.getStorageSync(KEY_MONTH_MARK) !== currentMonthMark()) {
    return 0;
  }
  return Number(uni.getStorageSync(KEY_MONTH_COUNT)) || 0;
}

/**
 * 本月的订阅授权额度。
 *
 * ⚠️ 为什么把它做成「可查询」而不是只在申请失败时才知道：
 *   小米的额度（每月 2 次）用完就**没法申请**了，而且小米不提供恢复接口。
 *   所以入口必须**提前告诉用户还剩几次**，并在用完后把人引到系统设置
 *   让用户自己手动打开订阅开关（那条路不消耗额度）。
 */
export type XiaomiSubscribeQuota = {
  /** 本月已发起过几次 */
  used: number;
  /** 本月总次数（小米限制 = 2） */
  limit: number;
  /** 还剩几次 */
  remaining: number;
  /** 额度是否已用完（用完 ⇒ 不能再弹授权窗） */
  exhausted: boolean;
};

/** 读取本月的订阅授权额度。 */
export function getXiaomiSubscribeQuota(): XiaomiSubscribeQuota {
  const used = monthCount();
  const limit = FREQ_LIMIT_PER_MONTH;
  return {
    used,
    limit,
    remaining: Math.max(0, limit - used),
    exhausted: used >= limit,
  };
}

function recordRequest() {
  uni.setStorageSync(KEY_LAST_REQUEST_AT, String(Date.now()));
  uni.setStorageSync(KEY_MONTH_MARK, currentMonthMark());
  uni.setStorageSync(KEY_MONTH_COUNT, String(monthCount() + 1));
}

// ─── 频控 ───

export type FreqGuard = {
  allowed: boolean;
  /** 被拦截时给出的原因（用户可读） */
  reason: string;
  /** 距离可以再发起还需等待的毫秒数 */
  waitMs: number;
};

/**
 * 本地频控预判。
 *
 * 小米的频控是**系统侧**强制的：超了会回 -500，而且系统侧不区分「用户狂点」
 * 和「App 重复发起」。本地先拦一道，避免用户看到"点了没反应"。
 *
 * ⚠️ 计数只在**真正发起**时 +1（recordRequest 在调插件前调用）：
 *   频控是针对「弹窗请求」的，不是针对「点击」的。
 *   如果在点击时就计数，用户点了但被本地其他逻辑拦下，也会白扣一次配额。
 */
export function checkSubscribeFrequency(): FreqGuard {
  const since = Date.now() - lastRequestAt();
  if (since < FREQ_LIMIT_WINDOW_MS) {
    const waitMs = FREQ_LIMIT_WINDOW_MS - since;
    return {
      allowed: false,
      reason: `操作太频繁，请 ${Math.ceil(waitMs / 1000)} 秒后再试`,
      waitMs,
    };
  }
  const used = monthCount();
  if (used >= FREQ_LIMIT_PER_MONTH) {
    return {
      allowed: false,
      reason: "操作太频繁，请稍后再试",
      waitMs: 0,
    };
  }
  return { allowed: true, reason: "", waitMs: 0 };
}

// ─── 主流程 ───

/**
 * 发起小米订阅授权。
 *
 * ⚠️ 只在**用户主动触发**时调用（订阅内容 / 点入口卡片的「开启」按钮）——
 *   小米的授权每月只有 2 次，绝不能自动消耗。
 *
 * @param onDone 完成回调（无论成功失败都会调用）
 */
export function requestXiaomiSubscribe(
  onDone: (outcome: SubscribeOutcome) => void,
): void {
  let settled = false;
  let timer: ReturnType<typeof setTimeout> | null = null;
  const complete = (outcome: SubscribeOutcome): void => {
    if (settled) return;
    settled = true;
    if (timer) clearTimeout(timer);
    onDone(outcome);
  };
  const fail = (message: string, code: number): void => {
    complete({ ok: false, alreadySubscribed: isSubscribed(), message, code });
  };

  void (async () => {
    if (!isXiaomiSubscribeConfigured()) {
      fail("小米订阅通道尚未配置", -20005);
      return;
    }
    if (!isXiaomiSubscribeSupported()) {
      fail("当前平台不支持小米订阅", -20001);
      return;
    }
    if (!hasNativeSubscribeApi()) {
      fail("当前安装包的小米 SDK 版本过低，不支持订阅（需重新打包）", -20003);
      return;
    }

    try {
      // ⚠️ 先看通知权限是不是**本来就已授予**。
      //   如果是本次才拿到的（用户刚在系统弹窗里点「允许」），就在这里收手：
      //   同一次点击里接连弹「安卓通知权限框」+「小米订阅框」两个系统弹窗，
      //   用户极易在第二个框习惯性点拒绝 ⇒ 白烧掉每月仅 2 次的授权额度。
      //   与 PushRemindEntry 的处理一致：提示「再点一次开启」，让用户分两次完成。
      const hadNotification = await getSystemPermission("notification");
      const granted =
        hadNotification ||
        (await ensureSystemPermission(
          "notification",
          "开启系统通知后，活动变更才能及时提醒您",
        ));
      if (!granted) {
        fail("请先允许通知权限", -800);
        return;
      }
      if (!hadNotification) {
        complete({
          ok: false,
          alreadySubscribed: false,
          message: "通知权限已开启，再点一次「开启」完成小米订阅授权",
          code: -701,
        });
        return;
      }
    } catch (e) {
      console.warn("[xiaomiSubscribe] 申请通知权限失败", e);
      fail("通知权限申请失败，请稍后重试", -800);
      return;
    }

    if (isSubscribed()) {
      complete({
        ok: true,
        alreadySubscribed: true,
        message: "已开启活动提醒",
        code: 0,
      });
      void syncXiaomiSubscribeState();
      return;
    }

    const guard = checkSubscribeFrequency();
    if (!guard.allowed) {
      fail(guard.reason, -500);
      return;
    }

    // 一次弹窗申请**两个**通知类别：
    //   164658 订阅提醒（资讯订阅）—— 活动/城市/偶像/场馆的变更提醒
    //   167030 情报进度提醒（审核进度）—— 投稿审核结果
    //
    // ⚠️ 为什么必须一起申请：投稿审核结果走的是**审核进度**消息分类，
    //   用户没授权那个类别 ⇒ 审核结果推送会被小米拦掉（静默失败）。
    //   小米单次最多 3 个 channel，这里只有 2 个。
    const ids = [
      SUBSCRIBE_CHANNEL_ID.trim(),
      AUDIT_CHANNEL_ID.trim(),
      ACCOUNT_CHANNEL_ID.trim(),
    ]
      .filter((id) => id.length > 0)
      .slice(0, MAX_CHANNELS_PER_REQUEST);
    recordRequest();
    timer = setTimeout(() => {
      fail("订阅请求超时，请稍后按系统实际状态重试", -20006);
    }, 15000);

    // #ifdef APP-PLUS
    try {
      nativeRequestSubscribeChannel(ids, (res: NativeResult) => {
        const outcome = toOutcome(res);
        if (outcome.ok) {
          setSubscribed(true);
          void syncXiaomiSubscribeState();
        }
        track(ANALYTICS_EVENTS.XIAOMI_SUBSCRIBE_RESULT, {
          code: res.code,
          ok: outcome.ok,
        });
        complete(outcome);
      });
    } catch (e: unknown) {
      const msg = e instanceof Error ? e.message : String(e);
      fail("发起订阅失败：" + msg, -20004);
    }
    // #endif
  })();
}

/**
 * 发起小米订阅授权（带**授权前预告**）。
 *
 * ⚠️ 为什么弹窗前还要再垫一个 modal（2026-11）：
 *   小米的授权额度**每月只有 2 次**，且「用户在系统弹窗里点拒绝/取消」
 *   也会消耗一次，小米不提供恢复接口。
 *   直接弹系统授权框，用户不明所以点拒绝 = 白烧一次机会。
 *   所以先用人话告诉用户「接下来系统会弹什么、为什么要允许」，
 *   用户点「去授权」才真正发起（点「取消」不消耗任何额度）。
 */
export function requestXiaomiSubscribeWithConfirm(
  onDone: (outcome: SubscribeOutcome) => void,
): void {
  // ⚠️ 非小米设备在最外层直接短路（2026-11-24 修复）：
  //   设备门控原本只在 requestXiaomiSubscribe 内部（用户点「去授权」之后才生效），
  //   OPPO/vivo/华为 用户会先看到一个小米专属的预告 modal ——
  //   无关引导必须拦在弹窗之前（真机日志：ColorOS 上弹出了「开启订阅提醒」）。
  if (!isXiaomiSubscribeConfigured() || !isXiaomiSubscribeSupported()) {
    onDone({
      ok: false,
      alreadySubscribed: false,
      message: "当前平台不支持小米订阅",
      code: -20001,
    });
    return;
  }
  const quota = getXiaomiSubscribeQuota();
  uni.showModal({
    title: "开启订阅提醒",
    content:
      "小米手机需要单独授权「订阅提醒」，才能接收活动变更推送。接下来请在系统弹窗中允许「订阅提醒」「情报进度提醒」两个类别。\n\n" +
      `注意：授权机会每月仅 ${quota.limit} 次（本月剩余 ${quota.remaining} 次），拒绝也会消耗一次机会。`,
    confirmText: "去授权",
    cancelText: "取消",
    success: (res) => {
      if (res.confirm) {
        requestXiaomiSubscribe(onDone);
      } else {
        onDone({
          ok: false,
          alreadySubscribed: isSubscribed(),
          message: "已取消，未消耗申请机会",
          code: -700,
        });
      }
    },
    // modal 自身失败（极端情况）⇒ 退化为直接发起，不阻断流程
    fail: () => requestXiaomiSubscribe(onDone),
  });
}

/** 把插件的原始结果翻译成业务语义 */
function toOutcome(res: NativeResult): SubscribeOutcome {
  const code = res.code;

  // code=0：弹窗正常弹出，看逐 channel 结果
  if (code === 0) {
    const ok = res.channels.some((c) => c.code === 100 || c.code === -300);
    const refused = res.channels.some((c) => c.code === -200);
    if (ok) {
      return {
        ok: true,
        alreadySubscribed: res.alreadySubscribed,
        message: res.alreadySubscribed
          ? "已开启活动提醒"
          : "订阅成功，将为你推送活动提醒",
        code,
      };
    }
    if (refused) {
      return {
        ok: false,
        alreadySubscribed: false,
        message: "你拒绝了订阅授权",
        code,
      };
    }
    return {
      ok: false,
      alreadySubscribed: false,
      message: "订阅未生效（小米返回未知状态）",
      code,
    };
  }

  // code≠0：弹窗未正常弹出，逐个给可读提示
  const messages: Record<string, string> = {
    "-100": "当前设备不支持订阅功能",
    "-200": "订阅鉴权失败，请稍后重试",
    "-300": "请回到 App 界面后再试（设备需处于亮屏状态）",
    "-400": "订阅流程正在进行中，请稍后重试",
    "-500": "操作太频繁，请稍后再试",
    "-600": "订阅参数异常",
    "-700": "已取消订阅",
    "-800": "请先允许通知权限",
    "-900": "订阅失败，请检查网络后重试",
    "-10000": "应用未启用推送，无法订阅",
    "-10001": "当前小米 SDK 版本不支持订阅，请升级 App",
    "-10002": "订阅通道无效（小米后台配置有误）",
    "-10003": "获取订阅通道信息失败，请稍后重试",
    "-20001": "当前平台不支持小米订阅",
    "-20002": "当前安装包未集成小米推送",
    "-20003": "当前安装包的小米 SDK 版本过低，不支持订阅（需重新打包）",
    "-20004": "订阅调用异常",
    "-20005": "小米订阅通道尚未配置",
  };
  return {
    ok: false,
    alreadySubscribed: false,
    message:
      messages[String(code)] || res.message || "订阅失败（" + code + "）",
    code,
  };
}

/** 打开系统 channel 设置，不在本地伪造取消状态。 */
export function openXiaomiSubscribeSettings(): boolean {
  if (
    !isXiaomiSubscribeConfigured() ||
    !isXiaomiSubscribeSupported() ||
    !hasNativeSubscribeApi()
  ) {
    return false;
  }
  // #ifdef APP-PLUS
  try {
    return nativeOpenSubscribeChannelSettings(SUBSCRIBE_CHANNEL_ID.trim());
  } catch (e) {
    console.warn("[xiaomiSubscribe] 打开系统订阅设置失败", e);
  }
  // #endif
  return false;
}

/**
 * 引导用户去系统设置**手动开启**订阅提醒。
 *
 * ⚠️ 为什么需要这条兜底（2026-11）：
 *   小米的订阅授权**每月只有 2 次机会**，用完就没了（小米不提供恢复接口）。
 *   额度用完后，用户仍然可以自己在系统设置里把「订阅提醒」这个通知渠道的
 *   开关打开 —— 这条路**不消耗**小米授权额度。
 *
 * ⚠️ 跳哪个设置页：
 *   - App 的通知权限总开关被关 ⇒ 跳 **App 权限设置**（在那里开通知总开关）
 *   - 总开关是开的、只是渠道开关被关 ⇒ 跳 **通知渠道设置**（在那里开「订阅提醒」）
 */
export async function openXiaomiReminderSettings(): Promise<
  "app" | "channel" | "failed"
> {
  if (!isXiaomiSubscribeConfigured() || !isXiaomiSubscribeSupported()) {
    return "failed";
  }
  // 通知权限总开关被关 ⇒ 跳 App 权限设置。
  const granted = await getSystemPermission("notification").catch(() => true);
  if (!granted) {
    openAppAuthorizeSetting();
    return "app";
  }
  // 总开关是开的 ⇒ 跳渠道设置，让用户手动打开「订阅提醒」。
  if (openXiaomiSubscribeSettings()) {
    return "channel";
  }
  // 包内没有对应 API（老基座）⇒ 退回到 App 权限设置，总比什么都不做强。
  openAppAuthorizeSetting();
  return "app";
}

let syncInFlight: Promise<boolean> | null = null;

/** 按系统真实状态同步服务端；并发调用共享同一次请求。 */
export function syncXiaomiSubscribeState(): Promise<boolean> {
  if (syncInFlight) return syncInFlight;
  syncInFlight = (async () => {
    if (
      !isXiaomiSubscribeConfigured() ||
      !isXiaomiSubscribeSupported() ||
      !hasNativeSubscribeApi()
    ) {
      return false;
    }
    const state = readSystemSubscribeState();
    if (state !== "enabled" && state !== "disabled") {
      return false;
    }
      // 登录态判定：读 storage 的 access token。
      //
      // ⚠️ 不要用 `await import("@/stores/user")`：
      //   App 平台要求单文件（output.format = iife），动态 import 会让 Vite
      //   注入 `new URL(..., document.baseURI)` 的预加载代码，
      //   而**逻辑层没有 document**（鸿蒙 JS 引擎）⇒ 抛 ReferenceError
      //   ⇒ 逻辑层初始化中断（页面卡死 + 推送全链路不工作）。
      //   详见 src/composables/usePush.ts 顶部注释。
      if (!getAccessToken()) return false;


    setSubscribed(state === "enabled");
    await pushApi.reportXiaomiSubscribe(state === "enabled");
    return true;
  })()
    .catch((e) => {
      console.warn("[xiaomiSubscribe] 同步系统订阅状态失败", e);
      return false;
    })
    .finally(() => {
      syncInFlight = null;
    });
  return syncInFlight;
}
