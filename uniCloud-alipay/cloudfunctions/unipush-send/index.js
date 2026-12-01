'use strict'

/**
 * unipush-send —— uni-push 2.0 消息下发中转（URL 化云函数）
 *
 * 为什么必须走云函数：
 *   uni-push 2.0 官方文档只提供 uni-cloud-push 扩展库的服务端能力
 *   （uniCloud.getPushManager().sendMessage），官方明确「开发者无需关心证书、
 *   签名、服务器端文档」。uni-push 2.0 不存在 AppKey 概念，也不存在对外的
 *   HTTP 推送端点（/v2/push/{appid} 这类地址在 DNS 与官方文档中均不存在）。
 *   自建 Go 服务无法直接向个推/uni-push 下发，只能经本函数中转。
 *
 * 调用方（idoltrail-server-main 的 internal/pkg/push/unipush.go）：
 *   POST <本函数 URL 化地址>
 *   Content-Type: application/json
 *   {
 *     "appid": "__UNI__F1F9279",
 *     "clientids": ["cid-1", "cid-2"],
 *     "title": "标题",
 *     "content": "正文",
 *     "payload": "{\"relatedType\":\"event\",\"relatedId\":\"123\"}",   // 已序列化的 JSON 字符串
 *     "sign": "<HMAC-SHA256 hex>"
 *   }
 *
 * 签名算法必须与 Go 侧 signParams 逐字节一致：
 *   参与签名的 key（**基础 8 个，缺一不可**）：
 *     appid、clientids、content、payload、title、
 *     xm_channel_id、xm_template_id、xm_template_param
 *   按 key 升序拼成 "appid=x&clientids=a,b&content=c&payload=...&title=t&xm_channel_id=..."
 *   再 HMAC-SHA256(secret, str)。
 *   注意 payload 是 Go 侧 marshal 好的字符串，两端都对「该字符串」本身签名，
 *   不重新序列化，避免 JSON 键序不一致导致验签失败。
 *   appid 参与签名是为了防止调用方把请求改指向另一个应用。
 *
 * ⚠️ **空值也参与签名**：非小米批次这三个 xm_* 字段是空串，两端都按空串算。
 *   少一个 key 就会验签失败（code=-1），表现为「日志全绿但一条都推不出去」。
 *
 * ⚠️ OPPO 私信通道字段（2026-11 新增）的验签口径 —— **条件扩展**：
 *   请求里出现**任意一个** op_* key ⇒ 按 8+6 个 key 验签
 *   （op_channel_id、op_category、op_notify_level、
 *     op_template_id、op_title_params、op_content_params，空值同样参与）；
 *   一个 op_* key 都没有 ⇒ 按旧的 8 个 key 验签。
 *
 * ⚠️ OPPO 私信批次（带 op_channel_id）**必须走单推接口**：
 *   OPPO 官方限制「通讯与服务（私信）消息仅支持单推」（个推《多厂商参数》
 *   注意事项第 1 条），任务模式（list/cid）下发会被 OPPO 侧静默丢弃、
 *   个推仍报 successed_offline（2026-11-24 实测：回执全绿但设备无通知）。
 *   本函数对 opOptions 非空的批次自动改用 /push/single/batch/cid（单推族）。
 *
 * ⚠️ vivo 模板推送字段（2026-11 新增）的验签口径 —— 与 op_* 同一模式：
 *   请求里出现**任意一个** vv_* key ⇒ 签名集再加 2 个 key
 *   （vv_template_id、vv_template_params，空值同样参与）。
 *
 *   新版 Go 端**恒定发送全部 16 个 key**（非对应厂商批次 op_* / vv_* 为空串），
 *   旧版 Go 端一个都不发 ⇒ 两种口径各自确定，**升级顺序必须是
 *   先部署本云函数、再部署 Go 服务**（反过来新 Go 对旧云函数会 code=-1）。
 *
 * ⚠️ 不要再改这套 key 集合：改了就必须再次同步两端部署。
 *   需要新增「全局一个」的厂商参数时，走环境变量（见下）。
 *
 * 为什么必须签名：
 *   URL 化地址一旦泄露即可被任意调用刷推送额度。用 HMAC 把「只有自建后端能调」
 *   落到密码学上，算法与 univerify-exchange 完全一致。
 *
 * 环境变量（uniCloud 控制台 → 云函数 → unipush-send → 配置 → 环境变量）：
 *   UNIPUSH_APPID             必填，DCloud AppID 字符串，例如 __UNI__F1F9279
 *   UNIPUSH_SECRET            必填，与 Go 侧 UNIPUSH_SECRET 保持一致，建议 ≥32 字节随机串
 *   UNIPUSH_XM_CHANNEL_ID     小米通知类别 id（/extra.channel_id）。小米侧**硬性要求**：
 *                             缺了整条消息被拒收（入队成功但设备收不到）。
 *                             服务端已按厂商分组，只有小米批次才会带这个字段。
 *   UNIPUSH_XM_TEMPLATE_ID    小米模板 id（/extra/template_id），与 xm_template_param **成对**下发
 *   UNIPUSH_XM_TEMPLATE_PARAM 小米模板填充参数（/extra.template_param，已序列化 JSON 字符串）
 *   UNIPUSH_VV_CALLBACK_ID    vivo 回执 id（/options/callBackId，值如 11871）。
 *                             **部署期配置**：不进签名 ⇒ 现网云函数与新版后端
 *                             可以同时在线，不存在「改签名 key 导致全量 code=-1」
 *                             的风险。需先在 vivo 控制台把回执地址配为
 *                             个推 vivo 回执接收地址（见 vivo 文档《消息回执》）。
 *   UNIPUSH_HM_CATEGORY       鸿蒙（HarmonyOS NEXT）通道的**默认**消息分类 category
 *                             （push_channel.harmony.notification.category），
 *                             默认 SUBSCRIPTION（华为已审核通过的订阅类自分类权益）。
 *                             个别类型按代码内 HM_CATEGORY_BY_TYPE 映射覆盖：
 *                             security_alert→ACCOUNT（账号动态权益）、
 *                             submission_result/announcement→MARKETING（未申请权益，不得冒用）。
 *   UNIPUSH_HO_IMPORTANCE     荣耀（HONOR）消息分类 importance（NORMAL=服务与通讯 /
 *                             LOW=资讯营销）。**默认不带**（荣耀默认按营销类）；
 *                             需荣耀开发者平台「消息自分类权益」开通后才可配 NORMAL，
 *                             未开通就带属违规套用。同样走环境变量、不进签名。
 *   UNIPUSH_HW_CATEGORY       华为安卓（EMUI / 安卓双框架）通道的**默认**消息分类
 *                             category（/message/android/notification/category）。
 *                             **默认不带**（华为按资讯营销类处理）；需华为开发者平台
 *                             「消息自分类权益」开通后才可配 SUBSCRIPTION，
 *                             未开通就带属违规套用。个别类型复用鸿蒙的
 *                             HM_CATEGORY_BY_TYPE 映射覆盖（同一套华为分类体系）。
 *                             走环境变量、不进签名。
 *   UNIPUSH_OP_CATEGORY       OPPO 内容与营销（公信）通道的分类（NEWS / CONTENT /
 *                             MARKETING / SOCIAL），默认 CONTENT（内容推荐）；
 *                             announcement 固定映射 MARKETING。
 *                             notify_level 恒为 1（2/16 属通讯与服务通道能力，未申请）。
 *                             走环境变量、不进签名。
 *   UNIPUSH_OP_CHANNEL_ID     OPPO 公信渠道 id（OPUSH 后台登记），
 *                             默认 push_oplus_category_content。
 *                             ⚠️ 客户端必须创建同名渠道（usePush.ts 的
 *                             ensurePushChannel），否则该字段不生效。
 *   UNIPUSH_STRATEGY_DEFAULT  通道策略（1=在线走个推/离线走厂商通道，默认 1；
 *                             2=只走厂商通道，用于验证「厂商通道能不能建通知栏」）
 *                             ⚠️ **只在调试时**才需要改；生产固定 1。
 *   UNIPUSH_CLICK_TYPE        点击形态：both（默认）/ intent / payload / startapp
 *                             ⚠️ **不要配 startapp**：它的语义是「只启动应用、
 *                             不带跳转参数」⇒ 用户点通知只打开 App，跳不到活动详情
 *                             （2026-11-20 实测：鸿蒙与安卓都中招）。
 *                             both = intent（S.payload）+ payload 字段双写。
 *                             ⚠️ **只在调试时**才需要改；生产固定 both。
 *   UNIPUSH_DEBUG_SECRET      调试密钥（可选）：额外带上 debug_secret 才返回
 *                             发往个推的完整请求体，并解锁 cidstatus / report /
 *                             direct_test / adminurl 等排查入口。
 *                             ⚠️ 必须是**独立**密钥（不能复用 UNIPUSH_SECRET）。
 *
 * ⚠️ **技术开关一律写死在代码里，不再做成环境变量**（见下方常量区）：
 *   DIRECT_NOTIFICATION / USE_TASK_MODE / FORCE_NOTIFICATION /
 *   ALLOW_LEGACY_FALLBACK / PAYLOAD_ENCODE
 *   —— 它们的正确值是唯一的，配错就是**静默故障**（日志全绿但用户收不到），
 *   暴露成环境变量只会增加配错的可能。需要临时切换时改代码重新部署。
 *
 * ⚠️ 本文件是**唯一真源**（idoltrail-app 仓）：
 *   idoltrail-server-main/unicloud/cloudfunctions/unipush-send/index.js 是它的**同步副本**，
 *   存在的意义是「在服务端仓里也能看到完整实现、便于从该仓部署」，
 *   **不要在副本上直接改** —— 两份的签名 key 集合必须完全一致。
 *
 * 返回：
 *   { "code": 0, "message": "ok", "sent": 2, "failed": 0, "warnings": [], "results": [] }
 *   failed 非 0 时 code 非 0，message 为可读原因，会原样记入服务端日志。
 */

// 官方限制：单次 sendMessage 最大推送设备数 500，超出部分直接被忽略，必须分批。
//
// 取 400 而不是 500：贴着上限没有任何余量，一旦官方对「单任务 audience」
// 或「单任务 cid 数」另有限制（如厂商通道侧的分片），超限是**整批丢弃**
// 而不是部分成功 —— 表现为「部分用户莫名其妙收不到」。
// 留 20% 余量，代价只是多一次请求。
const BATCH_SIZE = 400
// ── 文案长度上限 ──
//
// ⚠️ 这三个是**自设上限**，不是平台硬限制（2026-11 核实并放宽）。
//
// 旧值 20 / 50 的来源查清楚了 —— 它们是**别的通道**的限制，被误套到了通知栏：
//   · 20：微信订阅消息 thing 字段上限（后端 notificationTypeTip 的 ≤20 字，
//     有单测守卫），以及小米**模板消息** keywords 的字数上限；
//   · 50：来源不明，同样是自设。
// 而 Android 通知栏本身**没有**通用字符长度限制（折叠一行、展开多行，
// 显示多少由系统/ROM 决定）；个推 REST API 对 notification.title/body
// 的上限也在 100 字符量级，远大于 20。
//
// ⇒ 旧配置的实际后果：活动名超过 14 字时，「活动名 · 时间变更」的**类型词被整段截掉**，
// 用户在通知栏里看到多条一模一样的消息，分不清是时间变了还是场地变了。
//
// 现在放宽到 60 / 120：
//   · 标题上限 60 > 「类型（≤5 字）+ ｜ + 常见活动名（≤20 字）」，绝大多数通知无需截断；
//   · 正文上限 120，够写完「旧值 → 新值」的完整结论；
//   · 仍留足余量，避免触到个推/厂商侧的硬上限导致**整批丢弃**（不是截断）。
//
// ⚠️ 小米模板参数另有独立上限（XM_TEMPLATE_PARAM_MAX_LEN，见下），
//   那条是小米官方约束（1～128 字符），不在这里放宽。
const MAX_TITLE = 60
const MAX_CONTENT = 120
const MAX_PAYLOAD = 800

