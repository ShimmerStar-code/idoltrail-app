import { computed, type Ref } from "vue";
import { openExternalUrl } from "@/utils/openExternal";
import { shareApp } from "@/utils/share";
import { eventShareURL, positiveRouteID } from "@/utils/eventShare";
import { track } from "@/utils/analytics";
import { ANALYTICS_EVENTS } from "@/constants/analytics";
import { formatCity } from "@/constants/cities";
import type { EventDetail, EventSession } from "@/types/event";

/** 分享所选场次，购票入口来自活动本身。 */
export function useEventActions(
  d: Readonly<Ref<EventDetail | null>>,
  currentSession: Readonly<Ref<EventSession | null>>,
  validArtists: Readonly<Ref<{ artist_name?: string }[]>>,
) {
  /** 拼分享文案：活动标题 + 阵容 + 开演时间 + 城市 */
  function buildShareText(): string {
    const ev = d.value;
    if (!ev) return "";
    const artists = validArtists.value
      .map((a) => a.artist_name)
      .filter(Boolean)
      .join("、");
    const sess = currentSession.value;
    const time = sess?.times?.[0];
    const datePart = time?.event_date ? String(time.event_date).slice(0, 10) : "";
    const startTime = time?.start_time ? String(time.start_time).slice(0, 5) : "";
    return [
      ev.title,
      artists ? `演出阵容：${artists}` : "",
      datePart
        ? `开演时间：${datePart}${startTime ? " " + startTime : ""}`
        : "",
      sess?.city ? `举办城市：${formatCity(sess.city)}` : "",
      "",
    ]
      .filter(Boolean)
      .join("\n");
  }

  function onShare() {
    const ev = d.value;
    if (!ev) return;
    const url = eventShareURL(ev.id, positiveRouteID(currentSession.value?.id));
    const text = buildShareText();
    uni.showActionSheet({
      itemList: ["分享给好友", "复制活动信息"],
      success: (res) => {
        if (res.tapIndex === 0) {
          track(ANALYTICS_EVENTS.SHARE_CLICK, { event_id: ev.id, channel: "friend" });
          shareApp({
            title: ev.title,
            summary: text,
            url,
          });
        } else {
          track(ANALYTICS_EVENTS.SHARE_CLICK, { event_id: ev.id, channel: "copy" });
          uni.setClipboardData({
            data: [text, url].filter(Boolean).join("\n"),
            success: () =>
              uni.showToast({ title: "活动信息已复制", icon: "success" }),
            fail: () =>
              uni.showToast({ title: "复制失败，请稍后再试", icon: "none" }),
          });
        }
      },
      fail: () => {
        /* 用户取消 */
      },
    });
  }

  // ---- 购票 ----
  // 名称与链接都非空才算一条可用入口：只渲染名称会让用户点到一个没反应的地方
  const ticketList = computed(() =>
    (d.value?.tickets ?? []).filter((t) => !!t.name?.trim() && !!t.url?.trim())
  );

  function goTicket(t: { name: string; url: string }) {
    openExternalUrl(t.url, `购票链接（${t.name}）`);
  }


  return { onShare, ticketList, goTicket };
}
