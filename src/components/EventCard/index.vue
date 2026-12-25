<!--
  EventCard  活动卡片（对齐首页精选卡片设计）
  ─────────────────────────────────────────────
  UI：外层色块（按偶像主题色）+ 白色圆角内层（标题 + tags）

  头部：多偶像叠加头像（最多3个）+ 偶像名 + 书签按钮
  内层：活动标题（单行 ellipsis）+ 城市/日期/类型 3 个胶囊（带图标）

  颜色规则：
    按「偶像主题色」取色 —— 一位偶像一个色，活动卡片外层色块用该偶像
    的浅色主题底，其偶像名/图标用配套深色 ink。偶像没配主题色时按
    artist_id 哈希从预设浅色板取，稳定不飘；连偶像都没有则中性灰。
    多偶像活动取 artists[0]（后端按 setlist_order 排序，即主偶像）。

  props:
    event          Event           后端返回的活动项
    variant        'list'|'swiper'|'flat' 默认 'list'；swiper 模式撑满 swiper-item；
                   flat 用于嵌在已有水平留白的容器里（如偶像详情页 .section-pad），
                   只保留垂直间距，避免与容器 margin 叠加成双重缩进

  emits:
    (e: 'select', id: number)      卡片被点击
-->
<template>
  <view
    class="event-card"
    :class="cardCls"
    :style="cardStyle"
    @click="$emit('select', event.id)"
  >
    <!-- 头部：偶像头像(叠加) + 偶像名 + 徽章 + 书签 -->
    <view class="event-card-head">
      <view class="artist-stack">
        <!-- 如果没有偶像，显示默认头像 -->
        <image
          v-if="!artists.length"
          class="artist-avatar artist-avatar--main"
          :src="defaultAvatar"
          mode="aspectFill"
          lazy-load
        />
        <!-- 有偶像时显示偶像头像 -->
        <image
          v-if="artists[0]"
          class="artist-avatar artist-avatar--main"
          :src="getArtistAvatarSrc(artists[0])"
          mode="aspectFill"
          lazy-load
          @error="markAvatarFailed(artists[0])"
        />
        <image
          v-if="artists[1]"
          class="artist-avatar artist-avatar--sub"
          :src="getArtistAvatarSrc(artists[1])"
          mode="aspectFill"
          lazy-load
          @error="markAvatarFailed(artists[1])"
        />
        <image
          v-if="artists[2]"
          class="artist-avatar artist-avatar--third"
          :src="getArtistAvatarSrc(artists[2])"
          mode="aspectFill"
          lazy-load
          @error="markAvatarFailed(artists[2])"
        />
      </view>
      <!-- 偶像名 + 场次徽标绑成一组：偶像名是 flex:1（省略号截断），
           徽标紧跟其后，避免被 flex 撑到最右边贴住书签按钮 -->
      <view class="head-info">
        <text
          class="artist-name"
          :style="artistNameStyle"
        >
        {{ artistLineText }}
        </text>
        <!-- 场次徽标：多场次（巡演）才显示。
             放在 head 区而不是 tags 行：tags 行已有 3 个胶囊，再加第 4 个会换行，
             卡片高度就不再恒定，虚拟列表（useVirtualList）的固定高度假设会失效。 -->
        <view
          v-if="sessionBadgeText"
          class="session-badge"
          :style="{ background: sessionBadgeBg, color: theme.ink }"
        >
          <text class="session-badge-text">{{ sessionBadgeText }}</text>
        </view>
      </view>
      <view class="head-actions">
        <!-- 订阅按钮：非终态（未结束/未取消）可订阅；已订阅的过期活动也保留书签以便退订移除 -->
        <view
          v-if="subscribable || isSubscribed"
          class="bookmark"
          :class="{ 'bookmark--on': isSubscribed }"
          hover-class="bookmark--hover"
          @click="onBookmarkTap"
        >
          <image
            class="bookmark-icon-img"
            :src="
              isSubscribed
                ? '/static/icons/subscribed.svg'
                : '/static/icons/subscribe_icon.svg'
            "
            mode="aspectFit"
          />
        </view>
      </view>
    </view>

    <!-- 白色内层：标题 + tags -->
    <view class="event-card-body">
      <text class="event-card-title">{{ event.title }}</text>
      <view class="event-card-tags">
        <view v-if="cityText" class="event-card-tag">
          <uni-icons type="location" size="13" :color="chipIconColor" />
          <text class="event-card-tag-text">{{ cityText }}</text>
        </view>        <view v-if="dateText" class="event-card-tag">
          <uni-icons type="calendar" size="13" :color="chipIconColor" />
          <text class="event-card-tag-text">{{ dateText }}</text>
        </view>
        <view v-if="typeText" class="event-card-tag">
          <uni-icons type="info" size="13" :color="chipIconColor" />
          <text class="event-card-tag-text">{{ typeText }}</text>
        </view>
      </view>
    </view>
  </view>
