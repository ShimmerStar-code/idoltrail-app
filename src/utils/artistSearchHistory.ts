// 偶像搜索相关的本地记录（偶像页 + 情报上报里挑偶像时共用）。
//
// 为什么要单独一份，而不是复用 utils/searchHistory.ts：
//   · 那份是**全局**搜索历史（首页搜活动/偶像/场馆都往里写），
//     混进「偶像搜索历史」会把活动名、场馆名也显示成偶像的搜索词；
//   · 上限也不同：全局历史 10 条就够，偶像搜索要 20 条
//     （用户常反复找同一批巡演偶像，20 条能覆盖好几轮）。
//
// 两份记录：
//   1. 搜索词历史（getArtistSearchHistory）—— 与偶像页搜索框配套；
//   2. 最近添加过的偶像（getRecentArtistPicks）—— 一键快速添加，
//      上报时经常要给同一个活动加同一位偶像，重新搜一遍太费事。
//
// 与 utils/searchHistory.ts 的约定保持一致：
//   私有 KEY + fans: 前缀 + get/add/remove/clear 三件套。

const KEY_ARTIST_SEARCH_HISTORY = "fans:search:artist:history";
const KEY_ARTIST_RECENT_PICKS = "fans:pick:artist:recent";

/**
 * 历史条数上限。
 *
 * 偶像搜索是**重复性**操作（同一批巡演偶像会反复被搜），
 * 10 条很快就顶掉真正想找的那个 ⇒ 放到 20 条。
 */
export const ARTIST_SEARCH_HISTORY_MAX = 20;

/** 最近添加过的偶像的条数上限（同上） */
export const ARTIST_RECENT_PICKS_MAX = 20;

export interface ArtistSearchHistoryItem {
  /** 原始关键词，展示与回填都用它 */
  q: string;
  /** 写入时间戳（ms），仅用于按时间排序 */
  at: number;
}

/** 最近添加过的偶像 */
export interface RecentArtistPick {
  id: string;
  name: string;
  /** 副标题（国别 · 类型），展示用 */
  subtitle?: string;
  at: number;
}

/**
 * storage 里的数据不可信：可能来自旧版本结构、手工改过、或被别的代码写坏。
 * 这里逐项校验形状，坏数据直接丢弃而不是让调用方拿到 undefined 上再炸。
 */
function readRaw<T>(key: string, isValid: (it: unknown) => boolean, normalize: (it: any) => T): T[] {
  try {
    const raw = uni.getStorageSync(key);
    if (!Array.isArray(raw)) return [];
    return raw.filter(isValid).map(normalize);
  } catch {
    // storage 不可用（隐私模式等）时按「无历史」处理，不能让搜索页直接崩
    return [];
  }
}

function writeRaw(key: string, list: unknown[]): void {
  try {
    uni.setStorageSync(key, list);
  } catch {
    // 写失败（配额满）时静默降级：搜索本身不受影响，只是历史不更新
  }
}

/** 按小写比较，避免 "YOASOBI" 和 "yoasobi" 在历史里各占一行 */
function sameKeyword(a: string, b: string): boolean {
  return a.trim().toLowerCase() === b.trim().toLowerCase();
}

/* ── 搜索词历史 ────────────────────────────────────────────────── */

/** 读取历史，按写入时间倒序（最新在前） */
export function getArtistSearchHistory(): ArtistSearchHistoryItem[] {
  const list = readRaw<ArtistSearchHistoryItem>(
    KEY_ARTIST_SEARCH_HISTORY,
    (it) => !!it && typeof it === "object" && typeof (it as ArtistSearchHistoryItem).q === "string",
    (it) => ({ q: it.q, at: typeof it.at === "number" ? it.at : 0 }),
  );
  return list.sort((a, b) => b.at - a.at).slice(0, ARTIST_SEARCH_HISTORY_MAX);
}

/**
 * 记录一次搜索：同关键词去重并置顶，超过上限丢最旧的。
 *
 * 只应在「用户确实发起了一次搜索」时调用（回车 / 点进某条结果），
 * 不能挂在输入防抖上 —— 否则 "Y"、"YO"、"YOA" 每个中间态都会进历史。
 */
export function addArtistSearchHistory(keyword: string): void {
  const q = keyword.trim();
  if (!q) return;
  const next = [{ q, at: Date.now() }, ...getArtistSearchHistory().filter((it) => !sameKeyword(it.q, q))];
  writeRaw(KEY_ARTIST_SEARCH_HISTORY, next.slice(0, ARTIST_SEARCH_HISTORY_MAX));
}

/** 删除单条 */
export function removeArtistSearchHistory(keyword: string): void {
  writeRaw(
    KEY_ARTIST_SEARCH_HISTORY,
    getArtistSearchHistory().filter((it) => !sameKeyword(it.q, keyword)),
  );
}

/** 清空全部搜索词历史 */
export function clearArtistSearchHistory(): void {
  try {
    uni.removeStorageSync(KEY_ARTIST_SEARCH_HISTORY);
  } catch {
    // 同上，清不掉就当没历史，不阻断交互
  }
}

/* ── 最近添加过的偶像 ──────────────────────────────────────────── */

/** 读取最近添加过的偶像（最新在前） */
export function getRecentArtistPicks(): RecentArtistPick[] {
  const list = readRaw<RecentArtistPick>(
    KEY_ARTIST_RECENT_PICKS,
    (it) => !!it && typeof it === "object" && typeof (it as RecentArtistPick).id === "string",
    (it) => ({
      id: it.id,
      name: typeof it.name === "string" ? it.name : "",
      subtitle: typeof it.subtitle === "string" ? it.subtitle : "",
      at: typeof it.at === "number" ? it.at : 0,
    }),
  );
  return list.sort((a, b) => b.at - a.at).slice(0, ARTIST_RECENT_PICKS_MAX);
}

/**
 * 记一笔「刚添加过的偶像」。
 *
 * ⚠️ 只记**库里已有**的偶像（id 非空）：本地新建的偶像还没落库，
 *    运营核实通过前 id 是空的，记下来下次点会找不到人。
 */
export function addRecentArtistPick(pick: { id: string; name: string; subtitle?: string }): void {
  if (!pick.id) return;
  const next = [
    { id: pick.id, name: pick.name, subtitle: pick.subtitle || "", at: Date.now() },
    ...getRecentArtistPicks().filter((it) => it.id !== pick.id),
  ];
  writeRaw(KEY_ARTIST_RECENT_PICKS, next.slice(0, ARTIST_RECENT_PICKS_MAX));
}

/** 清空最近添加记录 */
export function clearRecentArtistPicks(): void {
  try {
    uni.removeStorageSync(KEY_ARTIST_RECENT_PICKS);
  } catch {
    // 同上，清不掉就当没记录，不阻断交互
  }
}
