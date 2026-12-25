export interface RawPushMessage {
  type?: string;
  title?: string;
  content?: string;
  payload?: string | Record<string, unknown>;
  data?: string | Record<string, unknown>;
}

export interface PushPayload {
  /** 通知类型，与站内通知一致：venue_change / time_change / ... */
  type?: string;
  /** 关联实体类型：event / artist / place */
  relatedType?: string;
  /** 关联实体 ID */
  relatedId?: string | number;
  changeId?: string;
  sessionId?: string | number;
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
export const NOTIFICATION_CENTER_PATH = "/pages/profile/messages";

/**
 * 依据 payload 计算跳转路径，与站内通知点击保持一致。
 *
 * ⚠️ 常态走**第一段**（payload.url）：服务端对活动变更类通知一律下发
 *   pages/event/detail?id=xxx（2026-11-27 产品决策：一律跳活动详情页）。
 *   下面的 relatedType 分派只是**兜底**——payload 丢了 url 时才用得上
 *   （订阅回执 related_type=artist/place/city 等）。
 */
export function resolvePushUrl(payload: PushPayload): string {
  const raw = typeof payload.url === 'string' ? payload.url.trim() : '';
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
        + (payload.sessionId && /^[1-9]\d*$/.test(String(payload.sessionId)) ? `&sessionId=${payload.sessionId}` : "")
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
