import { computed, nextTick, ref, type Ref } from "vue";
import { onUnload } from "@dcloudio/uni-app";
import { eventApi } from "@/api/event";
import type { EventChange, EventDetail } from "@/types/event";
import { sessionTitle } from "@/utils/sessionLabel";
import { changeDetails, changeFieldLabel } from "@/utils/eventChanges";

/** 详情页的变更记录与通知定位。页面离开后不得再滚动下一个页面。 */
export function useEventChanges(
  d: Readonly<Ref<EventDetail | null>>,
  selectedSessionID: Ref<number | null>,
) {
  const changeList = ref<EventChange[]>([]);
  const focusedChangeID = ref('');
  let detailUnloaded = false;
  onUnload(() => { detailUnloaded = true; });

  function changeSessionLabel(change: EventChange) {
    const session = change.session_id ? d.value?.sessions.find((item) => item.id === change.session_id) : undefined;
    const name = change.session_name?.trim() || session?.session_name?.trim();
    const city = change.session_city || session?.city;
    const index = d.value?.sessions.findIndex((item) => item.id === change.session_id) ?? -1;
    return name || city || index >= 0 ? sessionTitle(name, city, index, d.value?.sessions.length ?? 1) : "";
  }

  const changeRows = computed(() => changeList.value.map((change) => ({
    id: change.id,
    title: [changeSessionLabel(change), changeFieldLabel(change)].filter(Boolean).join(" · "),
    time: formatChangeTime(change.created_at),
    detail: changeDetails(change),
  })));

  const changeCollapsed = ref(false);

  // 服务端只返回近期变更，所有访客使用同一套标记。
  const changedKinds = computed<Set<string>>(() => {
    const kinds = new Set<string>();
    for (const c of changeList.value) {
      const k = String(c.type || "").replace(/_change$/, "");
      if (k) kinds.add(k);
    }
    return kinds;
  });

  const derivedScheduleDateField = /^(?:start_date|end_date|(?:(?:活动|场次|演出)\s*)?(?:开始|结束)\s*日期)(?:\s*(?:已)?(?:变更|调整|更新))?$/i;

  function isDerivedScheduleDateChange(change: EventChange) {
    const field = change.field_name?.trim() || (change.type === "time_change"
      ? (change.detail || change.summary || "").trim().replace(/^(?:活动|演出)?(?:时间|日期)(?:已)?变更[：:]\s*/, "")
      : "");
    return !!field && field.split(/\s*[、,，/；;和及]\s*/).every((part) => derivedScheduleDateField.test(part));
  }

  /** 拉取变更历史。失败静默：这是增强信息，不能因为它失败就挡住整个详情页。 */
  async function loadChanges(eventId: number, changeId?: string) {
    try {
      const res = await eventApi.changes(eventId, 10, changeId);
      if (detailUnloaded) return;
      changeList.value = (res?.list ?? []).filter((change) => !isDerivedScheduleDateChange(change));
    } catch {
      if (!detailUnloaded) changeList.value = [];
    }
  }

  async function focusChangeFromNotification(changeID: string) {
    if (detailUnloaded || !changeList.value.length) return;
    const change = changeList.value.find((item) => item.id === changeID);
    focusedChangeID.value = change?.id || "";
    if (change?.session_id && d.value?.sessions.some((session) => session.id === change.session_id)) {
      selectedSessionID.value = change.session_id;
    }
    changeCollapsed.value = false;
    await nextTick();
    if (detailUnloaded) return;
    const selector = change ? `#event-change-${change.id}` : "#event-recent-changes";
    const query = uni.createSelectorQuery();
    query.select(selector).boundingClientRect();
    query.select(".navbar").boundingClientRect();
    query.selectViewport().scrollOffset(() => {});
    query.exec(([target, nav, viewport]) => {
      if (detailUnloaded) return;
      if (target && nav && viewport) {
        uni.pageScrollTo({ scrollTop: Math.max(0, target.top + viewport.scrollTop - nav.height - 12), duration: 250 });
      } else {
        uni.pageScrollTo({ selector, duration: 250 });
      }
    });
  }

  /** 同一年省略年份，历史记录保留年份。 */
  function formatChangeTime(raw?: string) {
    if (!raw) return "";
    const d = new Date(raw);
    if (Number.isNaN(d.getTime())) return "";
    const pad = (n: number) => String(n).padStart(2, "0");
    const year = d.getFullYear() === new Date().getFullYear() ? "" : `${d.getFullYear()}-`;
    return `${year}${pad(d.getMonth() + 1)}-${pad(d.getDate())} ${pad(d.getHours())}:${pad(d.getMinutes())}`;
  }

  return { changeRows, changedKinds, focusedChangeID, changeCollapsed, loadChanges, focusChangeFromNotification };
}
