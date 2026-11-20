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

/** 把 YYYY-MM-DD 解析成当天 23:59:59.999 的毫秒时间戳 */
function dayEndMs(date: string): number {
  const m = /^(\d{4})-(\d{2})-(\d{2})/.exec(date || '')
  if (!m) return 0
  return new Date(Number(m[1]), Number(m[2]) - 1, Number(m[3]), 23, 59, 59, 999).getTime()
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
      try {
        // ⚠️ plus.android.importClass 的声明类型是 PlusAndroidClassObject，
        //    实际拿到的是「任意 Java 类」，这里放宽成 any 才能按 Java API 调用。
        const Intent = plus.android.importClass('android.content.Intent') as any
        const Uri = plus.android.importClass('android.net.Uri') as any
        const main = plus.android.runtimeMainActivity() as any
        const intent = new Intent(Intent.ACTION_INSERT)
        // 系统日历 App 认这个 uri + extras 组合，会预填表单让用户确认保存
        intent.setData(Uri.parse('content://com.android.calendar/Event'))
        intent.putExtra('android.intent.extra.BEGIN_TIME', startMs)
        intent.putExtra('android.intent.extra.END_TIME', endMs)
        intent.putExtra('android.intent.extra.ALL_DAY', true)
        intent.putExtra('title', input.title)
        intent.putExtra('description', input.description || '')
        intent.putExtra('eventLocation', input.location || '')
        main.startActivity(intent)
        resolve({ status: 'pending', message: '已打开系统日历，请确认后保存' })
      } catch (e: any) {
        reject(new Error('未能打开系统日历，请手动在日历 App 中添加该场演出'))
      }
      return
    }
    if (osName === 'iOS') {
      try {
        // iOS 没有公开的「预填新建事件」深链，只能打开日历 App
        plus.runtime.openURL('calshow://')
        resolve({ status: 'pending', message: '已打开系统日历，请手动添加该场演出' })
      } catch (e: any) {
        reject(new Error('未能打开系统日历，请手动在日历 App 中添加该场演出'))
      }
      return
    }
    reject(new Error('当前系统不支持写入系统日历'))
    return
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