// ── 写死的技术开关（**不再做成环境变量**）────────────────────────────────
//
// 为什么写死（2026-11-20）：
//   这些开关的「正确值」是**唯一**的，配错就是静默故障 ——
//   日志全绿、服务端回执 successed_offline，用户却什么都收不到：
//   · DIRECT_NOTIFICATION=false ⇒ 走扩展库 transmission 形态 ⇒ 不建系统通知栏；
//   · USE_TASK_MODE=false ⇒ 走逐台单推（single/cid）：单推同样支持离线投递
//     （ttl + strategy 对单推与任务模式同语义），只是每批多 N 次 HTTP，
//     除 OPPO 私信批次（仅支持单推，见 sendNotificationSingle）外没有收益；
//   · FORCE_NOTIFICATION=true ⇒ 服务端强制建栏 ⇒ 客户端监听不到消息内容
//     ⇒ 消息中心列表与角标都不刷新（提示与刷新只能二选一）；
//   · ALLOW_LEGACY_FALLBACK=true ⇒ 回退路径不建通知栏
//     ⇒ 业务侧以为推成功、用户啥也没收到；
//   · PAYLOAD_ENCODE=false ⇒ 裸 JSON 的 {} " : 与 intent:// URI 语法冲突。
//
//   暴露成环境变量只会**增加配错的可能**，所以一律写死。
//   需要临时切换（例如对比厂商通道形态）时改代码重新部署。
const DIRECT_NOTIFICATION = true
const USE_TASK_MODE = true
const FORCE_NOTIFICATION = false
const ALLOW_LEGACY_FALLBACK = false
const PAYLOAD_ENCODE = true

// ── 鸿蒙（HarmonyOS NEXT）点击跳转 ─────────────────────────────────────
//
// 鸿蒙厂商通道只支持 want / startapp / payload 三种点击形态（不支持安卓的
// intent）。startapp 的语义是「仅打开应用首页，不携带任何参数」——
// 2026-11-20 之前用它 + payload 字段，实测 payload 不会透传到客户端 JS，
// 表现为「点了新活动通知，只是打开 App，跳不到活动详情」。
//
// 正确形态是 click_type=want：want 里的 parameters 会随启动参数进入
// EntryAbility 的 onCreate（冷启动）/ onNewWant（热启动），客户端经
// uni.getLaunchOptionsSync / UTS 插件读取后自行跳转
// （见 idoltrail-app 的 usePush.ts 的 handleHarmonyLaunchWant）。
//
// ⚠️ bundleName / action 必须与鸿蒙工程一致：
//   · bundleName —— idoltrail-app/src/manifest.json 的
//     app-harmony.distribute.bundleName；
//   · action —— harmony-configs/entry/src/main/module.json5 里
//     EntryAbility skills 声明的 action.system.home。
//   两者任一对不上，点击会静默退回「只打开 App」。
const HM_BUNDLE_NAME = 'com.idoltrail.app.hm'
const HM_ABILITY_NAME = 'EntryAbility'
const HM_WANT_ACTION = 'action.system.home'

// 构造鸿蒙 want 字符串（个推要求 JSON 字符串格式，总长 ≤4096 字）。
// gttask 留空：个推会自动拼接 taskid/actionid，客户端用它做
// 「同一条通知只跳一次」的去重与点击埋点。
function buildHarmonyWant(payloadText) {
  return JSON.stringify({
    deviceId: '',
    bundleName: HM_BUNDLE_NAME,
    abilityName: HM_ABILITY_NAME,
    action: HM_WANT_ACTION,
    parameters: {
      gttask: '',
      payload: payloadText
    }
  })
}

const crypto = require('crypto')

// 与 Go 侧 signParams 对齐：按 key 升序拼接后 HMAC-SHA256，小写 hex
function signParams(params, secret) {
  const keys = Object.keys(params).sort()
  const signStr = keys.map((k) => `${k}=${params[k]}`).join('&')
  return crypto.createHmac('sha256', secret).update(signStr, 'utf8').digest('hex')
}

function fail(code, message, extra) {
  return Object.assign({ code: code, message: message, sent: 0, failed: 0, warnings: [], results: [] }, extra || {})
}

/**
 * 取真正的业务入参。
 *
 * URL 化云函数拿到的 event 结构随网关实现而变：
 *   - 阿里云 / 部分网关：body 被直接解析成对象，event 就是业务入参
 *   - 腾讯云 / API 网关：包一层 { body: '<json string>', ... }
 * 两种都兼容，避免换网关时整条推送链路静默失效。
 */
function pickEvent(event) {
  if (!event || typeof event !== 'object') return {}
  if (event.body === undefined || event.body === null || event.body === '') return event
  const raw = typeof event.body === 'string' ? event.body : JSON.stringify(event.body)
  try {
    const parsed = JSON.parse(raw)
    return parsed && typeof parsed === 'object' ? parsed : {}
  } catch {
    return {}
  }
}

// 校验调用方身份 + 入参，返回 { ok, code, message, appid, clientids, title, content, payload }
function verify(event) {
  const secret = process.env.UNIPUSH_SECRET || ''
  if (!secret) return fail(-3, '云函数未配置 UNIPUSH_SECRET')

  const appid = String((event && event.appid) || '').trim()
  const clientids = Array.isArray(event.clientids)
    ? event.clientids.map((s) => String(s == null ? '' : s).trim()).filter((s) => s !== '')
    : []
  const title = String((event && event.title) || '').trim()
  const content = String((event && event.content) || '').trim()
  // payload 是字符串，原样参与签名，两端不能重新序列化
  const payload = String((event && event.payload) || '')
  // 小米通知类别 id（/extra.channel_id）。
  //
  // 为什么要**参与签名**而不是当裸参数：
  //   它直接决定消息投到小米侧的哪个通知类别，能改它等于能改消息的落地形态。
  //   放进签名参数集 ⇒ 只有持生产密钥的调用方能指定，安全性与其它参数一致。
  //
  // 为什么允许按请求覆盖（而不是只读环境变量）：
  //   厂商通道的 channel_id 要在小米开放平台报备后才会下来，且各环境可能不同
  //   （测试/生产各报一个）。写死在云函数环境变量里，换 id 就要改环境变量并重启；
  //   允许按请求覆盖 ⇒ 调参不必重新部署，改 id 只需改调用方。
  //
  // 缺省仍取环境变量 UNIPUSH_XM_CHANNEL_ID（生产默认值）。
  const xmChannelId = String((event && event.xm_channel_id) || '').trim()

  // 小米私信/订阅模板 id（/extra.template_id）与模板填充参数（/extra.template_param）。
  //
  // 为什么必须成对出现：
  //   小米 2026 新规要求「订阅类消息 / 私信消息必须用模板下发」，
  //   缺 template_id 时小米侧会拒收该消息（表现为「入队成功但设备收不到」）。
  //
  // 为什么参与签名：
  //   模板参数直接决定通知栏里展示什么文案，能改它等于能改消息内容 ⇒ 与其它参数同等对待。
  //
  // template_param 是**已序列化的 JSON 字符串**（个推要求），
  // 原样参与签名，两端不能重新序列化（Go 的 json.Marshal 与 JS 的 JSON.stringify 键序不同）。
  const xmTemplateId = String((event && event.xm_template_id) || '').trim()
  const xmTemplateParam = String((event && event.xm_template_param) || '')

  // OPPO 私信通道（通讯与服务）字段。
  //
  // op_channel_id / op_category / op_notify_level：通道与分类（私信通道
  //   只允许 SUBSCRIPTION/ACCOUNT/… 那套分类，与公信通道的 CONTENT/MARKETING 不通用）。
  // op_template_id / op_title_params / op_content_params：私信模板 id 与
  //   标题/正文参数（**已序列化的 JSON 字符串**，OPPO 要求标题与正文分开传）。
  //
  // 为什么参与签名：与 xm_* 同理 —— 这些字段决定消息的落地通道与展示文案。
  const opChannelId = String((event && event.op_channel_id) || '').trim()
  const opCategory = String((event && event.op_category) || '').trim()
  const opNotifyLevel = String((event && event.op_notify_level) || '').trim()
  const opTemplateId = String((event && event.op_template_id) || '').trim()
  const opTitleParams = String((event && event.op_title_params) || '')
  const opContentParams = String((event && event.op_content_params) || '')

  // vivo 系统消息模板字段。
  //
  // vv_template_id：审核通过的 vivo 模板 id（Getui VV 槽位
  //   /templateNotification/templateId，配 /header/message-type=4）。
  // vv_template_params：模板变量（**已序列化的 JSON 字符串**，扁平的
  //   {"keywords1":"..."} 对象 —— vivo 把标题与正文变量混在一个 map 里）。
  //
  // 为什么参与签名：与 xm_*/op_* 同理 —— 这些字段决定通知栏展示文案。
  const vvTemplateId = String((event && event.vv_template_id) || '').trim()
  const vvTemplateParams = String((event && event.vv_template_params) || '')

  if (!appid) return fail(-2, '缺少 appid')
  if (clientids.length === 0) return fail(-2, '缺少 clientids 或为空')
  if (!title) return fail(-2, '缺少 title')
  if (!content) return fail(-2, '缺少 content')

  // hasOpFields：请求里**是否存在** op_* 字段（区别于「值为空」）。
  //
  // ⚠️ 它同时是验签口径的开关（见文件头注释）：
  //   新版 Go 端恒定发送全部 6 个 op_* key（空值也发送）⇒ 按 8+6 验签；
  //   旧版 Go 端一个都不发 ⇒ 按旧的 8 个 key 验签。两种口径各自确定，
  //   且「剥离 op_* 字段」会让签名对不上（新 Go 的签名里含 op_*），不可降级伪造。
  const hasOpFields =
    !!(event &&
      (event.op_channel_id !== undefined ||
        event.op_category !== undefined ||
        event.op_notify_level !== undefined ||
        event.op_template_id !== undefined ||
        event.op_title_params !== undefined ||
        event.op_content_params !== undefined))

  // hasVvFields：与 hasOpFields 同一模式的验签口径开关（见文件头注释）。
  //   新版 Go 端恒定发送全部 2 个 vv_* key（空值也发送）⇒ 签名集 +2；
  //   旧版 Go 端一个都不发 ⇒ 按不含 vv_* 的口径验签。两种口径各自确定。
  const hasVvFields =
    !!(event &&
      (event.vv_template_id !== undefined ||
        event.vv_template_params !== undefined))

  const signBase = {
    appid: appid,
    clientids: clientids.join(','),
    content: content,
    payload: payload,
    title: title,
    xm_channel_id: xmChannelId,
    xm_template_id: xmTemplateId,
    xm_template_param: xmTemplateParam
  }
  if (hasOpFields) {
    signBase.op_channel_id = opChannelId
    signBase.op_category = opCategory
    signBase.op_notify_level = opNotifyLevel
    signBase.op_template_id = opTemplateId
    signBase.op_title_params = opTitleParams
    signBase.op_content_params = opContentParams
  }
  if (hasVvFields) {
    signBase.vv_template_id = vvTemplateId
    signBase.vv_template_params = vvTemplateParams
  }
  const expected = signParams(signBase, secret)
  const received = String((event && event.sign) || '')
  // timingSafeEqual 要求两长度相同，先比较长度
  const expectedBuf = Buffer.from(expected, 'utf8')
  const receivedBuf = Buffer.from(received, 'utf8')
  if (expectedBuf.length !== receivedBuf.length || !crypto.timingSafeEqual(expectedBuf, receivedBuf)) {
    return fail(-1, '非法访问')
  }

  // 调试开关：需要额外提供正确的 debug 密钥才生效，避免被外部打开。
  // 打开后响应里会带上扩展库实际发往个推的请求体（push_message / push_channel / settings）。
  // 未单独配置 UNIPUSH_DEBUG_SECRET 时复用 UNIPUSH_SECRET，省去额外的环境变量配置步骤。
  let debugRequestBody = false
  const debugSecret = String(process.env.UNIPUSH_DEBUG_SECRET || process.env.UNIPUSH_SECRET || '').trim()
  const debugProvided = String((event && event.debug_secret) || '').trim()
  if (debugSecret && debugProvided) {
    const a = Buffer.from(debugSecret, 'utf8')
    const b = Buffer.from(debugProvided, 'utf8')
    if (a.length === b.length && crypto.timingSafeEqual(a, b)) {
      debugRequestBody = true
    }
  }

  return {
    ok: true,
    appid: appid,
    clientids: clientids,
    title: title,
    content: content,
    payload: payload,
    xmChannelId: xmChannelId,
    xmTemplateId: xmTemplateId,
    xmTemplateParam: xmTemplateParam,
    // OPPO 私信通道字段（空值 = 非 OPPO 批次 / 走公信兜底）
    opChannelId: opChannelId,
    opCategory: opCategory,
    opNotifyLevel: opNotifyLevel,
    opTemplateId: opTemplateId,
    opTitleParams: opTitleParams,
    opContentParams: opContentParams,
    hasOpFields: hasOpFields,
    // vivo 模板推送字段（空值 = 非 vivo 批次 / 走运营消息兜底）
    vvTemplateId: vvTemplateId,
    vvTemplateParams: vvTemplateParams,
    hasVvFields: hasVvFields,
    // hasXmFields：请求里**是否存在** xm_* 字段（区别于「值为空」）。
    //
    // ⚠️ 这是"是否小米批次"的判据：服务端按厂商分组下发，
    //   小米批次会显式带这三个 key；其它厂商的请求里**根本没有**这些 key。
    //   下发时据此决定要不要使用小米专属字段与环境变量兜底
    //   （否则会给华为/OPPO/vivo 的消息塞上小米的 channel_id 与模板 id）。
    //
    // ⚠️ 不参与签名：签名口径固定 8 个 key，缺省按空串算，两端一致。
    hasXmFields:
      !!(event &&
        (event.xm_channel_id !== undefined ||
          event.xm_template_id !== undefined ||
          event.xm_template_param !== undefined)),
    debugRequestBody: debugRequestBody
  }
}

