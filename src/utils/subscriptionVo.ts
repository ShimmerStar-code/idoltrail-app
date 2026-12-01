// 订阅接口的 EventCardVO → Event 适配器（P1-4）。
//
// subscribe/index.vue 与 subscribe/city-events.vue 原先各抄一份 voToEvent，
// 注释里互相写着「保持一致」—— 保持一致靠的却是手工，已经漂移过一次
// （type 曾按 theme_color 反推，两端颜色对不上）。现在收敛到这一个文件。
//
// ⚠️ idoltrail-app 与 idoltrail-wechat 的这份文件必须逐字节一致，
//    由 scripts/check-event-contract.mjs 锁住。
import type { Event } from "@/types/event";
import type { EventCardVO } from "@/types/subscription";

/** EventCardVO → Event 适配，供 EventCard 消费 */
export function voToEvent(vo: EventCardVO): Event {
  return ({
    id: vo.event.id,
    title: vo.event.title,
    type: vo.event.type || "",   // 直接用后端传来的 events.type，不再用 theme_color 反推
    status: vo.event.status || "", // 可见性状态（DRAFT/PUBLISHED）
    // 有效态（按场次聚合）必须透传：EventCard 的「售票中/已售罄/已结束」徽章与
    // 可订阅判定都以它为准，不能让前端自己从 status 猜。
    effective_status: vo.event.effective_status,
    poster_url: vo.event.poster_url,
    start_date: vo.event.start_date,
    end_date: vo.event.end_date,
    // 场次统计：巡演活动在这里要显示「共 N 场」，
    // sessions 是前端用 brief.city 伪造的单场（后端只下发首场城市），
    // 所以统计必须走后端下发的 session_count，不能用 sessions.length。
    session_count: vo.event.session_count,
    city_count: vo.event.city_count,
    first_event_date: vo.event.first_event_date,
    last_event_date: vo.event.last_event_date,
    sessions: vo.event.city
      ? ([{ city: vo.event.city, event_date: vo.event.start_date }] as any)
      : [],
    artists: vo.event.artist
      ? ([
          {
            // artist_id 与 theme_color 都要传：EventCard 的取色靠这两者，
            // 缺失任一个都会退化成中性灰（运营未配 theme_color 时靠 id 哈希兜底）
            artist_id: vo.event.artist.id,
            artist_name: vo.event.artist.name,
            avatar_url: vo.event.artist.avatar_url,
            theme_color: vo.event.artist.theme_color,
          },
        ] as any)
      : [],
    genres: vo.event.genre ? ([{ genre_code: vo.event.genre }] as any) : [],
  } as unknown) as Event;
}
