import { useNotificationStore } from '@/stores/notification'
import { syncPushToken } from '@/composables/usePush'

/** 用户主动新增订阅后才检查权限。拒绝授权不影响已保存的订阅。 */
export async function enableSubscriptionPush() {
  const granted = await useNotificationStore().requestSystemNotifyPermission()
  if (granted) await syncPushToken()
  return granted
}
