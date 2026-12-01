# unipush-send

> ✅ **本目录是真源与唯一编辑入口。**
>
> 本目录关联支付宝云服务空间 `idoltrail`，HBuilderX「上传部署」的就是这份代码。
> 服务端仓库 `idoltrail-server-main/unicloud/cloudfunctions/unipush-send/` 里那份
> 是**随服务端仓库存档的副本**，只用于阅读/评审——改那边不会被部署
> （2026-11-26 踩坑实录：华为安卓 category 支持改了服务端副本，
> 连续上传 3 次本目录旧代码，线上一直是旧版）。
> 改完本目录后请整目录同步过去（`index.js` / `config.json` / `README.md`）。
>
> **为什么必须同步**：签名 key 集合与 Go 侧 `signParams` 必须逐字节一致，
> 两份不一致 ⇒ 一边验签通过、另一边失败 ⇒ 表现为「日志全绿但一条都推不出去」。
> 2026-11 起签名口径是**条件扩展**：请求带任意 op_* key ⇒ 8+6 个 key，
> 再带任意 vv_* key ⇒ 8+6+2 个 key，否则按旧的 8 个 key（兼容未升级的 Go 端）。

uni-push 2.0 消息下发中转。URL 化后供 `idoltrail-server-main` 的
`internal/pkg/push/unipush.go` 调用。

## 为什么需要这个云函数

uni-push 2.0 官方文档只提供 `uni-cloud-push` 扩展库的服务端能力，并明确
「开发者无需关心证书、签名、服务器端文档」。自建 Go 服务没有对应的对外
HTTP 推送端点，只能经本函数中转。

## 部署步骤

1. HBuilderX 右键本目录 → **上传部署**（首次会提示创建同名云函数）。
2. 云端配置环境变量（控制台 → 云函数 → `unipush-send` → 配置 → 环境变量）：

   | 变量 | 必填 | 说明 |
   | --- | --- | --- |
   | `UNIPUSH_APPID` | 是 | DCloud AppID，如 `__UNI__F1F9279` |
   | `UNIPUSH_SECRET` | 是 | 与 Go 侧 `UNIPUSH_SECRET` 一致，建议 ≥32 字节随机串 |
   | `UNIPUSH_HM_CATEGORY` | 否 | 鸿蒙通道**默认**消息分类 category（`push_channel.harmony.notification.category`），默认 `SUBSCRIPTION`（华为已审核通过的订阅类自分类权益）。个别类型由代码内 `HM_CATEGORY_BY_TYPE` 覆盖：`security_alert`→`ACCOUNT`（账号动态权益），`submission_result`/`announcement`→`MARKETING`（未申请对应权益，不得冒用订阅类）。 |
   | `UNIPUSH_HO_IMPORTANCE` | 否 | 荣耀消息分类 importance（`NORMAL`=服务与通讯 / `LOW`=资讯营销）。**默认不带**（荣耀按营销类静默处理）；需荣耀开发者平台「消息自分类权益」开通后才可配 `NORMAL`，未开通就带属违规套用。 |
   | `UNIPUSH_HW_CATEGORY` | 否 | 华为安卓（EMUI / 安卓双框架）通道**默认**消息分类 category（HW 槽位 `/message/android/notification/category`）。**默认不带**（华为按资讯营销类处理）；需华为开发者平台「消息自分类权益」开通后才可配 `SUBSCRIPTION`，未开通就带属违规套用。个别类型复用鸿蒙的 `HM_CATEGORY_BY_TYPE` 映射覆盖（`security_alert`→`ACCOUNT`，`submission_result`/`announcement`→`MARKETING`）——华为自分类权益按应用开通，安卓与鸿蒙共用同一批复结果。 |
   | `UNIPUSH_OP_CATEGORY` | 否 | OPPO 内容与营销（公信）通道的分类（`NEWS` / `CONTENT` / `MARKETING` / `SOCIAL`），默认 `CONTENT`（内容推荐）；`announcement` 固定映射 `MARKETING`。公信通道无需申请；`notify_level` 恒为 1。**仅对非 OPPO 私信批次生效**——OPPO 私信批次（请求带 `op_channel_id`）的通道/分类/提醒等级由请求字段决定（通讯与服务通道 `push_oplus_category_service` + 私信模板 + `notify_level=2`，模板 id 由 Go 端按通知类型选，见 `notification_oppo.go`）。⚠️ **OPPO 私信批次自动走单推接口**（`/push/single/batch/cid`）：OPPO 官方限制「通讯与服务消息仅支持单推」，任务模式（`list/cid`）会被 OPPO 静默丢弃（个推仍报 `successed_offline`，2026-11-24 实测确认）。 |
   | `UNIPUSH_OP_CHANNEL_ID` | 否 | OPPO 公信渠道 id（OPUSH 后台登记），默认 `push_oplus_category_content`。⚠️ 客户端必须创建同名渠道（`usePush.ts` 的 `ensurePushChannel`），否则该字段不生效。 |
   | `UNIPUSH_VV_CALLBACK_ID` | 否 | vivo 回执 id（VV 槽位 `/options/callBackId`，如 `11871`）。带上才能拿到 vivo 侧的到达/折损统计；接入了个推 vivo 回执时**必填**。需先在 vivo 控制台把回执地址配为个推 vivo 回执接收地址（见 vivo 文档《消息回执》）。vivo 系统消息批次（请求带 `vv_template_id`）走模板推送（`/header/message-type=4` + 模板字段），模板 id 由 Go 端按通知类型选（见 `notification_vivo.go`），此时**不传 `/category`**。 |

3. 本目录 `config.json` 已写死 `path: "/idoltrail/unipush-send"`，
   右键本目录 → **创建 URL 化服务** 后地址即由它拼出：

   ```
   https://<服务空间默认域名>/idoltrail/unipush-send
   ```

   把该地址填到服务器 `.env` 的 `UNIPUSH_CLOUD_URL`。
   > 改了 `path` 必须同步改 `UNIPUSH_CLOUD_URL`，否则推送静默失败。
   > URL 化地址属于敏感信息，不要提交到仓库或贴进聊天记录。

## 依赖的 opendb 表

`uni-cloud-push` 扩展库依赖 `opendb-tempdata`、`opendb-device`、
`uni-id-device`。服务空间为正式版时需自行确认这三张表存在（uni-id-device
仅在基于 uni-id 推送时才用，本项目按 `push_clientid` 推送，不依赖它）。

## 与 univerify-exchange 的关系

两者结构完全同构（HMAC-SHA256 验签 + `pickEvent` 网关兼容 + 裸 JSON 返回），
共用同一套签名约定，可对照阅读。

## 官方限制与本函数的处理

| 限制 | 本函数行为 |
| --- | --- |
| 单次 `sendMessage` 最多 500 台 | 按 500 一批自动拆分，逐批下发并汇总 |
| `title` < 20 字符 | 按码点截断（不截 emoji），记 warning |
| `content` < 50 字符 | 同上 |
| `payload` < 800 字符且须为对象 | 超限时从后往前丢字段直到合法，记 warning |
| `payload` 必须是对象 | 云函数内强制转对象，保证离线厂商通道能透传 |

超时设为 30s 而非默认 15s：单次调用最坏情况是 1000 台 cid 拆 2 批串行下发。
