import { syncTicketAlarms, clearTicketAlarms } from '@/utils/ticketAlarms'
// Pinia store：通知状态管理（未读数 + 通知列表）
import { defineStore } from 'pinia'
import { ref, computed, watch } from 'vue'
import { notificationApi } from '@/api/notification'
import {
  DEFAULT_NOTIFICATION_TYPES,
  type Notification,
  type NotificationSettings,
  type NotificationType,
  type NotificationTypeSettings,
} from '@/types/notification'
import { getPushPlatform } from '@/utils/device'
import { ensureSystemPermission } from '@/utils/privacy'

/**
 * 消息页最多保留的条数上限。
 *
 * 消息页是「无限下拉翻页」的：每页 20 条，用户可以一直往下拉。
 * 数据量本身不大（一条通知几百字节），但没有上限时
 * 长时间挂着页面会把内存一点点吃满。上限 200 条 = 10 页，
 * 超过后丢弃最早的一页并提示用户回到顶部重新拉。
 */
const MAX_LIST_SIZE = 200

/** 面板（首页铃铛）最多展示条数 */
const MAX_PANEL_SIZE = 20

export const useNotificationStore = defineStore('notification', () => {
  // ── state ──
  /**
   * 消息页列表（分页累加）。
   *
   * ⚠️ 与 panelList 分开存，不能共用一个数组。
   * 早期两处共用 list，面板每次打开都 fetchList(1, 20) 把整个数组替换掉，
   * 消息页翻到第 3 页后只要开一次面板，页码与数据就错位了。
   */
  const list        = ref<Notification[]>([])
  /** 面板列表：永远是最新的 MAX_PANEL_SIZE 条，与消息页互不干扰 */
  const panelList   = ref<Notification[]>([])
  const total       = ref(0)
  /**
   * 服务端已返回的累计条数（与 list.length 解耦）。
   *
   * list 有 MAX_LIST_SIZE 上限，list.length 到顶后就不再增长；
   * 但「服务端还有多少没拉」必须由这个独立计数回答，
   * 否则 hasMore 会在到顶那一刻变成 false，用户再也没法加载剩下的消息。
   */
  const loadedCount = ref(0)
  const unreadCount = ref(0)
  /** 按类型分组的未读数（消息页筛选 chip 的徽标，P1-10） */
  const unreadByType = ref<Partial<Record<NotificationType, number>>>({})
  /** 消息页当前筛选的消息类型；空 = 全部 */
  const filterType = ref<NotificationType | ''>('')
  const loading     = ref(false)
  /** 列表加载失败时的错误文案（空 = 无错误）。页面据此区分「空态」与「错误态」。 */
  const error      = ref('')
  const settings    = ref<NotificationSettings>({
    pushEnabled: true,
    pushTypes: { ...DEFAULT_NOTIFICATION_TYPES },
  })

  // ── getters ──
  const hasUnread = computed(() => unreadCount.value > 0)
  const badgeText = computed(() => {
    if (unreadCount.value <= 0) return ''
    return unreadCount.value > 99 ? '99+' : String(unreadCount.value)
  })
  const hasReadNotifications = computed(() => panelList.value.some(n => n.isRead))
  /**
   * 列表是否落后于角标（期间来了新消息）。
   *
   * ⚠️ 口径：「服务端未读数比**上次已知值**变大」才算来了新消息。
   *   早期实现是「unreadCount > 已加载列表里的未读数」—— 该口径隐含
   *   「已加载部分是全量」的假设，并不成立：用户未读很多（>已加载页数）时
   *   条件恒为真，每次 onShow 都把列表重置回第 1 页，翻到的位置反复丢失。
   *
   * 用它解决「App 存活期间收到离线推送，消息中心列表却不会更新」：
   * refreshAfterPush 刻意不刷 list（怕把用户翻到的页码重置），
   * 于是页面 onShow 时用这个标记判断要不要重拉第 1 页；
   * 重拉第 1 页后标记清除（见 fetchList）。
   */
  const hasStaleUnread = ref(false)
  /** 上一次从服务端拿到的未读数；-1 = 还没拉过（首次不比较） */
  let lastKnownUnread = -1

  /**
   * 更新未读数，并同步「上次已知值」基线。
   *
   * ⚠️ 基线必须与本地改动**同步**更新，否则两者永久漂移，
   *   「服务端未读数是否变大」的判定就再也失效：
   *     未读 3 → 标记一条已读（unread=2，基线仍 3）
   *     → 来一条新消息（服务端 3）→ 3 > 3 为假 ⇒ hasStaleUnread 不置位
   *     ⇒ 消息中心列表永远不重拉第 1 页（角标却在涨，用户看到「有角标但列表是空的」）。
   *   「全部已读」后更明显：unread=0、基线仍是 3 ⇒ 来 1 条也判不出「新消息」。
   */
  function setUnreadCount(n: number) {
    unreadCount.value = Math.max(0, n)
    lastKnownUnread = unreadCount.value
  }
  /**
   * 消息页是否还有下一页。
   *
   * 两个条件缺一不可：
   *   - 服务端还有没拉的（loadedCount < total）
   *   - 本地没到保留上限（list.length < MAX_LIST_SIZE）
   * 到上限后停止加载，列表长度保持稳定，滚动位置不会因为丢弃数据而跳动。
   */
  const hasMore = computed(
    () => loadedCount.value < total.value && list.value.length < MAX_LIST_SIZE,
  )

  // ── actions ──

  /**
   * 未读数 / 列表各自的请求序号。
   *
   * 与 stores/subscribe.ts 同一套防护：登出或切号时 reset() 会 ++ 计数器，
   * 让**登出前发出、登出后返回**的响应作废。否则 A 账号的未读数与通知列表
   * 会被写回 store，B 账号登录后直接看到 A 的消息与角标 —— 通知内容涉及用户
   * 订阅关系，串号比订阅串号更敏感。
   *
   * ⚠️ 未读数与列表必须各用一个计数器。refreshAfterPush() 用 Promise.all
   * 并发拉两者，共用单个序号会让其中一路恒被丢弃（角标不更新）。
   */
  let generation = 0
  let settingsSeq = 0
  let pendingSettings: Promise<boolean> | null = null
  let _unreadSeq = 0
  let _listSeq = 0
  let _panelSeq = 0

  /**
   * 把「服务端未读数」同步到 App 图标角标。
   *
   * ⚠️ 为什么必须由 App 主动同步（2026-11-20 鸿蒙实测）：
   *   角标会被**三方累加** —— 服务端每条消息都带 badge +1
   *   （云函数 unipush-send 的安卓 HW 段 / 鸿蒙段各一处），
   *   每来一条离线通知，系统角标 +1 ⇒ **只增不减**。
   *   而 App 内「清空全部消息」只删服务端数据（DELETE /notifications），
   *   与系统角标毫无关系 ⇒ 用户看到「消息清空了，图标上还挂着 7」。
   *
   *   业界通行做法：**角标 = 服务端未读数**，由 App 在未读数变化时覆盖写入。
   *   离线期间先由厂商 +1（用户看得到提醒），App 一启动/回前台/清空后
   *   就用真实未读数覆盖 ⇒ 数字从此自愈。
   *
    * ⚠️ 平台差异：
    *   · 鸿蒙：`uni.setAppBadgeNumber(n)` —— 官方文档标注**仅鸿蒙支持**，
    *     参数为 0 表示清除角标；
    *   · 安卓/iOS：走 `plus.setBadgeNumber(n)`（覆盖式），
    *     部分 ROM 需要用户允许「显示角标」，失败时静默忽略。
    *
    * ⚠️ 平台必须用**运行时 platform** 判定，不能用「API 是否存在」判定：
    *   某些 HBuilderX 版本在安卓上也会挂一个同名 no-op 的 uni.setAppBadgeNumber，
    *   用存在性判断会让安卓提前 return ⇒ 永远走不到 plus.setBadgeNumber，
    *   安卓角标被静默跳过（鸿蒙已实测，安卓需真机再验一次）。
    */
  function syncAppBadge(count: number) {
    const n = Math.max(0, Math.floor(count || 0));
    // 鸿蒙
    if (getPushPlatform() === 'harmony') {
      try {
        const setHarmonyBadge = (uni as any).setAppBadgeNumber;
        if (typeof setHarmonyBadge === 'function') setHarmonyBadge(n);
      } catch (e) {
        console.warn('[notification] 鸿蒙角标设置失败', e);
      }
      return;
    }
    // 安卓 / iOS（plus 运行时）
    try {
      // #ifdef APP-PLUS
      const plusAny = plus as any;
      if (plusAny && typeof plusAny.setBadgeNumber === 'function') {
        plusAny.setBadgeNumber(n);
      }
      // #endif
    } catch (e) {
      console.warn('[notification] 角标设置失败', e);
    }
  }

  /**
   * 未读数变化 ⇒ 角标跟着变。
   *
   * watch 只在**值发生变化**时触发，所以「清空全部消息」把未读数从 N 降到 0
   * 时会命中；但「本来就是 0」时不会触发 —— 故 clearAll 里另外显式调一次。
   */
  watch(unreadCount, (n) => {
    syncAppBadge(n);
  });

  /** 拉取未读数（首页 onMounted 时调用，轻量） */
  async function fetchUnreadCount() {
    const seq = ++_unreadSeq
    try {
      const res = await notificationApi.unreadCount()
      if (seq !== _unreadSeq) return
      const next = res?.count ?? 0
      // 未读数较上次已知值**增大** ⇒ 期间来了新消息，列表需要重拉第 1 页
      // （只增不减的判定：markRead/clearAll 造成的减少不会误触发）。
      // ⚠️ 比较必须用**旧基线**，因此要在 setUnreadCount 覆盖基线之前做。
      if (lastKnownUnread >= 0 && next > lastKnownUnread) {
        hasStaleUnread.value = true
      }
      setUnreadCount(next)
      unreadByType.value = res?.byType ?? {}
      // 未读数是角标的唯一真源 ⇒ 拉到就同步一次（watch 只在变化时触发）
      syncAppBadge(unreadCount.value)
    } catch {
      // 静默失败，不影响主流程
    }
  }

  /**
   * 拉取消息页列表（按页累加）。
   *
   * ⚠️ 早期实现里这里 push 完又 `slice(0, MAX_PANEL_SIZE)` 截断，
   * 而截断保留的是**最旧**的 50 条 —— 两个后果叠加成实质 bug：
   *   1) 第 51 条之后的消息刚 push 完就被丢掉，用户永远看不到；
   *   2) 消息页的翻页终止条件是 `list.length >= total`，
   *      list 被钉死在 50 而 total 常常远大于 50 → 条件恒为假 →
   *      下拉到底会**无限翻页**，每页 20 条请求发不完。
   * 现在：列表只增不减（到 MAX_LIST_SIZE 为止），并用独立的 loadedCount
   * 记录服务端已返回的累计条数，hasMore 不再依赖被截断后的长度。
   */
  async function fetchList(page = 1, page_size = 20): Promise<boolean> {
    const seq = ++_listSeq
    loading.value = true
    error.value = ''
    try {
      const res = await notificationApi.list(page, page_size, filterType.value)
      // 已有更新的请求发出 / 已登出 → 丢弃本次响应
      if (seq !== _listSeq) return false
      // request 已拆包 data 字段，res 直接是 { list, total, page, page_size }
      const pageItems = res?.list ?? []
      if (page === 1) {
        list.value = pageItems
        loadedCount.value = pageItems.length
        // 第 1 页重拉完成 ⇒ 列表已追上最新，清除「有新消息」标记
        hasStaleUnread.value = false
      } else {
        list.value.push(...pageItems)
        loadedCount.value += pageItems.length
      }
      total.value = res?.total ?? 0
      // 防御：单次响应异常大时截断（正常流程到 MAX_LIST_SIZE 就停，不会走到这）
      if (list.value.length > MAX_LIST_SIZE) {
        list.value = list.value.slice(-MAX_LIST_SIZE)
      }
      return true
    } catch (e) {
      if (seq !== _listSeq) return false
      console.error('[notification] fetchList failed', e)
      // ⚠️ 错误态要能被页面读到：否则断网时页面只会渲染「暂无消息」，
      //   用户以为是自己没有消息，而不是网络问题（且不会自动重试）。
      error.value = '消息加载失败，请检查网络后重试'
      return false
    } finally {
      // 只有最新那次请求负责关闭 loading，避免旧请求提前把 loading 置 false
      if (seq === _listSeq) loading.value = false
    }
  }

  /**
   * 拉取面板（首页铃铛）的通知列表：永远只取最新一页。
   *
   * 与消息页数据完全隔离：面板打开/推送到达只动 panelList，
   * 不会把消息页已经翻到的位置和页码冲掉。
   */
  async function fetchPanelList(page_size = MAX_PANEL_SIZE) {
    const seq = ++_panelSeq
    try {
      const res = await notificationApi.list(1, page_size)
      if (seq !== _panelSeq) return
      panelList.value = res?.list ?? []
    } catch (e) {
      console.error('[notification] fetchPanelList failed', e)
    }
  }

  /**
   * 标记单条已读（消息页与面板两处列表都要同步）。
   *
   * ⚠️ 必须遍历**两个数组里的全部同 id 对象**再改，不能用 `??` 只改第一个：
   * list 与 panelList 是两次独立请求的结果，各自持有一个 Notification 实例，
   * 两者互不等价。`list.find(...) ?? panelList.find(...)` 只会命中其中一处，
   * 于是「在面板里点已读」后消息页那条仍是未读样式（反之亦然），
   * 而 unreadCount 已经减过一次 —— 数字与列表显示直接对不上。
   */
  async function markRead(id: string) {
    const owner = generation
    const targets = [
      ...list.value.filter(n => n.id === id),
      ...panelList.value.filter(n => n.id === id),
    ]
    if (targets.length === 0 || targets.every(n => n.isRead)) return
    targets.forEach(n => { n.isRead = true })
    setUnreadCount(unreadCount.value - 1)
    // ⚠️ 类型徽标也要同步（2026-11 修 P1）：
    //   否则消息页的类型 chip 仍显示旧未读数（要下拉刷新才对）。
    const types = new Set(targets.map(n => n.type))
    types.forEach(t => {
      const cur = unreadByType.value[t] ?? 0
      if (cur > 0) unreadByType.value[t] = cur - 1
    })
    try {
      await notificationApi.markRead(id)
      if (owner !== generation) return
    } catch {
      if (owner !== generation) return
      // 回滚：把所有被改的实例一起改回去
      targets.forEach(n => { n.isRead = false })
      setUnreadCount(unreadCount.value + 1)
      types.forEach(t => {
        unreadByType.value[t] = (unreadByType.value[t] ?? 0) + 1
      })
    }
  }

  /**
   * 清空已读通知（从本地列表移除，同步调用后端删除）。
   *
   * ⚠️ 「有没有已读」必须看两个数组。早前只看 list 就提前 return，
   * 于是「面板里有已读、消息页一条都没翻过」时点了清空毫无反应。
   * 另外两处已读条数可能重复（同一 id 在 list 与 panelList 各一份），
   * 删除后 total/loadedCount 要按**实际少掉的条目数**扣减，
   * 否则 hasMore 会以为服务端还留着那些条目而多翻一页空页。
   */
  async function clearRead() {
    const owner = generation
    const hasReadInList = list.value.some(n => n.isRead)
    const hasReadInPanel = panelList.value.some(n => n.isRead)
    if (!hasReadInList && !hasReadInPanel) return
    // 乐观更新：先移除本地已读条目
    const prevList = [...list.value]
    const prevPanel = [...panelList.value]
    const removedFromList = list.value.length - list.value.filter(n => !n.isRead).length
    list.value = list.value.filter(n => !n.isRead)
    panelList.value = panelList.value.filter(n => !n.isRead)
    // 面板那部分不影响消息页的计数口径，只有消息页真正少掉的条数才扣 total
    if (removedFromList > 0) {
      loadedCount.value = Math.max(0, loadedCount.value - removedFromList)
      total.value = Math.max(0, total.value - removedFromList)
    }
    try {
      await notificationApi.clearRead()
      if (owner !== generation) return
      uni.showToast({ title: '已清空已读消息', icon: 'success' })
    } catch {
      if (owner !== generation) return
      // 失败回滚
      list.value = prevList
      panelList.value = prevPanel
      loadedCount.value += removedFromList
      total.value += removedFromList
      uni.showToast({ title: '清空失败，请重试', icon: 'none' })
    }
  }

  /**
   * 清空全部消息（物理删除，含未读）。
   *
   * 与 clearRead 的区别：clearRead 只删已读，未读一律保留 → 清完之后角标
   * （未读数统计所有未读）纹丝不动，用户以为功能坏了（2026-10-30 反馈）。
   * 用户在 App 里点「清空消息」时的直觉语义就是这条，所以 UI 走的是它。
   */
  async function clearAll() {
    const owner = generation
    const prevList = [...list.value]
    const prevPanel = [...panelList.value]
    const prevTotal = total.value
    const prevLoaded = loadedCount.value
    const prevUnread = unreadCount.value
    const prevByType = { ...unreadByType.value }
    // 乐观清空：两个列表与所有计数一并归零
    list.value = []
    panelList.value = []
    total.value = 0
    loadedCount.value = 0
    setUnreadCount(0)
    // ⚠️ 类型徽标也要归零（2026-11 修 P1）
    Object.keys(unreadByType.value).forEach(k => {
      unreadByType.value[k as NotificationType] = 0
    })
    try {
      await notificationApi.clearAll()
      if (owner !== generation) return
      // ⚠️ 角标必须显式清零：watch 只在 unreadCount **变化**时触发，
      //   而这里可能本来就是 0（系统角标却被厂商 +1 攒到了 6）。
      syncAppBadge(0)
      uni.showToast({ title: '已清空全部消息', icon: 'success' })
    } catch {
      if (owner !== generation) return
      // 失败回滚：清空是破坏性操作，不能只回滚一半
      list.value = prevList
      panelList.value = prevPanel
      total.value = prevTotal
      loadedCount.value = prevLoaded
      setUnreadCount(prevUnread)
      // ⚠️ 类型徽标也要回滚（2026-11 修 P1）
      unreadByType.value = prevByType
      uni.showToast({ title: '清空失败，请重试', icon: 'none' })
    }
  }

  /**
   * 切换消息类型筛选（消息页的类型 chip，P1-10）。
   *
   * 切换后**清空**当前列表并从第 1 页重拉：不同类型的分页是各自独立的，
   * 直接把新类型的数据追加到旧列表后面会串页。
   */
  async function setFilterType(type: NotificationType | '') {
    if (filterType.value === type) return
    filterType.value = type
    list.value = []
    loadedCount.value = 0
    total.value = 0
    await fetchList(1, 20)
  }

  /** 全部已读 */
  async function markAllRead() {
    const owner = generation
    const unreadItems = list.value.filter(n => !n.isRead)
    const panelUnread = panelList.value.filter(n => !n.isRead)
    unreadItems.forEach(n => { n.isRead = true })
    panelUnread.forEach(n => { n.isRead = true })
    const prevCount = unreadCount.value
    setUnreadCount(0)
    // ⚠️ 类型徽标也要归零（2026-11 修 P1）：
    //   否则消息页的类型 chip 仍显示旧的未读数。
    const prevByType = { ...unreadByType.value }
    Object.keys(unreadByType.value).forEach(k => {
      unreadByType.value[k as NotificationType] = 0
    })
    try {
      await notificationApi.markAllRead()
      if (owner !== generation) return
      // 全部已读 ⇒ 未读数 0 ⇒ 角标必须清零（watch 在「本来就是 0」时不会触发）
      syncAppBadge(0)
    } catch {
      if (owner !== generation) return
      unreadItems.forEach(n => { n.isRead = false })
      panelUnread.forEach(n => { n.isRead = false })
      setUnreadCount(prevCount)
      unreadByType.value = prevByType
      // 失败必须给出反馈：否则用户点下去毫无反应，还以为已读成功
      uni.showToast({ title: '操作失败，请重试', icon: 'none' })
    }
  }

  /**
   * 获取通知设置。
   * @returns 是否成功拿到后端真值。失败时 settings 保持原样，
   *          调用方**不得**拿默认值当作用户的意愿去做决策。
   */
  function fetchSettings(): Promise<boolean> {
    if (pendingSettings) return pendingSettings
    const task = readSettings(++settingsSeq).finally(() => {
      if (pendingSettings === task) pendingSettings = null
    })
    pendingSettings = task
    return task
  }

  async function readSettings(seq: number): Promise<boolean> {
    try {
      const res = await notificationApi.getSettings()
      // request 已拆包 data 字段，res 直接是 NotificationSettings
      if (seq !== settingsSeq || !res) return false
      settings.value = {
        // 后端字段可能缺失，一律用兜底值补齐，避免 UI 读到 undefined
        pushEnabled: res.pushEnabled ?? true,
        pushTypes: { ...DEFAULT_NOTIFICATION_TYPES, ...(res.pushTypes || {}) },
      }
      return true
    } catch {
      return false
    }
  }

  /** 更新系统推送总开关 */
  async function updatePushEnabled(enabled: boolean) {
    const owner = generation
    settingsSeq++
    pendingSettings = null
    const prev = settings.value.pushEnabled
    settings.value.pushEnabled = enabled
    try {
      await notificationApi.updatePushEnabled(enabled)
      if (owner !== generation) return
      if (enabled) void syncTicketAlarms()
      else clearTicketAlarms()
    } catch {
      if (owner !== generation) return
      settings.value.pushEnabled = prev
      throw new Error('更新失败，请重试')
    }
  }

  /** 更新单个通知类型的开关 */
  async function updatePushType(type: NotificationType, enabled: boolean) {
    const owner = generation
    settingsSeq++
    pendingSettings = null
    const prev = settings.value.pushTypes[type]
    settings.value.pushTypes[type] = enabled
    try {
      await notificationApi.updatePushTypes({ [type]: enabled } as NotificationTypeSettings)
      if (owner !== generation) return
      if (type === 'ticket_sale_reminder') {
        if (enabled) void syncTicketAlarms()
        else clearTicketAlarms()
      }
    } catch {
      if (owner !== generation) return
      settings.value.pushTypes[type] = prev
      throw new Error('更新失败，请重试')
    }
  }

  /**
   * 开启系统推送前的权限检查。
   * Android 13+ 通知是运行时权限，必须显式申请；
   * 被永久拒绝时 ensureSystemPermission 会引导去系统设置。
   */
  async function requestSystemNotifyPermission(): Promise<boolean> {
    return ensureSystemPermission('notification', '开启系统通知后，活动变更才能及时提醒您')
  }

  /**
   * 收到 uni-push 后的统一刷新入口。
   *
   * 未读数必刷（角标是全局可见的）；列表只在**已经加载过**时才刷——
   * 通知面板没打开过就不必为一次推送拉整页数据，纯属浪费请求。
   *
   * ⚠️ 消息页列表这里**不刷**：用户可能正翻到第 5 页，push 到达时把列表
   * 重置成第 1 页会让滚动位置与内容错位。消息页自己在 onShow 时决定要不要重拉。
   */
  async function refreshAfterPush() {
    void syncTicketAlarms()
    const jobs: Promise<unknown>[] = [fetchUnreadCount()]
    if (panelList.value.length > 0) jobs.push(fetchPanelList())
    await Promise.all(jobs)
  }

  /**
   * 登出 / 切换账号时清空。
   *
   * 由 userStore.clear() 同步调用 —— 必须同步，早前版本用动态 import + .then()
   * 会导致 clear() 返回时订阅态未清空。
   *
   * 先让在途响应失效再清 state，顺序不能反。
   * settings 也要复位：它是从后端拉的**上一个账号**的偏好，切号后若沿用，
   * 通知设置页会显示别人的开关状态，用户改任何一项都是改在错的对象上。
   */
  function reset() {
    generation++
    settingsSeq++
    pendingSettings = null
    _unreadSeq++
    _listSeq++
    _panelSeq++

    list.value = []
    panelList.value = []
    total.value = 0
    loadedCount.value = 0
    unreadCount.value = 0
    unreadByType.value = {}
    hasStaleUnread.value = false
    lastKnownUnread = -1
    filterType.value = ''
    // loading 不复位会让登出后的通知面板永远停在骨架屏
    loading.value = false
    error.value = ''
    settings.value = {
      pushEnabled: true,
      pushTypes: { ...DEFAULT_NOTIFICATION_TYPES },
    }
  }

  return {
    list, panelList, total, loadedCount, unreadCount, unreadByType, filterType, loading, error, settings,
    hasUnread, badgeText, hasReadNotifications, hasStaleUnread, hasMore,
    fetchUnreadCount, fetchList, fetchPanelList, markRead, markAllRead, clearRead, clearAll,
    fetchSettings, updatePushEnabled, updatePushType,
    setFilterType,
    requestSystemNotifyPermission,
    refreshAfterPush,
    reset,
  }
})
