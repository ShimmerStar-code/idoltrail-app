import { ref } from 'vue'
import { notificationApi } from '@/api/notification'
import { ticketAlarmPlan } from '@/utils/ticketAlarmPlan'
// #ifdef APP
import * as nativeAlarms from '@/uni_modules/uts-sale-alarm'
// #endif

export const alarmStatus = ref('')
let generation = 0
let owner = ''

// 只替换本插件拥有的闹钟，不清除其他本地通知。请求失败保留上次成功同步的预约。
function apply(json: string, version: number) {
  // #ifdef APP
  try {
    nativeAlarms.replaceAlarms(json, status => {
      if (generation === version) alarmStatus.value = status
    })
  } catch {
    alarmStatus.value = 'error'
  }
  // #endif
}

export function clearTicketAlarms() {
  apply('[]', ++generation)
}

export function setAlarmOwner(uid: string) {
  // 冷启动可能离线，同账号的预约保留到首次同步成功。登出或在线切号立即撤销。
  if (!uid || (owner && owner !== uid)) clearTicketAlarms()
  owner = uid
  if (uid) void syncTicketAlarms()
}

export async function syncTicketAlarms() {
  // #ifdef APP
  if (!owner) return
  const version = ++generation
  try {
    const rows = await notificationApi.ticketAlarms()
    if (version !== generation) return
    if (!Array.isArray(rows)) throw new Error('invalid ticket alarm response')
    apply(JSON.stringify(ticketAlarmPlan(rows, Date.now())), version)
  } catch {
    if (version === generation) alarmStatus.value = 'error'
  }
  // #endif
}

export function openAlarmSettings() {
  // #ifdef APP
  try {
    nativeAlarms.openAlarmSettings()
  } catch {
    alarmStatus.value = 'error'
  }
  // #endif
}