</template>

<script setup lang="ts">
import { computed } from "vue";
import { useI18n } from "vue-i18n";

const { t } = useI18n();
import type { Event } from "@/types/event";
import { formatCity } from "@/constants/cities";
import { EVENT_TYPE_LABEL } from "@/constants/eventMeta";
import { useEventStatus } from "@/composables/useEventStatus";
import { resolveArtistTheme, withAlpha } from "@/constants/artistTheme";
import { useSubscribeStore } from "@/stores/subscribe";
import { useUserStore } from "@/stores/user";
import { getArtistAvatarSrc, markAvatarFailed } from "@/utils/avatar";
import { stopProp } from "@/utils/event";

const props = defineProps<{
  event: Event;
  variant?: "list" | "swiper" | "flat";
  /**
   * 偶像详情页专用：当前浏览的偶像。传入后卡片取色以该偶像为准，
   * 而非活动主偶像（artists[0]）。
   * 多偶像活动（如痛仰乐队 + 高虎）在高虎详情页应显示高虎的色，
   * 传空则回退到 artists[0]，行为与首页/列表页一致。
   */
  themeArtistId?: string;
  /** 与 themeArtistId 配对：当前偶像的 theme_color，可为空表示走哈希兜底 */
  themeColor?: string;
}>();

defineEmits<{
  (e: "select", id: number): void;
}>();

const subscribeStore = useSubscribeStore();
const userStore = useUserStore();

// ── variant ──
const variantCls = computed(() => props.variant || "list");

// ── 偶像 ──
// 活动没有挂任何偶像时的占位图。这里拿不到 type/gender，
// 只能落到统一入口的男性兜底（getArtistAvatarSrc() 无参 = avatarKind() 的 else 分支）。
const defaultAvatar = getArtistAvatarSrc();

interface ArtistItem {
  artist_id?: string;
  artist_name?: string;
  name?: string;
  avatar_url?: string;
  type?: string;
  gender?: string;
  /** 后端 artists.theme_color，空串表示未配置 */
  theme_color?: string;
}
const artists = computed<ArtistItem[]>(
  () => (props.event as any).artists || [],
);

// ── 颜色系统 ──
// 主题色跟着偶像走：后台配了就用配的，没配就按 artist_id 哈希取预设浅色板，
// 保证同一个偶像出现在列表 / 首页 swiper / 偶像详情 / 活动详情里都是同一个色。
// 偶像详情页传 themeArtistId，优先用「当前浏览的偶像」；其他场景取 artists[0]
// （后端已按 setlist_order 排序，即主偶像）。
const theme = computed(() => {
  if (props.themeArtistId) {
    return resolveArtistTheme(props.themeColor, props.themeArtistId);
  }
  return resolveArtistTheme(
    artists.value[0]?.theme_color,
    artists.value[0]?.artist_id,
  );
});

// 胶囊图标：与偶像名同色系（浅底上的深色前景）
const chipIconColor = computed(() => theme.value.ink);

// ── 渲染用样式/类名 ──
// 模板里直接写 :class="[...]" / :style="{...}" 会在每次重渲染时新建数组与对象，
// 让 Vue 无法做引用比对短路。列表页重渲染频繁（见 useVirtualList），
// 这里预先算好并缓存，渲染时只传稳定引用。
const cardCls = computed(() => [`event-card--${variantCls.value}`]);
const cardStyle = computed(() => ({ background: theme.value.base }));
const artistNameStyle = computed(() => ({
  marginLeft: artists.value.length > 1 ? "8%" : "0",
  color: theme.value.ink,
}));

const artistLineText = computed(() => {  const list = artists.value;
  if (!list.length) return "";
  if (list.length <= 2)
    return list.map((a) => a.artist_name || a.name || "").join("、");
  return `${list[0].artist_name || list[0].name}、${list[1].artist_name || list[1].name}…`;
});

// ── 信息文本 ──

/**
 * 场次数。
 *
 * 用后端下发的 session_count，不用 sessions.length：
 * 后端按列表的 city/country 过滤 sessions，首页「本地」视图就是按城市筛，
 * 15 场巡演过滤后只剩 1 条，用 sessions.length 会显示成「共 1 场」。
 * session_count 缺失时（老缓存 / 偶像详情页等未下发该字段的接口）退回 sessions.length。
 */
const sessionCount = computed(() => {
  const n = props.event.session_count;
  if (typeof n === "number" && n > 0) return n;
  return props.event.sessions?.length || 0;
});

/**
 * 场次徽标文案。
 *
 * 只有多场次才显示：单场次活动标「共 1 场」是噪音。
 * 「共 N 场」用的是中文计数习惯（N 场），不写「场次 N」以免与详情页的
 * 「场次 1 / 场次 2」标签混淆（那边是导航序号，这边是总量）。
 */