/**
 * 标题/正文超长时截断。
 *
 * 超长不会被 DCloud 拒绝而是整批丢弃，这里截断保证通知一定能送达，
 * 同时把截断事实放进 warnings，由服务端写日志，便于发现前端文案失控。
 *
 * ⚠️ 砍尾部对**标题**是有代价的：旧文案格式是「活动名 · 类型」，
 * 活动名一长就把类型整段截掉，用户看到多条长得一模一样的通知。
 * 现在标题格式改成「类型｜活动名」（类型在前），砍尾部只会削掉活动名尾巴，
 * 不会丢类型；标题另外走 clampTitle（中间截断）保留首尾。
 */
function clamp(str, max, warnings, label) {
  const chars = Array.from(str) // 按码点切，避免截断 emoji 产生乱码
  if (chars.length <= max) return str
  warnings.push(`${label} 超长（${chars.length}），已截断至 ${max}`)
  return chars.slice(0, max).join('')
}

/**
 * 标题超长时**中间截断**并加省略号，保留首尾。
 *
 * 为什么不用砍尾部：标题首部是类型（「时间变更｜…」），尾部是活动名里
 * 最有辨识度的部分（「…巡回演唱会」）。两头都值得留。
 */
function clampTitle(str, max, warnings, label) {
  const chars = Array.from(str)
  if (chars.length <= max) return str
  warnings.push(`${label} 超长（${chars.length}），已中间截断至 ${max}`)
  if (max <= 1) return chars.slice(0, max).join('')
  const head = Math.floor((max - 1) / 2)
  const tail = max - 1 - head
  return chars.slice(0, head).join('') + '…' + chars.slice(chars.length - tail).join('')
}

/**
 * 小米模板参数净化。
 *
 * 小米对模板填充参数的约束（官方文档原文）：
 *   1. 需要与对应模板预配置的参数格式保持一致；
 *   2. 参数个数必须与对应模板预配置的参数数量保持一致；
 *   3. 参数值要求：
 *      i.  长度 1～128 个字符；
 *      ii. 不能为纯空格；
 *      iii. **不支持 emoji 及特殊符号（Unicode Other Symbol 类，即 \p{So}）**；
 *      iv. 不支持未分配的 Unicode 字符。
 *
 * 为什么要在这里净化（而不是让业务侧保证）：
 *   模板参数来自业务数据（活动标题、偶像名、场地名……），
 *   其中出现 emoji（🎤🎸）/ 装饰符号是常态。
 *   小米侧一旦判定参数非法会**整条拒收**，表现是「入队成功但设备收不到」，
 *   服务端无任何错误日志 ⇒ 极难排查。
 *   在下发前统一净化，保证「能发的都发出去」。
 *
 * ⚠️ 个数一致性无法在这里校验（服务端不知道模板预置了几个变量），
 *   所以个数由业务侧保证；这里只保证**值的合法性**。
 *
 * @param {string} raw 已序列化的 JSON 字符串（个推要求传字符串）
 * @returns {{ ok: boolean, value: string, warnings: string[] }}
 */
const XM_TEMPLATE_PARAM_MAX_LEN = 128

// Unicode Other Symbol（\p{So}）：emoji、装饰符号等，小米明确不支持。
// 用属性转义构造正则（比硬编码码点表可读，且覆盖完整）。
// eslint-disable-next-line no-misleading-character-class
const XM_FORBIDDEN_SO_RE = /\p{So}/gu
// 未分配的 Unicode 码点（小米明确不支持）。
const XM_UNASSIGNED_RE = /[\uD800-\uDFFF]/gu

/**
 * 净化单个模板参数值。
 * @returns {{ value: string, changed: boolean }}
 */
function sanitizeTemplateValue(raw) {
  let v = String(raw == null ? '' : raw)
  const before = v

  // ① 去掉 emoji / 特殊符号（\p{So}）
  v = v.replace(XM_FORBIDDEN_SO_RE, '')
  // ② 去掉未分配码点（代理对残留）
  v = v.replace(XM_UNASSIGNED_RE, '')
  // ③ 去掉控制字符与换行（模板变量里换行会导致小米侧渲染异常）
  v = v.replace(/[\u0000-\u001F\u007F]/g, ' ')
  // ④ 纯空格视为非法 → 折叠为单个空格；全空则用一个占位符
  v = v.replace(/\s+/g, ' ').trim()
  if (v === '') v = '-'
  // ⑤ 长度截断（按码点切，避免截断 emoji 产生乱码）
  const chars = Array.from(v)
  if (chars.length > XM_TEMPLATE_PARAM_MAX_LEN) {
    v = chars.slice(0, XM_TEMPLATE_PARAM_MAX_LEN).join('')
  }
  return { value: v, changed: v !== before }
}

/**
 * 解析 + 净化小米模板参数（/extra.template_param）。
 *
 * @param {string} raw 已序列化的 JSON 字符串
 * @param {string[]} warnings 收集告警（由服务端写日志）
 * @returns {string} 净化后的 JSON 字符串；不合法时返回空串（表示不带该参数）
 */
function sanitizeTemplateParam(raw, warnings) {
  if (!raw) return ''
  let obj
  try {
    obj = JSON.parse(raw)
  } catch {
    warnings.push('小米模板参数不是合法 JSON，已丢弃（不下发 template_param）')
    return ''
  }
  if (!obj || typeof obj !== 'object' || Array.isArray(obj)) {
    warnings.push('小米模板参数不是 JSON 对象，已丢弃')
    return ''
  }
  const out = {}
  const changedKeys = []
  for (const key of Object.keys(obj)) {
    const r = sanitizeTemplateValue(obj[key])
    if (r.changed) changedKeys.push(key)
    out[key] = r.value
  }
  if (changedKeys.length > 0) {
    warnings.push(`小米模板参数已净化（剔除 emoji/超长/空值）：${changedKeys.join(',')}`)
  }
  // ⚠️ 键顺序保持与入参一致（Object.keys 顺序）——
  //   但这里序列化后的字符串会参与**下发**，不参与签名（签名用的是原始 raw），
  //   所以键顺序变化不影响验签。
  return JSON.stringify(out)
}

/**
 * payload 必须控制在 800 字符内，且必须是对象才能被离线厂商通道正确透传。
 * 超限时按插入顺序丢字段，直到合法为止，优先保住消息体。
 */
function shrinkPayload(payload, warnings) {
  if (!payload) return null
  let obj
  try {
    obj = typeof payload === 'string' ? JSON.parse(payload) : payload
  } catch {
    warnings.push('payload 不是合法 JSON，已丢弃')
    return null
  }
  if (!obj || typeof obj !== 'object' || Array.isArray(obj)) return null

  let dropped = []
  while (JSON.stringify(obj).length > MAX_PAYLOAD) {
    const keys = Object.keys(obj)
    if (keys.length === 0) break
    const k = keys[keys.length - 1]
    delete obj[k]
    dropped.push(k)
  }
  if (dropped.length > 0) {
    warnings.push(`payload 超长，已丢弃字段：${dropped.join(',')}`)
  }
  return obj
}

function chunk(arr, size) {
  const out = []
  for (let i = 0; i < arr.length; i += size) out.push(arr.slice(i, i + size))
  return out
}

// ---------------------------------------------------------------------------
// 逐 cid 送达状态（回执）抽取
//
// 为什么需要：云函数返回 code=0 只代表「任务已入队」，不代表设备收到了。
// Getui 在「任务模式 + need_alias_detail」下会把**逐 cid 的结果**一并返回，
// 结构是嵌套的：
//   直连路径： body.data = { "$alias1": { "<cid>": "successed_online" } }
//   扩展库路径： res.data = { "$taskid": { "$alias1": { "<cid>": "successed_online" } } }
// 层级不固定（有没有 alias 层取决于个推侧有没有别名），所以这里做**递归收集**，
// 不假设具体形状。
//
// 状态语义（官方）：
//   successed_online  —— 在线（个推长连接）送达
//   successed_offline —— 离线送达（含厂商通道）
//   successed_ignore  —— **最近 90 天内不活跃**的设备不下发
//                         ⚠️ 它不等于「cid 失效」，只等于「这台设备很久没登录」。
//                         服务端拿到它**不能**据此删 cid（用户可能只是暂时没开 App）。
//   其它值（invalid / 20001 / appid not match 等）—— 硬失效，cid 已不可用。
// ---------------------------------------------------------------------------

// cid 形态：32 位 hex（个推 cid）。用宽松一点的正则，避免把非 cid 的键收进来。
const CID_RE = /^[0-9a-f]{16,64}$/i

/**
 * 递归收集「cid → 状态」。
 * 只收 cid 形态的键；值一律按原样保留（服务端按原文分类，不在这里猜语义）。
 */
function collectDeliveryStatuses(node, out) {
  if (!node || typeof node !== 'object') return out
  for (const key of Object.keys(node)) {
    const val = node[key]
    if (typeof val === 'string') {
      const cid = key.charAt(0) === '$' ? key.slice(1) : key
      if (CID_RE.test(cid) && !out[cid]) out[cid] = val
      continue
    }
    if (val && typeof val === 'object') collectDeliveryStatuses(val, out)
  }
  return out
}

/** 把 {cid: status} 转成 [{cid, status}]，按 cid 排序（便于测试与日志比对） */
function deliveryList(map) {
  const out = []
  for (const cid of Object.keys(map || {})) {
    out.push({ cid: cid, status: map[cid] })
  }
  out.sort((a, b) => (a.cid < b.cid ? -1 : a.cid > b.cid ? 1 : 0))
  return out
}

/**
 * 回执状态分类（服务端与本函数共用同一套口径）。
 *
 * ⚠️ `successed_ignore` 归到 ignored（**不是** failed）：
 *   官方语义 = 「最近 90 天内不活跃设备不下发」，设备本身仍然是有效 cid。
 *   把它当成失败会让服务端误以为要重投或清 cid。
 */
function classifyDelivery(status) {
  const s = String(status || '').toLowerCase()
  if (!s) return 'unknown'
  if (s.indexOf('successed_online') >= 0 || s.indexOf('successed_offline') >= 0) return 'delivered'
  if (s.indexOf('successed_ignore') >= 0) return 'ignored'
  return 'failed'
}

/** 汇总一批回执：{delivered, ignored, failed, unknown, total} */
function summarizeDelivery(list) {
  const sum = { delivered: 0, ignored: 0, failed: 0, unknown: 0, total: list.length }
  for (const item of list) {
    sum[classifyDelivery(item.status)]++
  }
  return sum
}

// 解析厂商通道策略：只允许 1-4，非法值回退到 1 并记 warning。
//
// 默认 1（在线走个推长连接 / 离线走厂商通道）：
//   取 1 的理由：设备在线时个推通道秒级送达，离线时自动落到厂商通道（小米），
//   两类场景都覆盖；取 2（只走厂商通道）会让在线设备也多等厂商通道的分钟级延迟。
//   取 3（只走个推通道）则离线设备彻底收不到。
//
// ⚠️ **「在线时有没有系统通知栏」是客户端行为，不是这里能决定的**：
//   Getui 的语义是「应用在线时，消息以消息内容形式下发，由客户端决定是否弹栏」；
//   而 uni-push 客户端在 **App 前台**默认不弹系统通知栏（离线通道才由厂商 SDK 建栏）。
//   ⇒ 前台要有通知栏，靠 App 端 `uni.createPushMessage` 自建（见 src/composables/usePush.ts），
//     **不要**指望服务端下发参数能替客户端弹出来。
function parseStrategyDefault(warnings) {
  const raw = String(process.env.UNIPUSH_STRATEGY_DEFAULT || '').trim()
  if (raw === '') return 1
  const n = Number(raw)
  if (!Number.isInteger(n) || n < 1 || n > 4) {
    warnings.push(`UNIPUSH_STRATEGY_DEFAULT(${raw}) 非法，已按 1（在线个推/离线厂商）下发`)
    return 1
  }
  return n
}

// ⚠️ 这里**刻意没有** parseBoolEnv：布尔型技术开关一律写死成常量
//   （见文件上方的常量区）—— 配错就是静默故障，做成环境变量只会增加配错面。
//   多值的调试开关（如 UNIPUSH_STRATEGY_DEFAULT / UNIPUSH_CLICK_TYPE）
//   才保留环境变量入口，且只在调试时才有意义。

