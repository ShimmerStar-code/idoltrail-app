// 写入系统日历（App 端）。
//
// ── 历史包袱：plus.calendar 根本不存在 ─────────────────────────────────
//
// 旧实现调的是 `plus.calendar.createEvent`，但 **HTML5+ 没有 Calendar 模块**：
//   · 官方 HTML5+ API 清单（html5plus.org/doc/h5p.html）38 个模块里没有 Calendar；
//   · 标准基座 APK 的 io/dcloud/feature/* 共 54 个，没有 calendar；
//   · @dcloudio/types 的 Plus 接口里也没有 calendar。
// ⇒ `plus.calendar` 恒为 undefined ⇒ Android / iOS / 鸿蒙**全部**必现
//   `Cannot read property "createEvent" of undefined`（该功能自 f27b9f8 起从未真机跑通）。
//
// ── 现在的实现：三端各自用「真实存在」的能力，统一成「用户确认」语义 ──
//
//   · 鸿蒙：UTS 插件 uts-calendar → calendarManager.editEvent()
//     系统拉起**预填好的日历编辑界面**，用户点「保存」才写入；
//   · Android：plus.android + Intent.ACTION_INSERT + content://com.android.calendar/Event
//     拉起系统日历 App 并预填表单，用户点「保存」写入
//     ⇒ **本 App 不需要 WRITE_CALENDAR 权限**（真正写入的是系统日历 App）；
//   · iOS：系统只提供 calshow:// 深链（打不开预填表单），
//     拉起日历 App 由用户自行添加。
//
// ── 全天事件 ───────────────────────────────────────────────────────────
//
// 订阅数据只有日期、没有开演时间，臆造一个 19:00 会让用户的日历出现错误信息，
// 所以写的是**全天事件**（00:00:00 ~ 23:59:59）。
//
// H5 / 小程序端不支持：直接 reject，调用方按「不支持」提示即可。

export interface CalendarEventInput {
  /** 日历标题 */
  title: string
  /** 开始日期 YYYY-MM-DD */
  startDate: string
  /** 结束日期 YYYY-MM-DD；缺省等于 startDate */
  endDate?: string
  /** 地点 */
  location?: string
  /** 备注 */
  description?: string
}

/** 加入日历的结果 */
export interface CalendarAddOutcome {
  /**
   * 结果类型：
   *   saved     用户已在系统日历里保存（鸿蒙能拿到确定结果）
   *   pending   已拉起系统日历表单，结果由用户在系统里确认（Android / iOS）
   *   cancelled 用户主动取消
   */
  status: 'saved' | 'pending' | 'cancelled'
  /** 给用户看的一句话（各端表述不同：已保存 / 已打开待确认 / 已取消） */
  message: string
}

/**
 * 把 YYYY-MM-DD 解析成当天 00:00:00 的毫秒时间戳。
 *
 * ⚠️ 不用 `new Date('2026-11-20')`：字符串解析在各 JS 引擎上的行为不一致
 *    （且会被当成 UTC），这里显式用「年月日」构造本地时间，行为稳定。
 */
function dayStartMs(date: string): number {
  const m = /^(\d{4})-(\d{2})-(\d{2})/.exec(date || '')
  if (!m) return 0
  return new Date(Number(m[1]), Number(m[2]) - 1, Number(m[3]), 0, 0, 0, 0).getTime()
}

/**
 * 结束时刻（**不含**）：结束日的**次日** 00:00。
 *
 * 全天事件的 endTime 语义就是「结束时刻不含」⇒ 官方实现的默认 endTime
 * 同样是 startTime + 24h（见 uni-calendar 的 normalizeCalendarOptions）。
 */
function dayEndMs(date: string): number {
  const start = dayStartMs(date)
  return start ? start + 24 * 60 * 60 * 1000 : 0
}

// #ifdef APP
// 鸿蒙走 UTS 插件（见 src/uni_modules/uts-calendar）。
// ⚠️ 用 `#ifdef APP` 而不是 `#ifdef APP-HARMONY`：本文件要同时服务
//    安卓 / iOS / 鸿蒙三个端，APP 才是「所有 App 端」的宏；
//    插件在安卓 / iOS 上是空实现，多加载一次没有副作用。
import { writeSystemCalendar } from '@/uni_modules/uts-calendar'
// #endif

