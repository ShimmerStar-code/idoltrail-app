# App ↔ Server 推送契约（v1）

> 目的：把 App 与后台之间**每一跳的信息契约**写死，避免出现「两边都以为对方做了」的断档。
> 2026-11-13 的「用户订阅了偶像却收不到通知」排查，最终定位到的根因不是某一行代码，
> 而是**整条链路上没有任何一处回传送达状态** —— 本文件就是为此而立。

---

## 0. 不变量（红线，违反即回滚）

| # | 规则 | 为什么 |
|---|------|--------|
| **R1** | 服务端**不推断**设备状态。设备与推送通道的真源永远是客户端上报 | 服务端猜错 ⇒ 通知不可达，且用户无感知 |
| **R2** | 服务端**永不按时间清理 cid**（不设「N 天不活跃就清」这类老化任务） | 长期不用 App ≠ cid 失效；服务端一清，通知就永远到不了 |
| **R3** | 清空/转移绑定**只发生在客户端明确指示时**：同设备换账号上报新 cid、客户端主动解绑 | 唯一安全的触发源是客户端 |
| **R4** | 回执里的 `successed_ignore` **只记录、不剔除** | 官方语义 = 「最近 90 天内不活跃设备不下发」，恰恰是"用户暂时不用 App"；剔了就再也收不到 |
| **R5** | 服务端**不承诺送达**，只承诺"已入队"；送达一律以 Getui 回执为准 | `push_status='sent'` 只代表入队，不能当送达 |
| **R6** | 前台通知栏由 **App 端 `uni.createPushMessage`** 建；服务端 `force_notification` 保持 `false` | 二者互斥：服务端强制建栏 ⇒ 客户端收不到消息内容 ⇒ 列表/角标不刷新 |
| **R7** | 设备集合允许有历史残留，**残留必须"无害"**（不连坐、不串号、不投错人） | 残留无法被安全识别（重装后没有任何客户端标识能跨安装保持），只能让它无害 |
| **R8** | **App 只上报 `cid` + `device_id`**，不传 `prev_cid` 之类"旧 cid" | 旧 cid 由服务端按 `(user_id, device_id)` 覆盖自行消解；多传字段只会让两端契约更容易漂移 |
| **R9** | App 额外上报 **`push_vendor`（设备厂商）**：`xiaomi` / `huawei` / `honor` / `oppo` / `vivo` / `other` | 小米订阅类消息只允许下发给**已授权的小米设备**，服务端必须先知道厂商；而平台标识只有 ios/android/harmony，**分不出厂商** ⇒ 此前只能把 Android 一律当小米，未授权过滤把华为/荣耀/vivo/OPPO 的每一条系统推送都丢掉（P0：站内通知有、通知栏永远空）。厂商未知（旧版 App 不上报）按**非小米**处理并放行，是安全侧 |
| **R10** | **小米专属字段只发给小米批次**：`/extra.channel_id`、模板 id、模板参数 | 这些字段对其它厂商无意义；服务端按厂商分组下发（`Message.XMEnabled` 门控），非小米批次请求体里这三个字段为空串（**仍参与签名**，8 个 key 固定） |
| **R11** | **通知类型枚举是三方同步的**：后端 `model.AllNotificationTypes` ⇄ 后端 `DefaultPushTypes` + `xiaomiSubscribeTypes` ⇄ App `src/types/notification.ts` + `notificationTypeLabel` | 新增类型只改一处 ⇒ 用户收到的新类型**没有中文标签**（前端 fallback 成「通知」）、或**默认关闭**（`push_types` 漏了）、或**小米未授权设备被误投**（`xiaomiSubscribeTypes` 漏了）。后端有单测守住前两处，App 端靠 `Record<NotificationType, …>` 的全量类型约束守住第三处 |
| **R12** | **推送点击的 url 在 App 侧必须是绝对路径** | 服务端下发的是相对路径（微信 page 口径，`pages/event/detail?id=1`）。App 端 `resolvePushUrl` **必须**补前导斜杠，否则 `navigateTo` 报「page not found」⇒ 点通知跳不动（2026-11 实测：站内点击正常、推送点击无反应） |
| **R13** | **变更通知必须带「场次」上下文** | 活动模型是「基础信息 + 场次（一个城市一个场次）+ 场次下多个时间点」。同一场活动有北京站、上海站，只说「演出时间已调整」用户不知道说的是哪一场 ⇒ 时间/场地类变更的正文必须带「{城市}站」，小米模板的 `$city$`/`$date$` 也必须取**变更发生的那一场**（不是首个场次） |
| **R14** | **城市是场次的属性，不是活动的属性** | 一个活动可以同时有北京站、上海站 ⇒ **不存在「活动迁出城市」这种语义**。场次城市被改时，用户眼里是「旧的那场没了 + 新的那场来了」：旧城市发 `session_change`（该场次已取消）、新城市发 `session_change`（新增演出场地）、活动订阅者发一条 `session_change`（说清前后两个城市）。类型口径：`venue_change` = 同一场次内换场馆（城市不变），`session_change` = 场次的增/删/改 |
| **R15** | **场次增删是强信号，城市订阅者要收** | 「我关注的城市多/少了一场演出」与「活动上线/取消」同级 ⇒ 城市订阅者收到 `session_change`；逐次编辑（时间、阵容、信息、场地）仍只给活动订阅者。旧城市那条只能按**城市名反查**（改完之后该城市已不在活动任何场次里） |
| **R16** | **小米模板必须与 channel 的消息分类匹配** | 小米的「通知类别（channel id）」下挂一个「消息分类」，**模板必须属于该分类** ⇒ 拿「资讯订阅」的模板发到「审核进度」类别上，消息会被小米**静默丢弃**（云函数成功、设备收不到）。映射：`164658` 订阅提醒（资讯订阅 34）↔ `P25546/47/48/49` + `M12865/66/67`；`167030` 情报进度提醒（审核进度 96）↔ `M12853/54/55`；`167029` 账号变动提醒（其他内容 59）**不需要模板**。完整对照见 [`push-xiaomi-channels.md`](./push-xiaomi-channels.md) |
| **R17** | **小米模板变量个数必须与模板声明一致** | `M12854`（审核通过）只声明了 `{$keywords1$}` ⇒ 多传 `keywords2` 会被判为变量个数不对而**丢弃整条消息**。同理 `P25546` 是具名形状（`type`/`num`），不能塞 `keywords1/2` |