// 鸿蒙（HarmonyOS NEXT）离线通道的消息分类 category。
//
// 依据华为已审核通过的**两类**自分类权益（2026-11），按通知类型映射：
//
//   · 「订阅」（SUBSCRIPTION）：订阅对象（偶像/活动/场馆/城市）的变更、
//     新活动上线、订阅状态更新 —— 本应用绝大多数通知类型；
//   · 「账号动态」（ACCOUNT）：账号安全提醒（security_alert）。
//
// ⚠️ 不在权益范围内的类型（投稿审核结果 submission_result、平台公告
//   announcement）必须显式给 MARKETING：
//   华为明确「携带未开通权益的 category 属于违规，将面临限制应用发送消息
//   等处罚」—— 宁可按资讯营销（条数受限、提醒降级）也不能冒用订阅类。
//
// 类型来自 payload.type（服务端 dispatchBatch 写入），云函数自己解析，
// **不进签名 key 集合** ⇒ 现网云函数与新版后端可同时在线，无验签风险。
//
// 默认类（SUBSCRIPTION）可用环境变量 UNIPUSH_HM_CATEGORY 覆盖；
// 空值按 SUBSCRIPTION 处理：category 是个推 harmony.notification 的必填字段，
// 「不设」没有合法语义（会被华为降级），所以不给「留空」这个选项。
const HM_CATEGORY_BY_TYPE = {
  security_alert: 'ACCOUNT',
  submission_result: 'MARKETING',
  announcement: 'MARKETING'
}

function resolveHmCategory(payloadObj) {
  const t = payloadObj && typeof payloadObj === 'object' ? String(payloadObj.type || '').trim() : ''
  if (Object.prototype.hasOwnProperty.call(HM_CATEGORY_BY_TYPE, t)) {
    return HM_CATEGORY_BY_TYPE[t]
  }
  return String(process.env.UNIPUSH_HM_CATEGORY || '').trim() || 'SUBSCRIPTION'
}

// 华为安卓（EMUI / 安卓双框架）离线通道的消息分类 category
// （push_channel HW 的 /message/android/notification/category）。
//
// 与鸿蒙（resolveHmCategory）是**同一套华为自分类体系**，取值一致
// （SUBSCRIPTION / ACCOUNT / MARKETING…）：华为的自分类权益按应用开通，
// 安卓与鸿蒙共用同一批复结果，按类型的覆盖映射因此直接复用
// HM_CATEGORY_BY_TYPE。
//
// ⚠️ 门控语义与 UNIPUSH_HO_IMPORTANCE 一致（默认不下发）：
//   权益未开通前**不配** UNIPUSH_HW_CATEGORY ⇒ 返回空串、不下发 category
//   （华为按资讯营销类处理）；「携带未开通权益的 category 属违规，
//   将面临限制应用发送消息等处罚」⇒ 确认开通后再配 SUBSCRIPTION。
//   与鸿蒙不同：鸿蒙的 category 是个推 harmony.notification 的必填字段
//   所以必须给默认值；安卓 HW 槽位没有必填要求，「留空」是合法选项。
function resolveHwCategory(payloadObj) {
  const def = String(process.env.UNIPUSH_HW_CATEGORY || '').trim().toUpperCase()
  if (!def) return ''
  const t = payloadObj && typeof payloadObj === 'object' ? String(payloadObj.type || '').trim() : ''
  if (Object.prototype.hasOwnProperty.call(HM_CATEGORY_BY_TYPE, t)) {
    return HM_CATEGORY_BY_TYPE[t]
  }
  return def
}

// OPPO 消息分类（/channel_id + /category + /notify_level）。
//
// OPPO 把消息分为「内容与营销」（公信，默认通道，**无需申请**）与
// 「通讯与服务」（私信，需单独申请 —— 本项目未申请）。
// 公信通道的分类取值：NEWS（新闻资讯）/ CONTENT（内容推荐）/
// MARKETING（平台活动）/ SOCIAL（社交动态）等。
//
// channel_id 是 OPUSH 后台登记的渠道 id（当前为 push_oplus_category_content）：
//   ⚠️ OPPO 要求**客户端创建同名通知渠道**（见 App 端 usePush.ts 的
//   ensurePushChannel），否则离线消息的 /channel_id 不生效，
//   消息落不到登记的分类渠道上。
//
// ⚠️ notify_level 必须显式给 1（仅通知栏）：
//   个推默认 2（通知栏+锁屏），而 2 / 16（+横幅+震动+铃声）按 OPPO 规则
//   属于**通讯与服务通道**的能力，未申请就带会被拒收或判罚。
//
// 默认 CONTENT（内容推荐，与「订阅偶像活动信息推送」语义最近）；
// 平台公告（announcement）→ MARKETING（平台活动）。
// 默认值可用环境变量 UNIPUSH_OP_CATEGORY / UNIPUSH_OP_CHANNEL_ID 覆盖
// （如将来申请到通讯与服务通道，改成对应分类并同步调整 notify_level）。
const OP_CATEGORY_BY_TYPE = {
  announcement: 'MARKETING'
}

function resolveOpCategory(payloadObj) {
  const t = payloadObj && typeof payloadObj === 'object' ? String(payloadObj.type || '').trim() : ''
  if (Object.prototype.hasOwnProperty.call(OP_CATEGORY_BY_TYPE, t)) {
    return OP_CATEGORY_BY_TYPE[t]
  }
  return String(process.env.UNIPUSH_OP_CATEGORY || '').trim().toUpperCase() || 'CONTENT'
}

// OPPO 公信渠道 id（OPUSH 后台登记），可用环境变量覆盖。
function resolveOpChannelId() {
  return String(process.env.UNIPUSH_OP_CHANNEL_ID || '').trim() || 'push_oplus_category_content'
}

// 构造 OP 槽位（options.android.ups.notification.options.OP）。
//
// 两条路径（直连 / 扩展库）共用同一口径：
//   opOpt 非空（OPPO 私信批次）⇒ 用请求里的私信通道字段：
//     /channel_id + /category + /notify_level + /private_msg_template_id
//     + /private_title_parameters + /private_content_parameters。
//     ⚠️ OPPO 要求模板参数是 **JSON 对象**（不是字符串），且标题/正文分开传；
//        传字符串会被 OPPO 侧判参数非法。
//   opOpt 为空 ⇒ 公信通道兜底（行为与接入私信通道前完全一致）。
function buildOpSlot(payloadObj, opOpt) {
  if (!opOpt) {
    return {
      '/channel_id': resolveOpChannelId(),
      '/category': resolveOpCategory(payloadObj),
      '/notify_level': 1
    }
  }
  const slot = {
    '/channel_id': opOpt.channelId,
    '/category': opOpt.category,
    '/notify_level': opOpt.notifyLevel
  }
  if (opOpt.templateId) {
    slot['/private_msg_template_id'] = opOpt.templateId
    if (opOpt.titleParams) {
      try {
        slot['/private_title_parameters'] = JSON.parse(opOpt.titleParams)
      } catch (e) { /* sanitizeTemplateParam 已保证合法 JSON，这里是双保险 */ }
    }
    if (opOpt.contentParams) {
      try {
        slot['/private_content_parameters'] = JSON.parse(opOpt.contentParams)
      } catch (e) { /* 同上 */ }
    }
  }
  return slot
}

// 构造 VV 槽位（options.android.ups.notification.options.VV）。
//
// 两条路径（直连 / 扩展库）共用同一口径：
//   vvOpt 非空（vivo 系统消息批次）⇒ 模板推送：
//     /header/message-type=4 + /templateNotification/templateId
//     + /templateNotification/templateParams。
//     ⚠️ Getui 文档：用模板推送时**不传 /category**（分类由模板归属的通道决定）；
//        templateParams 是 **JSON 对象**（不是字符串），key 必须正好是
//        模板里的变量名（keywordsN），多传少传都会被 vivo 侧拒收。
//   vvOpt 为空 ⇒ 运营消息兜底（不带模板字段，与接入模板前行为一致）。
//
// 回执 id（/options/callBackId）两种形态都带：
//   vivo 侧统计到达/折损要用；接入了个推 vivo 回执时此参数**必填**，
//   值来自环境变量 UNIPUSH_VV_CALLBACK_ID（部署期配置，不进签名）。
function buildVvSlot(vvOpt, vvCallbackId) {
  const slot = {}
  if (vvCallbackId) {
    slot['/options/callBackId'] = vvCallbackId
  }
  if (!vvOpt || !vvOpt.templateId) {
    return slot
  }
  slot['/header/message-type'] = 4
  slot['/templateNotification/templateId'] = vvOpt.templateId
  if (vvOpt.params) {
    try {
      slot['/templateNotification/templateParams'] = JSON.parse(vvOpt.params)
    } catch (e) { /* sanitizeTemplateParam 已保证合法 JSON，这里是双保险 */ }
  }
  return slot
}

// 取 appid：优先请求传入，其次环境变量。
function resolvedAppidGuess(event) {
  const fromEvent = String((event && event.appid) || '').trim()
  if (fromEvent) return fromEvent
  return String(process.env.UNIPUSH_APPID || '').trim()
}

// ---------------------------------------------------------------------------
// 直连 Getui 的通知消息下发
//
// 为什么不用扩展库的 sendMessage：
//   uni-cloud-push 扩展库的 getPushMessage() 里，「通知消息形态」与
//   「payload 随 intent 透传」是互斥的——
//     - 不传 open_url → push_message 只能是 transmission（站内消息形态），
//       按 uni-push 2.0 的设计不创建系统通知栏，离线时也不会下发给厂商通道；
//     - 传了 open_url → push_message 变成 notification，但扩展库随即把
//       click_type 改成 "url" 并 delete intent，payload 丢失，
//       点通知栏变成用浏览器打开网页，无法跳 App 内页。
//   而 DCloud 后台推送能同时做到「通知栏 + 跳 App 内页」，是因为它自己
//   构造了 Getui 请求体，不受扩展库这层封装限制。
//
//   所以这里直接用扩展库 pushConfig 里的 appkey / mastersecret 取 token，
//   再自己拼 push_message.notification（含 click_type=intent 与 payload intent）。
//
// token 获取方式与扩展库完全一致（sha256(appkey + timestamp + mastersecret)），
// 缓存放在 opendb-tempdata，避免每次调用都换 token。
// ---------------------------------------------------------------------------

// ---------------------------------------------------------------------------

const GETUI_API_BASE = 'https://restapi.getui.com/v2'
const GETUI_TOKEN_TTL = 7200 * 1000
const GETUI_TOKEN_CACHE_ID = 'uni-push-token-'

// 取 Getui 访问 token（与扩展库 getToken 同算法）。
async function getGetuiToken(appid, pushConfig) {
  const cacheId = GETUI_TOKEN_CACHE_ID + appid
  const db = uniCloud.database()
  try {
    const cached = await db.collection('opendb-tempdata').doc(cacheId).get()
    const rec = cached && cached.data
    if (rec && rec.value && typeof rec.expired === 'number' && rec.expired > Date.now()) {
      return rec.value
    }
  } catch (err) {
    // 缓存不存在或读取失败，走下面的鉴权流程
  }
  const timestamp = Date.now()
  const sign = crypto.createHash('sha256')
    .update(pushConfig.appkey + timestamp + pushConfig.mastersecret)
    .digest('hex')
  const authRes = await uniCloud.httpclient.request(`${GETUI_API_BASE}/${appid}/auth`, {
    method: 'POST',
    contentType: 'json',
    dataType: 'json',
    data: { sign: sign, timestamp: timestamp, appkey: pushConfig.appkey }
  })
  const body = authRes && authRes.data
  if (!body || body.msg !== 'success' || !body.data || !body.data.token) {
    const msg = (body && (body.msg || body.message)) || 'unknown'
    throw new Error('获取个推 token 失败：' + msg)
  }
  const token = body.data.token
  try {
    await db.collection('opendb-tempdata').doc(cacheId).set({
      value: token,
      expired: timestamp + GETUI_TOKEN_TTL
    })
  } catch (err) {
    // 缓存失败不影响本次下发
  }
  return token
}

// 构造带 payload 的通知消息 intent（与扩展库 getPushChannel 的 intent 格式一致）。
function buildNotificationIntent(pushConfig, title, content, payloadObj, encoded) {
  const payloadText = JSON.stringify(payloadObj || {})
  // 裸 JSON 里的 {} " : 会与 intent:// URI 语法冲突，编码后由系统自动解码
  const payloadField = encoded ? encodeURIComponent(payloadText) : payloadText
  let intent = 'intent://io.dcloud.unipush/?#Intent;scheme=unipush;launchFlags=0x4000000;S.UP-OL-SU=true;'
  // package= 必须带：Getui 与小米文档的 intent 示例都带，缺了可能被判为无效 intent
  intent += `package=${pushConfig.packageName};`
  intent += `component=${pushConfig.packageName}/io.dcloud.PandoraEntry;`
  intent += `S.title=${encodeURIComponent(title)};`
  intent += `S.content=${encodeURIComponent(JSON.stringify(content))};`
  intent += `S.payload=${payloadField};`
  intent += 'S.unipush_version=2.0;'
  intent += 'end'
  return intent
}