/**
 * 写入系统日历（拉起系统表单，由用户确认后保存）。
 *
 * @returns 用户已保存时 resolve({ saved: true })；
 *          拉起成功但结果未知（Android / iOS 的表单结果 App 侧拿不到）时
 *          resolve({ saved: false, message: '…请确认后保存' })；
 *          失败时 reject（message 一律是可直接展示的中文）。
 */
export function addToSystemCalendar(input: CalendarEventInput): Promise<CalendarAddOutcome> {
  return new Promise((resolve, reject) => {
    const startMs = dayStartMs(input.startDate)
    const endMs = dayEndMs(input.endDate || input.startDate)
    if (!startMs || !endMs) {
      reject(new Error('缺少活动日期'))
      return
    }

    // #ifdef APP-HARMONY
    writeSystemCalendar(
      {
        title: input.title,
        startTime: startMs,
        endTime: endMs,
        allDay: true,
        location: input.location || '',
        description: input.description || '',
      },
      (res) => {
        if (res.saved) {
          resolve({ status: 'saved', message: '已加入系统日历' })
          return
        }
        if (res.code === 1) {
          // 用户在系统表单里点了取消 —— 不是错误，别弹「失败」
          resolve({ status: 'cancelled', message: '已取消保存' })
          return
        }
        reject(new Error(res.message || '写入系统日历失败'))
      },
    )
    return
    // #endif

    // #ifdef APP-PLUS
    // ⚠️ 平台判定用运行时 plus.os.name，不用 `#ifdef ANDROID`：
    //    `ANDROID` 这个宏在 uni 的条件编译里**根本不存在**（恒 false），
    //    `APP-ANDROID` 只在 `-p app-android` 时成立（发版走 `-p app`，恒 false）。
    const osName = plus.os.name
    if (osName === 'Android') {
      // Android：App 内确认 → 直接写入系统日历（失败降级为拉起系统日历表单）
      addAndroidEventToCalendar(input, startMs, endMs).then(resolve, reject)
      return
    }
    // #endif

    // ⚠️ 兜底分支必须用 `#ifndef APP` 而不是 `#ifndef APP-PLUS`：
    //    `APP-PLUS` 只在安卓/iOS 成立，**鸿蒙也属于「非 APP-PLUS」** ⇒
    //    用 `#ifndef APP-PLUS` 会让鸿蒙产物里这段 reject 照样保留，
    //    鸿蒙用户点「加入日历」就会得到「当前环境不支持写入系统日历」。
    //    `APP` 才是「所有 App 端（安卓 / iOS / 鸿蒙）」的宏。
    // #ifndef APP
    reject(new Error('当前环境不支持写入系统日历'))
    // #endif
  })
}

/**
 * 拉起系统日历应用（用户想自己看一眼日程时用）。
 * 不支持时静默失败。
 */
export function openSystemCalendar(): void {
  // #ifdef APP-PLUS
  try {
    if (plus.os.name === 'iOS') {
      plus.runtime.openURL('calshow://')
      return
    }
    const Intent = plus.android.importClass('android.content.Intent') as any
    const Uri = plus.android.importClass('android.net.Uri') as any
    const main = plus.android.runtimeMainActivity() as any
    const intent = new Intent(Intent.ACTION_VIEW)
    intent.setData(Uri.parse('content://com.android.calendar/'))
    main.startActivity(intent)
  } catch (e) {
    // 静默失败：这不是用户主动发起的关键流程
  }
  // #endif
}