### 0.1 「过期 cid」的四种清理来源（全部有据可依）

| 来源 | 触发者 | 服务端动作 | 删行？ | 可达性 |
|------|--------|-----------|--------|--------|
| 同设备上报新 cid | 客户端 | 覆盖该 `(user_id, device_id)` 行的 cid | ❌ | ✅ |
| 同 device_id 换账号 | 客户端上报新账号的 cid | **转移**：把旧账号那行的 cid 清空（行保留） | ❌ 只清 cid | ✅ 旧账号重新上报即恢复 |
| 客户端主动解绑（登出/切号） | 客户端 | 清该 user 在该 device_id 下**所有行**的 cid | ❌ | ✅ 重新登录即恢复 |
| 回执判定**硬失效** | Getui | 清该 cid 的绑定 | ❌ 只清 cid | ✅ 下次上报即恢复 |

> ⚠️ **唯独不能**按时间清、也不能按 `successed_ignore` 清 ——
> 那是"设备有效但用户很久没打开 App"，清了就制造永久不可达（R2 / R4）。

---

## 1. 角色与职责

| 角色 | 职责 | 不负责 |
|------|------|--------|
| **App（客户端）** | 取 cid、上报/解绑绑定、前台弹通知栏、点击跳转 | 判断送达 |
| **Server（Go）** | 分发口径、订阅者计算、下发编排、**存 taskid、拉回执** | 判断单台设备是否送达 |
| **云函数 `unipush-send`** | 验签、拼 Getui 请求体、建任务绑 cid、**提供回执查询** | 决定推给谁 |
| **Getui / 厂商通道** | 在线长连接 / 离线厂商通道投递，回执 | — |

---

## 2. 上行契约（App → Server）

| # | 接口 | 触发时机 | 关键字段 | 服务端必须做的事 | 断档时的症状 |
|---|------|---------|---------|----------------|--------------|
| U1 | `POST /user/devices/push-token` | ① App 启动（登录前，取到 cid 后）② 登录成功 ③ 回前台 ④ 订阅成功后 | `push_token`(cid)、`device_id`、`push_platform` | ① 按 `(user_id, device_id)` **覆盖**该行的 cid ② **绑定唯一化**：同 `device_id` 若已属于别的 user 且其 cid 非空 ⇒ 把旧行的 cid **转移**清空（保留行，旧账号再上报即恢复）③ 更新 `last_active_at` 与 `is_current` | cid 上报丢失 ⇒ 该设备**永久**收不到（服务端无 cid） |
| U2 | `DELETE /user/devices/push-token` | 登出 / 切换账号 | `device_id` | 清空**该 user 在该 device_id 下的所有行**的 cid（保留行） | 旧账号的推送继续投到这台设备 ⇒ **串号** |
| U3 | `GET /notifications/unread` | 回前台 / 收到推送 | — | 返回未读数 | 前台收到推送却不刷新列表 ⇒ 说明回调没到 |

