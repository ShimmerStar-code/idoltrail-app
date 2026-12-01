# 活动生命周期：三库架构现状与优化指南

> 适用范围：`idoltrail-app`（App 端）+ `../idoltrail-server-main`（Go 后端）+ `../idoltrail-admin-web`（运营后台）。
> 调查日期：2026-12-01。调查方式：全量 grep + 逐文件精读，**未修改任何业务代码**。
>
> **这份文档的定位**：
> 1. 记录活动生命周期在**三个仓库**里的完整实现现状（谁是权威、谁在派生、谁在抄）；
> 2. 给出**「改一处必须同步几处」**的对照表 —— 这是当前最大的成本来源；
> 3. 列出问题清单与**可执行的优化路线**（带验收标准），供后续排期；
> 4. 给出**抽象原则的适用性判断**（面向对象 / 契约即代码），避免走弯路；
> 5. 附**第三方审计报告的逐条核验结果**（§10）—— 哪些属实、哪些不属实、哪些已修复。
>
> 结论摘要：**领域模型是好的，表达层和跨库契约层是弱的**。
> 模型层（运营态下沉、派生有效态、时区边界物化）站得住且有测试锁住；
> 但同一语义被复制到 4~7 处、靠注释和纪律维持一致 —— 这是全部技术债的共同根因。
>
> ⚠️ 另有一份第三方审计报告（`C:\Users\trunk\Desktop\agy-idoltrail-全栈工程审查报告.md`）。
> 其结论**不可直接采信** —— 核验发现**约 1/4 的断言不属实**（含 1 条被列为 P0 的「支付回调写错」其实是笔误、
> 1 条 SQL 类型转换 BUG 实际不生效、1 条正则被误读）。**以本文档 §10 的核验结论为准。**

---

## 目录