// #ifdef APP-PLUS
// ── Android 实现 ────────────────────────────────────────────────────────
//
// 为什么不走「Intent 预填」（真机实测：Redmi K40 / Android 14 / MIUI）：
//   · 系统日历（com.android.calendar）声明的 filter 是 **mimeType**
//     `vnd.android.cursor.dir/event`，不是 data URI —— 用 data URI 会
//     「Activity not found」；
//   · **时间预填完全无效**：AOSP 的 `android.intent.extra.BEGIN_TIME` 与
//     小米的 `beginTime` 都传了，界面仍是「当前时间」（只有 title /
//     description / eventLocation 能带上）⇒ 等于让用户自己补日期；
//   · 不指定组件时系统还会弹「选择应用」（该机上 Outlook 声明了同样的 filter）。
//
// 改用 **CalendarProvider 的 URI 参数插入**（bulk insert）：
//   content://com.android.calendar/events?beginTime=…&endTime=…&allDay=1&…
//   这批参数名（beginTime / endTime / allDay / eventTimezone / title /
//   description / eventLocation）正是 AOSP CalendarProvider 约定的
//   「URI 参数插入」表单（小米日历的 dex 里能直接扫到这批 key）。
//   好处：provider 自己挑默认日历 ⇒ **不需要 READ_CALENDAR**，
//   只要 WRITE_CALENDAR 就能写入，且日期地点一定正确。
//
// 权限：只在用户点「加入日历」时才申请（应用市场红线）。
// 写入前在 App 内弹一次确认框 —— 用户确认后才写，符合「用户确认」语义。

const ANDROID_CALENDAR_PERMISSIONS = [
  'android.permission.READ_CALENDAR',
  'android.permission.WRITE_CALENDAR',
]

/** 本次运行是否已经向用户申请过日历权限（拒绝过就别再反复弹） */
let calendarPermissionAsked = false
/**
 * 申请日历读写权限。
 *
 * ⚠️ 不在这里判断「是否已授予」——plus.android 取回的
 *    `checkSelfPermission` 返回值 / `PackageManager.PERMISSION_GRANTED`
 *    静态常量都不可靠（实测比较恒为 false，导致永远判定「没权限」）。
 *    改成：**申请完直接重试写入**，以 provider 的真实反应为准。
 *
 * ⚠️ 部分 ROM 在「已授予」状态下不触发回调 ⇒ 必须有超时兜底，否则永久挂起。
 */
function requestAndroidCalendarPermission(): Promise<void> {
  return new Promise((resolve) => {
    let settled = false
    const done = () => {
      if (settled) return
      settled = true
      resolve()
    }
    setTimeout(done, 15000)
    try {
      plus.android.requestPermissions(
        ANDROID_CALENDAR_PERMISSIONS,
        () => done(),
        () => done(),
      )
    } catch (e) {
      console.warn('[calendar] 申请日历权限失败', e)
      done()
    }
  })
}

/**
 * 降级路径：拉起系统日历的「新建事件」表单（**对齐官方 createInsertEventIntent**）。
 *
 * ⚠️ 官方用 `data = CalendarContract.Events.CONTENT_URI`（content://com.android.calendar/events，
 *    **复数**）且**不设 type**；本机（Redmi K40 / MIUI）实测单数 `Event` + mimeType 才能解析，
 *    所以这里两种都试：先官方写法，再 mimeType 写法。
 * ⚠️ extras 的 key 官方用的是 CalendarContract 常量：
 *    TITLE='title'、DESCRIPTION='description'、EVENT_LOCATION='eventLocation'、
 *    EXTRA_EVENT_BEGIN_TIME='android.intent.extra.BEGIN_TIME'、
 *    EXTRA_EVENT_ALL_DAY='allDay'。
 */