const sessionBadgeText = computed(() => {
  const n = sessionCount.value;
  if (n <= 1) return "";
  return t("card.sessions", { n });
});

/** 徽标底色：主题色的极浅色调，与卡片外层底色区分开 */
const sessionBadgeBg = computed(() => withAlpha(theme.value.ink, 0.12));

/**
 * 城市胶囊文案。
 *
 * 巡演活动显示「城市·N城」，如「北京·23城」：
 * 只写「多城·23城」丢掉了最关键的信息 —— 用户最先关心的是「我这边有没有」。
 *
 * 城市取值优先级：
 *   1. sessions[0].city —— 后端按列表的 city 筛选过 sessions，所以在首页
 *      「本地」视图里它就是**用户定位所在的城市**（列表既然按我的城市筛了，
 *      这个活动必然在我这城有场次）。无筛选时它是时间上最早那一场的城市。
 *   2. event.city —— 偶像详情接口不返回 sessions，只能靠后端下发的全量首城。
 */
const cityText = computed(() => {
  const cityCount = props.event.city_count ?? 0;
  const en = props.event.sessions?.[0]?.city || props.event.city || "";
  const city = en ? formatCity(en) : "";
  if (cityCount > 1)
    return city
      ? t("subs.cityWithName", { name: city, count: cityCount })
      : t("subs.cityCountOnly", { count: cityCount });
  return city;
});

/**
 * 日期胶囊。
 *
 * 口径与「共 N 场」「多城」徽标保持一致 —— 都描述**整个活动**，不是列表
 * 筛选后落在当前城市的那一场：
 *   · 城市筛选下后端的 sessions 只含该城场次，用它算日期会得出「北京 12-18」，
 *     而徽标却写「共 15 场 / 多城·15城」→ 自相矛盾；
 *   · 所以优先用后端下发的 first_event_date / last_event_date（真实场次日期，
 *     不受筛选影响）。
 * 老缓存 / 未下发该字段的接口（偶像详情、订阅页）退回 sessions 的日期跨度，
 * 再退回 events.start_date / end_date（后者由后台 SyncEventDates 回写，存在陈旧值）。
 */
const dateText = computed(() => {
  const first = props.event.first_event_date;
  const last = props.event.last_event_date;
  if (first) {
    const s = String(first).slice(0, 10);
    const e = last ? String(last).slice(0, 10) : "";
    return formatDateRange(s, e);
  }

  const dates = (props.event.sessions || [])
    .map((s) => s.event_date)
    .filter((d): d is string => !!d)
    .map((d) => String(d).slice(0, 10))
    .sort();
  if (dates.length) {
    const s = dates[0];
    const e = dates.length > 1 ? dates[dates.length - 1] : "";
    return formatDateRange(s, e);
  }

  const sd = props.event.start_date;
  if (!sd) return "";
  const s = String(sd).slice(0, 10);
  const ed = props.event.end_date ? String(props.event.end_date).slice(0, 10) : "";
  return formatDateRange(s, ed);
});

/** YYYY-MM-DD 区间格式化：同年省略年份、起止同日只留一天 */
function formatDateRange(s: string, e: string): string {
  if (!e || e === s) return s; // 单日：保留完整 YYYY-MM-DD
  // 同年范围：省略年份 → MM-DD ~ MM-DD（节省空间，避免换行）
  if (s.slice(0, 4) === e.slice(0, 4)) return `${s.slice(5)} ~ ${e.slice(5)}`;
  return `${s} ~ ${e}`; // 跨年：保留完整日期
}

const typeText = computed(
  () => EVENT_TYPE_LABEL[props.event.type] || props.event.type || "",
);

// ── 可订阅判定（规则收敛到 useEventStatus）──
// 主卡片不显示状态徽章：已排期/定档/取消/售票中是**场次**运营态，
// 活动卡片的右上角只留给「共 N 场」徽标和订阅书签，状态徽章只在详情页展示。
const { subscribable } = useEventStatus(computed(() => props.event));

const isSubscribed = computed(() =>
  subscribeStore.isEventSubscribed(props.event.id),
);

/**
 * 收藏按钮：点它**不能**同时触发卡片跳转。
 *
 * ⚠️ uni-app App 端不支持 `.stop` 修饰符（编译产物里 `withModifiers` 0 次），
 * 模板上原来的 `@click.stop="onBookmarkTap"` 等于没写 stop ⇒ 点收藏会连带
 * 点到卡片 → 跳到活动详情。改用 stopProp 手动挡。详见 utils/event.ts。
 */
