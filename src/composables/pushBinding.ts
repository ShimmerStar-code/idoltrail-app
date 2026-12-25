import { pushApi } from "@/api/push";
import { getDeviceId, getPushPlatform, getPushVendor } from "@/utils/device";
import { syncXiaomiSubscribeState } from "@/utils/xiaomiSubscribe";
import { getAccessToken } from "@/utils/storage";
import { PUSH_ENABLED } from "@/utils/env";

interface PushChannel {
  getPushClientId(): Promise<string>;
  readCachedCid(): string;
  pushDiagOnce(key: string, message: string): void;
}

/** 先上报缓存，再用 SDK 提供的新 cid 更新。同一账号的并发上报共享结果。 */
export function createPushBinding({ getPushClientId, readCachedCid, pushDiagOnce }: PushChannel) {
  let reportedCid = "";
  let bindingGeneration = 0;
  let unbinding = false;
  const pendingReports = new Map<string, Promise<boolean>>();

  /**
   * 清空「已上报 cid」的去重状态。
   *
   * 调用点：stores/user.ts 的 clear()（登出 / 换号 / 401 清会话）、
   * unbindPushToken()（解绑后必须允许重新绑定）。
   */
  function resetPushTokenBinding(): void {
    bindingGeneration++;
    unbinding = false;
    reportedCid = "";
    pendingReports.clear();
  }

  async function syncPushToken(): Promise<boolean> {
    if (!PUSH_ENABLED || unbinding) return false;
    if (!getAccessToken()) {
      pushDiagOnce("anon", "[push] 跳过 cid 绑定：当前未登录");
      return false;
    }

    // 先用缓存快速上报：保证后台**马上**有一个通道可用。
    const generation = bindingGeneration;
    const cached = readCachedCid();
    let ok = false;
    if (cached) {
      ok = await reportCid(cached, generation);
    }

    // 再取一次本次启动的真实 cid（single-flight，与 initPush 预注册共享同一个 Promise）。
    // 缓存为空时这一步就是唯一来源；缓存非空时这一步用于发现「cid 已变」。
    if (generation !== bindingGeneration || unbinding) return false;
    const fresh = await getPushClientId();
    if (generation !== bindingGeneration || unbinding) return false;
    if (fresh && (fresh !== cached || !ok)) {
      ok = (await reportCid(fresh, generation)) || ok;
    }
    if (!ok && !cached && !fresh) {
      pushDiagOnce("noCid", "[push] cid 绑定跳过：未取到 cid");
    }
    return ok;
  }

  /**
   * 上报一次 cid 绑定。
   *
   * 同一 cid 已经上报成功过就跳过：避免每次 onShow 都打一次网络请求
   * （onShow 在切后台/回前台时高频触发）。
   */
  function reportCid(cid: string, generation: number): Promise<boolean> {
    if (!cid || unbinding || generation !== bindingGeneration || !getAccessToken()) {
      return Promise.resolve(false);
    }
    if (reportedCid === cid) return Promise.resolve(true);
    const existing = pendingReports.get(cid);
    if (existing) return existing;

    const task = submitCid(cid, generation);
    pendingReports.set(cid, task);
    void task.finally(() => {
      if (pendingReports.get(cid) === task) pendingReports.delete(cid);
    });
    return task;
  }

  async function submitCid(cid: string, generation: number): Promise<boolean> {
    try {
      await pushApi.reportPushToken(cid, getDeviceId(), getPushPlatform(), getPushVendor());
      if (generation !== bindingGeneration || unbinding) return false;
      reportedCid = cid;
      await syncXiaomiSubscribeState();
      if (generation !== bindingGeneration || unbinding) return false;
      console.log("[push] cid 绑定成功", { platform: getPushPlatform(), vendor: getPushVendor() });
      return true;
    } catch (e) {
      console.warn("[push] cid 绑定失败", e);
      return false;
    }
  }

  /**
   * 登出 / 切换账号时解绑，避免把上一个账号的通知推给本机用户。
   *
   * ⚠️ 解绑与去重状态复位必须成对：后端绑定行被删掉后，
   *   若 reportedCid 不清空，重新登录时 reportCid 会短路、不再上报。
   */
  async function unbindPushToken(): Promise<void> {
    const generation = bindingGeneration;
    unbinding = true;
    try {
      // 等已发送的绑定完成再解绑，避免旧请求晚于解绑写回设备记录。
      await Promise.allSettled([...pendingReports.values()]);
      if (generation === bindingGeneration && PUSH_ENABLED && getAccessToken()) {
        await pushApi.unbindPushToken(getDeviceId());
      }
    } catch (e) {
      console.warn("[push] 解绑失败", e);
    } finally {
      // 旧账号的解绑完成时，不得清除新账号已建立的绑定。
      if (generation === bindingGeneration) resetPushTokenBinding();
    }
  }

  return { syncPushToken, resetPushTokenBinding, unbindPushToken };
}