// 构造直连下发的公共请求（**不含 audience**：任务模式一整批共用一个，
// 单推模式每台设备一个，由调用方补）。
//
// ⚠️ 离线投递与接口形态无关：settings.ttl（默认 2 小时）+ strategy
//   对任务模式（list/cid）与单推（single/cid）同语义 —— 设备离线时
//   都由厂商通道承载。旧注释「单播 = 此刻在线才投递、离线没有承载」
//   的说法是错的（2026-11-24 按个推 REST 文档纠正）。
async function prepareDirectRequest(appid, pushConfig, title, content, payloadObj, options, opts) {
  const cfg = opts || {}
  // Getui 侧的 appid 才是 URL 里要用的那个：
  // pushConfig.appId 是个推应用 id（21 位），与 DCloud AppID（__UNI__ 开头）不是一回事，
  // 用 DCloud AppID 拼 URL 会返回 "appid is invalid"。
  const getuiAppid = pushConfig.appId || appid
  const token = await getGetuiToken(getuiAppid, pushConfig)
  const intent = buildNotificationIntent(pushConfig, title, content, payloadObj, !!cfg.payloadEncoded)
  const payloadText = JSON.stringify(payloadObj || {})
  // 点击形态三选一：
  //   intent  = 只有 intent 里带 S.payload（扩展库的做法）
  //   payload = 用 Getui 的 click_type=payload，payload 走消息体字段（启动应用）
  //   both    = 两者都带，兼容不同 ROM / SDK 版本的取值口径
  let notification
  // 鸿蒙在线通道也吃 push_message.notification（个推文档：安卓与鸿蒙都支持），
  // 但鸿蒙不支持 intent —— click_type 保持 intent，同时带上 want 字段：
  // 个推按平台取用（安卓读 intent、鸿蒙读 want），两字段并存互不影响。
  const hmWant = buildHarmonyWant(payloadText)
  if (cfg.clickType === 'payload') {
    notification = { title: title, body: content, click_type: 'payload', payload: payloadText }
  } else if (cfg.clickType === 'both') {
    notification = {
      title: title,
      body: content,
      click_type: 'intent',
      intent: intent,
      want: hmWant,
      payload: payloadText
    }
  } else if (cfg.clickType === 'startapp') {
    // 只打开 App，不带跳转参数：厂商通道原生支持 startapp，不依赖 intent 透传。
    notification = { title: title, body: content, click_type: 'startapp' }
  } else {
    notification = { title: title, body: content, click_type: 'intent', intent: intent, want: hmWant }
  }
  const upsOptions = {
    HW: {
      '/message/android/notification/badge/add_num': 1,
      '/message/android/notification/badge/class': 'io.dcloud.PandoraEntry'
    },
    XM: {},
    VV: {},
    OP: {}
  }
  // 华为消息分类：自分类权益开通后由 UNIPUSH_HW_CATEGORY 门控（见 resolveHwCategory）。
  const hwCategory = resolveHwCategory(payloadObj)
  if (hwCategory) {
    upsOptions.HW['/message/android/notification/category'] = hwCategory
  }
  if (options && options.android && options.android.XM) {
    Object.assign(upsOptions.XM, options.android.XM)
  }
  // 小米通道硬性要求：必须带 /extra.channel_id，否则小米侧拒收整条消息。
  // 该值是小米开放平台「消息分类」报备后拿到的通知类别 id（DCloud 后台厂商通道配置里也有）。
  const xmChannelId = String(cfg.xmChannelId || '').trim()
  if (xmChannelId) {
    upsOptions.XM['/extra.channel_id'] = xmChannelId
  }
  // vivo 槽位：系统消息批次走模板推送（/header/message-type=4 + 模板字段），
  // 否则运营消息兜底；回执 id（/options/callBackId）两种形态都带。
  // 取值约束与「为什么走环境变量而不是逐条消息参数」见 buildVvSlot 的注释。
  const vvCallbackId = String(process.env.UNIPUSH_VV_CALLBACK_ID || '').trim()
  upsOptions.VV = buildVvSlot(cfg.vvOptions || null, vvCallbackId)
  // 荣耀（HONOR）消息分类：/android/notification/importance = LOW / NORMAL。
  //
  // 荣耀把消息分为「服务与通讯」（NORMAL：锁屏+通知栏+铃声震动，量级宽）与
  // 「资讯营销」（LOW / 未携带：静默通知、只进下拉通知栏、按应用类型限条数）。
  // 不带该字段时荣耀**默认按营销类处理** —— 订阅通知会被静默折叠。
  //
  // ⚠️ 环境变量门控（默认不带）：importance=NORMAL 需要荣耀开发者平台的
  //   「消息自分类权益」已开通（与华为 SUBSCRIPTION 同类性质的申请）。
  //   权益未开通就带 NORMAL 属违规套用，会被荣耀处罚 ⇒ 确认开通后再配
  //   UNIPUSH_HO_IMPORTANCE=NORMAL。
  // 角标 badgeClass 与安卓华为同为应用入口 Activity，恒带无害。
  upsOptions.HO = {
    '/android/notification/badge/badgeClass': 'io.dcloud.PandoraEntry',
    '/android/notification/badge/addNum': 1
  }
  const hoImportance = String(process.env.UNIPUSH_HO_IMPORTANCE || '').trim().toUpperCase()
  if (hoImportance === 'NORMAL' || hoImportance === 'LOW') {
    upsOptions.HO['/android/notification/importance'] = hoImportance
  }
  // OPPO 槽位：私信批次用请求里的通道/模板字段，否则公信通道兜底。
  // 取值约束见 buildOpSlot 与 resolveOpCategory 的注释。
  upsOptions.OP = buildOpSlot(payloadObj, cfg.opOptions || null)
  // settings：strategy 决定走哪条通道，ttl 决定离线保留时长。
  //   default=1 在线走个推通道 / 离线走厂商通道
  //   default=3 只走个推通道（用于验证「请求体本身能否出通知栏」）
  const settings = {}
  const strategyDefault = Number(cfg.strategyDefault || 0)
  if (strategyDefault >= 1 && strategyDefault <= 4) {
    settings.strategy = { default: strategyDefault }
  }
  const ttl = Number(cfg.ttl || 0)
  if (ttl > 0) {
    settings.ttl = ttl
  }
  const base = {
    request_id: crypto.createHash('md5')
      .update(String(Date.now()) + Math.ceil(1e7 * Math.random()) + getuiAppid + title)
      .digest('hex'),
    group_name: '',
    settings: settings,
    push_message: { notification: notification },
    push_channel: {
      ios: {
        type: 'notify',
        payload: JSON.stringify(payloadObj || {}),
        aps: {
          unipush_version: '2.0',
          alert: { title: title, body: content },
          'content-available': 0,
          sound: ''
        },
        auto_badge: '+1'
      },
      android: {
        ups: {
          notification: notification,
          options: upsOptions
        }
      },
      // 鸿蒙（HarmonyOS NEXT）厂商通道。
      //
      // ⚠️ category 是个推 harmony.notification 的**必填**字段，取值必须与
      //   华为侧审核通过的自分类权益一致（当前为 SUBSCRIPTION，订阅类）；
      //   缺了它整条 harmony 段无效，华为把消息按资讯营销（MARKETING）归类。
      //
      // ⚠️ click_type 固定 want（2026-11-20 起）：
      //   startapp 的语义是「仅打开首页、不带参数」，payload 字段不会透传
      //   到客户端 JS，实测表现为「点通知只打开 App，跳不到活动详情」。
      //   want 的 parameters 会进入 EntryAbility 的 onCreate/onNewWant，
      //   客户端解析 parameters.payload 后自行跳转（usePush.ts）。
      //   payload 字段继续带上：在线通道与部分 SDK 版本仍从消息体读它。
      harmony: {
        notification: {
          title: title,
          body: content,
          category: resolveHmCategory(payloadObj),
          click_type: 'want',
          want: buildHarmonyWant(payloadText),
          payload: payloadText
        },
        options: {
          // 鸿蒙角标（/payload/notification/badge），与安卓华为角标对应。
          // ⚠️ 这里是**累加**（每条 +1）⇒ 角标只增不减；
          //   客户端会用「服务端未读数」覆盖（uni.setAppBadgeNumber），
          //   所以离线期间先 +1（用户看得到提醒），打开 App 后自动自愈。
          HW: { '/payload/notification/badge': { addNum: 1 } }
        }
      }
    }
  }
  const httpOpts = {
    method: 'POST',
    headers: {
      'content-type': 'application/json;charset=UTF-8',
      token: token,
      'cache-control': 'no-cache'
    },
    contentType: 'json',
    dataType: 'json'
  }
  const post = (module, data) =>
    uniCloud.httpclient.request(`${GETUI_API_BASE}/${getuiAppid}${module}`, {
      ...httpOpts,
      data: data
    })
  return { getuiAppid: getuiAppid, base: base, post: post }
}

// 任务模式（/push/list/message + /push/list/cid）下发一条通知消息。
//
// 适用：除 OPPO 私信批次外的所有批次 —— OPPO 通讯与服务（私信）仅支持
// 单推（见 sendNotificationSingle 的注释），走这里会被 OPPO 侧静默丢弃。
async function sendNotificationDirect(appid, pushConfig, clientIds, title, content, payloadObj, options, opts) {
  const p = await prepareDirectRequest(appid, pushConfig, title, content, payloadObj, options, opts)
  const requestBody = Object.assign({}, p.base, { audience: { cid: clientIds } })

  // 第一步：建任务，拿到 taskid
  const msgRes = await p.post('/push/list/message', requestBody)
  const msgBody = msgRes && msgRes.data
  if (!msgBody || msgBody.code !== 0 || !msgBody.data || !msgBody.data.taskid) {
    return { body: msgBody, requestBody: requestBody, stage: 'list/message' }
  }
  const taskid = msgBody.data.taskid
  // 第二步：把 cid 绑到任务上
  const cidRes = await p.post('/push/list/cid', {
    audience: { cid: clientIds },
    taskid: taskid,
    is_async: false,
    need_alias_detail: true
  })
  const cidBody = cidRes && cidRes.data
  // ⚠️ is_async=false + need_alias_detail=true 时，Getui 在**这一步的响应里**
  //   就带上了逐 cid 的处理结果（cid → successed_online/offline/ignore/失败原因）。
  //   ⇒ 这一份就是「入队瞬间」的回执快照，不用再等 30~60s 去查 report detail。
  //   层级不固定（有无 alias 层随个推侧配置而变），统一递归收集。
  const delivery = deliveryList(collectDeliveryStatuses(cidBody && cidBody.data, {}))
  return {
    body: cidBody,
    requestBody: requestBody,
    taskid: taskid,
    stage: 'list/cid',
    delivery: delivery,
  }
}

// 单推族接口（toSingle）下发。
//
// 为什么需要：OPPO 官方限制「通讯与服务（私信）消息仅支持单推」
// （个推《多厂商参数》注意事项第 1 条、《厂商通道限额&QPS说明》同述）。
// 任务模式（list/cid）下发的私信模板消息：个推接受并报 successed_offline，
// 但 OPPO 侧按规则**静默丢弃**——表现为「回执全绿但用户收不到」
// （2026-11-24 实测确认：同一设备公信通道任务模式可达、私信通道任务模式不可达）。
//
// singleMode：
//   'batch'  ⇒ /push/single/batch/cid（批量单推，msg_list ≤ 200，仍是单推族）
//   'single' ⇒ 逐台 /push/single/cid（A/B 验证用，区分两种单推形态的厂商行为）
//
// ⚠️ 单推同样支持离线投递（settings.ttl + strategy 与任务模式同语义），
//   设备离线时由厂商通道承载 —— 「单播 = 仅在线」的旧认知是错的。
//
// request_id 必须逐台唯一（重复会导致消息丢失）：在 base.request_id
// 的基础上拼 cid 再取 md5（32 位，落在官方 10~32 位限制内）。
const SINGLE_BATCH_MAX = 200