> **U1 的关键**：服务端**不删行、只清 cid**。任何"服务端觉得这个 cid 该死"的判断都禁止（R1/R2）。
>
> **登录路径（`/auth/*-login`）不动 cid**：登录时 App 还没上报 cid，
> 若用空串覆盖，等于每次登录都抹掉一次已上报的 cid ⇒ 登录后反而收不到推送。

---

## 3. 下行契约（Server → 云函数 → Getui）

| # | 环节 | 契约 |
|---|------|------|
| D1 | Server 组装 | `clientids` = 该用户**当前持有绑定**的 cid 集合（逗号连接）；`appid` 必传；HMAC 签名 |
| D2 | 批次 | 单次 audience **≤ 400**（官方上限 500，留余量）；超限由云函数分批，每批一个 taskid |
| D3 | 云函数验签 | 验签失败一律拒绝，**不得降级放行** |
| D4 | 消息体 | `push_message.notification`（标题/正文/点击形态）；`settings.strategy=1`；`settings.ttl` |
| D5 | `force_notification` | **保持 false**（R6）。直连路径本就不用这个开关，扩展库路径才用 |
| D6 | 通道 id | 小米 `UNIPUSH_XM_CHANNEL_ID`（待申请）**必须与 App 侧 `PUSH_CHANNEL_ID` 一致**（见 `src/composables/usePush.ts`） |
| D7 | 回传 | 响应必须含 `results[].taskId`（每批一个）与 `results[].delivery[]`（逐 cid 状态）；Server **必须落库**，不得丢弃 |
| D8 | **文案分层** | Server 同时产出两套文案：`Station*`（站内消息，可展开的详情）与 `Push*`（通知栏，一句话结论）。由 `internal/service/notification_notice.go` 的 `BuildNotice` 统一渲染，**不得**在 handler 里各写各的 |
| D9 | **标题类型前置** | 通知栏标题格式固定 `{类型}｜{主体}`（如 `时间变更｜李荣浩「无尽」巡回演唱会`）。类型在**前**：标题有长度上限，砍尾部会削掉活动名尾部（可接受），但若类型在尾部，长活动名会把类型整段截掉（不可接受） |
| D10 | **长度上限是自设值** | 云函数 `MAX_TITLE=60` / `MAX_CONTENT=120` / `MAX_PAYLOAD=800`。⚠️ 这**不是**平台硬限制，是自设的保守值；真实来源与核实过程见 [`push-message-catalog.md`](./push-message-catalog.md) §2。旧值 20/50 来自微信订阅消息 thing 与小米模板 keywords 的限制，被误当成通知栏限制 |
| D11 | **跳转路径不带前导斜杠** | `payload.url` 形如 `pages/event/detail?id=123`（微信 page 字段口径）。App 端 `resolvePushUrl` 负责补斜杠；Server **不要**加斜杠，否则微信通道会失效 |
| D12 | **活动变更类通知一律跳活动详情页** | `relatedType` 恒为 `event` + 活动 ID，`payload.url` 恒为 `pages/event/detail?id=xxx`（2026-11-27 产品决策，取代原「偶像→`artist`、场馆→`place`」的分派）。App 端仍按 `relatedType` 分派，只是取值集合实际只剩 `event`（+ 投稿结果 `submission`、订阅回执 `artist`/`place`/`city`） |
| D13 | **小米模板按订阅关系选** | 小米的订阅类消息必须落在**已申请且语义匹配**的模板上，字段是固定语义的：`P25547` 偶像订阅（`$type$ $name$ $date$ $city$ $etype$ $event$`）、`P25549` 场馆活动（`$ven$ $date$ $type$`）、`P25548` 活动取消（`$msg$ $reason$`）、`P25546` 聚合（`$type$ $num$`）、`M12865/66/67` 资讯类（`$keywords1$ $keywords2$`）。**四种订阅关系本来就是分开 dispatch 的**，所以各 dispatch 各自声明模板即可 |
| D14 | **模板参数形状跟 id 走** | `M` 开头（官方内置资讯类模板）⇒ keywords 形状；`P` 开头（自申请订阅提醒模板）⇒ 具名形状（按角色/类型取字段）。⚠️ 不能只按「订阅关系角色」决定形状 —— 取消模板 `P25548` 审核中期间会临时指向 `M12865`，若形状不变就会渲染成空 |
| D15 | **模板 id 走环境变量** | `UNIPUSH_XM_TEMPLATE_ARTIST/VENUE/CANCEL/UPDATE/SUMMARY/HOT`。审核不通过时换 id 即可，不改代码 |
| D16 | **模板参数是消息级的** | 同一批次的 cid **共享**一份模板参数 ⇒ 参数里不能出现「每人不同」的值。偶像订阅按**偶像**分批、场馆订阅按**场馆**分批（各自由独立 dispatch 保证） |
| D17 | **聚合模板的语义** | `P25546`「您订阅的{$type$}列表有{$num$}条更新」：<br>① `$type$` = **订阅对象类型**（偶像/场馆/活动/城市），**不是**活动类型（演唱会）；<br>② `$num$` = **对象名 + 总条数**（如「凤凰传奇、周深等7」），不是干巴巴的数字；<br>③ **只有变更条数 > 3 才走聚合模板**（`xmSummaryThreshold`），≤ 3 走 `M12865`（带变更正文，信息量更足） |