function openAndroidCalendarForm(
  input: CalendarEventInput,
  startMs: number,
  endMs: number,
): CalendarAddOutcome | null {
  const android = plus.android as any
  const Intent = android.importClass('android.content.Intent')
  const Uri = android.importClass('android.net.Uri')
  const main = android.runtimeMainActivity()

  const fill = (intent: any) => {
    intent.putExtra('title', input.title)
    intent.putExtra('description', input.description || '')
    intent.putExtra('eventLocation', input.location || '')
    intent.putExtra('android.intent.extra.BEGIN_TIME', startMs)
    intent.putExtra('android.intent.extra.END_TIME', endMs)
    intent.putExtra('android.intent.extra.ALL_DAY', true)
    intent.putExtra('beginTime', startMs)
    intent.putExtra('endTime', endMs)
    intent.putExtra('allDay', true)
  }

  // 首选：resolveActivity 拿到系统日历后**直接指定组件**。
  // ⚠️ 不指定组件时该机会弹「选择应用」—— 该机上 Outlook 也声明了同样的 filter，
  //    且 priority 相同 ⇒ 系统无法自动决定默认项。
  try {
    const pm = main.getPackageManager()
    const probe = new Intent(Intent.ACTION_INSERT)
    probe.setData(Uri.parse('content://com.android.calendar/events'))
    // ⚠️ plus.android：PackageManager 的实例方法也要先 importClass 才能调
    android.importClass('android.content.pm.PackageManager')
    const info = pm.resolveActivity(probe, 0)
    const intent = new Intent(Intent.ACTION_INSERT)
    if (info && String(info.packageName).toLowerCase().indexOf('calendar') >= 0) {
      intent.setClassName(info.packageName, info.name)
    }
    intent.setData(Uri.parse('content://com.android.calendar/events'))
    fill(intent)
    main.startActivity(intent)
    return { status: 'pending', message: '已打开系统日历，请确认日期后保存' }
  } catch (e: any) {
    console.warn('[calendar] 指定日历组件失败', e)
  }

  // 官方写法：data = content://com.android.calendar/events（不设 type）
  try {
    const intent = new Intent(Intent.ACTION_INSERT)
    intent.setData(Uri.parse('content://com.android.calendar/events'))
    fill(intent)
    main.startActivity(intent)
    return { status: 'pending', message: '已打开系统日历，请确认日期后保存' }
  } catch (e: any) {
    console.warn('[calendar] 官方写法拉起系统日历失败', e)
  }

  // 兜底：data + mimeType（部分 ROM 的日历只认 mimeType）
  try {
    const intent = new Intent(Intent.ACTION_INSERT)
    intent.setDataAndType(
      Uri.parse('content://com.android.calendar/events'),
      'vnd.android.cursor.dir/event',
    )
    fill(intent)
    main.startActivity(intent)
    return { status: 'pending', message: '已打开系统日历，请确认日期后保存' }
  } catch (e: any) {
    console.warn('[calendar] 拉起系统日历失败', e)
  }
  return null
}

/**
 * 全天事件的时间归一化（对齐官方 CalendarNative.normalizeAllDayTime）。
 *
 * CalendarProvider 对全天事件的约定：**dtStart/dtEnd 用 UTC 的该日 00:00**，
 * 且 eventTimezone 写 'UTC' —— 否则日历里会整体偏移一个时区。
 * 这里取「本地日期」的年月日，再拼成 UTC 的零点。
 */
function allDayUtcMs(localMs: number): number {
  const d = new Date(localMs)
  return Date.UTC(d.getFullYear(), d.getMonth(), d.getDate(), 0, 0, 0, 0)
}
/**
 * Android 主流程（**对齐官方 uni-calendar 的 Android 实现**）：
 *
 *   · 有日历读写权限 ⇒ **直接写入**系统日历（用户点按钮即视为确认）；
 *   · 无权限 / 写入失败 ⇒ 降级为**拉起系统日历的「新建事件」表单**，
 *     由用户在系统里确认保存。
 *
 * 官方实现在无权限时用 startActivityForResult 拿「用户是否保存」，
 * 传统 uni-app 的 JS 层没有对应的 activity result 监听，
 * 所以降级路径只能按「已打开表单」处理。
 */