const onBookmarkTap = stopProp(async () => {
  userStore.requireLogin({
    dismissible: true,
    reason: "event_card_subscribe",
    onSuccess: async () => {
      try {
        const nowOn = await subscribeStore.toggleEvent(props.event.id);
        uni.showToast({
            title: nowOn ? t("artists.subscribed") : t("artists.unsubscribed"),
            icon: "success",
          });
      } catch (e: any) {
        uni.showToast({ title: e?.message || t("subs.opFailed"), icon: "none" });
      }
    },
  });
});
</script>

<style scoped>
/* ── 基础 ── */
.event-card {
  border-radius: 40rpx;
  padding: 20rpx 20rpx;
  box-shadow: 0 6rpx 20rpx rgba(0, 0, 0, 0.06);
  overflow: hidden;
  box-sizing: border-box;
}

/* list 模式：有外边距，高度自适应 */
.event-card--list {
  margin: 24rpx 30rpx 0;
}

/* swiper 模式：撑满 swiper-item，无外边距 */
.event-card--swiper {
  margin: 24rpx 30rpx 0;
  height: calc(100% - 24rpx);
  display: flex;
  flex-direction: column;
}

/* flat 模式：嵌在已经有水平留白的容器里用（偶像详情页的 .section-pad）。
   list 模式自带 margin: 0 30rpx，套在 .section-pad(margin: 0 30rpx) 里会
   变成左右各 60rpx，卡片比首页/列表页明显窄一圈。这里只保留垂直间距。 */
.event-card--flat {
  margin: 24rpx 0 0;
}

/* ── 头部 ── */
.event-card-head {
  display: flex;
  align-items: center;
  gap: 14rpx;
  margin-bottom: 16rpx;
}

/* 多偶像叠加头像 */
.artist-stack {
  position: relative;
  display: flex;
  align-items: center;
  width: 60rpx;
  height: 60rpx;
  flex-shrink: 0;
}
.artist-avatar {
  width: 60rpx;
  height: 60rpx;
  border-radius: 50%;
  /* 底色已变浅，rgba(255,255,255,.6) 几乎看不出头像边界，提到 .85 */
  background: rgba(255, 255, 255, 0.85);
  border: 3rpx solid #fff;
  position: absolute;
  top: 0;
}
.artist-avatar--main {
  left: 0;
  z-index: 3;
}
.artist-avatar--sub {
  left: 28rpx;
  z-index: 2;
}
.artist-avatar--third {
  left: 56rpx;
  z-index: 1;
}

.artist-name {
  flex: 1;
  min-width: 0;
  font-size: 26rpx;
  font-weight: 600;
  /* 底色已改为浅色主题底，白字不可读；实际颜色由内联 theme.ink 覆盖 */
  color: #333;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}

/* 偶像名 + 场次徽标 */
.head-info {
  flex: 1;
  min-width: 0;
  display: flex;
  align-items: center;
  gap: 10rpx;
}

.head-actions {
  display: flex;
  align-items: center;
  gap: 14rpx;
  flex-shrink: 0;
}

/* 场次徽标：多场次（巡演）才出现 */
.session-badge {
  flex-shrink: 0;
  border-radius: 20rpx;
  padding: 4rpx 14rpx;
}
.session-badge-text {
  font-size: 20rpx;
  font-weight: 500;
  line-height: 1.3;
}

/* 书签按钮 */
.bookmark {
  width: 60rpx;
  height: 60rpx;
  border-radius: 50%;
  display: flex;
  align-items: center;
  justify-content: center;
  flex-shrink: 0;
  transition: opacity 0.15s;
}
.bookmark--hover {
  opacity: 0.7;
}
.bookmark-icon-img {
  width: 100%;
  height: 100%;
}

/* ── 白色内层 ── */
.event-card-body {
  height: 50%;
  background: #fff;
  border-radius: 18rpx;
  padding: 24rpx 26rpx 22rpx;
  border: 1rpx solid #ececec;
  box-shadow: 0 5rpx 15rpx rgba(0, 0, 0, 0.05);
  display: flex;
  flex-direction: column;
  justify-content: center;
  /* list 模式：高度自适应，底部保留间距 */
  margin-bottom: 0;
}

.event-card-title {
  display: block;
  font-size: 28rpx;
  font-weight: 600;
  color: rgba(35, 34, 39, 1);
  line-height: 1.4;
  margin-bottom: 18rpx;
  white-space: nowrap;
  overflow: hidden;
  text-overflow: ellipsis;
}

.event-card-tags {
  display: flex;
  flex-wrap: wrap;
  gap: 12rpx;
}
.event-card-tag {
  display: inline-flex;
  align-items: center;
  gap: 6rpx;
  background: #f5f5f7;
  border-radius: 24rpx;
  padding: 8rpx 18rpx;
}
.event-card-tag-text {
  font-size: 22rpx;
  color: rgba(51, 51, 51, 1);
}
</style>