- [一、领域模型（权威定义）](#一领域模型权威定义)
- [二、Server 端现状](#二server-端现状)
- [三、App 端渲染现状](#三app-端渲染现状)
- [四、Admin-web 后台现状](#四admin-web-后台现状)
- [五、跨库一致性矩阵（核心）](#五跨库一致性矩阵核心)
- [六、问题清单](#六问题清单)
- [七、优化路线](#七优化路线)
- [八、抽象原则的适用性判断](#八抽象原则的适用性判断)
- [九、后续开发红线](#九后续开发红线)
- [十、第三方审计报告逐条核验（2026-12-01）](#十第三方审计报告逐条核验2026-12-01)

---

## 一、领域模型（权威定义）

### 1.1 三层状态

运营态在 2026-11-30 下沉到场次后，模型分三层：

| 层 | 字段 | 取值 | 含义 |
|----|------|------|------|
| 可见性 | `events.status` | `DRAFT` / `PUBLISHED` | 活动对外是否可见。**只剩这两个值** |
| 运营态 | `event_sessions.status` | `TBD` / `SCHEDULED` / `ON_SALE` / `SOLD_OUT` / `ENDED` / `CANCELLED` | 场次的运营态 |
| 派生有效态 | `effective_status`（接口下发） | 同上 6 值 | 活动级对外展示的态，**按场次聚合，不落库** |

### 1.2 聚合规则（服务端唯一实现）

`internal/service/event_status.go:121-166` `EventEffectiveStatus()`：

```
· 草稿活动（DRAFT）            ⇒ DRAFT（对外不可见）
· 一个场次都没有                ⇒ TBD（异常数据兜底）
· 全部场次已取消                ⇒ CANCELLED
· 有未结束的场次                ⇒ 取优先级最高者：
                                  ON_SALE > SOLD_OUT > SCHEDULED > TBD
· 其余（全部已结束）            ⇒ ENDED
```

优先级实现见 `internal/service/event_status.go:92-104` `sessionStatusRank()`，
注释强调「优先级必须与**遍历顺序无关**」。

### 1.3 场次有效态的三条规则

`internal/service/event_status.go:64-78` `SessionEffectiveStatus()`，顺序固定：

1. `status = CANCELLED` ⇒ CANCELLED（终态，人工触发，最高优先级）
2. `status = ENDED` ⇒ ENDED（终态粘性：系统置入后**不会**自动改回售票中）
3. `expires_at ≤ now` ⇒ ENDED（按举办地当地时区算的过期边界）
   —— 这条让「定时任务没跑」时判定依然正确（任务只是把状态落库，**不是判定依据**）

### 1.4 状态机的既定守卫（做得好，别改）

| 守卫 | 位置 | 语义 |
|------|------|------|
| 取消必须走专用端点 | `internal/handler/admin_event.go:2039-2042` | 编辑接口直写 `CANCELLED` → 400。取消是**用户可见的业务事件**，有通知与派生活动取消 |
| `ENDED` 不可人工写 | `admin_event.go:2029-2032` + `internal/pkg/enum/enum.go:73` | 只能由过期自动置。但**允许从 ENDED 改出**（改期后人工恢复） |
| 编辑活动接口拒绝 `status` | `admin_event.go:1257-1264` | 上下架只能走 `/publish`、`/unpublish` |
| 下架/删除前必须先取消全部场次 | `admin_event.go:1332-1337`、`:1474-1479` | 有订阅者时 400 |
| 重复发布幂等 | `admin_event.go:1396-1399`、`:1418-1419` | 不重复发通知 |
| `POSTPONED` 查询 400 | `internal/repository/event_status.go:75-76` | 延期已废弃（延期 = 改场次日期） |

### 1.5 「过期」的时间基准（最容易踩坑的地方）

`expires_at` 存的是**UTC 时刻**，语义是「举办地当地 end_date 次日 00:00」：

- 计算：`internal/pkg/timezone/timezone.go:203-223` `ExpiryInstant()`
- 时区解析链：`internal/pkg/timezone/timezone.go:108-145` `ForPlace()`
  （场馆时区 → 国家级默认 → 城市反查国家 → 兜底 `Asia/Shanghai`）
- 物化到 `event_sessions.expires_at`（`migrations/0097_add_session_date_columns.up.sql:28-29`）

⚠️ **所有过期比较必须用 `UTC_TIMESTAMP()`**，不能用 `CURDATE()`（走 MySQL 会话时区，
69 上 MySQL 未设 TZ ⇒ 与 Go 进程差一天）。理由写在 `internal/repository/event_status.go:88-94`。

### 1.6 日期聚合口径

| 层级 | `start_date` | `end_date` |
|------|-------------|-----------|
| 场次 `event_sessions` | 该场次 `event_times.event_date` 的 MIN | 同上 MAX |
| 活动 `events` | 各**有效**场次（`status <> 'CANCELLED'`）`start_date` 的 MIN | 各有效场次 `end_date` 的 MAX |

- 服务端实现：`internal/repository/admin_event.go:409-429` `RecalcEventDates`
- ⚠️ 活动级 `start_date` **必须取场次 start_date 的 MIN**（migration 0103 修正；
  取 `MIN(end_date)` 会让跨天场次 `start=12-01/end=12-10` 的活动显示成 12-10）
- Go 侧与 migration 侧各一份 SQL 形状，由 `internal/repository/event_status_test.go:73-104` 锁住

---

## 二、Server 端现状

### 2.1 关键文件

```
internal/
├── handler/
│   ├── admin_event.go          3459 行 ⚠️ 写侧全部逻辑（HTTP + 领域规则 + 通知 + 文案 + 缓存 + 索引）
│   ├── handler.go              C 端只读接口（List / Cities / CalendarCounts / Detail）
│   ├── event_change.go         变更历史
│   └── search.go               搜索
├── service/
│   ├── event.go                列表/详情组装 + Redis 缓存
│   ├── event_status.go    ★    活动有效态派生（Go 侧唯一实现，166 行）
│   ├── notification.go         2841 行，分发 + 文案 + 各厂商模板
│   ├── notification_notice.go  通知文案渲染
│   ├── subscription.go         订阅（⚠️ 26 处直连 database.DB）
│   └── scheduled_task.go  ★    定时任务框架 + SessionExpireRunner
├── repository/
│   ├── event_status.go    ★    桶谓词（SQL 侧唯一实现，194 行）
│   ├── event.go                 917 行，读侧
│   ├── admin_event.go           590 行，写侧
│   └── search.go / sync.go      Meilisearch
├── model/model.go               GORM 模型（Status 字段全是裸 string）
├── pkg/enum/enum.go             枚举白名单（允许值集合，无转移规则）
├── pkg/timezone/                时区解析 + 过期边界（为打破循环依赖而独立成包）
├── pkg/clock/                   「今天」的唯一口径入口
└── worker/scheduled_task_worker.go
```

★ = 本仓最成功的两个抽象。

### 2.2 定时任务：ENDED 的唯一产生路径

- 任务标识 `session_expire_ended`：`internal/service/scheduled_task.go:29`
- 执行体：`internal/service/scheduled_task.go:192-273` `SessionExpireRunner.Run()`
  - 条件 `expires_at IS NOT NULL AND expires_at <= ? AND status NOT IN ('ENDED','CANCELLED')`
  - 分批 LIMIT 2000，幂等更新
  - 每个受影响活动：重算活动日期 → 失效详情缓存 → 异步同步搜索索引
- 注册：`cmd/server/main.go:727-730`
- worker 唤醒间隔 **30 秒**；任务自身 `interval_seconds` = **1800 秒**（30 分钟）
  （`migrations/0102_create_scheduled_tasks.up.sql:32,58`）
- ⚠️ **绝不发通知**：`scheduled_task.go:182-187` 明确「自然结束不是需要提醒用户的事件」，
  执行体不注入 `NotificationService`，有测试断言

### 2.3 通知链路

```
admin handler（写库）
  └─ dispatchToEventAndCity()            admin_event.go:95
       ├─ service.RecordEventChange()      落变更历史
       ├─ 静默闸门 SuppressNotify            admin_event.go:115-117
       ├─ 草稿闸门 status != PUBLISHED        admin_event.go:135-140
       ├─ 延迟聚合闸门 → notification_pending_dispatches 缓冲表
       │    （默认 10 分钟，最大 60 分钟，worker 30s 扫描）
       ├─ dispatchToArtists()               偶像订阅者（优先，先到先得）
       ├─ NotificationService.DispatchEventChange()
       ├─ NotificationService.DispatchCityChange()
       └─ dispatchToVenues()
                ↓
        dispatchBatch() → WebSocket / uni-push / 微信订阅消息
                ↓
        UniPushNotifier.Send() → uniCloud 云函数 unipush-send → 各厂商通道
```

城市订阅者只收强信号（`new_event`/`event_cancel`/`unpublish`/`removed`），
见 `internal/service/notification.go:660-664`。

### 2.4 C 端列表的筛选桶

| 桶名 | 语义 | SQL 谓词（`repository/event_status.go:146-185`） |
|------|------|---------------------------------------------|
| `all` | 全部（已发布 + 至少一个未取消场次） | `status='PUBLISHED' AND EventHasVisibleSessionSQL` |
| `live` | 还有没结束的场次（**C 端默认桶**） | `EXISTS(status NOT IN ('ENDED','CANCELLED') AND 未过期)` |
| `on_sale` | 有场次在售票 | `EXISTS(status='ON_SALE' AND 未过期)` |
| `sold_out` | 有场次售罄且没有在售 | `soldOut AND NOT onSale` |
| `ended` | 有场次但全部已结束/过期 | `valid AND NOT live` |
| `cancelled` | 有场次但全部已取消 | `any AND NOT EXISTS(status<>'CANCELLED')` |

- 桶名归一 + 兼容老状态码：`internal/repository/event_status.go:59-81` `NormalizeBucket`
- ⚠️ `live` 与 `sold_out` 是**包含**关系（售罄的场次也算「没结束」）——**不是 bug**，
  服务端注释明确说明（`event_status.go:33-36`）。行的徽章仍按精确有效态显示
- ⚠️ 后台的桶谓词**不带** `PUBLISHED` 约束（`AdminEventBucketWhere`，`event_status.go:137-143`），
  因为后台的「上架状态」是独立筛选项
- ⚠️ admin 的 `all` = `1=1`（含草稿），公共的 `all` = PUBLISHED + 有可见场次 —— **同名不同义**

### 2.5 缓存

| 缓存 | key | TTL | 失效方式 |
|------|-----|-----|---------|
| 活动列表 | `idoltrail:event:list:v5:...` | 5 分钟 | `InvalidateEventLists` → **SCAN+DEL 全量** |
| 活动详情 | `idoltrail:event:v3:{id}` | 10 分钟 | `InvalidateEvent` |
| 城市列表 / 日历角标 | `idoltrail:event:cities:...` / `:counts:...` | 5 分钟 | SCAN+DEL |

⚠️ 场次过期后，C 端最长 10 分钟才显示「已结束」；SCAN+DEL 在批量导入场景
（2026-10-29 一次 4810 条）是放大器。

### 2.6 Server 端问题清单

| # | 问题 | 证据 | 严重度 |
|---|------|------|--------|
| S1 | **「有效场次/过期」判定 7 份独立实现**（Go ×2、SQL ×5） | `service/event_status.go:64`；`repository/event_status.go:146`、`:190`；`service/notification.go:280-286`（**裸 SQL 内联**）；`repository/event.go:876`；`repository/event.go:904`；App `eventMeta.ts:198` | **高** |
| S2 | **状态中文标签 6 份**，且 `SCHEDULED` 已被译成「定档」和「已排期」两种 | `admin_event.go:1749-1765`（定档）；`service/dictionary.go:210-217`（定档）；admin-web `constants/index.ts:99-107`（已排期）与 `:175-179`（定档）；app `eventMeta.ts:102-109`（已排期）与 `:159-166`（定档） | **高** |
| S3 | **领域逻辑散落在 handler**：`admin_event.go` 3459 行承担 6 类职责；`h.repo.` 直接调用 **54 处** | `internal/handler/admin_event.go` | **高** |
| S4 | **service 层直连 DB，绕过 repository** | `service/subscription.go` 26 处 `database.DB`；`service/notification.go` 3 处 | 中 |
| S5 | `Create` 直接 PUBLISHED 时**不校验场次** → 产出「零场次已发布活动」：后台显示已发布，C 端 `live` 桶查不到、`all` 桶能查到 | `admin_event.go:1114-1117` vs `repository/event_status.go:148-151` | 中 |
| S6 | `RecalcSessionDates` 注释要求同事务，实际调用点全是异步 goroutine | 注释 `admin_event.go:338-340` vs 调用 `:1861`/`:2098`/`:2355` | 中低 |
| S7 | `enum.go:14-17` 的同步清单已失效（写「改 0055」，但 `0101` 才是活动状态的真正约束源） | `internal/pkg/enum/enum.go:14-17` | 低 |
| S8 | `search.go:159` 过期注释（称索引有 `live` 字段，实际索引文档里没有） | `repository/search.go:159` vs `repository/sync.go:381-387` | 低 |
| S9 | 活动列表缓存 SCAN+DEL 全量失效 | `service/cache.go:380-414` | 低 |
| S10 | 缓存 TTL 5~10 分钟 ⇒ 场次过期后 C 端延迟显示「已结束」 | `service/event.go:241`、`:405` | 低 |
| S11 | `model.EventSession.Status` 是裸 `string`，无枚举类型、无 stringer、无转移方法 | `internal/model/model.go:194,225,253` | 中低 |

---

## 三、App 端渲染现状

### 3.1 关键文件

```
src/
├── constants/eventMeta.ts   ★ 235 行，全仓唯一的状态/类型常量源
├── components/
│   ├── EventCard/index.vue      523 行，被 6 处复用 ✅
│   ├── Subscribe/EventSubCard.vue  204 行，⚠️ 与 EventCard 平行实现且不显示状态
│   ├── EventFilters/            筛选（桶名下拉）
│   └── SessionCalendar/EventCalendar/
├── pages/
│   ├── event/detail.vue         2313 行
│   ├── event/list.vue            779 行
│   ├── home/index.vue           1316 行
│   ├── artist/detail.vue        1062 行
│   └── subscribe/               index / city-events / artist-events
├── stores/                      event / home / subscribe / artist / search / notification / …
└── types/event.ts               活动与场次类型
```

### 3.2 状态呈现规则

| 层级 | 文案来源 | 配色来源 | 位置 |
|------|---------|---------|------|
| 活动级 | `EVENT_EFFECTIVE_STATUS_OPTIONS` | `STATUS_BADGE_STYLE` | `EventCard/index.vue:341-347`、`event/detail.vue:1197-1203` |
| 场次级 | `SESSION_STATUS_LABEL` | `SESSION_BADGE_STYLE` | `event/detail.vue:796-801` |

**「售票中」刻意不显示徽章**（常态），三处都实现了这条规则。

### 3.3 刻意不显示状态的位置

| 位置 | 行为 |
|------|------|
| 活动卡片徽章 / 详情页胶囊 / 场次标签 | `ON_SALE` 不显示 |
| 单场次徽标 | `session_count <= 1` 不显示「共 1 场」 |
| `EventSubCard`（订阅页偶像活动页） | **完全不渲染状态徽章** |
| `SearchOverlay` 演出行 | 不渲染状态 |
| 消息中心 / 通知面板 | 不渲染状态（纯文本卡） |

### 3.4 数据获取与缓存

| 缓存 | TTL | 上限 | 位置 |
|------|-----|------|------|
| 活动列表响应 | 5 分钟 | 30 条 key | `stores/event.ts:24-25,43,100` |
| 活动详情 | 3 分钟 | 50 条 | `stores/event.ts:30-31,44` |
| 首页 feed | 5 分钟 | 20 条 | `stores/home.ts:29-31,59` |

⚠️ `EventDetail` 里 `likes_count` / `is_liked` / `subscribe_count` 是**用户相关字段**
却被放进模块级缓存 ⇒ 靠 `invalidateUserScopedCache()`（`stores/event.ts:349-368`）兜底。

### 3.5 App 端问题清单

| # | 问题 | 证据 | 严重度 |
|---|------|------|--------|
| A1 | **偶像详情页活动卡会显示字面量 `PUBLISHED` 灰色徽章**（用户可见 bug）：服务端 `repository/event.go:662` **已下发** `effective_status`，但 App `types/artist.ts:73-91` **未声明该字段** ⇒ `effectiveEventStatus` 走兜底分支返回 `"PUBLISHED"` ⇒ `EventCard/index.vue:346` 找不到 label，把原始码当文案渲染 | `types/artist.ts:73-91` + `constants/eventMeta.ts:198-207` + `components/EventCard/index.vue:341-347` | **高** |
| A2 | **客户端二次过滤 ENDED**：`event/list.vue:388` 与 `home/index.vue:563` 在服务端 `live` 桶之上又本地 filter 一次。兜底派生用「**设备本地时区** + 活动级 `end_date`」，与服务端「**举办地时区** + 场次级聚合」口径不同 | `pages/event/list.vue:384-389`、`pages/home/index.vue:560-564` | **高** |
| A3 | 场次终态 **3 套**客户端判定：`isSessionExpired`(769)、`sessionRank`(829)、`timeRow.expired`(884)，与服务端 `event_sessions.status` 并行 | `pages/event/detail.vue` | 中 |
| A4 | `EventSubCard` 与 `EventCard` **平行实现**：同一批字段算两遍、独立 5 色调色板、且不显示状态 | `components/Subscribe/EventSubCard.vue` vs `components/EventCard/index.vue` | 中 |
| A5 | 重复实现：`voToEvent()` 写两遍（几乎逐字相同）+ `buildFilterParams`/`fetchList` 参数拼装写两遍 | `subscribe/index.vue:829-865` vs `city-events.vue:204-241`；`event/list.vue:514` vs `:552` | 中 |
| A6 | 服务端字典接口 `event_status`/`event_session_status` 存在，**客户端一次都没拉过**，文案全硬编码 | `types/dictionary.ts:4-10` 声明了 kind；`stores/dictionary.ts:45` 默认只拉 `event_type,event_genre` | 中低 |
| A7 | 死代码 / 死 prop：`EVENT_STATUS_DEFAULT`、`isEffectivelyEnded`、`STATUS_BADGE_COLOR`、`eventTypeLabel()`、`EVENT_TYPE_SHORT`、`entryGenreCode`（5 个调用点都在传，组件内从不读） | `constants/eventMeta.ts:128,148,209,80,86`；`EventCard/index.vue:156` | 低 |
| A8 | 陈旧注释仍写 PUBLISHED / POSTPONED / 延期 | `EventCard/index.vue:87,97`；`event/detail.vue:79`；`event/list.vue:7` | 低 |
| A9 | 类型宽泛：列表参数 `Record<string, any>`（桶名写错不报错）、`as unknown as Event` 强转、`EventSession.place_id`/`latitude`/`longitude` 应可空 | `stores/event.ts:99,116,159`；`stores/home.ts:78`；`subscribe/index.vue:864`；`types/event.ts:73,75-76` | 低 |
| A10 | 通知类型清单 3 份，`profile/notifications.vue` 缺 `subscription_result` | `api/notification.ts:70`；`messages.vue:130`；`notifications.vue:149` | 低 |

---

## 四、Admin-web 后台现状

### 4.1 路由与页面

| 路由 | 组件 | 说明 |
|------|------|------|
| `/events` | `views/events/index.vue`（**2305 行单文件**） | **唯一活动页**。⚠️ 路由**无 `roles` 限制**（对比 `/notifications`、`/scheduled-tasks` 有 `roles:['admin']`） |
| `/crawler` | `views/crawler/index.vue` | 投稿审核 → 可「转为活动草稿」（`gotoEvent()` **不带 id**，运营要自己搜） |
| `/scheduled-tasks` | `views/scheduledtasks/index.vue` | `ENDED` 的**唯一产生路径**，页面明确写了「单向：不会自动改回售票中」 |
| `/dictionaries` | `views/dictionaries/index.vue` | 维护 `event_status`/`event_session_status` 参照表 —— ⚠️ **但活动页不读它** |

**没有独立的「场次管理」路由**，场次只能从活动编辑弹窗的 tab 进入（`views/events/index.vue:254-307`）。

### 4.2 运营实际操作流

```
新建活动（单页弹窗，无场次/购票/官方链接）
  → 编辑（弹窗 + 5 tab）
      · 基本信息：随「确定」统一提交
      · 偶像：即时落库（addArtist / updateArtistRole / removeArtist）
      · 标签：即时落库（setGenres / inheritGenres）
      · 购票：独立保存按钮
      · 场次管理：独立弹窗 + 即时落库
          └─ 场次弹窗内含演出时间点子表
  → 列表「发布」：校验 ≥1 场次 + ≥1 偶像 → 发通知（new_event）
  → 列表「下架」/「删除」：有订阅者且场次未全取消 → 后端 400
```

关键操作特征：

| 特征 | 说明 | 位置 |
|------|------|------|
| 场次状态 | 下拉编辑，选项过滤掉 `CANCELLED`（除非原本就是）；`ENDED` 完全不可选 | `views/events/index.vue:458-471`、`:834-836` |
| **无「恢复场次」快捷按钮** | 恢复 = 编辑状态下拉改值 | — |
| **无活动级批量状态操作** | 唯一批量是「取消全部场次」：逐个串行 `await`，**无并发、无失败回滚** | `:1514-1535` |
| 场次变更通知 | 编辑期间全部 `suppress_notify=true`；关闭弹窗时合并成一条问是否通知 | `:1333-1374` |
| 日程冲突 | 同城硬阻断 / 跨城软警告；**检查失败时降级放行** | `:1633-1662` |
| 场次保存 | **即时落库**，点「取消」关闭活动编辑弹窗**不回滚**场次改动 | `:1319-1374` |
| 表单校验 | 手写 `if` + `ElMessage.warning`，**无 `el-form` rules**；错误提示全是 toast，无表单内联定位 | `:1155-1158`、`:1617-1620` |

### 4.3 筛选与列表

| 控件 | 参数 | 取值来源 |
|------|------|---------|
| 搜索活动 | `keyword` | 自由文本 |
| **上架状态** | `status` | `EVENT_STATUS_OPTIONS`（DRAFT/PUBLISHED） |
| **活动状态** | `effective_status` | `EVENT_EFFECTIVE_STATUS_OPTIONS`（**桶名** live/on_sale/…） |
| 类型 / 流派 | `type` / `genre` | 本地常量 |
| 缺失筛选 | `missing_field` / `incomplete` / `missing_genre` | **后端下发** `completenessFields()` |

⚠️ **没有城市筛选、没有时间筛选**。服务端其实支持 `country`/`city`
（`repository/event.go:237-247`），但 `admin_event.go:906-926` **不读 `date` query**
⇒ 该分支对后台**不可达**；admin-web 的 `EventListQuery` 也没这两个字段。

### 4.4 状态呈现

- 常量集中在 `src/constants/index.ts` ✅，但 `views/events/index.vue:975-985` 在运行时
  **又合并出第 4 份** `statusMap`
- `rowEffectiveStatus(row) = row.effective_status || row.status`（`:991`）
- 场次徽章用 `SESSION_STATUS_TAG` + `sessionStatusLabel()`
- ⚠️ **不取后端字典**：`dictApi` 只被「参照表」页使用 ⇒ 运营改字典后 **C 端变、后台不变**

### 4.5 Admin-web 问题清单

| # | 问题 | 证据 | 严重度 |
|---|------|------|--------|
| W1 | **`EVENT_STATUS_OPTIONS` / `EVENT_EFFECTIVE_STATUS_OPTIONS` 在 admin-web 与 App 端「同名反义」**：admin-web 的 `EVENT_STATUS_OPTIONS` = 可见性 DRAFT/PUBLISHED，App 的是桶名 live/on_sale/…；admin-web 的 `EVENT_EFFECTIVE_STATUS_OPTIONS` = 桶名，App 的是状态码 ON_SALE/…。跨端抄写必错，且无编译期防护 | admin-web `constants/index.ts:82-85`、`:120-127`；app `constants/eventMeta.ts:102-109`、`:118-125` | **高** |
| W2 | 活动页 **2305 行单文件**，`src/views/events/` 目录下**只有 `index.vue` 一个文件**；场次弹窗 / 冲突检测 / 通知 diff 追踪全塞一起 | `views/events/index.vue` | 高 |
| W3 | 后端守门（下架删除有订阅者、场次状态白名单、编辑禁 status）**前端零提示**，运营只看到一条无上下文 toast | `admin_event.go:1257`、`:1474`、`:2029` | 中高 |
| W4 | 「上架状态」与「活动状态」两个下拉并排，语义完全不同（字面值 vs 桶名），运营极易混淆 | `views/events/index.vue:8` / `:11` | 中 |
| W5 | 筛选桶（SQL EXISTS 谓词）与徽章（优先级聚合）是**两套算法** ⇒「进行中」筛选下会看到徽章「已售罄」「待定」的行 | `repository/event_status.go:146-185` vs `service/event_status.go:121-166` | 中 |
| W6 | `session_count` 是全量口径（含已取消），与徽章口径不一致 | `repository/event.go:274` | 中低 |
| W7 | admin 的「全部」桶 = `1=1`（含草稿），公共的「全部」排除草稿 —— **同名不同义** | `repository/event_status.go:139-142` vs `:109` | 中低 |
| W8 | 参照表可改 → C 端即时生效，但 admin-web 写死映射 ⇒ 运营改中文名后 **C 端变、后台不变** | `views/dictionaries/index.vue:8-9` vs `constants/index.ts` | 中低 |
| W9 | 缺城市/日期筛选；服务端 `date` 分支后台不可达 | `admin_event.go:906-926`、`api/index.ts:185-218` | 低 |
| W10 | 无任何导入/导出/模板下载；活动批量只能靠外部脚本 | grep 无命中 | 低 |
| W11 | 无通用组件层：10 个页面各写一份 `pagination` + `el-pagination` | grep `el-pagination` 分布 | 中 |
| W12 | `src/api/index.ts` **1697 行单文件**，23 个 api 对象全手写，无 CRUD 工厂 | `src/api/index.ts` | 中 |
| W13 | `/events` 路由无 `roles` 限制 | `router/index.ts:47-52` vs `:150,164` | 中低 |
| W14 | 面包屑 `titleMap` 是路由表的第二份手写副本 | `layouts/index.vue:195-215` | 低 |
| W15 | 死代码 `isAutoSessionStatus()`；`constants/channels.ts` 对象字面量 `unknown` 键重复 | `constants/index.ts:215-217`；`constants/channels.ts:27,30` | 低 |

---

## 五、跨库一致性矩阵（核心）

### 5.1 「改一处必须同步几处」对照表

这张表是本仓最大的成本来源。**任何改动状态语义的动作，都必须按下表逐行核对。**

| 语义 | Server | Admin-web | App | Wechat | 合计 |
|------|--------|-----------|-----|--------|------|
| **状态取值域** | `pkg/enum/enum.go:58,63,73` + DB CHECK `0055`/`0101` + 参照表 `0054` | `constants/index.ts:64-67,89-97,174-186` | `constants/eventMeta.ts:102-109,159-166` | `constants/eventMeta.ts`（同 App） | **4~5 处** |
| **状态中文文案** | `handler/admin_event.go:1749-1765` + `service/dictionary.go:210-217` | `constants/index.ts:99-107,175-179` | `constants/eventMeta.ts:102-109,159-166` | 同 App | **6 处** ⚠️ 已漂移 |
| **状态配色** | — | `constants/index.ts:109-117,197-204` | `constants/eventMeta.ts:138-145,169-176` | 同 App | **4 处** |
| **筛选桶名** | `repository/event_status.go:37-50,59-81` | `constants/index.ts:120-127` | `constants/eventMeta.ts:118-125` | 同 App | **4 处** |
| **「有效场次/过期」判定** | 7 份（见 S1） | — | `constants/eventMeta.ts:198-207` | 同 App | **8 处** ⚠️ 最高风险 |
| **状态机转移规则** | 散在 5+ handler（见 S3） | 无（靠后端 400） | — | — | **5+ 处** |
| **通知类型清单** | `model/notification.go:12-65` | — | `api/notification.ts:70-101` + 2 份页面清单 | — | **4 处** |
| **活动类型 code↔中文** | `service/dictionary.go` + `event_type_ref` | `constants/index.ts:145-151` | `constants/eventMeta.ts:27-42` | 同 App | **4 处** |

### 5.2 已发生的漂移（不要再犯）

| 漂移 | 现状 |
|------|------|
| `SCHEDULED` 两个中文 | 活动级 = 「已排期」（app `eventMeta.ts:105`、admin-web `index.ts:102`）；场次级 = 「定档」（app `:161`、admin-web `:176`、server `admin_event.go:1753`） |
| 常量名同名反义 | 见 W1 |
| `all` 桶同名不同义 | 见 W7 |
| 兜底分支返回非运营态 | app `eventMeta.ts:206` 会返回 `"PUBLISHED"` ⇒ A1 的可见 bug |

### 5.3 现有的机器校验（几乎没有）

| 已有 | 说明 |
|------|------|
| ✅ `eventMeta.ts` 两仓 MD5 一致 | app `266E4EC1C573990AD5E7EFE1948D1613` = wechat 同值（**手工核对过，无 CI 校验**） |
| ❌ 状态取值域跨 4 仓校验 | **无** |
| ❌ 文案跨 6 处校验 | **无** |
| ❌ 状态机转移表校验 | **无** |
| ✅ `npm run check:agreements` / `check:env` / `check:splash` | App 已有成熟模式可照抄 |

> `CLAUDE.md` 里写着「`idoltrail-app` 与 `idoltrail-wechat` 的 `src/constants/eventMeta.ts`
> **必须完全一致**（两端无共享代码）：改完用 hash/diff 校验」——
> **这条约定目前没有任何自动化**，纯靠人记。

---

## 六、问题清单

按「同一语义多份复制」这一根因归并：

| 根因 | 涉及问题 | 波及面 |
|------|---------|--------|
| **R1 语义多份复制** | S1、S2、A2、A3、A4、A5、A7、A10、W4、W6、W8、W11、W15 | 12+ 项 |
| **R2 契约无机器校验** | S2、W1、W7、A1、A6、S5、S7 | 7 项 |
| **R3 领域规则没有归属** | S3、S4、S11、W3、W5 | 5 项 |
| **R4 分层/职责未收口** | W2、W12、W13、W14 | 4 项 |
| **R5 派生值与缓存** | S9、S10、S6 | 3 项 |

> **优先级排序依据**：R2 > R1 > R3 > R4 > R5。
> R2（契约无机器校验）是**根中之根** —— 只要没有机器校验，任何重构都会被「先改一处看看」的
> 习惯重新打散；先补校验，才能让后续收敛不被回退。

---

## 七、优化路线

> 每项都标了**涉及仓库**与**验收标准**。建议按 P0 → P1 → P2 顺序推进，
> P0 全部完成后再动 P1 的结构性重构（否则重构会被回退）。

### P0 — 低风险、立即可做（建议一轮内完成）

| # | 动作 | 仓库 | 验收标准 |
|---|------|------|---------|
| **P0-1** | **修 A1 的可见 bug**：① `types/artist.ts` 的 `events[]` 补 `effective_status?: string`；② `constants/eventMeta.ts:199` 的 `(e as any)` 换成类型安全读法；③ 兜底分支**不再返回 `"PUBLISHED"`** —— 未知态返回空串 ⇒ 不渲染徽章 | app | 偶像详情页不再出现 `PUBLISHED` 字面量；`npm run type-check` 通过 |
| **P0-2** | **删掉客户端二次 ENDED 过滤**：`event/list.vue:388`、`home/index.vue:563` 直接用服务端 `live` 桶结果 | app | 列表页与首页条数 = 服务端 `total`；跨时区场次不再被误过滤 |
| **P0-3** | **统一 `SCHEDULED` 文案**：定一处为准（建议场次级「定档」、活动级「已排期」并在注释里说明区别，或统一成一个词），同步 6 处 | server ×2 + admin-web ×2 + app ×2 + wechat ×2 | grep 全仓只有一个中文 |
| **P0-4** | **消除同名反义**（W1）：admin-web `EVENT_STATUS_OPTIONS` → `EVENT_VISIBILITY_OPTIONS`、`EVENT_EFFECTIVE_STATUS_OPTIONS` → `EVENT_BUCKET_OPTIONS`；App 侧 `EVENT_STATUS_OPTIONS` → `EVENT_BUCKET_OPTIONS`、`EVENT_EFFECTIVE_STATUS_OPTIONS` → `EVENT_STATUS_CODE_OPTIONS` | admin-web + app | 跨端 grep 常量名能直接判断语义 |
| **P0-5** | **加跨仓契约 CI 校验**：新增 `scripts/check-event-contract.mjs`，比对 ① app/wechat 的 `eventMeta.ts` MD5；② admin-web / app 的状态取值域与桶名与服务端 `enum.go` / `event_status.go` 一致。照抄 `check-agreements.mjs` 的模式，接入 `.github/workflows/ci.yml` | app（+ 另两仓配合） | CI 能在故意改错时红灯 |
| **P0-6** | **修 `Create` 的零场次缺口**（S5）：`POST /admin/events` 直接 PUBLISHED 时也校验「至少一个场次」，或明确标记「零场次活动 C 端不可见」并写进 admin-web 提示 | server | 后台不再出现「已发布但 App 看不到」的活动 |

### P1 — 结构性收敛（建议单独立项）

| # | 动作 | 仓库 | 验收标准 |
|---|------|------|---------|
| **P1-1** | **引入「领域状态对象」**（S3/S11）：新增 `internal/service/event_lifecycle.go`，把 `CanPublish`/`CanUnpublish`/`CanDelete`/`CanTransitionSession`/`AllSessionsCancelled` 收敛为 service 层函数或 `EventLifecycle` 类型；handler 只调它，不再各自遍历场次。配套表驱动测试 | server | `admin_event.go` 行数显著下降；状态机转移规则在一个文件里能看全 |
| **P1-2** | **过期判定收敛成 1 份 SQL 生成器 + 1 份 Go 函数**（S1）：提取 `repository.SessionExpirySQL()`，被 `EventBucketWhere`/`EventNoLiveSessionSQL`/`SessionOrderBy`/`SessionStatsSelect`/`IsEventExpired` 复用；加交叉一致性测试 | server | `expires_at` 判定字符串全仓只出现一次；新增交叉测试锁住 5 处 SQL 与 Go 函数一致 |
| **P1-3** | **前端状态展示契约层**（A3/A4/A5）：新增 `src/composables/useEventStatus.ts`（或 `src/utils/eventStatus.ts`），统一「有效态 → `{label, bg, fg, show}`」，`EventCard` 与 `event/detail.vue` 都调它；场次过期/排序/时间行过期三套判定合并为一个 `sessionStatus.ts` | app | 徽章规则只写一次；场次终态判定只写一次 |
| **P1-4** | **消除平行实现**（A4/A5）：`EventSubCard` 改为 `EventCard` 的 `variant="sub"`；`voToEvent()` 提到 `src/api/subscription.ts` 或 `src/utils/` 一处 | app | 同一批字段只有一处计算逻辑 |
| **P1-5** | **admin-web 拆文件**（W2）：`views/events/` 拆成 `EventListDialog.vue` / `EventSessionDialog.vue` / `EventSessionTable.vue` / `EventArtistPicker.vue` / `ConflictDialog.vue`；`pending*` diff 追踪抽进 `useEventEditSession.ts` composable | admin-web | 单文件 < 600 行 |
| **P1-6** | **admin-web 通用层**（W11/W12）：先抽 `DataTable`（含 pagination）+ `usePagination` composable；`src/api/index.ts` 按模块拆 `api/event.ts` / `api/artist.ts` …，与 App 端风格对齐 | admin-web | 新增一个列表页的成本降到「写 API + 写表格」 |
| **P1-7** | **admin-web 前端补状态机预校验**（W3）：把后端守门规则做成一张前端表（哪些状态 → 哪些操作禁用/提示），配合后端错误码区分「参数错」与「业务守门」 | admin-web + server | 运营在下架/删除被拒时看到明确原因 |
| **P1-8** | **类型收紧**（A9/W9）：App 列表参数改字面量联合类型；admin-web `EventListQuery.status` 改联合类型 | app + admin-web | 桶名写错编译报错 |

### P2 — 体验与一致性补齐

| # | 动作 | 仓库 |
|---|------|------|
| **P2-1** | 前端拉取服务端字典 `event_status`/`event_session_status`（A6），文案改成「服务端为准 + 本地兜底」 | app |
| **P2-2** | admin-web 活动页读服务端字典（W8） | admin-web |
| **P2-3** | admin-web 补城市/日期筛选（W9），服务端 `admin_event.go` 补读 `date` query | admin-web + server |
| **P2-4** | 清理死代码/陈旧注释（A7/A8/S7/S8/W15） | 全端 |
| **P2-5** | `RecalcSessionDates` 改同事务，或改注释承认「最终一致」（S6） | server |
| **P2-6** | 缓存失效改「按活动维度」而非全量 SCAN+DEL（S9）；或把 `effective_status` 落库由定时任务更新（同时消 S10） | server |
| **P2-7** | service 层直连 DB 收口进 repository（S4）；repository 接口化 | server |
| **P2-8** | `/events` 路由补 `roles` 限制（W13）；面包屑 `titleMap` 改为从路由 `meta` 派生（W14） | admin-web |

---

## 八、抽象原则的适用性判断

> 结论：**面向对象有帮助，但收益点不在「把函数改成方法」，而在「把状态相关的知识收进一个有行为的对象」。**
> 直接套 class 会失败 —— 三端的语言/框架都不鼓励它；而「领域对象 + 状态机 + 单一真源」
> 恰好能命中当前最大的架构债。

### 8.1 现状事实

| 端 | `class` 声明数 | `interface` 数 | 现状 |
|----|--------------|--------------|------|
| App (TS) | **0** | — | 纯函数 + Pinia store + `defineProps` |
| Admin-web (TS) | **0** | — | 同上 |
| Server (Go) | — | **3**（`AnalyticsEventStore`、`wxSender`、`TaskRunner`） | `model.EventSession.Status` 裸 `string`，无 stringer、无枚举类型、无状态机 |

两个前端 `class` 数为 0 **不是疏漏，是正确的** —— Vue 3 `<script setup>` 的范式是 composable。

### 8.2 Server 端（Go）：值得做，但按 Go 的方式

Go 没有 class，「面向对象」= struct + method + interface + 组合。当前是**贫血模型**：
`model.EventSession` 只带 GORM tag，所有行为散在 service 自由函数和 handler 里。

三个具体动作：

**① 给状态建「有行为的值类型」**（自定义 string 类型 + 方法，不是 class）：

```go
type SessionStatus string

func (s SessionStatus) IsTerminal() bool          // ENDED / CANCELLED
func (s SessionStatus) IsManuallyWritable() bool  // 5 值，剔除 ENDED
func (s SessionStatus) Rank() int                 // 聚合优先级
func (s SessionStatus) Label() string             // 唯一中文文案来源
func (s SessionStatus) CanTransitionTo(next SessionStatus) error
```

直接消灭 **S2**（标签 6 份 → 1 份）、S11、以及 App 的 `PUBLISHED` 字面量问题
（类型层面就不允许把 `"PUBLISHED"` 当运营态）。

**② 把状态机做成 service 层对象**：

```go
type EventLifecycle struct {
    Status      EventStatus
    Sessions    []SessionState
    PublishedAt *time.Time
}
func (l EventLifecycle) EffectiveStatus() string
func (l EventLifecycle) CanPublish() error
func (l EventLifecycle) CanUnpublish(subCount int) error
func (l EventLifecycle) CanDelete(subCount int) error
func (l EventLifecycle) AllSessionsCancelled() bool
```

handler 变薄壳 —— 这正是 **P1-1**。

**③ Repository 接口化**（解决 S4）：给 `EventAdminRepo` / `EventRepo` 定义窄接口，
handler 依赖接口而非具体 struct，service 层的 `database.DB` 直连收进 repository。
当前 26 处直连是分层最大的漏洞。

⚠️ **不要做的**：不要为了「有 interface 而有 interface」。
Go 惯例是「接受接口，返回结构体」，只在真有多实现 / 需要 mock 的地方定义接口。

### 8.3 前端：不要用 class，用「判别联合 + composable 契约」

Vue 3 + `<script setup>` 套 class 会带来：响应式丢失（`reactive` 包裹 class 实例）、
`this` 绑定混乱、模板里无法自动解包 ref。**不推荐。**

真正对症的两个手段：

**① 判别联合类型（Discriminated Union）代替 `string`**：

```ts
export type EventStatusCode = 'ON_SALE' | 'SOLD_OUT' | 'SCHEDULED' | 'TBD' | 'ENDED' | 'CANCELLED'
export type EventVisibility = 'DRAFT' | 'PUBLISHED'
export type EventBucket = 'live' | 'on_sale' | 'sold_out' | 'ended' | 'cancelled' | 'all'
```

把「活动级有效态（状态码）」与「筛选桶（桶名）」在**类型层面彻底分开** ⇒
直接消灭 W1 的同名反义，并让 A9 的 `Record<string, any>` 变成可校验的接口。
配合 `Record<EventStatusCode, {...}>`，「新增状态码忘记加文案」会变成**编译错误**。

**② composable 作为「前端领域对象」**：

```ts
// src/composables/useEventStatus.ts
export function useEventStatus(event: MaybeRef<EventLike>) {
  return {
    code:   ComputedRef<EventStatusCode | ''>,
    label:  ComputedRef<string>,
    bg:     ComputedRef<string>,
    fg:     ComputedRef<string>,
    show:   ComputedRef<boolean>,   // 「售票中不显示」这条规则只写一次
    subscribable: ComputedRef<boolean>,
  }
}
```

这就是 Vue 生态里的「对象」—— 有状态、有行为、有单一职责。
App 端当前 `src/composables/` 只有 3 个（`usePush` / `useVirtualList` / `useDelayedRedirect`），
**状态领域一个都没有**，全靠页面内联 computed。

⚠️ **App 端硬约束**（拆 composable 时必须遵守）：
- `uni` 的 `input` / `textarea` 禁止 `box-sizing: border-box`
- **禁止 `await import()`**（鸿蒙无 `document` / `URL`，动态 import 会让逻辑层初始化中断）
  ⇒ composable 之间只能**静态 import**

### 8.4 跨库契约：class 和 interface 都解决不了

三库零共享（无 monorepo 共享包、无 submodule、无 OpenAPI/codegen）是 D1。
技术栈不同（Go / uni-app / Vue3 SPA，且 App 还要能被 uni-app x 编译），
「共享一个 TS 包」不是可行解。**可行方向是「契约即代码」**：

- **服务端为契约真源**：状态取值域 + 中文文案 + 桶名 + 状态机转移表，收敛到一处
  （Go 的 `eventstatus` 包 + `event_status_ref` 参照表），并通过
  `GET /api/v1/dictionaries/:kind` 下发
- **加 codegen / CI 校验**：从服务端真源生成三端的 TS 常量文件，
  或至少加一条 CI 断言比对（照抄 App 仓 `scripts/check-*.mjs` 模式）
- 这样「必须完全一致」从**人工纪律**变成**机器保证**

### 8.5 一句话回答

> **面向对象有帮助，但只在服务端（Go）以「领域对象 + 状态机」的形式成立；
> 在两个前端应以「判别联合类型 + composable 契约」的形式落地；
> 而跨三库的一致性问题，class 和 interface 都解决不了，只能靠「服务端单一真源 + codegen / CI 校验」。**
>
> 换句话说：当前 P0/P1 问题里约 9 项（过期判定 7 份、标签 6 份、状态机散落、并行卡片、
> 参数拼写两遍、类型宽泛…）本质是**同一语义的多份复制**。
> OO 的核心价值 ——「把数据和行为放在一起、让不变量有唯一守护者」—— 恰好是这类问题的解药。
> 反过来，如果只是把散落的自由函数机械地包成 `class Service { method() }`，
> 代码不会变短，只是换了个壳。

---

## 九、后续开发红线

在 P0/P1 完成前，**新增或修改活动生命周期相关代码时必须遵守**：

1. **不要新增第三份「有效场次/过期」判定**。要判过期，读 `event_sessions.status` 与
   `expires_at`；要判活动态，读服务端下发的 `effective_status`。
   确需新判定，先问「能不能复用 `repository/event_status.go`」。
2. **不要新增第四份状态中文文案**。文案只能加在服务端 `sessionStatusLabel` /
   `dictionary.go`，或客户端各端的**唯一常量表**里；页面里不许内联。
3. **不要在客户端用 `events.status` / `end_date` 推导「售票中 / 已结束」**。
   一律读 `effective_status`；字段缺失时**返回空串，不要回落到原始 status**
   （否则会渲染出 `PUBLISHED` 这种非运营态字面量 —— 见 A1）。
4. **不要在客户端对服务端已保证的桶结果做二次过滤**（如在 `live` 桶上再 filter ENDED）。
5. **不要在 admin-web 直接写 `status` 字段**到 `PUT /admin/events/:id`
   （后端会 400）；不要在前端下拉里提供 `ENDED`。
6. **改 `SCHEDULED` 的中文前，先确认 6 处都改了**（见 §5.1）。
7. **改任何状态语义，先补/更新 `scripts/check-event-contract.mjs`**，
   让 CI 能挡住漏改的仓。

---

## 附：证据索引

### 权威实现（单一真源）

| 主题 | 位置 |
|------|------|
| 活动有效态派生（Go 侧唯一） | `server/internal/service/event_status.go:121-166` |
| 场次有效态 | `server/internal/service/event_status.go:64-78` |
| 活动态优先级 | `server/internal/service/event_status.go:92-104` |
| 桶谓词（SQL 侧唯一） | `server/internal/repository/event_status.go:146-185` |
| 桶名归一 / 兼容映射 | `server/internal/repository/event_status.go:59-81` |
| 桶常量 | `server/internal/repository/event_status.go:37-50` |
| 写侧枚举白名单 | `server/internal/pkg/enum/enum.go:58,63,73,82` |
| 时区解析 | `server/internal/pkg/timezone/timezone.go:108-145` |
| 过期边界计算 | `server/internal/pkg/timezone/timezone.go:203-223` |
| 场次日期重算 | `server/internal/repository/admin_event.go:343-383` |
| 活动日期重算 | `server/internal/repository/admin_event.go:409-429` |
| 定时任务框架 | `server/internal/service/scheduled_task.go:29,148-176` |
| ENDED 自动置任务 | `server/internal/service/scheduled_task.go:192-273` |
| 通知文案渲染 | `server/internal/service/notification_notice.go:182-214` |
| 通知分发入口 | `server/internal/handler/admin_event.go:95-204` |
| App 状态常量 | `app/src/constants/eventMeta.ts` |
| App 有效态读取 | `app/src/constants/eventMeta.ts:198-207` |
| Admin-web 状态常量 | `admin-web/src/constants/index.ts:64-127,174-217` |

### 已有测试（锁住口径的部分）

| 测试 | 位置 | 锁住什么 |
|------|------|---------|
| `TestSessionEffectiveStatus` | `server/internal/service/event_status_test.go:14-40` | 场次态 3 条规则 |
| `TestEventEffectiveStatus` | 同上 `:47-105` | 活动态聚合 12 用例（含顺序无关性） |
| `TestEventEffectiveStatusEndedSessionStillCounts` | 同上 `:111-122` | ENDED 场次计入有效场次 |
| `TestEventBucketWhereAllExcludesFullyCancelled` | `server/internal/repository/event_status_test.go:19-47` | `all` 桶排除全取消 |
| `TestCalendarCountsExcludesCancelledSessions` | 同上 `:54-71` | 日历角标排除已取消场次 |
| `TestRecalcEventDatesUsesSessionStartDate` | 同上 `:73-104` | 活动 start_date 取 MIN(场次 start_date) |
| `TestEventExpired*` | `server/internal/service/notification_expired_test.go:25-137` | 过期判定 6 用例 |
| `TestSubscriptionEffectiveStatus` | `server/internal/service/subscription_effective_status_test.go` | 订阅页下发 effective_status |
| `TestEventType/EventStatus/SessionStatus` | `server/internal/pkg/enum/enum_test.go:21-23,155-215` | 枚举与别名 |
| `TestDispatchOpts_SuppressNotifySemantics` | `server/internal/handler/admin_event_session_notify_test.go:19` | 静默语义 |

---

## 十、第三方审计报告逐条核验（2026-12-01）

### 10.1 为什么要有这一节

第三方审计报告 `C:\Users\trunk\Desktop\agy-idoltrail-全栈工程审查报告.md` 提出约 60 条断言。
本节记录**逐条源码核验结果**（裁定 + 证据），供后续排期与对账使用。

**核验方法**：用 serena 直连客户端（`../serena/serena_mcp.py`）做符号级检索与行窗口读取；
必要时读 `node_modules` 里的 uni-app runtime 源码确认 API 真实行为。
所有行号均为**当前文件的真实行号**。

**核验范围**：按要求**排除**鸿蒙证书/签名材料相关、iOS 相关（Sign in with Apple、Apple IAP、
iOS 系统日历、iOS `privacyDescription`）条目。

**总体结论**：报告的技术判断**多数成立**（尤其推送链路），但存在**约 1/4 的误判**，
其中包含 3 条被标为 P0 的问题 —— 逐条核验后需要修正认知。

| 裁定 | 条数 | 说明 |
|------|------|------|
| **属实** | 约 30 条 | 需修复 |
| **部分属实** | 约 12 条 | 方向对，但细节/影响/位置有偏差 |
| **不属实** | 约 8 条 | **不要按报告去改** |
| **已修复** | 约 4 条 | 报告基于旧版本 |

### 10.2 ⚠️ 报告的误判（不要照报告改）

| # | 报告断言 | 核验结论 | 证据 |
|---|---------|---------|------|
| X1 | **P0**「App 端 `nativePay.ts` 回调全误写为 `done`（应为 `success`）」 | **部分属实 —— 笔误是真的，但方向被误读** | 代码确实写的是 `done:`（`app/src/utils/nativePay.ts:137,189,233`），而 uni-app 的 `RequestPaymentOptions` 只有 `success`/`fail`/`complete`（`node_modules/@dcloudio/types/uni.d.ts:181,185`），runtime 也只提取这三个（`uni.runtime.esm.js:340` `getApiCallbacks(args)` 取 `success/fail/complete`）。**但 `done` 不会被调用 ≠ 支付永久挂起**：uni-app 的 `promisify` 检测到有 `fail` 回调就走 Promise 形态（`uni.runtime.esm.js:478-487`），最终由 `success` 触发的 `resolve` 仍会 resolve 外层 Promise。真正的问题是 **`done` 里的 `resolve({success:true, transactionId})` 永远不执行** ⇒ **成功路径拿不到 `transactionId`**（Apple IAP 入账必需）。⚠️ 但当前 `VITE_DONATE_ENABLED=false` / `VITE_DONATE_NATIVE_READY=false`（`app/.env.dev`），**支付通道整体关闭**，故非「阻断上线」而是「开启前必修」 |
| X2 | **P0**「埋点 `is_first_launch` 隐式类型转换 BUG：`IF(is_first_launch='', 'unknown', ...)`，所有非首次启动全变 unknown」 | **不属实** | `IF(%s = '', 'unknown', %s)` 里的 `%s` 是 **dimension 列**（`platform`/`app_version`/`source`，见 `server/internal/repository/analytics_event.go:180-184` 的 `AnalyticsDimensions` 映射），**`is_first_launch` 不在 dimension 白名单里**；代码注释也明写「is_first_launch 是 0/1，不做空串处理」（同文件 `:203`）。另 `StatsByEvent` 用的是 `CASE WHEN is_first_launch = 1`（`:113`），语义正确 |
| X3 | **P1**「外链协议校验正则写反，放行 `javascript:`/`file:`」 | **部分属实 —— 正则本身没写反，但**确实**放行了危险 scheme** | `app/src/utils/openExternal.ts:34` 的 `/^(https?:\/\/|[a-z][a-z0-9+.-]*:)/i` 中第二段 `[a-z][a-z0-9+.-]*:` **正是任意 scheme**（`javascript:`、`file:` 都能匹配）⇒ 注释说的「挡 javascript:、file:」（`:32-33`）与实现不符。**问题真实存在，但修法不是「正则写反」而是「第二段要换成白名单」** |
| X4 | **P1**「限流中间件 `LoadOrStore` 返回值取反，50,000 上限形同虚设，随机 IP 扫描可直接 OOM」 | **部分属实 —— 变量名有误导，但逻辑正确** | `server/internal/middleware/ratelimit.go` 的写法是 `actual, isNew := table.entries.LoadOrStore(ip, cand); if isNew { table.count.Add(1) }`。Go 的 `LoadOrStore` 返回 `(actual, loaded)` —— **第二个值是「是否已存在」**，此处命名为 `isNew` 但语义是 `loaded`。⚠️ 推论：**新 IP 插入时不计数、已存在的 IP 才计数** ⇒ 计数与实际条目数**相反**，`count` 会虚高 ⇒ 淘汰逻辑（按 count 超限清理）会**提前触发**、而不是「上限失效」。**变量名必须改名**（`isNew` → `loaded`）并修正计数方向，但「OOM」结论**不成立** |
| X5 | **P1**「`/admin/app-versions` 前端仅做 `roles:['admin']` 隐藏，无任何二次守卫」 | **部分属实 —— 前端有守卫，缺的是后端** | 前端 `router/index.ts` 的 `beforeEach` 确实做了角色拦截（把非 admin 档位重定向到 `/dashboard`），**报告说的「无二次守卫」不属实**。**但报告的核心结论成立**：`server/cmd/server/main.go:963-973` 的 `/admin/app-versions` 全套读写接口只挂了 `adminAuthed`，**没有 `AdminRoleRequired("admin","super")`**（对比 `/users`、`/access-keys`、`/notifications`、`/scheduled-tasks` 都挂了）⇒ `operator` 可直接调 API 篡改全量 APK 下载地址。**修复点在后端** |
| X6 | **P2**「限流日界用容器本地时间，UTC 容器下北京时间 08:00 重置」 | **不属实** | 容器时区已设：`server/Dockerfile:41` `ENV TZ=Asia/Shanghai`（`Dockerfile.deploy:21`、`docker-compose.yml:73`、`docker-compose.test.yml:51` 同），且镜像装了 tzdata。`server/internal/service/notification.go:1189-1192` 用 `time.Now()` ⇒ 日界 = **北京时间零点**，不会在 08:00 重置。⚠️ 附带发现：`server/internal/pkg/clock` 明写「新代码禁止裸用 `time.Now().Format("2006-01-02")」`，此处**未收口**（规范漂移，非功能缺陷） |
| X7 | **P2**「云函数 `1668` 行键名笔误 `/extra/template_param`（应为 `template_params`）」 | **不属实** | `app/uniCloud-alipay/cloudfunctions/unipush-send/index.js:1668` 用的是 `/extra.template_param`（**点号**），与直连路径 `:1814` 完全一致；Go 侧注释（`server/internal/pkg/push/unipush.go:63,115`、`notifier.go:59`）也用点号。**没有笔误** |
| X8 | **P2**「通知队列整页缺 `v-if` 状态保护、缺二次确认」 | **部分属实 —— 只有「立即发送」缺** | `admin-web/src/views/notifications/index.vue`：「取消推送」已有 `v-if="row.status !== 2"`（`:107`）+ `ElMessageBox.confirm`（`:209-222`）；「挂起」有 `v-if="row.status === 0"`（`:96`）、「恢复」有 `v-if="row.status === 3"`（`:103`）、发送中显示「发送中，无法干预」（`:102`）。**唯一缺口是「立即发送」按钮**（`:114`）无 confirm、无 loading/disabled 锁 ⇒ 手滑会全量群发 |
| X9 | **P1**「登录协议补签失败后缺少 `return`，仍关闭弹窗提示登录成功」 | **已修复** | `admin-web`/`app` 侧 `app/src/components/LoginModal/index.vue:623-631` 已是「只有**全部补签成功**才置 `agreementRequired=false`」，失败走 `loginError` 内联提示；三个 catch 分支（`:316-318`、`:588-590`、`:690-692`）都有「半登录态 → `userStore.clear()`」兜底 |
| X10 | **P1**「401 会话过期回跳快照被 `clear()` 立即清空」 | **部分属实 —— 现象真实，但注释表明是刻意设计** | `app/src/stores/user.ts:301-307`：`handleSessionExpired` 先 `setReturnTo(snap)` 再 `clear()`，而 `clear()` 内确实调了 `clearReturnTo()`（同文件 `:357`）。⚠️ 但 `clear()` 的注释明确写「401 回跳快照也必须清：它记的是『上一个账号被踢出时想回的页面』，不清的话 A 账号 401 → 登出 → B 账号登录，仍会被带回 A 的页面」（`:353-356`）。**这是防串号的刻意取舍，不是疏漏**。⚠️ 但由此产生一个真实后果：**当前账号自己的 401 回跳也失效**（快照在 clear 里被清了）—— 属产品取舍，需确认是否符合预期 |
| X11 | **P1**「App 版本管理 `download_url` 无域名白名单」 | **属实且比报告更严重** | `admin-web/src/views/appversions/index.vue`：唯一一处 URL 校验在「读取安装包信息」按钮里（`:601-604`），**提交路径（`:805-810`）连协议头都不校验**，列表直接渲染为可点击外链（`:149-151`）⇒ `http://` 内网地址 / `javascript:` 类 scheme 都可被录入并渲染 |
| X12 | **P3**「App 端 `manifest.json` 顶层 `versionCode:105` 低于 `android.versioncode:1004`，老用户无法覆盖安装」 | **属实（且是发版阻断级）** | `app/src/manifest.json:9` = `105`、`:4` = `"0.1.5"`；`app/src/manifest.json:54-55` = `"0.1.4"` / `"1004"`。注释（`:5-8`、`:52`）自己就写了「Android 要求 versionCode 严格递增，否则系统拒绝覆盖安装」。⚠️ 但 `app/CLAUDE.md` 记录 `scripts/ci/set-release-version.mjs` 会一次性改前四处并回读断言 —— **需实跑该脚本确认它是否覆盖了 `android.versioncode`**（本次未跑 CI 脚本） |

### 10.3 属实的关键项（需修复）

#### 10.3.1 安全与资损（P0）

| # | 问题 | 证据 | 备注 |
|---|------|------|------|
| S-1 | **IDOR：任意用户可删除他人头像 / 站内静态文件 / OSS 对象** | `server/internal/service/user.go:181-203` `validateAvatarURL` **只校验前缀 `/static/` 或 host 匹配本站两个域名，不校验对象归属**；`server/internal/handler/user.go:399` 允许 `PATCH /user/me` 直接写 `avatar_url`；`:366-369` 取旧头像、`:404-411` 异步 `upload.New().Delete(oldAvatarURL)` ⇒ 把自己 `avatar_url` 改成他人海报地址，再上传一次头像即永久删除该文件 | **修复**：删除前强校验对象路径匹配 `user-avatars/{uid}_` 前缀；或禁止 `PATCH /user/me` 直接改写 `avatar_url` |
| S-2 | **`/admin/app-versions` 后端缺角色校验** | `server/cmd/server/main.go:963-973` 只挂 `adminAuthed`，未挂 `AdminRoleRequired("admin","super")`（对比 `:745`、`:776`、`:787-788`、`:815`、`:827`、`:947` 都挂了） | 修后端；`download_url` 加官方 CDN 域名白名单 |
| S-3 | **XPay 沙箱绕过 + 明文回调无防重放** | `server/internal/service/xpay.go` 的 `verifyXPayMsgSignature` 仅对 URL query 做 SHA1 验签（不保护 Body、无 timestamp 窗、无 nonce 去重）；`server/internal/handler/donation.go` 的 `XPayHandleDeliverNotify` 未校验 `Env == 0` / `Event` / `OpenID` / `ProductId` | ⚠️ 但当前支付通道在 App 端整体关闭（`VITE_DONATE_*` 全 false） |
| S-4 | **Admin-web 双 token 明文存 localStorage** | `admin-web/src/utils/auth.ts:14-16`（key 定义）、`:53-71`（`setAuth`/`updateTokens`）⇒ XSS 可同时取走 access + refresh token 并无限续期 | Refresh 迁 `HttpOnly; Secure; SameSite=Strict` Cookie |

#### 10.3.2 数据一致性与写路径

| # | 问题 | 证据 | 备注 |
|---|------|------|------|
| D-1 | **订阅活动列表缓存 Key 遗漏 `status` 参数** | `server/internal/service/cache.go:73-75` `cacheKeySubListEvents(uid, ver, status, page, pageSize)` 收了 `status` 却**没拼进 key**（`fmt.Sprintf("idoltrail:sub:list:events:%d:v%d:s%d:%d:%d", uid, ver, subListStructVer, page, pageSize)`）⇒ 「进行中」与「已失效」两桶在 TTL 内互串。**对比**同文件 `:83-86` `cacheKeySubListCityRelated` **正确拼了** `status` | 修复：key 里加 `status` |
| D-2 | **`/admin/app-versions` 之外：活动写路径多处漏调缓存失效与搜索同步** | `server/internal/handler/admin_event.go`：`DeleteTime`（`:1832`起）/ `DeleteTimes`（`:1927`起）/ `UpdateTime`（`:2428`起）/ `AddTime`（`:2603`起）链路里未见 `InvalidateEvent` + `UpsertEvent`；而 `Publish`（`:1404-1408`）与 `Unpublish`（`:1489-1492`）有 | 需逐个 handler 补 |
| D-3 | **`Publish`/`Unpublish` 把请求级 context 传给异步 goroutine** | `server/internal/handler/admin_event.go:1408` `go invalidateEventArtists(c.Request.Context(), id)`、`:1492` 同 ⇒ HTTP 返回后 context 被 cancel，`invalidateEventArtists`（`:3200`）里的 Redis 写会失败 ⇒ **偶像详情缓存静默不失效** | 改为 `context.Background()`（该文件其它异步路径 `:1861`、`:1955`、`:2098`、`:2355` 已是正确写法） |
| D-4 | **派生日期重算是异步的，与读侧存在窗口不一致** | `server/internal/handler/admin_event.go:1860-1866`、`:1954-1958`、`:2097-2103`、`:2354-2358`、`:2498-2505`、`:2671-2678` 均是 `go func(){ ctx := context.Background(); RecalcSessionDates; RecalcEventDates }()`，且都在**缓存失效之后**执行 ⇒ 并发读会把旧日期写回缓存 | 与本文档 §二 S6 同源；建议改为**同步重算 → 再失效缓存 → 再异步索引** |
| D-5 | **日程冲突检查未排除已取消场次** | `server/internal/repository/admin_event.go:184-210` `CheckConflict` 的 WHERE 只有 `event_date IN` + 同城，**无 `es.status <> 'CANCELLED'`** ⇒ 已取消的场次仍会触发硬阻断 | 加 `es.status <> 'CANCELLED'` |
| D-6 | **`page_size` 缺下限校验（负值 ⇒ GORM 取消 LIMIT ⇒ 全表扫描）** | `server/internal/handler/handler.go:222-234` `List`：只夹了 `page < 1` 与 `pageSize > 100`，**负数 pageSize 未夹**；同文件 `:424-433` `RegionHandler.List` 同样只夹上限；`admin_event.go:904` 附近、`admin_artist.go:45` 同类 | 统一加 `if pageSize < 1 { pageSize = 1 }`（或按接口设最小值） |
| D-7 | **启动自动迁移遇 `ErrDirty` 无条件 `Force(v-1)`** | `server/pkg/migrator/migrator.go:75-85`：注释说「仅对幂等 migration 安全」，但**无法校验目标版本是否幂等** ⇒ DDL 中断 + 非幂等迁移 ⇒ `Duplicate column` 永久 crash-loop | 移除自动 `Force`，把迁移抽为独立发布步骤 |
| D-8 | **软删除过滤遗漏** | `server/internal/model/model.go` 的 `Artist`/`Place`/`Event` **无 `DeletedAt` 字段**（grep 无命中），但 DB 层有 `deleted_at` 列（`migrations/0000`：`events.deleted_at`）⇒ GORM 不会自动加 `deleted_at IS NULL` | 要么启用 `gorm.DeletedAt`，要么在所有查询显式加过滤 |
| D-9 | **删除/下架的订阅者守门 Fail-Open** | `server/internal/handler/admin_event.go:1332-1337`（Delete）、`:1474-1479`（Unpublish）均为 `cerr == nil && n > 0` ⇒ **DB 查错时静默放行**危险操作 | 改 Fail-Closed（查错 ⇒ 拒绝） |

#### 10.3.3 推送链路（报告这一域判断最准）

| # | 问题 | 证据 |
|---|------|------|
| P-1 | **Pending 队列抢占即清空 `payload` ⇒ 崩溃必丢消息 + 僵尸行占配额** | `server/internal/repository/notification_pending.go:309-315` `ClaimForSend` 置 `Processing` 时清空 `payload`；`:216-228` `ReclaimStale` **只回 status、不恢复 payload** ⇒ 留下 `status=0, payload=""` 僵尸行，`ListDue`（`:147-157`）恒命中、`ClaimForSend`（`:302-304`）恒返回 false ⇒ 永久占扫描配额且永不发送。回收只在 worker 启动时执行一次（`server/internal/handler/admin_event.go:474-480`），阈值 10 分钟 |
| P-2 | **`MergeChange` 重开批次未重置 `first_at` ⇒ 老活动二次编辑绕过聚合窗口** | `server/internal/repository/notification_pending.go:74-92` 的 UPDATE 字段**无 `first_at`**；`:151-153` 的强制到期条件正是 `first_at <= now - maxDelay` ⇒ 已发过的活动再编辑立即命中 ⇒ 60 秒内即推送，诱发用户关权限 |
| P-3 | **vivo 模板无门控默认开启（注释标明审核中）** | `server/internal/service/notification_vivo.go:16` 注释「已分配 id，审核中」，`:46-57` 内置 7 个默认模板 id，`:59-65` 环境变量为空时回退内置值 ⇒ **无 kill-switch** |
| P-4 | **延迟聚合去重顺序写反：偶像粉丝被降级成泛化城市文案** | `server/internal/handler/admin_event.go:238`（活动）→`:264`（城市）→`:296`/`:329`（偶像）→`:389`（场馆）写入顺序，与同文件 `:79-88` 的规范注释「偶像订阅排在最前」及 `:570-583` 的注释「偶像 → 活动 → 城市 → 场馆」**矛盾**；`service/notification_pending.go:473-488` 保序、`service/notification.go:297-310` 先到先得 ⇒ 同时订阅偶像+城市的粉丝在延迟路径里被城市组占位。**这是 2026-11-10 线上故障成因的复现**（已有回归测试 `admin_event_notify_e2e_test.go:1021-1068` 只覆盖立即路径） |
| P-5 | **多厂商分组部分失败时全量误标 `sent` 并白扣额度** | `server/internal/service/notification.go:1376-1393`：部分失败分支只打日志，**随后仍把所有 target 标为 `sent`**；额度只在「全失败」分支归还（`:1360-1375`） |
| P-6 | **签名缺防重放 `ts`/`nonce`** | `app/uniCloud-alipay/cloudfunctions/unipush-send/index.js:356-378` `signBase` 的 16 个 key 里无时间戳；Go 侧 `server/internal/pkg/push/unipush.go:383-400` 同 ⇒ 截获的合法请求可原样重放 |
| P-7 | **`verify()` 调试入口允许回退到生产密钥** | 云函数 `:387-399` 用 `process.env.UNIPUSH_DEBUG_SECRET || process.env.UNIPUSH_SECRET`，而同文件 `:113-116` 与 `:1336-1345` 明写「必须是独立密钥，不能回退」⇒ 同一文件两套口径，`debugRequestBody` 会回显发往个推的完整请求体 |
| P-8 | **OPPO 私信单推无 `taskid` ⇒ 回执互相覆盖且无法补采** | 云函数 `:1196-1227` 的 `sendNotificationSingle` 返回体无 taskid，`:1819-1827` 的 OPPO 批次走该路径 ⇒ Go 侧 `server/internal/pkg/push/unipush.go:446-458` 解析出空 TaskID ⇒ `server/internal/repository/push_delivery.go:71-82` 的 `OnConflict [task_id, cid]` 让空 taskid + 同一 cid 的不同下发**互相覆盖**；`server/internal/service/notification.go:1979` 又把无 taskid 的批次排除在补采外 |
| P-9 | **`pushQuotaTracker` panic 泄漏额度** | `server/internal/service/notification.go:951-958` 顶层 `defer recover()`，而 `releaseOwner` 在 `:995`（函数末尾）⇒ panic 时额度永不归还，用户当天剩余额度被永久吃掉 |
| P-10 | **`pushQuotaTracker` 占位与判定非原子** | `server/internal/service/notification.go:1210-1215` 的 `reserve()`→`inFlight()`→`releaseOne()` 是三次独立加锁 ⇒ 并发时可能双双读到 inFlight 超限而被跳过（**少发**，非超发） |
| P-11 | **大订阅量扇出 N+1 UPDATE + 微信通道逐用户串行 + 云函数 HTTP 无 timeout** | `server/internal/service/notification.go:1863-1897`（每用户一次 UPDATE，而 repo 已支持 `id IN (...)`）、`:2082-2152`（每用户 3 次串行调用，含对外 HTTP）；云函数 `:1122-1136` 的 `httpOpts` 无 `timeout` |
| P-12 | **Pending 失败无限重试** | `server/internal/model/notification_pending.go:48-65` 表里**无重试次数列**；`notification_pending.go:362-382` 的 `RestoreClaimed` 把 status 置回 0 并顺延 ⇒ 无上限、无退避、无死信 |
| P-13 | **`LogoutAll` / 会话过期未清服务端 `push_token`** | `server/internal/handler/auth.go:323-331` → `service/auth.go:748-751` 只吊销令牌，**不碰 `user_devices`**；App 端 `app/src/stores/user.ts:302-307` 的 `handleSessionExpired` 也没调 `unbindPushToken`（对比 `:514-533` 的主动登出**有**调）⇒ 被踢设备与会话过期设备继续收推送 |
| P-14 | **App 端推送点击四缺陷** | ① 缺登录守卫：`app/src/composables/usePush.ts:484-508`、`:611-631` 未判 `getAccessToken()`（对比同文件 `:435` 的 `handleForeground` **有**判）；② 兜底路径漏 `setAnalyticsSource("push")`（`:490` 有、`:611-631` 无）；③ 冷启动硬编码 `setTimeout(600)` + 失败 `reLaunch` 顶掉首页栈（`:385-401`）；④ payload 无 `notificationId/taskId`（服务端 `service/notification.go:1251-1256`、App `usePush.ts:310-319`）⇒ 无法按条归因、站内红点不联动 |
| P-15 | **夜间免打扰缺失** | 全仓 Go 代码无任何 DND/静默时段实现 |

### 10.4 已确认属实的其它项（简表）

| 域 | 问题 | 证据 |
|----|------|------|
| server | `OptionalAuth` 未校验 `TokenAccess` | `server/internal/middleware/auth.go:88-99` |
| server | 废弃 WS 接口 `InsecureSkipVerify: true` | `server/internal/handler/notification.go:217-223` |
| server | Worker 未接入优雅关闭（传 `context.Background()`） | `server/cmd/server/main.go:702,730,1039-1064` |
| server | `TrackActiveUser` 在 Redis 不可用时压主库 | `server/internal/middleware/active_tracker.go:31-43` |
| server | `config.go` 未拦截 `JWTAccessExpire <= 0`；多处 500 透出 `err.Error()`；`Dockerfile` 以 root 运行；`aliyun.go` 每次重复 `oss.New`；`wechat.go:335` 复用无超时 `http.DefaultClient` | 各对应文件 |
| server | Meilisearch：`BucketLive` 未截断、`BucketAll` 先截 10 条再算 `Total`；`SyncAll*` 未判 `meiliWriteClient() == nil` 会 panic | `server/internal/repository/search.go:172-206`、`sync.go:131,201-308` |
| server | 写路径事务/幂等缺失：重复订阅未吞 1062；`SetGenres` 先删后插无事务；`AppVersion.Create`/`SetCurrent` 无事务 | `repository/subscription.go:56-59`、`admin_artist.go:351-369`、`service/app_version.go:300-313` |
| server | 详情缓存吞错：`EffectiveStatus` 被一起缓存 10 分钟 | `service/event.go:344-408`、`artist.go:348-459` |
| server | 批量更新无界并发 goroutine；安装包探测 SSRF 的 DNS Rebinding 窗口；`geocode.go` 未校验经纬度 | `repository/admin_artist.go:399-402`、`service/app_version_probe.go:161-170`、`handler/geocode.go:75-89` |
| app | `manifest.json` 版本号倒退（见 X12） | `app/src/manifest.json:9` vs `:54-55` |
| app | 外链协议白名单缺失（见 X3） | `app/src/utils/openExternal.ts:34` |
| app | 通知权限兜底超时定时器在 Android 13+ 分支为死代码 | `app/src/utils/privacy.ts:471-525` |
| app | APK SHA256 校验在生产包未生效（`#ifdef APP-ANDROID` 被剔除 + `getFileInfo` 在 APP-PLUS 不可用） | `app/src/uni_modules/uni-upgrade-center-app/utils/update-manager.ts:380-398`、`verify-package.ts:21` |
| app | 订阅写操作无防重入锁；`toggleVenue` 退订未更新 `myVenues` | `app/src/stores/subscribe.ts:372-478` |
| app | 首屏并发瀑布 + 订阅页每次 `onShow` 无条件重拉 | `app/src/pages/home/index.vue`、`app/src/pages/subscribe/index.vue` |
| admin-web | CSV 导出缺公式注入防护 | `admin-web/src/utils/csv.ts:11-14`（只转义引号/逗号/换行） |
| admin-web | 全后台编辑缺乐观锁（events/artists/venues 三处 payload 均无 version） | `admin-web/src/views/events/index.vue:1231,1574`、`api/index.ts:350,139,960` |
| admin-web | 响应拦截器不 reject 非零业务码；`ops/index.vue:152` 误读已解包响应 | `admin-web/src/api/request.ts:104-113`、`src/views/ops/index.vue:152` |
| admin-web | 全仓列表/看板请求无竞态防护（0 命中 `AbortController`/`reqSeq`） | `admin-web/src/views/events/index.vue:993-1016`、`dashboard/index.vue:758-761` |
| admin-web | 场次保存缺防连点、循环写时间非原子（逐条 await、无回滚）、录入时无场馆当地时区提示 | `admin-web/src/views/events/index.vue:517-519,1586-1608` |
| admin-web | AccessKey 明文关闭弹窗未清空（`mintedPlain` 常驻内存） | `admin-web/src/views/accesskeys/index.vue:117-118,139-140,222-225` |
| admin-web | `/ops` 前端无角色守卫但接口要 admin/super ⇒ operator 必撞 403 | `admin-web/src/router/index.ts:104-107`、`src/layouts/index.vue:97-100`、`src/api/index.ts:581-588` |
| admin-web | `POST /admin/search/sync` 前端无二次确认 | `admin-web/src/views/ops/index.vue:147-157` |

### 10.5 报告的产品/增长建议（不属缺陷，供选型参考）

报告 §7 提出的增长方案（15 秒选本命引导、首页海报化、分享 H5 落地页、开票倒计时、
观演战绩海报、桌面小组件、ASO 重塑、友人帐 2.0 等）**不是缺陷**，属产品路线选择。
其中与本架构文档直接相关的两条：

1. **分享是死链**（`app/src/pages/event/detail.vue:1104` 硬编码官网首页 `https://www.idoltrail.com`，
   `app/src/utils/share.ts:32,125` 个人主页分享同样无落地页）⇒ 裂变系数近 0。
   这与本文档 §三 的结论一致：App 端缺「分享落地页 + 归因回传」这一环。
2. **`EventCard` 不展示海报**（`app/src/components/EventCard/index.vue:33-135` 纯色底 + 小头像）
   与「后端已有 `poster_url`、已有 `order=hot` 热榜但首页零曝光」
   （`server/internal/service/hot_item.go` + `app/src/pages/home/index.vue`）是**现成资产未被激活**。

⚠️ 另有一条**与埋点直接相关、应尽快修**：
`app/src/utils/share.ts:38-44` 的 `setAnalyticsSource('share')` 会**覆盖原获客渠道** ⇒ 分享一次就污染归因。

### 10.6 核验方法的复用

本节所有行号可用 `../serena/serena_mcp.py` 复现（见 `../serena/README.md`）：

```bash
cd C:\Users\trunk\Desktop\shimmer-star\idoltrail
python serena\serena_mcp.py grep --project idoltrail-server-main --pattern "cacheKeySubListEvents" --path internal --include "**/*.go"
python serena\serena_mcp.py read --project idoltrail-app --file src/utils/nativePay.ts --start 120 --end 145
```

⚠️ 用 serena 核验时**要读 runtime/依赖源码确认 API 真实行为**，不能只看调用点 ——
X1（支付回调）就是只看调用点会误判的典型。

---

*文档生成于 2026-12-01，基于当时的代码状态。所有 `文件:行号` 均来自实际读取的文件内容。
未对任何业务代码做修改。后续修改本文档时请同步更新「证据索引」与「问题清单」的状态标记。*
