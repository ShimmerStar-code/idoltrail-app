// 小米订阅消息（2026 消息分类新规）相关配置。
//
// ⚠️ 背景（DCloud 公告 42695 / 小米 2026 消息分类新规）：
//   小米原「个人订阅」通道于 2026-08-01 关闭申请入口，2026-12-31 正式关停。
//   新的「订阅类」消息只能走 8 个专属订阅类目（资讯订阅、直播预约、活动预约、
//   赛事预约、作品预约、游戏内动态提醒、上线提醒、商品预约），
//   且必须由**用户主动订阅**（调原生 requestSubscribeChannel）后才可下发。
//
//   本 App 使用「资讯订阅」：用户订阅某个对象 → 对象发生活动变更时推送提醒。
//
//   以下值来自小米开发者后台已审核通过的「订阅提醒」channel 与 M12865 模板：
//   - SUBSCRIBE_CHANNEL_ID  小米分配给本 App 的「资讯订阅」channel id
//   - TEMPLATE_ID           小米分配的模板 id（订阅类消息必须带模板）
//   - TEMPLATE_PARAM_KEYS   M12865 的模板变量名
//
//   取值错误的后果（都不是崩溃，而是"推了没反应"，很难自查）：
//   - channel id 填错 → 小米返回 -10002（所有 channelId 无效）
//   - template id 填错 → 小米侧模板校验失败，消息被丢弃
//   - 模板变量个数/顺序不对 → 小米侧模板校验失败，消息被丢弃
//
//   验证入口见 docs/xiaomi-subscribe.md。

/** 小米「资讯订阅-订阅提醒」channel id。 */
export const SUBSCRIBE_CHANNEL_ID = "164658";

/** 单条更新：您订阅的{$keywords1$}更新了: {$keywords2$}。 */
export const TEMPLATE_ID = "M12865";
/** 热点资讯：您订阅的{$keywords1$}有热点: {$keywords2$}。 */
export const HOT_TEMPLATE_ID = "M12866";
/** 合并更新：您订阅的{$keywords1$}有{$keywords2$}条更新。 */
export const SUMMARY_TEMPLATE_ID = "M12867";

/** 三个模板共用同一组变量名。 */
export const TEMPLATE_PARAM_KEYS: string[] = ["keywords1", "keywords2"];

/**
 * 订阅弹窗的最大展示数量。
 *
 * 小米 SDK 对传入的 List 做长度校验，单次调用最多展示 3 个 channel，超出部分丢弃。
 */
export const MAX_CHANNELS_PER_REQUEST = 3;

/**
 * 小米订阅弹窗频控（系统侧强制，App 侧也要预判以免用户反复点）。
 *
 *   - 30 秒内最多调用 1 次
 *   - 单 channel 一个月内最多调用 2 次
 */
export const FREQ_LIMIT_WINDOW_MS = 30 * 1000;
export const FREQ_LIMIT_PER_MONTH = 2;
