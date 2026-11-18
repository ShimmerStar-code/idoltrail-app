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
//   【小米后台实际配置（2026-11 核对）】—— 权威说明见 docs/push-xiaomi-channels.md
//
//   通知类别（channel id）—— 每个类别挂一个「消息分类」，模板必须匹配该分类：
//   - 164658 订阅提醒      资讯订阅(34)  需要模板
//   - 167030 情报进度提醒  审核进度(96)  需要模板   ← 投稿审核结果
//   - 167029 账号变动提醒  其他内容(59)  不需要模板 ← 账号安全（**审核中**）
//
//   模板（订阅提醒类别下）：
//   - P25546 聚合通知      {$type$}{$num$}      多条聚合
//   - P25547 偶像订阅通知  {$type$}{$name$}{$date$}{$city$}{$etype$}{$event$}
//   - P25548 活动取消通知  {$msg$}{$reason$}
//   - P25549 场馆活动通知  {$ven$}{$date$}{$type$}
//   - M12865 资讯更新      {$keywords1$}{$keywords2$}
//   - M12866 热点资讯      {$keywords1$}{$keywords2$}
//   - M12867 订阅提醒(聚合) {$keywords1$}{$keywords2$}
//   审核进度类别下：M12853/54/55（审核中/通过/驳回）
//
//   取值错误的后果（都不是崩溃，而是"推了没反应"，很难自查）：
//   - channel id 填错 → 小米返回 -10002（所有 channelId 无效）
//   - template id 填错 → 小米侧模板校验失败，消息被丢弃
//   - 模板变量个数/顺序不对 → 小米侧模板校验失败，消息被丢弃
//   - **模板与 channel 的消息分类不匹配** → 同样被丢弃
//
//   验证入口见 docs/xiaomi-subscribe.md。

/** 小米「资讯订阅-订阅提醒」channel id（消息分类：资讯订阅 34）。 */
export const SUBSCRIBE_CHANNEL_ID = "164658";

/**
 * 小米「情报进度提醒」channel id（消息分类：审核进度 96）。
 *
 * 投稿审核结果（通过/驳回）走这个类别 —— 它**不是**订阅提醒，
 * 用订阅提醒的模板会被小米判为「模板与消息分类不匹配」而丢弃。
 */
export const AUDIT_CHANNEL_ID = "167030";

/**
 * 小米「账号变动提醒」channel id（消息分类：其他内容 59，**不需要模板**）。
 *
 * ⚠️ 小米后台该类别仍是「审核中」⇒ 现在**不申请**，
 * 账号安全提醒暂时挂在订阅提醒类别上。
 */
export const ACCOUNT_CHANNEL_ID = "";

/** 单条更新：您订阅的{$keywords1$}更新了: {$keywords2$}。 */
export const TEMPLATE_ID = "M12865";
/** 热点资讯：您订阅的{$keywords1$}有热点: {$keywords2$}。 */
export const HOT_TEMPLATE_ID = "M12866";
/** 合并更新（官方内置，keywords 形状）。 */
export const SUMMARY_TEMPLATE_ID = "M12867";
/** 合并更新（自申请聚合通知，具名形状 $type$ / $num$）。 */
export const AGGREGATE_TEMPLATE_ID = "P25546";

/** keywords 型模板（M12865/66/67 等）共用的变量名。 */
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