---

## 4. 回执契约（Getui → 云函数 → Server）—— 这次缺的正是这一段

| # | 环节 | 契约 |
|---|------|------|
| P1 | 云函数能力 | 两个来源：**①** 下发时 `list/cid` 阶段（`is_async=false` + `need_alias_detail=true`）响应里就带逐 cid 状态；**②** `receipt` 动作（HMAC 签名，参数集 `action`+`taskid`）⇒ `getReportDetailByTaskid` |
| P2 | `$status` 语义 | `successed_online`（在线长连接送达）/ `successed_offline`（离线，含厂商通道）/ `successed_ignore`（**90 天不活跃，不等于失效**）/ 其它错误 |
| P3 | 状态分类 | `delivered` / `ignored` / `failed` / `unknown`；**ignored 与 failed 必须分开**（R4） |
| P4 | Server 落库 | `push_delivery_tasks`（每 taskid 一行）+ `push_delivery_receipts`（逐 cid 一行）；回写 `notifications.push_delivery_status` |
| P5 | 补采 | 下发当时没拿到明细的批次，**延迟 60s** 再查一次（厂商通道正常送达基线约 51s，当场往往还没结论） |
| P6 | 硬失效清理 | 回执里 `invalid` / `target user is invalid` / `appid not match` 等 ⇒ 清该 cid 的绑定（**唯一**允许服务端主动清 cid 的地方） |
| P7 | 禁止 | 不得因 `successed_ignore` 把 cid 清掉或从后续 audience 剔除（R4）；不得按时间清（R2） |
| P8 | 可用性 | Server **成功路径也要打日志**（cid 数 + taskid + 回执摘要），否则服务端日志对下发完全无感 |

> ⚠️ `notifications.push_status` 的语义**不变**（仍是"已入队"）——
> 它被「每用户每日推送限流」的计数复用，改语义会让限流口径变成"只数真收到的"。
> 送达结论另开一列 `push_delivery_status`。

---

## 5. 断档登记

| # | 断档 | 症状 | 根因 | 契约要求 | 状态 |
|---|------|------|------|---------|------|
| **X1** | cid 上报 ↔ 设备身份 | 残留 cid → 同一用户收到重复通知 | 登录路径 `FirstOrCreate(d)` 把 dest 主键塞进 WHERE ⇒ **每次登录都 INSERT 一行**（同 `device_id` 攒出 13 行），只有一行被更新，其余带旧 cid | ① 登录路径改成「查→有则 UPDATE」② migration 0079 合并历史重复行 + 加 `UNIQUE(user_id, device_id)` ③ `ListPushTargets` 按 device 与 cid 双重去重 | ✅ 已修 |
| **X2** | 设备 ↔ 账号 | 同 device_id 两账号各绑 cid → 串号推送 | 设备身份与账号绑定是两件事，服务端无裁决 | U1 的**绑定唯一化**（转移而非删除）+ U2 的按设备解绑 | ✅ 已修 |
| **X3** | 下发 ↔ 送达 | `push_status='sent'` 但没人收到，无法自证 | 无回执采集；taskid 被后端丢弃 | 第四节 P1~P8 | ✅ 已修（回执落库 + 延迟补采） |
| **X4** | Getui ↔ App（前台） | App 在前台时**没有任何系统通知** | Getui 语义：在线不建通知栏（客户端行为，非服务端参数） | R6 + App 端 `createPushMessage` | ✅ 已实现（待发包） |
| **X5** | App ↔ 通知渠道 | Android 8+ 通知落到默认渠道、可能被按营销分类限量 | App 未创建通知渠道 | D6 + App 侧 `ensurePushChannel()` | ✅ 已实现（待发包） |
| **X6** | 发布 ↔ 通知 | Create/Update 直接置 PUBLISHED **零通知** | `admin_event.go` 那两条路径无 dispatch | 两条路径补 dispatch + 响应带 `notified` | ✅ 已修 |
| **X7** | 闸门 ↔ 运营 | 过期活动发布被静默吞，admin 只弹黄条 | `admin_event.go` 过期闸门 | 响应显式带 `notified=false` + 原因；admin 强提示 | ✅ 已修 |
| **X8** | 策略 ↔ 设备状态 | 服务端不知道设备在线与否，无法选路 | 只能靠 Getui `strategy` 兜底 | 回执观测 → 反过来优化 strategy | 观测中 |
| **X9** | App ↔ 后台（cid 时效） | 上报的是缓存里的**旧 cid**，新 cid 无人上报 | 预注册拿到新 cid 后只写缓存不触发上报 | App 侧：`getPushClientId` single-flight + 缓存与实时 cid 不一致时**再上报一次覆盖**（后台按 `(user_id, device_id)` 覆盖，无需 `prev_cid`） | ✅ 已修 |