async function sendNotificationSingle(appid, pushConfig, clientIds, title, content, payloadObj, options, opts, singleMode) {
  const p = await prepareDirectRequest(appid, pushConfig, title, content, payloadObj, options, opts)
  const buildMsg = (cid) =>
    Object.assign({}, p.base, {
      request_id: crypto.createHash('md5').update(p.base.request_id + ':' + cid).digest('hex'),
      audience: { cid: [cid] }
    })
  const delivery = []
  let lastBody = null
  if (singleMode === 'single') {
    for (const cid of clientIds) {
      const msg = buildMsg(cid)
      const res = await p.post('/push/single/cid', msg)
      lastBody = res && res.data
      if (!lastBody || lastBody.code !== 0) {
        return { body: lastBody, requestBody: msg, stage: 'single/cid', delivery: delivery }
      }
      for (const d of deliveryList(collectDeliveryStatuses(lastBody.data, {}))) delivery.push(d)
    }
    return { body: lastBody, requestBody: p.base, stage: 'single/cid', delivery: delivery }
  }
  for (const c of chunk(clientIds, SINGLE_BATCH_MAX)) {
    const msgList = c.map(buildMsg)
    const res = await p.post('/push/single/batch/cid', { is_async: false, msg_list: msgList })
    lastBody = res && res.data
    if (!lastBody || lastBody.code !== 0) {
      return { body: lastBody, requestBody: msgList, stage: 'single/batch/cid', delivery: delivery }
    }
    for (const d of deliveryList(collectDeliveryStatuses(lastBody.data, {}))) delivery.push(d)
  }
  return { body: lastBody, requestBody: p.base, stage: 'single/batch/cid', delivery: delivery }
}

// 调试用：查询任务的逐台送达明细（Getui 回执）。
async function debugReport(appid, taskid) {
  const resolvedAppid = appid || String(process.env.UNIPUSH_APPID || '').trim()
  if (!resolvedAppid) return fail(-4, '云函数未配置 UNIPUSH_APPID')
  let uniPush
  try {
    uniPush = uniCloud.getPushManager({ appId: resolvedAppid })
  } catch (err) {
    return fail(-5, '获取推送管理器失败：' + ((err && err.message) || String(err)))
  }
  try {
    const detail = await uniPush.getReportDetailByTaskid(taskid)
    console.log('[unipush-send] report detail:', JSON.stringify(detail))
    return { code: 0, message: 'ok', taskid: taskid, report: detail }
  } catch (err) {
    const msg = (err && err.message) || String(err)
    console.error('[unipush-send] report detail failed:', msg)
    return fail(-7, '查询送达明细失败：' + msg)
  }
}

// ---------------------------------------------------------------------------
// receipt 动作：按 taskid 查询逐 cid 送达明细（**生产用**，服务端自动调用）
//
// 为什么与 debug_report 分开：
//   debug_report 需要 UNIPUSH_DEBUG_SECRET，是给人看的调试面板；
//   receipt 需要 UNIPUSH_SECRET（与下发同一把密钥），是服务端自动化链路的一部分
//   —— 下发成功后延迟几十秒回查一次，把「入队」升级成「逐台送达结论」。
//
// 签名口径（必须与 Go 侧 signReceiptParams 逐字节一致）：
//   参与签名的 key：action、taskid
//   拼成 "action=receipt&taskid=xxx"，再 HMAC-SHA256(secret, str)，小写 hex。
//
// ⚠️ 与下发用的是**两套签名参数集**，不要混：
//   下发：appid / clientids / content / payload / title
//   回执：action / taskid
// ---------------------------------------------------------------------------

function verifyReceipt(event) {
  const secret = process.env.UNIPUSH_SECRET || ''
  if (!secret) return fail(-3, '云函数未配置 UNIPUSH_SECRET')
  const action = String((event && event.action) || '').trim()
  const taskid = String((event && event.taskid) || '').trim()
  if (action !== 'receipt') return fail(-2, 'action 非法')
  if (!taskid) return fail(-2, '缺少 taskid')

  const expected = signParams({ action: action, taskid: taskid }, secret)
  const received = String((event && event.sign) || '')
  const expectedBuf = Buffer.from(expected, 'utf8')
  const receivedBuf = Buffer.from(received, 'utf8')
  if (expectedBuf.length !== receivedBuf.length || !crypto.timingSafeEqual(expectedBuf, receivedBuf)) {
    return fail(-1, '非法访问')
  }
  return { ok: true, taskid: taskid }
}

// receipt 查询回执。
async function handleReceipt(taskid) {
  const appid = String(process.env.UNIPUSH_APPID || '').trim()
  if (!appid) return fail(-4, '云函数未配置 UNIPUSH_APPID')
  let uniPush
  try {
    uniPush = uniCloud.getPushManager({ appId: appid })
  } catch (err) {
    return fail(-5, '获取推送管理器失败：' + ((err && err.message) || String(err)))
  }
  let detail
  try {
    detail = await uniPush.getReportDetailByTaskid(taskid)
  } catch (err) {
    const msg = (err && err.message) || String(err)
    console.error('[unipush-send] receipt failed:', msg)
    return fail(-7, '查询送达明细失败：' + msg)
  }
  // Getui 返回的层级不固定（有无 alias 层 / 有无 taskid 层都可能），
  // 统一递归收集成 {cid: status} 再输出。
  const statuses = collectDeliveryStatuses(detail, {})
  const list = deliveryList(statuses)
  return {
    code: 0,
    message: 'ok',
    taskid: taskid,
    delivery: list,
    summary: summarizeDelivery(list),
  }
}


