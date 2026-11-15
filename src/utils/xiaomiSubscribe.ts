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
  MAX_CHANNELS_PER_REQUEST,
  FREQ_LIMIT_WINDOW_MS,
  FREQ_LIMIT_PER_MONTH,
} from "@/constants/xiaomiSubscribe";
import { track } from "@/utils/analytics";
import { ANALYTICS_EVENTS } from "@/constants/analytics";
import { pushApi } from "@/api/push";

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
 * 当前环境是否可能支持小米订阅。
 *
 * 注意区分两种"不支持"：
 *   - 环境不支持（H5 / iOS / 鸿蒙）：编译期就知道，直接不启用；
 *   - 设备不支持（非 MIUI / SDK 版本过低）：要等插件回码才知道。
 *
 * ⚠️ Android / iOS 分流走**运行时**的 plus.os.name，不用条件编译 ——
 *   `#ifdef APP-ANDROID` 在本项目会被整块剔除（见 src/utils/privacy.ts）。
 */
export function isXiaomiSubscribeSupported(): boolean {
  // #ifdef APP-PLUS
  try {
    return plus.os.name === "Android";
  } catch (e) {
    return false;
  }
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

export function isSubscribed(): boolean {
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
      reason: "本月订阅授权次数已用完（小米限制每月 2 次），请下月再试",
      waitMs: 0,
    };
  }
  return { allowed: true, reason: "", waitMs: 0 };
}

// ─── 主流程 ───

/**
 * 发起小米订阅授权。
 *
 * @param onDone 完成回调（无论成功失败都会调用）
 */
export function requestXiaomiSubscribe(
  onDone: (outcome: SubscribeOutcome) => void,
): void {
  const fail = (message: string, code: number): void => {
    onDone({ ok: false, alreadySubscribed: isSubscribed(), message, code });
  };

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

  const guard = checkSubscribeFrequency();
  if (!guard.allowed) {
    fail(guard.reason, -500);
    return;
  }

  const ids = [SUBSCRIBE_CHANNEL_ID.trim()].slice(0, MAX_CHANNELS_PER_REQUEST);

  // 计数必须在真正发起前 +1
  recordRequest();

  // #ifdef APP-PLUS
  try {
    nativeRequestSubscribeChannel(ids, (res: NativeResult) => {
      const outcome = toOutcome(res);
      if (outcome.ok) {
        setSubscribed(true);
      }
      track(ANALYTICS_EVENTS.XIAOMI_SUBSCRIBE_RESULT, {
        code: res.code,
        ok: outcome.ok,
      });
      onDone(outcome);
    });
  } catch (e: unknown) {
    const msg = e instanceof Error ? e.message : String(e);
    fail("发起订阅失败：" + msg, -20004);
  }
  // #endif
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

/**
 * 取消订阅。
 *
 * ⚠️ 小米**没有**提供"取消订阅"的 API —— 取消要去系统设置里关。
 * 这里只清本地状态，UI 上应引导用户去「设置 → 通知管理」关闭。
 */
export function cancelXiaomiSubscribe(): void {
  setSubscribed(false);
}

/** CID 绑定成功后补报已授权状态，修复首次上报失败后的长期不一致。 */
export async function syncXiaomiSubscribeState(): Promise<boolean> {
  if (
    !isSubscribed() ||
    !isXiaomiSubscribeConfigured() ||
    !isXiaomiSubscribeSupported()
  ) {
    return false;
  }
  try {
    await pushApi.reportXiaomiSubscribe(true);
    return true;
  } catch (e) {
    console.warn("[xiaomiSubscribe] 补报订阅状态失败", e);
    return false;
  }
}