function addAndroidEventToCalendar(
  input: CalendarEventInput,
  startMs: number,
  endMs: number,
): Promise<CalendarAddOutcome> {
  return new Promise((resolve, reject) => {
    const run = async () => {
      // 1) 先直接写：写成功说明权限齐备
      let result = insertAndroidEvent(input, startMs, endMs)
      // 2) 被权限挡住 → 申请权限后重试一次
      if (!result.ok && result.needPermission && !calendarPermissionAsked) {
        calendarPermissionAsked = true
        await requestAndroidCalendarPermission()
        result = insertAndroidEvent(input, startMs, endMs)
      }
      if (result.ok) {
        resolve({ status: 'saved', message: '已加入系统日历' })
        return
      }
      // 3) 仍写不进去 → 降级拉起系统日历表单
      const fallback = openAndroidCalendarForm(input, startMs, endMs)
      resolve(
        fallback || {
          status: 'pending',
          message:
            '未能写入系统日历' +
            (result.reason ? '：' + result.reason : '') +
            '，请手动在日历 App 中添加该场演出',
        },
      )
    }
    run().catch((e: any) => {
      console.warn('[calendar] 添加到日历异常', e)
      reject(new Error('添加到系统日历失败，请稍后重试'))
    })
  })
}
/**
 * 直接写入系统日历（**对齐官方 CalendarNative.addEvent**）。
 *
 * 1. 查一个**可写**的日历（visible=1 且 access >= CAL_ACCESS_CONTRIBUTOR=500）；
 * 2. 用标准 ContentValues 写 Events 表（**不是** URI 参数插入）；
 * 3. 全天事件：dtStart/dtEnd 取「本地日期」的 UTC 零点，eventTimezone 写 'UTC'
 *    —— 这是 CalendarProvider 对全天事件的约定，否则日历里会整体偏一个时区。
 */
function insertAndroidEvent(
  input: CalendarEventInput,
  startMs: number,
  endMs: number,
): { ok: boolean; needPermission: boolean; reason: string } {
  try {
    const android = plus.android as any
    const Uri = android.importClass('android.net.Uri')
    const ContentValues = android.importClass('android.content.ContentValues')
    const Long = android.importClass('java.lang.Long')
    // ⚠️ plus.android 的铁律：**必须先 importClass，再取实例**，
    //    否则拿到的实例上没有该类的方法（会报 "r.query is not a function"）。
    android.importClass('android.content.ContentResolver')
    android.importClass('android.database.Cursor')
    const main = android.runtimeMainActivity()
    const resolver = main.getContentResolver()

    let calendarId = 0
    const cursor = resolver.query(
      Uri.parse('content://com.android.calendar/calendars'),
      null,
      null,
      null,
      null,
    )
    if (cursor) {
      try {
        const idIdx = cursor.getColumnIndex('_id')
        const accessIdx = cursor.getColumnIndex('calendar_access_level')
        const visibleIdx = cursor.getColumnIndex('visible')
        while (cursor.moveToNext()) {
          const visible = visibleIdx >= 0 ? cursor.getInt(visibleIdx) : 1
          const access = accessIdx >= 0 ? cursor.getInt(accessIdx) : 0
          if (visible === 1 && access >= 500) {
            calendarId = cursor.getLong(idIdx)
            break
          }
        }
      } finally {
        cursor.close()
      }
    }
    if (!calendarId) {
      console.warn('[calendar] 没有找到可写的日历')
      return { ok: false, needPermission: false, reason: '没有找到可写的日历' }
    }

    const values = new ContentValues()
    values.put('calendar_id', new Long(calendarId))
    values.put('title', input.title)
    // ⚠️ 列名**大小写敏感**：CalendarContract.Events.DTSTART/DTEND 的常量值是
    //    全小写的 'dtstart' / 'dtend'，写成 dtStart/dtEnd 会被 provider 判为
    //    「DTSTART field missing from event」而整条 insert 失败（实测踩过）。
    values.put('dtstart', new Long(allDayUtcMs(startMs)))
    values.put('dtend', new Long(allDayUtcMs(endMs)))
    values.put('eventTimezone', 'UTC')
    values.put('allDay', new Long(1))
    values.put('description', input.description || '')
    values.put('eventLocation', input.location || '')
    const uri = resolver.insert(
      Uri.parse('content://com.android.calendar/events'),
      values,
    )
    return { ok: !!uri, needPermission: false, reason: uri ? '' : 'provider 返回空 uri' }
  } catch (e: any) {
    const msg = String((e && e.message) || e)
    // 被权限挡住：provider 会抛 SecurityException（读日历账户 / 写事件都可能）
    const needPermission =
      msg.indexOf('SecurityException') >= 0 || msg.indexOf('Permission') >= 0
    console.warn('[calendar] 写入系统日历失败 needPermission=' + needPermission, e)
    return { ok: false, needPermission, reason: msg }
  }
}
// #endif