exports.main = async (event, context) => {
  const rawEvent = pickEvent(event)

  // ── receipt 动作（生产链路：服务端回查逐台送达明细）────────────────
  // 必须放在 debug 入口之前、也放在主下发流程之前：
  // 它是独立的签名参数集（action+taskid），不共用下发的 appid/clientids/... 签名。
  if (rawEvent && String(rawEvent.action || '').trim() === 'receipt') {
    const rv = verifyReceipt(rawEvent)
    if (!rv.ok) {
      console.warn('[unipush-send] receipt reject:', rv.code, rv.message)
      return fail(rv.code, rv.message)
    }
    return await handleReceipt(rv.taskid)
  }

  // 调试入口：查询某次任务的逐台送达明细（Getui 侧回执）。
  // 用于定位「服务端返回 success 但设备没收到」——success 只代表入队，
  // 真正的投递结果（哪个 cid 走了哪个通道、有没有回执）要看这个接口。
  // 需要提供正确的 debug_secret 才生效。
  // 调试入口必须用独立的密钥，不能回退到生产用的 UNIPUSH_SECRET：
  // 回退等于把生产签名密钥变成「谁都能打开调试面板」的凭据。
  const debugSecret = String(process.env.UNIPUSH_DEBUG_SECRET || '').trim()
  const debugProvided = String((rawEvent && rawEvent.debug_secret) || '').trim()
  let debugOk = false
  if (debugSecret && debugProvided) {
    const a = Buffer.from(debugSecret, 'utf8')
    const b = Buffer.from(debugProvided, 'utf8')
    debugOk = a.length === b.length && crypto.timingSafeEqual(a, b)
  }
  if (debugOk && rawEvent && rawEvent.debug_action === 'report' && rawEvent.taskid) {
    return await debugReport(String(rawEvent.appid || '').trim(), String(rawEvent.taskid).trim())
  }
  if (debugOk && rawEvent && rawEvent.debug_action === 'adminurl') {
    // 生成 DCloud 推送后台的带 token 地址（凭据在 URL 里，只回显给持有 debug 密钥的调用方）。
    let uniPush
    try {
      uniPush = uniCloud.getPushManager({ appId: resolvedAppidGuess(rawEvent) })
    } catch (err) {
      return fail(-5, '获取推送管理器失败：' + ((err && err.message) || String(err)))
    }
    try {
      const r = await uniPush.getAdminUrl()
      return { code: 0, message: 'ok', admin: r }
    } catch (err) {
      return fail(-7, '获取后台地址失败：' + ((err && err.message) || String(err)))
    }
  }
  if (debugOk && rawEvent && rawEvent.debug_action === 'cidstatus') {
    // 查 Getui 侧该 cid 的在线状态与设备信息：
    // cid 在线 → 消息走长连接；离线 → 需要厂商通道才有通知栏。
    // deviceStatus 能看出各厂商通道（xm/hw/op/vv）的注册情况。
    const cid = String((rawEvent && rawEvent.cid) || '').trim()
    if (!cid) return fail(-2, '缺少 cid')
    let uniPush
    try {
      uniPush = uniCloud.getPushManager({ appId: resolvedAppidGuess(rawEvent) })
    } catch (err) {
      return fail(-5, '获取推送管理器失败：' + ((err && err.message) || String(err)))
    }
    const out = {}
    try {
      out.client_status = await uniPush.getClientStatusByCid(cid)
    } catch (err) {
      out.client_status_error = (err && err.message) || String(err)
    }
    try {
      out.device_status = await uniPush.getDeviceStatusByCid(cid)
    } catch (err) {
      out.device_status_error = (err && err.message) || String(err)
    }
    try {
      out.client_detail = await uniPush.getClientDetailByCid(cid)
    } catch (err) {
      out.client_detail_error = (err && err.message) || String(err)
    }
    return { code: 0, message: 'ok', cid: cid, status: out }
  }
  if (debugOk && rawEvent && rawEvent.debug_action === 'direct_test') {
    // 参数化的直连 Getui 测试入口：一次部署即可跑多个变体矩阵，
    // 用来分离「请求体本身不生效」与「厂商通道侧失败」两类问题。
    // 参数：cid(s) / strategy(1..4) / ttl / xm_channel_id / title / body
    const cid = String((rawEvent && rawEvent.cid) || '').trim()
    if (!cid) return fail(-2, '缺少 cid')
    let uniPush
    let pushConfig
    try {
      uniPush = uniCloud.getPushManager({ appId: resolvedAppidGuess(rawEvent) })
      pushConfig = uniPush.pushConfig
    } catch (err) {
      return fail(-5, '获取推送管理器失败：' + ((err && err.message) || String(err)))
    }
    const title = String((rawEvent && rawEvent.title) || ('T-' + Date.now()))
    const body = String((rawEvent && rawEvent.body) || ('B-' + Date.now()))
    const payloadObj = (rawEvent && rawEvent.push_payload)
      ? (() => { try { return JSON.parse(String(rawEvent.push_payload)) } catch (e) { return { raw: String(rawEvent.push_payload) } } })()
      : { t: Date.now(), probe: 'direct_test' }
    // payload 在 intent 里是否做 URL 编码：裸 JSON 里的 {} " : 会与 intent:// URI 语法冲突
    const payloadEncoded = String((rawEvent && rawEvent.payload_encode) || '0') === '1'
    // OPPO 私信通道 / vivo 模板推送字段（调试透传，debug 入口不参与签名）：
    // 带上即可在真机上验证「OPPO 通讯与服务（私信）/ vivo 系统消息」的
    // 真实下发形态 —— 厂商通道是否接受模板、任务模式（list/cid）是否可达。
    const dtWarnings = []
    let opOptions = null
    const dtOpChannelId = String((rawEvent && rawEvent.op_channel_id) || '').trim()
    if (dtOpChannelId) {
      const level = Number(String((rawEvent && rawEvent.op_notify_level) || '').trim())
      opOptions = {
        channelId: dtOpChannelId,
        category: String((rawEvent && rawEvent.op_category) || '').trim().toUpperCase() || 'SUBSCRIPTION',
        notifyLevel: level === 1 || level === 2 || level === 16 ? level : 1,
        templateId: String((rawEvent && rawEvent.op_template_id) || '').trim(),
        titleParams: sanitizeTemplateParam(String((rawEvent && rawEvent.op_title_params) || ''), dtWarnings),
        contentParams: sanitizeTemplateParam(String((rawEvent && rawEvent.op_content_params) || ''), dtWarnings)
      }
    }
    let vvOptions = null
    const dtVvTemplateId = String((rawEvent && rawEvent.vv_template_id) || '').trim()
    if (dtVvTemplateId) {
      vvOptions = {
        templateId: dtVvTemplateId,
        params: sanitizeTemplateParam(String((rawEvent && rawEvent.vv_template_params) || ''), dtWarnings)
      }
    }
    const opts = {
      strategyDefault: Number((rawEvent && rawEvent.strategy) || 0),
      ttl: Number((rawEvent && rawEvent.ttl) || 0),
      xmChannelId: String((rawEvent && rawEvent.xm_channel_id) || ''),
      payloadEncoded: payloadEncoded,
      clickType: String((rawEvent && rawEvent.click_type) || 'intent'),
      opOptions: opOptions,
      vvOptions: vvOptions
    }
    // mode=task（默认，/push/list/cid 任务模式）/ single（逐台 /push/single/cid）/
    // single_batch（/push/single/batch/cid）—— 用于 A/B 验证
    // 「OPPO 通讯与服务（私信）仅支持单推」的厂商侧行为。
    const dtMode = String((rawEvent && rawEvent.mode) || 'task').trim().toLowerCase()
    try {
      const r =
        dtMode === 'single' || dtMode === 'single_batch'
          ? await sendNotificationSingle(
              resolvedAppidGuess(rawEvent),
              pushConfig,
              [cid],
              title,
              body,
              payloadObj,
              { android: {} },
              opts,
              dtMode === 'single' ? 'single' : 'batch'
            )
          : await sendNotificationDirect(
              resolvedAppidGuess(rawEvent),
              pushConfig,
              [cid],
              title,
              body,
              payloadObj,
              { android: {} },
              opts
            )
      return { code: 0, message: 'ok', mode: dtMode, opts: opts, warnings: dtWarnings, title: title, result: r }
    } catch (err) {
      return fail(-7, '直连下发异常：' + ((err && err.message) || String(err)))
    }
  }
  const v = verify(rawEvent)
  if (!v.ok) {
    console.warn('[unipush-send] reject:', v.code, v.message)
    return fail(v.code, v.message)
  }

  // appid 必须显式传：URL 化调用来自服务器而非 App，
  // context.APPID 可能为空（服务空间未绑定应用），不能依赖它兜底。
  const appid = String(process.env.UNIPUSH_APPID || (context && context.APPID) || '').trim()
  if (!appid) return fail(-4, '云函数未配置 UNIPUSH_APPID')

  // 扩展库路径探针已下线（2026-11-13）：它的作用是区分「cid 在别的 appid 下」
  // 与「cid 根本不存在」。实测证明今天的下发 appid 就是 2.0 的 appid
  // （probe 显示 client_app_id 与 UNIPUSH_APPID 一致），该分支没有存在价值，
  // 且它走 transmission 形态、不能建通知栏，留着只会误导后人。
  const warnings = []

  // 调用方传的 appid 与本函数配置不一致时以本函数为准，但必须报出来：
  // 这是「服务端 .env 与云端环境变量配错」的唯一信号，静默忽略会一直推不出去。
  if (v.appid !== appid) {
    warnings.push(`调用方 appid(${v.appid}) 与云函数配置 appid(${appid}) 不一致，已按云函数配置下发`)
    console.warn('[unipush-send] appid mismatch:', v.appid, '!=', appid)
  }

  const title = clampTitle(v.title, MAX_TITLE, warnings, 'title')
  const content = clamp(v.content, MAX_CONTENT, warnings, 'content')
  const payload = shrinkPayload(v.payload, warnings)

  let uniPush
  try {
    // getRequestBody: true 时扩展库会把实际发往个推的请求体挂在响应 data.requestBody 上，
    // 排查「服务端推了但设备没收到」时能直接看到 push_message / push_channel / settings 的真实取值。
    // 需在请求里带正确的 debug_secret 才会打开（见 verify）。
    uniPush = uniCloud.getPushManager({ appId: appid, getRequestBody: v.debugRequestBody })
  } catch (err) {
    const msg = (err && err.message) || String(err)
    console.error('[unipush-send] getPushManager failed:', msg)
    return fail(-5, '获取推送管理器失败：' + msg)
  }

  // 扩展库路径探针（legacy_probe）已下线，见下方说明。
  // 厂商通道策略（settings.strategy.default）。
  //
  // 1 = 设备在线时走个推长连接、离线时走厂商通道（默认）。
  // 2 = 只走厂商通道。在线设备也要等厂商通道的分钟级延迟，没有必要。
  // 3 = 只走个推长连接。离线设备彻底收不到，不要用。
  // 4 = 厂商优先，厂商失败回落个推。等价于 1 的容错版本，需要厂商策略权限。
  const strategyDefault = parseStrategyDefault(warnings)
  // force_notification：扩展库路径专有（transmission 形态下让客户端自建通知栏）。
  //
  // ⚠️ 本项目的取舍：**保持 false**，前台通知栏由 App 端 createPushMessage 建。
  //   原因：服务端一旦强制建栏，客户端就监听不到消息内容（uni-push 2.0 官方语义），
  //   消息中心列表与角标都不会自动刷新 —— 「有提示」与「列表刷新」二者只能取一个。
  //   直连路径用的是 notification 形态，本来就不依赖这个开关。
  const forceNotification = FORCE_NOTIFICATION
  // 小米通知类别 id（小米开放平台「消息分类」报备后拿到）。
  //
  // Getui 文档标注该字段「推送时必须要设置，否则请求小米推送接口会返回失败」。
  //
  // 取值优先级：**请求参数 > 环境变量**。
  //   请求参数已在 verify() 里校验过签名（受生产密钥保护），所以按请求覆盖是安全的；
  //   环境变量作为缺省值，保证老调用方（不传该参数）行为不变。
    const xmChannelId = String(
      // ⚠️ 只有**请求里显式带了** xm_* 字段（= 服务端判定为「小米批次」才下发）
      // 才使用环境变量兜底。
      //
      // 为什么：服务端已按厂商分组下发 —— 非小米批次（华为/OPPO/vivo/鸿蒙…）
      // 的请求里**根本没有** xm_channel_id / xm_template_id 这两个 key。
      // 若这里无条件用 env 兜底，就会把**小米的 /extra.channel_id 与模板 id**
      // 塞进发往其它厂商的请求 ⇒ 厂商侧收到不认识的厂商专属字段，
      // 可能判为参数非法直接拒收（而个推仍回 successed_offline ⇒ 极难排查）。
      //
      // ⚠️ 小米批次的取值口径**完全不变**（服务端会显式带上这三个字段），
      //   所以小米的下发形态不受影响。
      v && v.hasXmFields
        ? (v && v.xmChannelId) || process.env.UNIPUSH_XM_CHANNEL_ID || ''
        : ''
    ).trim()


  // 小米模板 id（/extra.template_id）与模板填充参数（/extra.template_param）。
  //
  // 小米 2026 新规：**订阅类消息 / 私信消息必须用模板下发**，
  // 只带 channel_id 会被小米侧拒收（入队成功但设备收不到，且服务端无错误日志）。
  //
  // 取值优先级同 channel_id：**请求参数 > 环境变量**。
    const xmTemplateId = String(
      // 同上：非小米批次不得使用环境变量兜底（见 xmChannelId 处注释）。
      v && v.hasXmFields
        ? (v && v.xmTemplateId) || process.env.UNIPUSH_XM_TEMPLATE_ID || ''
        : ''
    ).trim()
    const rawTemplateParam = String(
      v && v.hasXmFields
        ? (v && v.xmTemplateParam) || process.env.UNIPUSH_XM_TEMPLATE_PARAM || ''
        : ''
    )

  // 模板参数净化：小米对值有硬性约束（禁 emoji/禁 \p{So}/长度≤128/禁纯空格），
  // 违反会被整条拒收且无任何日志 ⇒ 统一在下发前净化。
  const xmTemplateParam = sanitizeTemplateParam(rawTemplateParam, warnings)

  // OPPO 私信通道（通讯与服务）：请求带 op_channel_id ⇒ 这是 OPPO 批次
  // （服务端已按厂商分组），用请求里的私信通道字段下发；
  // 否则走公信通道兜底（resolveOpChannelId / resolveOpCategory，行为不变）。
  //
  // ⚠️ 模板参数与 xm 同一套净化规则（禁 emoji / 截长 / 禁纯空格）——
  //   OPPO 没有公布独立的参数约束，复用最严口径，宁严勿宽。
  // ⚠️ notify_level 只认 1/2/16，其余按 1：
  //   2/16 属通讯与服务通道能力（未申请就带会被拒收），
  //   服务端只会在私信批次里给 2（见 notification_oppo.go）。
  let opOptions = null
  if (v.hasOpFields && v.opChannelId) {
    const level = Number(v.opNotifyLevel)
    opOptions = {
      channelId: v.opChannelId,
      category: v.opCategory.toUpperCase() || 'SUBSCRIPTION',
      notifyLevel: level === 1 || level === 2 || level === 16 ? level : 1,
      templateId: v.opTemplateId,
      titleParams: sanitizeTemplateParam(v.opTitleParams, warnings),
      contentParams: sanitizeTemplateParam(v.opContentParams, warnings)
    }
  }

  // vivo 系统消息模板：请求带 vv_template_id ⇒ 这是 vivo 系统消息批次
  // （服务端已按厂商分组），走模板推送（/header/message-type=4）；
  // 否则 VV 槽位只带回执 id，走运营消息兜底（行为不变）。
  //
  // ⚠️ 模板参数与 xm/op 同一套净化规则（禁 emoji / 截长 / 禁纯空格）——
  //   vivo 没有公布独立的参数约束，复用最严口径，宁严勿宽。
  let vvOptions = null
  if (v.hasVvFields && v.vvTemplateId) {
    vvOptions = {
      templateId: v.vvTemplateId,
      params: sanitizeTemplateParam(v.vvTemplateParams, warnings)
    }
  }

  // 任务模式（list/cid）：建立带离线时效的推送任务，设备离线时由厂商通道投递。
  const useTaskMode = USE_TASK_MODE
  // payload 在 intent 里是否 URL 编码。裸 JSON 的 {} " : 会与 intent:// URI 语法冲突，
  // 厂商通道点击后由系统解码，取决于 ROM 实现；编码更稳妥但需与客户端解码口径一致。
  const payloadEncoded = PAYLOAD_ENCODE
  // 点击形态：
  //   intent  = payload 只放在 intent 的 S.payload 里
  //   payload = payload 走消息体字段（click_type=payload，Getui 对在线通道的官方形态）
  //   both    = 两者都带（**默认**）
  //
  // ⚠️ 默认值必须是 both（2026-11-20 修正）：
  //   之前默认 startapp，而 startapp 的语义就是「只启动应用、不带任何跳转参数」
  //   ⇒ 用户点通知**只打开 App**，活动详情永远跳不过去（鸿蒙与安卓**都**中招）。
  //   both = intent（老 ROM 靠 intent 里的 S.payload）
  //        + payload 字段（新 ROM / 厂商 SDK 直接透传 payload）
  //   ⇒ 两类设备都能拿到跳转信息。
  //
  // ⚠️ 环境变量 UNIPUSH_CLICK_TYPE 优先级高于代码默认值：
  //   若云端还配着 startapp，这里会打 warning 提醒把云端环境变量改成 both
  //   （或直接删除该环境变量，让代码默认值生效）。
  const clickType = String(process.env.UNIPUSH_CLICK_TYPE || 'both').trim().toLowerCase()
  if (clickType === 'startapp') {
    warnings.push(
      'UNIPUSH_CLICK_TYPE=startapp：点击通知只能打开 App，无法跳转到活动详情；' +
        '请把云端环境变量改成 both（或删除该环境变量）'
    )
  }

  const messageExtras = {}
  messageExtras.settings = { strategy: { default: strategyDefault } }
  if (forceNotification) {
    messageExtras.force_notification = true
  }
  // 各厂商专属参数（Getui ups 槽位）。
  //
  // ⚠️ 小米的 /extra.channel_id、模板 id、模板参数只对**小米设备**有意义：
  //   服务端已按厂商分组下发（小米批次才带这三个字段），
  //   非小米批次这三个字段为空 ⇒ 这里自然不会塞进 XM 槽位。
  const androidOptions = {}
  if (xmChannelId) {
    androidOptions.XM = { '/extra.channel_id': xmChannelId }
  }
  if (xmTemplateId) {
    if (!androidOptions.XM) androidOptions.XM = {}
    androidOptions.XM['/extra.template_id'] = xmTemplateId
  }
  if (xmTemplateParam) {
    if (!androidOptions.XM) androidOptions.XM = {}
    androidOptions.XM['/extra/template_param'] = xmTemplateParam
  }
  // vivo 槽位：与直连路径同一口径（系统消息批次走模板推送，否则运营消息兜底；
  // 回执 id 两种形态都带）。取值约束见 buildVvSlot 的注释。
  const vvCallbackId = String(process.env.UNIPUSH_VV_CALLBACK_ID || '').trim()
  androidOptions.VV = buildVvSlot(vvOptions, vvCallbackId)
  // 荣耀消息分类与角标：与直连路径（sendNotificationDirect）同一口径，
  // importance 由 UNIPUSH_HO_IMPORTANCE 门控（需荣耀自分类权益已开通）。
  const hoOptions = {
    '/android/notification/badge/badgeClass': 'io.dcloud.PandoraEntry',
    '/android/notification/badge/addNum': 1
  }
  const hoImportance = String(process.env.UNIPUSH_HO_IMPORTANCE || '').trim().toUpperCase()
  if (hoImportance === 'NORMAL' || hoImportance === 'LOW') {
    hoOptions['/android/notification/importance'] = hoImportance
  }
  androidOptions.HO = hoOptions
  // 华为消息分类与角标：与直连路径（prepareDirectRequest）同一口径，
  // category 由 UNIPUSH_HW_CATEGORY 门控（需华为自分类权益已开通）。
  const hwOptions = {
    '/message/android/notification/badge/add_num': 1,
    '/message/android/notification/badge/class': 'io.dcloud.PandoraEntry'
  }
  const hwCategory = resolveHwCategory(payload)
  if (hwCategory) {
    hwOptions['/message/android/notification/category'] = hwCategory
  }
  androidOptions.HW = hwOptions
  // OPPO 槽位：与直连路径同一口径（私信批次走请求字段，否则公信兜底）。
  androidOptions.OP = buildOpSlot(payload, opOptions)
  if (Object.keys(androidOptions).length > 0) {
    messageExtras.options = { android: androidOptions }
  }
  // 模板参数与 template_id 必须成对：只有 param 没有 id（或反之）小米侧会拒收。
  if (xmTemplateId && !xmTemplateParam) {
    warnings.push('已设置小米 template_id 但 template_param 为空：小米要求成对下发，本次只带 id')
  }
  if (xmTemplateParam && !xmTemplateId) {
    warnings.push('已设置小米 template_param 但 template_id 为空：小米要求成对下发，本次只带 param')
  }
  // mustReport: true 让扩展库走 /push/list/cid（任务模式）而不是 /push/single/cid（单推）。
  //
  // 两种模式都支持离线投递（settings.ttl + strategy 对两者同语义），
  // 任务模式的价值是「一批一次 HTTP + 聚合 taskid」；
  // ⚠️ OPPO 私信批次是例外：OPPO 通讯与服务仅支持单推，见 sendNotificationSingle。
  //
  // 注意：list/cid 走的是「先建任务再绑 cid」两步接口，返回值里才有 taskId；
  // 单推返回的是每台设备的即时状态（也各自带 taskid）。两者 errCode 都是 0 才算成功。
  if (useTaskMode) {
    messageExtras.mustReport = true
  }

  // 回显本次实际生效的下发策略，排查「服务端推了但 App 没收到通知栏」时先看这里。
  const pushMode = {
    direct_notification: DIRECT_NOTIFICATION,
    strategy_default: strategyDefault,
    force_notification: forceNotification,
    xm_channel_id: xmChannelId || null,
    xm_template_id: xmTemplateId || null,
    xm_template_param_present: !!xmTemplateParam,
    vv_callback_id: vvCallbackId || null,
    // vivo 系统消息批次（模板推送）的实际下发形态；null = 运营消息兜底
    vv_template: vvOptions
      ? {
          template_id: vvOptions.templateId,
          params_present: !!vvOptions.params
        }
      : null,
    hm_category: resolveHmCategory(payload),
    ho_importance: String(process.env.UNIPUSH_HO_IMPORTANCE || '').trim().toUpperCase() || null,
    hw_category: resolveHwCategory(payload) || null,
    op_category: opOptions ? opOptions.category : resolveOpCategory(payload),
    op_channel_id: opOptions ? opOptions.channelId : resolveOpChannelId(),
    // OPPO 私信批次（通讯与服务通道）的实际下发形态；null = 公信兜底
    op_private: opOptions
      ? {
          template_id: opOptions.templateId || null,
          notify_level: opOptions.notifyLevel,
          title_params_present: !!opOptions.titleParams,
          content_params_present: !!opOptions.contentParams
        }
      : null,
    // OPPO 私信批次是否走单推接口（OPPO 通讯与服务仅支持单推，见 sendNotificationSingle）
    op_single_push: !!opOptions,
    task_mode: useTaskMode,
    payload_encoded: payloadEncoded,
    click_type: clickType,
    // 鸿蒙段的形态（鸿蒙与安卓分开，排查时一眼能看出谁带了跳转信息）
    hm_click_type: 'want',
    hm_payload_included: true,
    note: strategyDefault === 1
      ? '在线走个推长连接 / 离线走厂商通道；前台通知栏由 App 端 createPushMessage 建'
      : strategyDefault === 2
        ? '只走厂商通道（notification 形态，由厂商 SDK 创建通知栏）'
        : strategyDefault === 3
          ? '只走个推长连接（离线设备收不到）'
          : '厂商优先，厂商失败回落个推'
  }

  const batches = chunk(v.clientids, BATCH_SIZE)
  if (v.clientids.length > BATCH_SIZE) {
    warnings.push(`cid 共 ${v.clientids.length} 个，已按 ${BATCH_SIZE} 一批拆为 ${batches.length} 批下发`)
  }

  // 直连 Getui 发通知消息（默认开启）。
  //
  // 这是让「通知栏 + 点通知栏跳 App 内页」同时成立的关键：
  // 扩展库把这两件事做成了互斥（见 sendNotificationDirect 的注释），
  // 只有自己构造 push_message.notification 才能同时满足。
  const useDirect = DIRECT_NOTIFICATION
  // 扩展库回退（transmission 站内消息形态）：**不回退**。
  // 回退路径不创建系统通知栏，回退了等于业务侧以为推成功、
  // 用户却什么都收不到，不如直接失败并报警。
  const allowLegacyFallback = ALLOW_LEGACY_FALLBACK
  let pushConfig = null
  if (useDirect) {
    try {
      pushConfig = uniPush.pushConfig
      if (!pushConfig || !pushConfig.mastersecret || !pushConfig.appkey) {
        pushConfig = null
        warnings.push('未取到个推 appkey/mastersecret')
      }
    } catch (err) {
      pushConfig = null
      warnings.push('读取 pushConfig 失败：' + ((err && err.message) || String(err)))
    }
    if (!pushConfig && !allowLegacyFallback) {
      return fail(-8, '未取到个推 appkey/mastersecret，无法下发通知栏消息：' + warnings.join('；'))
    }
  }

  const results = []
  let sent = 0
  let failed = 0

  for (let i = 0; i < batches.length; i++) {
    const batch = batches[i]
    if (pushConfig) {
      try {
        // 直连路径的 XM options：channel_id + template_id + template_param。
        //
        // 小米 2026 新规：订阅类/私信消息必须**同时**带 channel_id 与模板 id，
        // 少任何一个都会被小米侧拒收（入队成功但设备收不到，服务端无错误日志）。
        const xmOptions = {}
        if (xmChannelId) xmOptions['/extra.channel_id'] = xmChannelId
        if (xmTemplateId) xmOptions['/extra.template_id'] = xmTemplateId
        if (xmTemplateParam) xmOptions['/extra.template_param'] = xmTemplateParam
        // OPPO 私信批次（opOptions 非空）：OPPO 通讯与服务通道仅支持单推
        // （见 sendNotificationSingle 的注释），任务模式会被 OPPO 静默丢弃。
        const directOpts = { strategyDefault: strategyDefault, ttl: 7200000, xmChannelId: xmChannelId, payloadEncoded: payloadEncoded, clickType: clickType, opOptions: opOptions, vvOptions: vvOptions }
        const xmDirectOptions = Object.keys(xmOptions).length > 0 ? { android: { XM: xmOptions } } : null
        const direct = opOptions
          ? await sendNotificationSingle(appid, pushConfig, batch, title, content, payload || {}, xmDirectOptions, directOpts, 'batch')
          : await sendNotificationDirect(appid, pushConfig, batch, title, content, payload || {}, xmDirectOptions, directOpts)
        const body = direct.body || {}
        const code = body.code
        if (code === 0 || code === undefined || code === null) {
          sent += batch.length
          const result = { batch: i, size: batch.length, ok: true, errCode: 0, errMsg: 'success' }
          if (direct.taskid) result.taskId = direct.taskid
          // request_id：个推侧本次下发的唯一号，**华为等厂商侧也用它关联**
          // （个推转发给厂商时会把同一个 request_id 带过去）⇒
          // 排查「个推说 successed_offline、厂商侧却说没收到」时，
          // 拿这个值去华为 AGC 查即可定位到具体那一次下发。
          //
          // ⚠️ 之前没往外透 ⇒ 只能去个推后台翻明细才能拿到，
          //   现在日志与返回结果里都带上，服务端也可以落库。
          if (direct.requestBody && direct.requestBody.request_id) {
            result.request_id = direct.requestBody.request_id
          }
          // 逐 cid 送达状态（入队瞬间的回执快照）。
          // ⚠️ 可能为空：Getui 在这一步不一定回明细（任务尚未真正投递时）。
          //   空不表示失败，服务端应理解为「暂无可用回执」，而不是「全部失败」。
          if (direct.delivery && direct.delivery.length) {
            result.delivery = direct.delivery
            result.delivery_summary = summarizeDelivery(direct.delivery)
          }
          if (v.debugRequestBody) result.request_body = direct.requestBody
          results.push(result)
          console.log(
            `[unipush-send] batch ${i} (direct notification, ${direct.stage || 'list/cid'}) ok, ${batch.length} 台, taskid=${direct.taskid || ''}` +
            (result.request_id ? `, request_id=${result.request_id}` : '') +
            (result.delivery_summary
              ? `, 回执 delivered=${result.delivery_summary.delivered} ignored=${result.delivery_summary.ignored} failed=${result.delivery_summary.failed}`
              : ', 回执暂不可用')
          )
        } else {
          failed += batch.length
          results.push({ batch: i, size: batch.length, ok: false, errCode: code, errMsg: body.msg || body.message || 'unknown' })
          console.error(`[unipush-send] batch ${i} (direct notification) failed: code=${code} msg=${body.msg || body.message}`)
        }
      } catch (err) {
        const msg = (err && err.message) || String(err)
        failed += batch.length
        results.push({ batch: i, size: batch.length, ok: false, errCode: -1, errMsg: msg })
        console.error(`[unipush-send] batch ${i} (direct notification) threw: ${msg}`)
      }
      continue
    }
    const message = {
      push_clientid: batch,
      title: title,
      content: content,
      // 用对象而非字符串：官方要求对象格式，否则离线厂商通道拿不到 payload
      payload: payload || {}
    }
    // 合并厂商通道相关参数（settings.strategy / force_notification / options）。
    // 放在 message 里而不是顶层，扩展库会据此构造 push_channel 与 push_message。
    Object.assign(message, messageExtras)
    try {
      const res = await uniPush.sendMessage(message)
      const errCode = res && typeof res.errCode === 'number' ? res.errCode : 0
      if (errCode !== 0) {
        const errMsg = (res && res.errMsg) || 'unknown'
        failed += batch.length
        results.push({ batch: i, size: batch.length, ok: false, errCode: errCode, errMsg: errMsg })
        console.error(`[unipush-send] batch ${i} failed: errCode=${errCode} errMsg=${errMsg}`)
      } else {
        sent += batch.length
        // taskId 用于向 DCloud 查询逐台发送明细，兼容云函数调用直接返回与 { data: {...} } 包裹两种形态
        const taskId = (res && (res.taskId || res.$taskid)) || (res && res.data && (res.data.taskId || res.data.$taskid)) || ''
        // 扩展库在 list/cid 模式下也会回逐 cid 结果，结构与直连一致（层级可能多一层 taskid）
        const delivery = deliveryList(collectDeliveryStatuses(res && res.data, {}))
        const result = { batch: i, size: batch.length, ok: true, errCode: 0, errMsg: 'success', taskId: taskId }
        if (delivery.length) {
          result.delivery = delivery
          result.delivery_summary = summarizeDelivery(delivery)
        }
        // 扩展库在 getRequestBody 模式下把真实请求体挂在返回值的 requestBody 上
        // （request() 内部是 s.data.requestBody，随后 d() 把 s.data 摊平返回）
        const rawBody = res && res.requestBody
        if (rawBody) {
          result.request_body = rawBody
        }
        results.push(result)
        console.log(
          `[unipush-send] batch ${i} ok, ${batch.length} 台, taskId=${typeof taskId === 'string' ? taskId : JSON.stringify(taskId)}` +
          (result.delivery_summary
            ? `, 回执 delivered=${result.delivery_summary.delivered} ignored=${result.delivery_summary.ignored} failed=${result.delivery_summary.failed}`
            : ', 回执暂不可用')
        )
      }
    } catch (err) {
      const msg = (err && err.message) || String(err)
      failed += batch.length
      results.push({ batch: i, size: batch.length, ok: false, errCode: -1, errMsg: msg })
      console.error(`[unipush-send] batch ${i} threw: ${msg}`)
    }
  }

  if (failed > 0) {
    const firstBad = results.find((r) => !r.ok)
    return fail(-6, '部分批次下发失败：' + (firstBad ? firstBad.errMsg : ''), {
      sent: sent,
      failed: failed,
      warnings: warnings,
      results: results,
      push_mode: pushMode
    })
  }

  return {
    code: 0,
    message: 'ok',
    sent: sent,
    failed: 0,
    warnings: warnings,
    results: results,
    push_mode: pushMode
  }
}