---

## 6. 端到端时序

### 6.1 正常：订阅 → 发布活动 → 送达

```
App                Server              云函数            Getui/厂商
 │  取 cid（登录前）  │                   │                  │
 ├─U1 上报 cid──────>│ 建/覆盖绑定        │                  │
 │                   │                   │                  │
 │  登录             │                   │                  │
 ├─U1 绑定上报──────>│                   │                  │
 │                   │                   │                  │
 │<== 运营在 admin 发布活动（/publish）==>│                  │
 │                   │ 算订阅者→取 cid 集合                 │
 │                   ├─D1 下发（签名）──>│ 建任务→绑 cid     │
 │                   │                   ├────────────────>│
 │                   │<──taskId─────────┤                  │
 │                   │ 落库 taskid       │                  │
 │                   │                   │                  │
 │  ⓘ 离线：厂商通道建通知栏；点通知→App 启动→U3 刷列表    │
 │  ⓘ 在线：App onPushMessage(receive) → createPushMessage(本地通知) + U3 刷列表
 │                   │  (延迟 30~60s)     │                  │
 │                   ├─P1 查回执────────>│                  │
 │                   │<──逐 cid $status──┤                  │
 │                   │ 落 push_delivery_receipts + 回写 push_status
```

### 6.2 同设备换账号（绑定转移，不删除）

```
旧账号 A 的行: (user=A, device=D, cid=X)  ─┐
新账号 B 上报 cid=Y                          ├─► 服务端: 把 A 行的 cid 清空（行保留）
                            (user=B, device=D, cid=Y) ─┘
→ A 若再登录/上报 cid，绑定自动重建（R1/R3：客户端驱动，绝不按时间清理）
```

### 6.3 cid 上报失败（网络抖动）

```
App 取到 cid → 写本地缓存 fans:push:cid:v1（已实现）
U1 上报失败 → 下次启动 / 回前台 重试（App.vue onShow → syncPushToken，已实现）
服务端在收到 U1 之前没有 cid ⇒ 该设备这段时间收不到（已知且可接受，不是"永久丢"）
```

### 6.4 cid 变化（后台覆盖，不需要 prev_cid）

```
App 启动 → initPush 预注册拿到新 cid N（写缓存）
        → syncPushToken：先用缓存旧 cid O 快速上报（保证有通道）
        → 再取本次启动的真实 cid N；若 N ≠ O ⇒ 再上报一次
服务端：按 (user_id, device_id) 覆盖 ⇒ 该行的 cid 从 O 变成 N
        ⇒ 旧 cid O 自然作废，**不需要 App 传 prev_cid**
```

---

## 7. 可观测性字段对照

| 阶段 | App 侧 | Server 侧 | 云函数侧 | Getui 侧 |
|------|--------|-----------|----------|---------|
| 注册 | `fans:push:cid:v1`（本地缓存） | `user_devices.push_token` | — | `cid` |
| 下发 | — | `push_delivery_tasks`（taskid ↔ 批次） | `results[].taskId` | taskid |
| 送达 | 通知栏 / 消息中心 | `push_delivery_receipts`（逐 cid）+ `notifications.push_delivery_status` | `receipt` 响应 / `results[].delivery[]` | `$cid → $status` |
| 点击 | 埋点 `notification_click` | — | — | — |

---

## 8. 变更规则

任何一方改字段或语义，**必须同步本文件 + 双方代码 + `docs/unipush-offline.md`**。
本文件与代码不一致时，以代码为准，但**必须在本文件登记未同步项**。
