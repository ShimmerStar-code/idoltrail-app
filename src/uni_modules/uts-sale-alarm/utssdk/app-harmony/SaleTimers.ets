import { reminderAgentManager } from '@kit.BackgroundTasksKit'
import { preferences } from '@kit.ArkData'
import { common } from '@kit.AbilityKit'

interface SaleAlarm {
  key: string
  at: number
  title: string
  body: string
}

interface Scheduled {
  key: string
  at: number
  reminderId: number
}

let previous: Promise<void> = Promise.resolve()

// 串行同步，保存本模块自己的 ID，避免清空用户的其他提醒。
export function replaceSaleTimers(ctx: common.UIAbilityContext, json: string, done: (status: string) => void): void {
  previous = previous.then(async () => {
    try {
      done(await sync(ctx, JSON.parse(json) as SaleAlarm[]))
    } catch {
      done('error')
    }
  })
}

async function sync(ctx: common.UIAbilityContext, rows: SaleAlarm[]): Promise<string> {
  const prefs = preferences.getPreferencesSync(ctx, { name: 'ticket_sales' })
  const old = JSON.parse(prefs.getSync('items', '[]') as string) as Scheduled[]
  const wanted = rows.slice(0, 30)
  const next: Scheduled[] = []
  let failed = false
  for (const entry of old) {
    if (entry.at <= Date.now()) continue
    if (wanted.some((row: SaleAlarm) => row.key === entry.key && row.at === entry.at)) {
      next.push(entry)
    } else {
      try {
        await reminderAgentManager.cancelReminder(entry.reminderId)
      } catch {
        failed = true
        next.push(entry)
      }
    }
  }
  for (const row of wanted) {
    if (next.some((entry: Scheduled) => entry.key === row.key)) continue
    const seconds = Math.ceil((row.at - Date.now()) / 1000)
    if (seconds <= 0) continue
    const timer: reminderAgentManager.ReminderRequestTimer = {
      reminderType: reminderAgentManager.ReminderType.REMINDER_TYPE_TIMER,
      triggerTimeInSeconds: seconds,
      title: row.title,
      content: row.body,
      ringDuration: 30,
      notificationId: Number(row.key.substring('ticket-sale-'.length)) % 2147483647
    }
    try {
      const id = await reminderAgentManager.publishReminder(timer)
      next.push({ key: row.key, at: row.at, reminderId: id })
    } catch {
      failed = true
    }
  }
  prefs.putSync('items', JSON.stringify(next))
  await prefs.flush()
  return failed ? 'error' : (rows.length > 30 ? 'partial' : 'ok')
}
