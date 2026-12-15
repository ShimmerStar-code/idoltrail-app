<!--
  pages/home/index  首页（演出）
  ─────────────────────────────────────────────
  设计目标：**首屏即内容**。

  旧版首页滚到底只有分类入口，没有任何一条具体活动 ——
  装 App 的用户想看的是「最近有什么演出」，却必须点两三层才能看到。
  这是「安装后大量卸载」的主要成因之一。

  新版结构（自上而下）：
    1. 城市行 + 友人帐 + 通知铃铛
    2. 搜索框（聚焦后展开历史 / 热门词面板）
    3. 区域 tab（本地/全国/全球）+ 排序胶囊 + 分类入口
    4. 个性化入口行（登录转化钩子）
    5. **近期活动 feed**：按开演日期排序的纵向活动流（scroll-view + 窗口化）
    6. 分类抽屉（类型 / 标签），点开是底部弹层，不占首屏空间

  关键取舍：
    · 排序默认 date_ASC（即将开始）—— 后端此前只有 created_at DESC（最近录入），
      用户看到的是「最近录入的几条」而不是「最近要开演的几场」，首屏与心智完全不符。
    · 定位成功后自动切到「本地」并重拉 —— 旧版定位成功只改文案、请求仍是全球，
      顶部写着「北京」内容却是全球的，用户会判定定位坏了。
    · 首页数据走独立的 homeStore —— 旧版与活动列表页共用 store.list，
      两边互相覆盖，首页拿到的往往是列表页那套筛选下的几十条。
-->
<template>
  <PageLayout>
    <page-meta :page-style="searchActive || cityPickerVisible ? 'overflow: hidden' : ''" />
    <view class="page">
      <!-- ── 固定头部 ─────────────────────────────────────────── -->
      <view class="head home-head" :style="{ paddingTop: statusBarHeight + 'px' }">
        <view class="head-row">
          <view class="city-row" @click="showCityPicker">
            <text class="city-name">{{ displayCity }}</text>
            <image class="city-arrow" src="/static/icons/arrow-down.svg" mode="aspectFit" />
          </view>
          <view class="head-actions">
            <!-- 友人帐入口：让用户从首页一眼就能进排行榜 -->
            <view class="rank-btn" @click="goRanking">
              <image class="rank-btn__icon" src="/static/icons/rank_icon.svg" mode="aspectFit" />
              <text class="rank-btn__text">{{ t("home.ranking") }}</text>
            </view>
            <view class="notice-btn" @click="toggleNotifPanel">
              <image class="notice-icon" src="/static/icons/notice.svg" mode="aspectFit" />
              <view v-if="notifStore.hasUnread" class="notice-badge">
                <text class="notice-badge-text">{{ notifStore.badgeText }}</text>
              </view>
            </view>
          </view>
        </view>

        <view class="search-bar" :class="{ 'search-bar--active': searchActive }">
          <uni-icons type="search" size="16" color="#999" />
          <!--
            输入框必须**常驻** DOM：试过用 v-if 在关闭时移除它，
            但 App 端原生 EditText 的视图不会被立刻回收，
            残留的原生控件继续吃掉整条搜索框区域的点击 →
            既没有 focus 事件、也点不到下面的热区，搜索框直接变成死区。
          -->
          <input
            class="search-input"
            v-model="searchKeyword"
            :placeholder="t('home.searchPlaceholder')"
            placeholder-class="search-placeholder-cls"
            :focus="searchActive"
            @focus="onSearchFocus"
            @input="onSearchInput"
            @confirm="onSearchConfirm"
            confirm-type="search"
          />
          <text v-if="searchActive" class="search-close" @click="closeSearch">✕</text>
        </view>

        <!-- 区域 tab + 排序 + 分类入口 -->
        <!-- 搜索面板展开时隐藏：它在 .head 内、z-index 高于搜索面板，
             不藏会与「热门搜索」面板叠在一起（见 searchPanelOpen）。 -->
        <view v-if="!searchPanelOpen" class="filter-bar">
          <view class="region-left">
            <view
              v-for="(r, i) in regions"
              :key="i"
              class="region-item"
              :class="{
                'region-item--active': activeRegion === i,
                'region-item--disabled': i === 0 && locating,
              }"
              @click="onRegionChange(i)"
            >
              <text class="region-text">{{ r }}</text>
              <view v-if="activeRegion === i" class="region-indicator" />
            </view>
          </view>
          <view class="filter-right">
            <!-- 「全球」tab 的排序固定为「著名城市优先」，选别的排序无效 → 不给入口 -->
            <view v-if="activeRegion !== 2" class="sort-btn" @click="pickSort">
              <text class="sort-btn__text">{{ sortLabel }}</text>
              <image class="sort-btn__arrow" src="/static/icons/arrow-down.svg" mode="aspectFit" />
            </view>
            <view class="cat-btn" @click="catSheetVisible = true">
              <uni-icons type="list" size="14" color="#666" />
              <text class="cat-btn__text">{{ t("home.category") }}</text>
            </view>
          </view>
        </view>

        <!-- 个性化入口行：登录转化钩子 -->
        <view v-if="!searchPanelOpen" class="personal-bar" @click="goSubscribe">
          <view class="personal-icon-wrap">
            <image class="personal-icon" src="/static/icons/notice.svg" mode="aspectFit" />
          </view>
          <view class="personal-text">
            <text class="personal-title">{{ personalTitle }}</text>
            <text class="personal-sub">{{ personalSub }}</text>
          </view>
          <uni-icons type="right" size="8" color="#999" />
        </view>
      </view>

      <!-- ── 活动 feed（scroll-view + 窗口化） ─────────────────── -->
      <scroll-view
        scroll-y
        class="feed-scroll"
        :style="{ height: scrollHeight + 'px' }"
        :scroll-into-view="scrollAnchorId"
        refresher-enabled
        :refresher-triggered="refreshing"
        @refresherrefresh="onRefresh"
        @scroll="onVirtualScroll"
        @scrolltolower="onFeedLower"
      >
        <view id="feed-top" class="feed-head">
          <text class="feed-title">{{ feedTitle }}</text>
          <text class="feed-more" @click="goEventList">{{ t("home.viewAll") }}</text>
        </view>

        <!--
          系统推送提醒入口。

          ⚠️ 为什么放这里而不是头部（.head）：
            .head 是 flex-shrink:0 的固定头部，塞卡片会永久挤压首屏 feed。
          ⚠️ 为什么「已开启」就隐藏：
            入口在未订阅时是「提醒用户去开」的转化位；用户开了之后
            通知栏有通知、铃铛有未读数，入口继续占位只是噪音
            ⇒ 只在个人中心保留「管理提醒」入口。
        -->
        <PushRemindEntry ref="pushRemindEntryRef" hide-when-satisfied />

        <template v-if="homeStore.loading && !feedEvents.length">
          <EventCardSkeleton v-for="i in 4" :key="`sk-${i}`" />
        </template>

        <template v-else-if="feedEvents.length">
          <view :style="{ height: topSpacer + 'px' }" />
          <view v-for="row in visibleItems" :key="row.key" class="vl-item">
            <EventCard :event="row.item" @select="toDetail" />
          </view>
          <view :style="{ height: bottomSpacer + 'px' }" />
          <view class="feed-footer">
            <text v-if="homeStore.loadingMore" class="feed-footer-text">{{ t("common.loading") }}</text>
            <text v-else-if="!homeStore.hasMore" class="feed-footer-text">{{ t("common.noMore") }}</text>
          </view>
        </template>

        <!-- 错误态：接口失败 ≠ 这个城市没有演出。
             必须与下面的空态分开，否则断网时用户会以为「本地没活动」，
             还会去点「看全国活动 / 换个城市」——治错了病。 -->
        <view v-else-if="homeStore.error" class="empty">
          <text class="empty-icon">📡</text>
          <text class="empty-text">{{ homeStore.error }}</text>
          <view class="empty-actions">
            <view class="empty-btn empty-btn--primary" @click="reloadFeed()">
              <text class="empty-btn__text">{{ t("common.reload") }}</text>
            </view>
          </view>
        </view>

        <!-- 空态：给三条出路，而不是一句「暂无活动」 -->
        <view v-else class="empty">
          <text class="empty-icon">🎪</text>
          <text class="empty-text">{{ emptyTitle }}</text>
          <text class="empty-hint">{{ t("home.emptyHint") }}</text>
          <view class="empty-actions">
            <view class="empty-btn empty-btn--primary" @click="showAllCn">
              <text class="empty-btn__text">{{ t("home.emptyNational") }}</text>
            </view>
            <view class="empty-btn" @click="showCityPicker">
              <text class="empty-btn__text">{{ t("home.emptyChangeCity") }}</text>
            </view>
            <view class="empty-btn" @click="goSubmit">
              <text class="empty-btn__text">{{ t("home.emptySubmit") }}</text>
            </view>
          </view>
        </view>
      </scroll-view>

      <!-- ── 浮层 ─────────────────────────────────────────────── -->
      <CityPicker
        :visible="cityPickerVisible"
        :selected-city="activeRegion === 0 ? currentCity : ''"
        @update:visible="cityPickerVisible = $event"
        @select="onCitySelect"
      />

      <!-- 分类抽屉（类型 / 标签） -->
      <CategorySheet :visible="catSheetVisible" @close="catSheetVisible = false" />

      <!-- 搜索遮盖层：暗色全屏背景 -->
      <view
        v-if="searchKeyword || showSearchPanel"
        class="search-backdrop"
        @click="closeSearch"
        @touchmove="onBackdropTouchmove"
      />
      <!--
        搜索面板容器。

        结构要点（三处都是踩出来的）：
        1. 暗色遮罩 backdrop 绑了 closeSearch，但它 z-index 比面板低 →
           面板必须**按内容高度自适应**，不能铺满，遮罩才有裸露的部分可点；
        2. 原生 scroll-view 会吃掉触摸，事件不冒泡到外层 view →
           「点空白关闭」只能交给没有子元素的 backdrop；
        3. 面板内容区再包一层 @click.stop，让「点搜索结果/热门词」仍算选中。

        之前 .search-mask 是 fixed + bottom:0（铺满整屏），
        于是每一块空白都落在 scroll-view 上 → 点了没反应，只能点 ✕。
      -->
      <view
        v-if="searchKeyword || showSearchPanel"
        class="search-layer"
        :style="{ top: headerBottom + 'px' }"
      >
        <scroll-view scroll-y class="search-mask" @touchmove="onSearchMaskTouchmove">
          <!-- 内容区阻断冒泡：点搜索结果 / 热门词是「选中」，不该被当成「点空白关闭」 -->
          <view class="search-mask-content" @click="onSearchContentClick">
            <SearchOverlay
              v-if="searchKeyword"
              :keyword="searchKeyword"
              @navigate="onSearchResultTap"
            />
            <SearchSuggest
              v-else
              :history="searchHistory"
              :hot-words="hotWords"
              :hot-artists="hotArtists"
              @pick-history="onHistoryTap"
              @pick-hot="onHotTap"
              @clear-history="onClearHistory"
            />
          </view>
        </scroll-view>
      </view>

      <!-- 通知面板 -->
      <NotificationPanel
        :visible="showNotifPanel"
        :panel-top="noticeBtnTop"
        @close="showNotifPanel = false"
      />
    </view>
  </PageLayout>
</template>

<script setup lang="ts">
import PageLayout from "@/components/PageLayout/index.vue";
import SearchOverlay from "@/components/SearchOverlay/index.vue";
import SearchSuggest from "@/components/SearchSuggest/index.vue";
import CategorySheet from "@/components/CategorySheet/index.vue";
import EventCard from "@/components/EventCard/index.vue";
import EventCardSkeleton from "@/components/EventCard/Skeleton.vue";
import NotificationPanel from "@/components/NotificationPanel/index.vue";
import PushRemindEntry from "@/components/PushRemindEntry/index.vue";
import CityPicker from "@/components/CityPicker/index.vue";
import { useHomeStore } from "@/stores/home";
import { useArtistStore } from "@/stores/artist";
import { useSearchStore } from "@/stores/search";
import { useSubscribeStore } from "@/stores/subscribe";
import { useUserStore } from "@/stores/user";
import { useNotificationStore } from "@/stores/notification";
import { useHotStore } from "@/stores/hot";
import {
  getSearchHistory,
  addSearchHistory,
  clearSearchHistory,
  type SearchHistoryItem,
} from "@/utils/searchHistory";
import { computed, nextTick, onMounted, ref, watch } from "vue";
import { onShow, onPageScroll, onHide, onUnload } from "@dcloudio/uni-app";
import { GENRES } from "@/constants/genres";
import { EVENT_TYPE_OPTIONS } from "@/constants/eventMeta";
import { HOT_ARTIST_FALLBACK } from "@/constants/hotArtists";
import { getStatusBarHeight } from "@/utils/system";
import { formatCity } from "@/constants/cities";
import { currentAppLocale } from "@/utils/regionDict";
import { locateCity, type LocatedCity } from "@/utils/location";
import { cityQueryValue, resolveCityInfo } from "@/utils/cityFilter";
import { countryTabLabel } from "@/constants/countries";
import { switchTabPage } from "@/utils/pages";
import { syncTabBarText } from "@/utils/locale";
import { useVirtualList } from "@/composables/useVirtualList";
import { EVENT_SORT_OPTIONS, type EventSort } from "@/api/event";
import { useI18n } from "vue-i18n";

const { t, locale } = useI18n();
import { track } from "@/utils/analytics";
import { preventOutsidePopup, stopPropagation } from "@/utils/event";
import { ANALYTICS_EVENTS } from "@/constants/analytics";

const homeStore = useHomeStore();
const artistStore = useArtistStore();
const searchStore = useSearchStore();
const subscribeStore = useSubscribeStore();
const userStore = useUserStore();
const notifStore = useNotificationStore();
const hotStore = useHotStore();
const statusBarHeight = ref(20);
const searchActive = ref(false);
const searchKeyword = ref("");
const headerBottom = ref(0);
const showNotifPanel = ref(false);
const noticeBtnTop = ref(80); // 铃铛按钮底部的 px 位置，用于定位面板
const catSheetVisible = ref(false);
const refreshing = ref(false);

// ── 排序 ────────────────────────────────────────────────────────
// 默认「即将开始」：用户装 App 的第一诉求是「最近有什么演出」，
// 而不是「最近录入了什么活动」（后端历史默认口径）。
const sortCode = ref<EventSort>("date_ASC");
const sortLabel = computed(() => {
  const opt = EVENT_SORT_OPTIONS.find((o) => o.code === sortCode.value);
  return opt ? t(opt.labelKey) : t("sort.dateAsc");
});

function pickSort() {
  const labels = EVENT_SORT_OPTIONS.map((o) => t(o.labelKey));
  uni.showActionSheet({
    itemList: labels,
    success: (res) => {
      const picked = EVENT_SORT_OPTIONS[res.tapIndex];
      if (!picked || picked.code === sortCode.value) return;
      sortCode.value = picked.code;
      track(ANALYTICS_EVENTS.SORT_CHANGE, { sort: picked.code });
      reloadFeed();
    },
    fail: () => {
      /* 用户取消 */
    },
  });
}

// ── 区域 ────────────────────────────────────────────────────────
// 0 本地 / 1 全国 / 2 全球
//
// 初始值是「全国」而不是「全球」：全球口径对国内用户基本没有可看的活动，
// 首屏就是空列表 —— 这是「装完看一眼就删」的典型路径。
// 定位成功后再自动切到「本地」。
const activeRegion = ref(1);
/** 用户手动切过区域后，定位回调不再覆盖他的选择 */
const userPickedRegion = ref(false);
const regions = computed(() => [
  t("home.regionLocal"),
  nationalLabel.value,
  t("home.regionGlobal"),
]);

// 内部哨兵值：currentCity 里不能放翻译后的文案，否则切语言后比较逻辑失效。
// 显示时统一走 cityDisplayText() 映射成当前语言。
const LOCATING_PLACEHOLDER = "__locating__";
const SELECT_CITY_PLACEHOLDER = "__select_city__";
const currentCity = ref(LOCATING_PLACEHOLDER);
const cityDisplayCode = ref("");
const localizedCity = computed(() => {
  const code = cityDisplayCode.value;
  if (!code) return currentCity.value;
  const label = formatCity(code);
  // 简体词典尚未命中时保留定位接口的中文名。
  if (label === code && currentAppLocale() === "zh-Hans" && !/[\u3400-\u9fff]/.test(code)) {
    return currentCity.value;
  }
  return label;
});
/**
 * 当前城市在库内的**全部等价写法**（英文，可直接作为 /events?city= 的值）。
 *
 * 为什么不能只留一个：event_sessions.city 存的是录入时的原始写法，
 * 同一个城市在库里有多种（香港 = "Hong Kong" + "Xianggang"、西安 = "Xi'an" + "xian"），
 * 筛选是精确匹配，只给一个就漏掉同城另一批场次。
 * 这份集合由后端 /city/normalize 给出（见 utils/cityFilter.ts）。
 */
const locatedCodes = ref<string[]>([]);
/**
 * 定位/手动选择所得的国家码（ISO alpha-2，如 CN/JP）。
 * 「全国」tab 的口径 = 这个国家（params.country），
 * 空值时兜底 CN（未定位时保持原行为）。
 */
const locatedCountry = ref("");
/** 「全国」tab 的动态标签：定位到非 CN 国家时直接显示国名（如「日本」） */
const nationalLabel = computed(() =>
  locatedCountry.value && locatedCountry.value !== "CN"
    ? countryTabLabel(locatedCountry.value, locale.value === "en")
    : t("home.regionNational"),
);
const cityPickerVisible = ref(false);
const locating = ref(false);

/** 顶部显示的城市：跟着当前区域走。
 *  旧版无论看哪个区域，顶部永远显示定位到的城市名 ——
 *  用户在「全球」下看到「北京」，会以为内容被城市筛过了。 */
function cityDisplayText(city: string): string {
  if (city === LOCATING_PLACEHOLDER) return t("home.locating");
  if (city === SELECT_CITY_PLACEHOLDER) return t("home.selectCity");
  return city;
}

const displayCity = computed(() => {
  if (activeRegion.value === 1) return t("home.regionNational");
  if (activeRegion.value === 2) return t("home.regionGlobal");
  return cityDisplayText(localizedCity.value);
});

async function doLocate() {
  locating.value = true;
  // 切走 tab 的标记：onHide 置 true，onShow 置 false。
  // 用于丢弃「切走期间返回的定位结果」—— 避免用户切回来看到首页自己刷新。
  homeHidden = false;

  // 超时兜底：25s 内未完成则降级为全国视图。
  // 首页定位是 IP 粗定位（不申请系统权限），正常几百毫秒就回；
  // 首选与兜底 IP 服务各有 10s 超时，另含后端归一化，25s 仅用于防挂死。
  // done 闸门必须存在：接口返回与兜底定时器谁先到不确定，两条路径都会写
  // currentCity/locating，不加闸门会出现「已定位成功又被兜底改回」。
  let done = false;

  const settle = (located: LocatedCity) => {
    if (done) return;
    done = true;
    if (locateSafeTimer) {
      clearTimeout(locateSafeTimer);
      locateSafeTimer = null;
    }
    cityDisplayCode.value = located.code;
    currentCity.value = located.name;
    locatedCodes.value = located.codes;
    locatedCountry.value = (located.country || "").toUpperCase();
    locating.value = false;
    // 埋点：定位成功（只记城市名，不记坐标 —— 坐标属于敏感个人信息）
    track(ANALYTICS_EVENTS.CITY_LOCATE, { method: "ip", ok: 1, city: located.name });
    // 定位成功 → 自动切到「本地」并按该城市重拉。
    // 旧版只改顶部文案、请求仍是全球，顶部写「北京」内容却是全球的，
    // 用户会直接判定「定位坏了」。
    if (!userPickedRegion.value && activeRegion.value !== 0) {
      activeRegion.value = 0;
      reloadFeed();
    }
  };

  const fallback = () => {
    if (done) return;
    done = true;
    if (locateSafeTimer) {
      clearTimeout(locateSafeTimer);
      locateSafeTimer = null;
    }
    // 定位失败不落到「北京」这种假城市 —— 那会让用户以为定位到了北京。
    // 保持「全国」视图，城市选择器里可以手动改。
    currentCity.value = SELECT_CITY_PLACEHOLDER;
    cityDisplayCode.value = "";
    locatedCodes.value = [];
    locatedCountry.value = "";
    locating.value = false;
    // 必须留一条日志：首页定位是**静默**发生的（不弹 toast、不打断浏览），
    // 没有日志就分不清「定位成功但没匹配到城市」和「定位请求根本没发出去」。
    console.warn("[Location] 城市定位未成功，回落全国视图");
    track(ANALYTICS_EVENTS.CITY_LOCATE, { method: "ip", ok: 0 });
  };
  // 25s 兜底必须存句柄：定位是逆地理 + 权限弹窗的组合，慢网/用户不点授权时
  // 可能挂满 25s。这期间用户切走 tab（onHide 不卸载）的话，定时器照样触发，
  // 回来时又发一轮请求，表现为「首页自己刷新了一下」。
  locateSafeTimer = setTimeout(fallback, 25000);

  try {
    // 默认只走 IP 粗定位（不申请任何系统权限）：首页加载不弹位置授权框，
    // 符合应用市场「权限必须在用户主动触发时申请」的要求。
    // 需要精确位置时，用户在「城市选择器」点「重新定位」才会走坐标定位。
    const located = await locateCity();
    // ⚠️ 定位是在途的异步请求，用户切走 tab（onHide）不会取消它。
    //   返回后 settle() 仍会写 currentCity 并触发 reloadFeed()
    //   ⇒ 用户切回来看到「首页自己刷新了一下」。
    //   这里用 onHide 时递增的令牌把切走后回来的结果丢弃。
    if (homeHidden) return;
    settle(located);
  } catch (e) {
    // 静默降级：定位只是首屏的锦上添花，失败不该打断浏览，也不弹 toast 打扰用户。
    console.error("[Location] 城市定位失败:", e);
    if (homeHidden) return;
    fallback();
  }
}

function showCityPicker() {
  // 城市只在「本地」tab 生效；全国/全球 tab 下选城市不会改变请求参数，
  // 选完只改文案、数据不动，用户会以为没生效。这里自动切回「本地」。
  if (activeRegion.value !== 0) {
    activeRegion.value = 0;
    userPickedRegion.value = true;
  }
  cityPickerVisible.value = true;
}

async function onCitySelect(city: { name: string; id: string; code: string }) {
  // CityPicker 返回 { name: 中文城市名, id: region.id, code: 英文写法 }
  cityDisplayCode.value = city.code;
  currentCity.value = city.name;
  userPickedRegion.value = true;
  activeRegion.value = 0;
  track(ANALYTICS_EVENTS.CITY_SELECT, { city: city.name });
  // 手动选的城市同样要问后端要「库内全部等价写法」：
  // 同一个城市在库里有多种写法（香港 = "Hong Kong" + "Xianggang"），
  // 只给一个就漏掉同城另一批场次。
  const info = await resolveCityInfo(city.code || city.name, city.name);
  locatedCodes.value = info.codes;
  // 手动选的城市也决定「全国」tab 的口径（选了东京，「全国」就是日本）
  locatedCountry.value = info.country;
  reloadFeed();
}

/** 区域档位（0 本地 / 1 全国 / 2 全球）→ 埋点用的枚举 */
function regionCode(i: number): "local" | "national" | "global" {
  return i === 0 ? "local" : i === 1 ? "national" : "global";
}

function onRegionChange(i: number) {
  if (i === 0 && locating.value) {
    uni.showToast({ title: t("home.locatingToast"), icon: "none" });
    return;
  }
  userPickedRegion.value = true;
  activeRegion.value = i;
  track(ANALYTICS_EVENTS.REGION_SWITCH, { region: regionCode(i) });
  reloadFeed();
}

// ── feed 请求 ────────────────────────────────────────────────────
/** feed 首屏条数：虚拟列表只渲染视口附近，卡片节点不会一次性铺满 */
const FEED_PAGE_SIZE = 10;

function buildFeedParams(): Record<string, any> {
  const params: Record<string, any> = {
    // 「live」= 还有未结束场次的活动（服务端按场次聚合，不再是「已发布」这个可见性）
    status: "live",
    order: sortCode.value,
  };
  if (activeRegion.value === 0) {
    // 本地：按当前城市在库内的**全部写法**筛（逗号分隔多值，后端支持）
    //
    // 不能只给一个写法：event_sessions.city 存的是录入原值，同城多种写法
    // （香港 = "Hong Kong" + "Xianggang"），漏一个就漏一批场次。
    // 也不能用包内静态表的"规范码"：那张表与库内真实写法对不上
    // （Xian→0 而 Xi'an→38、HongKong→0 而 Xianggang→18）。
    const codes = locatedCodes.value;
    if (codes.length) {
      params.city = cityQueryValue(codes);
    } else {
      // 城市不在映射表里，以全国兜底，tab 保持在「本地」不跳走
      params.country = locatedCountry.value || "CN";
    }
  } else if (activeRegion.value === 1) {
    // 「全国」= 用户所在国：定位到东京就是日本场，定位失败/未知才兜底 CN。
    params.country = locatedCountry.value || "CN";
  } else {
    // 全球：scope=global 让后端只返回境外 + 港澳台的活动。
    //
    // 之前这里不过滤 → 走默认查询返回全部活动（99% 是国内的），
    // 「全球」tab 看上去跟「全国」没区别。
    //
    // 排序强制 global_hot（著名城市优先）：这个 tab 的语义就是让用户
    // 先看到香港/东京/新加坡/纽约这些场次，而不是按日期从国内活动里排。
    params.scope = "global";
    params.order = "global_hot";
  }
  return params;
}

/**
 * 重拉 feed。
 *
 * @param reset 是否重置滚动位置与窗口化状态。
 *   切换区域 / 排序 / 城市 → reset=true（换的是一份完全不同的列表）。
 *   从详情页返回（onShow）→ reset=false：用户在列表里滚到了第 3 屏，
 *   回到首页被强行拽回顶部是最容易被察觉的「体验变差」。
 */
async function reloadFeed(opts: { reset?: boolean } = {}) {
  if (opts.reset !== false) {
    resetVirtual();
    scrollToTop();
  }
  await homeStore.fetchFeed({
    ...buildFeedParams(),
    page_size: FEED_PAGE_SIZE,
  });
}

// ── 窗口化渲染 ──────────────────────────────────────────────────
/** 「系统推送提醒」入口（已订阅时整块隐藏，状态在 onShow 同步） */
const pushRemindEntryRef = ref<InstanceType<
  typeof PushRemindEntry
> | null>(null);
// ⚠️ feed 内容直接信任服务端（2026-12-01 修 A2）：服务端已按场次聚合
// 排除已结束的活动，客户端二次过滤（设备时区 + 活动级 end_date）口径不同会误过滤。
const feedEvents = computed(() => homeStore.feed?.list ?? []);

const {
  visibleItems,
  topSpacer,
  bottomSpacer,
  distanceToEnd,
  onScroll: onVirtualScroll,
  setViewportHeight,
  reset: resetVirtual,
} = useVirtualList({
  source: feedEvents,
  getKey: (ev) => ev.id,
  itemSelector: ".vl-item",
  // EventCard 高度确定（头像固定 60rpx、标题 nowrap+ellipsis），
  // 估算值可以取得很准（285rpx ≈ 142px @375 宽）。
  estimatedHeight: 142,
  overscan: 3,
});

// ── scroll-view 高度 ────────────────────────────────────────────
// scroll-view 必须给确定高度才能滚动。列表区在固定头部下方，
// 高度 = 页面高 - 头部实际高度。
//
// ⚠️ 三个坑（都踩过）：
// 1) .head 的高度**已经包含**它的 paddingTop(statusBarHeight)，
//    再减一次 statusBarHeight 等于多扣一遍状态栏 → 底部露白；
// 2) 原生 tabBar 的高度**不在**页面视口里 —— 页面内容区止于 tabBar 上沿，
//    getWindowInfo().windowHeight 已经把它减掉了，这里再减一次就多扣一截；
// 3) .page 高度就是 100vh，直接实测拿，别用 windowHeight 倒推。
const pageHeight = ref(0);
const headHeight = ref(0);

const scrollHeight = computed(() => {
  if (!pageHeight.value || !headHeight.value) return 0;
  // 列表可视区 = 页面高 - 头部高（原生 tabBar 不占页面视口，无需再减）
  return Math.max(200, pageHeight.value - headHeight.value);
});

function measureScrollHeight() {
  // App 端偶发：回调到达时页面尚未完成框架注册，createSelectorQuery 会在
  // exec 里同步抛 meta of undefined（见 useVirtualList 的同款兜底说明）。
  try {
    uni
      .createSelectorQuery()
      .select(".page")
      .boundingClientRect((rect: any) => {
        pageHeight.value = rect?.height || 0;
      })
      .exec();
    uni
      .createSelectorQuery()
      .select(".home-head")
      .boundingClientRect((rect: any) => {
        headHeight.value = rect?.height || 0;
      })
      .exec();
  } catch (e) {
    console.warn("[home] measureScrollHeight 被框架拒绝（已跳过）", e);
  }
}

// 高度变化时同步给虚拟列表：否则它按「整窗高度」算渲染窗口，
// 实际视口比整窗矮一截（头部占了两百多 px），
// 首屏会多渲染看不见的卡片；滚到底时底部露白。
watch(
  scrollHeight,
  (h) => {
    if (!h) return;
    setViewportHeight(h);
  },
  { immediate: true },
);

const scrollAnchorId = ref("");
function scrollToTop() {
  scrollAnchorId.value = "";
  void nextTick(() => {
    scrollAnchorId.value = "feed-top";
  });
}

// 提前几屏开始拉下一页（与活动列表页同一口径）
const PREFETCH_SCREENS = 3;
watch(
  [distanceToEnd, scrollHeight],
  ([dist, vh]) => {
    if (!vh) return;
    if (dist < vh * PREFETCH_SCREENS) void onFeedLower();
  },
  { immediate: false },
);

async function onFeedLower() {
  if (homeStore.loading || homeStore.loadingMore) return;
  if (!homeStore.hasMore) return;
  await homeStore.loadMore({
    ...buildFeedParams(),
    page_size: FEED_PAGE_SIZE,
  });
}

/** 下拉刷新：强制绕过缓存重拉 */
async function onRefresh() {
  refreshing.value = true;
  track(ANALYTICS_EVENTS.HOME_REFRESH, { region: regionCode(activeRegion.value) });
  try {
    await homeStore.refreshFeed({
      ...buildFeedParams(),
      page_size: FEED_PAGE_SIZE,
    });
    // 强制重拉热门配置：运营刚在后台改完，用户下拉就该看到新名单
    void hotStore.load(true);
  } finally {
    refreshing.value = false;
  }
}

// ── feed 标题与空态 ─────────────────────────────────────────────
const feedTitle = computed(() => {
  const scope =
    activeRegion.value === 0
      ? cityDisplayText(localizedCity.value)
      : activeRegion.value === 1
        ? nationalLabel.value
        : t("home.regionGlobal");
  // 「全球」tab 的排序固定为「著名城市优先」（见 buildFeedParams），
  // 不能沿用 sortLabel —— 那个是用户在本地/全国 tab 选的那个。
  const sort =
    activeRegion.value === 2 ? t("sort.famousFirst") : sortLabel.value;
  return `${scope} · ${sort}`;
});

const emptyTitle = computed(() => {
  if (activeRegion.value === 0 && currentCity.value === SELECT_CITY_PLACEHOLDER) {
    return t("home.emptyNoCity");
  }
  return t("home.emptyNoEvents");
});

// ── 个性化入口行 ────────────────────────────────────────────────
const subCount = computed(
  () =>
    subscribeStore.subscribedArtistIds.size +
    subscribeStore.subscribedCityIds.size +
    subscribeStore.subscribedEventIds.size,
);
const personalTitle = computed(() => {
  if (!userStore.isLoggedIn) return t("home.subTitleLogin");
  if (subCount.value > 0) return t("home.subTitleCount", { n: subCount.value });
  return t("home.subTitleDefault");
});
const personalSub = computed(() => {
  if (!userStore.isLoggedIn) return t("home.subDescLogin");
  if (subCount.value > 0) return t("home.subDescView");
  return t("home.subDescEnable");
});

function goSubscribe() {
  if (!userStore.isLoggedIn) {
    userStore.requireLogin({
      dismissible: true,
      reason: "home_subscribe_cta",
      onSuccess: () => {
        // 订阅页是 tabBar 页 —— navigateTo 到 tab 页会直接报错
        // 「can not navigateTo a tabbar page」，必须走 switchTab
        switchTabPage("/pages/subscribe/index");
      },
    });
    return;
  }
  switchTabPage("/pages/subscribe/index");
}

// ── 搜索 ────────────────────────────────────────────────────────
let searchTimer: ReturnType<typeof setTimeout> | null = null;
let scrollMeasureTimer: ReturnType<typeof setTimeout> | null = null;
// 测量搜索框位置统一走这里：searchActive 打开时（0ms）与滚动停止后（100ms）
// 是同一段逻辑，早前是两处裸 setTimeout，句柄都没保存，切页后仍会回调已卸载的节点。
let headerMeasureTimer: ReturnType<typeof setTimeout> | null = null;
/** 定位兜底定时器句柄（定位全程可能长达 25s，切页时必须能撤掉） */
let locateSafeTimer: ReturnType<typeof setTimeout> | null = null;
/**
 * 本页当前是否处于「已切走」状态（onHide 置 true / onShow 置 false）。
 * 用于丢弃切走期间返回的定位结果，避免用户切回来看到首页自己刷新。
 */
let homeHidden = false;

function measureSearchBar() {
  try {
    uni
      .createSelectorQuery()
      .select(".search-bar")
      .boundingClientRect((res: any) => {
        if (res?.bottom) headerBottom.value = res.bottom;
      })
      .exec();
  } catch (e) {
    console.warn("[home] measureSearchBar 被框架拒绝（已跳过）", e);
  }
}

function scheduleHeaderMeasure(delay: number) {
  if (headerMeasureTimer) clearTimeout(headerMeasureTimer);
  headerMeasureTimer = setTimeout(() => {
    headerMeasureTimer = null;
    measureSearchBar();
  }, delay);
}

function clearHomeTimers() {
  if (searchTimer) {
    clearTimeout(searchTimer);
    searchTimer = null;
  }
  if (scrollMeasureTimer) {
    clearTimeout(scrollMeasureTimer);
    scrollMeasureTimer = null;
  }
  if (headerMeasureTimer) {
    clearTimeout(headerMeasureTimer);
    headerMeasureTimer = null;
  }
  // 定位兜底定时器同样必须清：切走 tab 时定位还在路上，
  // 25s 后兜底触发会发一轮请求，用户回来看到的是「首页莫名刷新了」。
  if (locateSafeTimer) {
    clearTimeout(locateSafeTimer);
    locateSafeTimer = null;
  }
}

function onSearchInput() {
  if (searchTimer) clearTimeout(searchTimer);
  const kw = searchKeyword.value.trim();
  if (!kw) {
    searchStore.clear();
    return;
  }
  searchTimer = setTimeout(() => {
    searchTimer = null;
    // 必须 catch：否则搜索失败会产生未处理的 Promise rejection（release 包里静默抛出）
    void searchStore.searchAll(kw).catch((error) => {
      console.warn("[home search] failed:", error);
    });
  }, 500);
}

// ── 搜索历史 ────────────────────────────────────────────────────
const searchHistory = ref<SearchHistoryItem[]>([]);

function loadSearchHistory() {
  searchHistory.value = getSearchHistory();
}

/**
 * 搜索面板出现的条件：已聚焦 + 还没输入关键词。
 *
 * 旧版还要求「确实有历史记录」，于是新用户点搜索框 → 面板整个不出现，
 * 只剩一个空输入框，看起来像搜索坏了。新版没有历史时展示热门词/热门偶像。
 */
const showSearchPanel = computed(
  () => searchActive.value && !searchKeyword.value.trim(),
);

/**
 * 搜索面板是否占据屏幕：聚焦搜索框后，无论有没有输入词。
 *
 * 搜索面板（.search-mask）的 top 是**搜索框底部**（见 measureSearchBar），
 * 而区域 tab 行与个性化入口行都在 .head 内、z-index 100 高于面板的 99 ——
 * 不藏起来的话，展开搜索时「热门搜索」会和「订阅偶像与城市…」叠在一起。
 */
const searchPanelOpen = computed(
  () => searchActive.value || !!searchKeyword.value.trim(),
);

/**
 * 热门搜索词：优先用后台配置的名单，拉不到再回落到内置的静态值。
 *
 * 兜底（活动类型 + 流派）是零请求成本的静态常量；
 * 后台配好之后运营想推什么词就是什么词，不用发版。
 */
const hotWords = computed(() =>
  hotStore.keywordNames.length
    ? hotStore.keywordNames
    : [
        ...EVENT_TYPE_OPTIONS.map((o) => o.label),
        ...GENRES.slice(0, 5).map((g) => g.label),
      ],
);

/**
 * 热门偶像：优先用后台配置的名单，拉不到再回落到内置的静态名单。
 *
 * 兜底不再是「偶像页分组接口的前 6 个」——那是按订阅分组的顺序，
 * 既不是热门分布，也凑不出华语 + 日本两侧。
 */
const hotArtists = computed(() =>
  hotStore.artistNames.length ? hotStore.artistNames : HOT_ARTIST_FALLBACK,
);

/**
 * 键盘「搜索」键：这是一次明确提交的搜索。
 * 除了记历史，还立刻查一次 —— 让用户等满 500ms 防抖属于无谓等待。
 */
function onSearchConfirm() {
  const kw = searchKeyword.value.trim();
  if (!kw) return;
  if (searchTimer) {
    clearTimeout(searchTimer);
    searchTimer = null;
  }
  addSearchHistory(kw);
  loadSearchHistory();
  searchStore.searchAll(kw);
}

/** 点进某条搜索结果：同样是明确提交的搜索，顺带把该词置顶 */
function onSearchResultTap() {
  const kw = searchKeyword.value.trim();
  if (kw) {
    addSearchHistory(kw);
    loadSearchHistory();
  }
  closeSearch();
}

function onHistoryTap(q: string) {
  searchKeyword.value = q;
  if (searchTimer) {
    clearTimeout(searchTimer);
    searchTimer = null;
  }
  // 再次写入 = 去重置顶，用户反复搜同一个词时它会保持在最前
  addSearchHistory(q);
  loadSearchHistory();
  searchStore.searchAll(q);
}

/** 点热门词：与点历史同一条路径（写入历史 + 立即搜索） */
function onHotTap(q: string) {
  onHistoryTap(q);
}

function onClearHistory() {
  clearSearchHistory();
  loadSearchHistory();
}

/**
 * 搜索遮罩 / 面板的冒泡处理。
 *
 * ⚠️ uni-app App 端不支持 `.stop` / `.prevent` 修饰符（编译产物里
 * `withModifiers` 出现 0 次）⇒ 原来模板上的 `@touchmove.stop.prevent`、
 * `@click.stop` 全部失效：
 *   · 拖动遮罩时背景会跟着滚（滚动穿透）；
 *   · 点搜索结果 / 热门词会冒泡出去被当成「点空白关闭」。
 * 这里改成手动调用，详见 utils/event.ts。
 */
function onBackdropTouchmove(e: unknown) {
  preventOutsidePopup(e);
}

function onSearchMaskTouchmove(e: unknown) {
  stopPropagation(e);
}

function onSearchContentClick(e: unknown) {
  stopPropagation(e);
}

function closeSearch() {
  // ⚠️ 必须清 searchKeyword：搜索遮罩（.search-backdrop / .search-layer）的
  // v-if 是「searchKeyword || showSearchPanel」，只把 searchActive 置 false 时
  // **关键词还在**，遮罩不会消失 —— 88% 的全屏暗色 backdrop 盖住整页，
  // 底层什么都点不动（表现为「界面卡死」），面板里还停在「暂无结果」。
  // 偶像页 artist/list.vue 的 closeSearch 一直是这么写的，这里漏了。
  if (searchTimer) {
    clearTimeout(searchTimer);
    searchTimer = null;
  }
  searchActive.value = false;
  searchKeyword.value = "";
  searchStore.clear();
  // 收键盘：App 端点搜索框以外的区域不会自动失焦，输入法会一直挂在屏幕上，
  // 搜索面板却已经消失，看起来像「键盘卡住了」。
  uni.hideKeyboard();
}

/** 输入框获得焦点 → 确保搜索面板是展开的 */
function onSearchFocus() {
  searchActive.value = true;
}

// ── 生命周期 ────────────────────────────────────────────────────
onMounted(() => {
  statusBarHeight.value = getStatusBarHeight();
  // 面板顶部 = 状态栏高度 + 导航行高度(约 72px) + 少量间距
  noticeBtnTop.value = statusBarHeight.value + 72;
  void nextTick(() => measureScrollHeight());
  // ⚠️ 这里不要调 reloadFeed：uni-app 的页面生命周期是 onLoad → onShow → onReady → mounted，
  // onShow 必然先于 onMounted 触发，两处都拉就是首屏打两遍。
  // 首屏补拉订阅态（未登录会静默跳过）
  refreshSubscriptionState();
  // 拉取通知未读数（登录态下）
  if (userStore.isLoggedIn) {
    notifStore.fetchUnreadCount();
  }
  loadSearchHistory();
  // 热门偶像：后台预取，不阻塞首屏
  void artistStore.fetchGrouped(9);
});

async function refreshSubscriptionState() {
  if (!userStore.isLoggedIn) return;
  try {
    await subscribeStore.fetchMySubscribedIds();
  } catch (e) {
    // 静默失败：不阻塞首屏
    console.warn("[home] fetchMySubscribedIds failed", e);
  }
}

/**
 * 定位只在取得隐私政策同意之后才做。
 *
 * ⚠️ 应用市场对「首启 / 首页加载就弹位置授权框」的判罚是
 * 「强制、频繁、过度索取权限」（引擎2 的报法）。所以：
 *   · 这里走的是 IP 粗定位，**不申请任何系统权限**；
 *   · 精确位置权限只有用户在「城市选择器」点「重新定位」时才会申请
 *     （见 components/CityPicker/index.vue 的 reLocate）；
 *   · 隐私同意之前连 IP 定位都不发（IP 推断位置本身也是个人信息处理）。
 */
watch(
  () => userStore.privacyGranted,
  (granted: boolean) => {
    if (granted) void doLocate();
  },
  { immediate: true },
);

watch(searchActive, (val) => {
  // 进入搜索态时读一次历史：可能在别的页面（如搜索结果页）新增过，
  // 也可能刚被清空，直接以 storage 为准
  if (val) loadSearchHistory();
  if (!val) return;
  scheduleHeaderMeasure(0);
});

// 页面滚动时重新测量搜索框位置（防抖，滚动停止后再取值）
onPageScroll(() => {
  if (!searchActive.value) return;
  if (scrollMeasureTimer) clearTimeout(scrollMeasureTimer);
  scrollMeasureTimer = setTimeout(() => {
    scrollMeasureTimer = null;
    measureSearchBar();
  }, 100);
});

// 切走再回（从订阅页/详情页返回）：解除隐藏标记 + 补拉 feed 与订阅态
onShow(() => {
  // 回到前台：解除「切走期间丢弃定位结果」的标记
  homeHidden = false;
  // 原生 tabBar 文案兜底：pages.json 里写的是 `%tabBar.xxx%`，由原生层按运行时
  // 语言查 __uniConfig.locales 解析；解析不到就回落英文（鸿蒙上就是这个坑）。
  // 启动时 initLocale() 那次下发可能早于原生 tabBar 就绪，这里再补一次。
  syncTabBarText();
  // 埋点：首页曝光（每次回到首页都记一次，反映真实的活跃频次）
  track(ANALYTICS_EVENTS.HOME_VIEW, {
    region: regionCode(activeRegion.value),
    sort: sortCode.value,
  });
  // 必须重拉：feed 与列表页已隔离，但排序/区域/城市可能在上次停留时被改过，
  // 且活动状态可能已变（延期/取消）。fetchFeed 自带 5 分钟响应缓存。
  // 不重置滚动位置：从详情页返回时用户多半还停在刚才看的那一条。
  reloadFeed({ reset: false });
  refreshSubscriptionState();
  // 同步「系统推送提醒」入口的状态：
  // 用户可能刚在小米系统设置里把订阅开关关了/开了 ⇒ 入口要不要出现得跟着变。
  pushRemindEntryRef.value?.refreshState();
  // 热门配置：首次进入时拉一次（store 内部去重，重复调用不会多打接口）
  void hotStore.load();
  void nextTick(() => measureScrollHeight());
});

// 切到后台/离开本页时停掉定时器
onHide(() => {
  // App 端 tab 切换只走 onHide 不卸载页面，不清就会在后台继续触发搜索请求与节点测量
  clearHomeTimers();
  // ⚠️ 标记本页已隐藏：在途的定位请求回来后必须丢弃结果，
  //   否则会写 currentCity 并 reloadFeed() ⇒ 用户切回来看到「首页自己刷新了一下」。
  homeHidden = true;
  // ⚠️ 搜索 store 是**全局单例**，偶像页的搜索会整片覆盖它。
  //   不在这里清的话：首页搜「BLACKPINK」→ 切到「偶像」tab 搜「BTS」
  //   → 偶像页的 searchArtists 把 artists 换成 BTS 的全量、并清空 events/places
  //   → 切回首页时搜索面板展开着，标题是 BLACKPINK、内容却是 BTS 的偶像，
  //     演出/场馆两栏直接消失。
  //   清掉关键词与结果 ⇒ 切回来是干净的默认视图。
  if (searchTimer) {
    clearTimeout(searchTimer);
    searchTimer = null;
  }
  searchActive.value = false;
  searchKeyword.value = "";
  searchStore.clear();
});

onUnload(() => {
  clearHomeTimers();
});

// 登录态变化：登录后补拉未读数与订阅态。
watch(
  () => userStore.isLoggedIn,
  (v) => {
    if (v) {
      refreshSubscriptionState();
      notifStore.fetchUnreadCount();
    }
  },
);

function toggleNotifPanel() {
  if (!userStore.isLoggedIn) {
    userStore.requireLogin({ reason: "查看通知" });
    return;
  }
  showNotifPanel.value = !showNotifPanel.value;
}

// ── 跳转 ────────────────────────────────────────────────────────
// 分类入口（类型 / 标签）收在 CategorySheet 抽屉里：
// 常驻在首页会占满首屏，用户一条活动都看不到。

function goEventList() {
  uni.navigateTo({ url: "/pages/event/list" });
}
/** 友人帐 */
function goRanking() {
  uni.navigateTo({ url: "/pages/profile/ranking" });
}
function toDetail(id: number) {
  // 埋点：卡片点击（带来源，后台能看出用户是从首页 feed 进来的）
  track(ANALYTICS_EVENTS.EVENT_CARD_CLICK, { event_id: id, source: "home" });
  uni.navigateTo({ url: `/pages/event/detail?id=${id}&source=home` });
}

/** 空态出口：看全国 */
function showAllCn() {
  userPickedRegion.value = true;
  activeRegion.value = 1;
  reloadFeed();
}

/** 空态出口：上传情报（众包补录） */
function goSubmit() {
  // ⚠️ 上传必须登录：未登录用户进表单后点上传才会报「请先登录」，
  //    体验上像是「按钮坏了」。这里提前拦一道。
  userStore.requireLogin({
    dismissible: true,
    reason: "home_empty_submit",
    onSuccess: () => {
      uni.navigateTo({ url: "/pages/event/submit-detail" });
    },
  });
}
</script>

<style scoped>
.page {
  background: #fff;
  height: 100vh;
  /* 与 artist/by-country.vue 同一个坑：必须 border-box + overflow hidden，
     否则页面与 scroll-view 双滚动，手势被外层抢走。
     注意：本项目的 border-box 禁令只针对 input / textarea，这里是 view。 */
  box-sizing: border-box;
  overflow: hidden;
  display: flex;
  flex-direction: column;
}

/* Header */
.head {
  position: relative;
  z-index: 100;
  flex-shrink: 0;
  padding-left: 30rpx;
  padding-right: 30rpx;
  padding-bottom: 12rpx;
}
.head-row {
  display: flex;
  align-items: center;
  justify-content: space-between;
  padding: 18rpx 0 26rpx;
}
.city-row {
  display: flex;
  align-items: center;
  gap: 10rpx;
}
.city-name {
  font-size: 34rpx;
  font-weight: 600;
  color: #111;
  max-width: 200rpx;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}
.city-arrow {
  width: 24rpx;
  height: 12rpx;
  margin-left: 4rpx;
}
/* 右侧操作区：友人帐入口 + 通知铃铛 */
.head-actions {
  display: flex;
  align-items: center;
  gap: 16rpx;
}
.rank-btn {
  display: flex;
  align-items: center;
  gap: 6rpx;
  height: 72rpx;
  padding: 0 20rpx;
  border-radius: 36rpx;
  background: rgba(254, 165, 0, 0.12);
}
.rank-btn__icon {
  width: 30rpx;
  height: 30rpx;
}
.rank-btn__text {
  font-size: 24rpx;
  font-weight: 600;
  color: #fea500;
}
.search-bar {
  position: relative;
  background: rgba(248, 248, 248, 1);
  border-radius: 50rpx;
  border: 1px solid rgba(236, 236, 236, 1);
  display: flex;
  align-items: center;
  gap: 10rpx;
  padding: 16rpx 28rpx;
}
.search-bar--active {
  border-color: rgba(254, 165, 0, 1);
  background: #fff;
}
.search-input {
  flex: 1;
  font-size: 26rpx;
  color: #111;
  background: transparent;
}
.search-placeholder-cls {
  color: #bbb;
}
.search-close {
  font-size: 30rpx;
  color: #999;
  padding: 0 8rpx;
  flex-shrink: 0;
}

/* 区域 + 排序 + 分类 */
.filter-bar {
  display: flex;
  align-items: center;
  justify-content: space-between;
  padding: 26rpx 0 8rpx;
}
.region-left {
  display: flex;
  gap: 28rpx;
  align-items: center;
  flex-shrink: 1;
  min-width: 0;
}
.region-item {
  display: flex;
  flex-direction: column;
  align-items: center;
  gap: 4rpx;
}
.region-text {
  font-size: 32rpx;
  color: #111;
  white-space: nowrap;
}
.region-item--active .region-text {
  font-size: 32rpx;
  font-weight: 600;
}
.region-item--disabled {
  opacity: 0.4;
}
.region-item--disabled .region-text {
  font-weight: 400;
}
.region-indicator {
  width: 60rpx;
  height: 8rpx;
  background: rgba(254, 165, 0, 1);
  border-radius: 10rpx;
  margin-top: -8rpx;
  z-index: 0;
}
.filter-right {
  display: flex;
  align-items: center;
  gap: 16rpx;
}
.sort-btn {
  display: flex;
  align-items: center;
  gap: 6rpx;
  height: 56rpx;
  padding: 0 18rpx;
  border-radius: 28rpx;
  background: rgba(245, 245, 245, 1);
  flex-shrink: 1;
  min-width: 0;
}
.sort-btn__text {
  font-size: 24rpx;
  color: #333;
  max-width: 150rpx;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}
.sort-btn__arrow {
  width: 20rpx;
  height: 10rpx;
}
.cat-btn {
  display: flex;
  align-items: center;
  gap: 4rpx;
  height: 56rpx;
  padding: 0 18rpx;
  border-radius: 28rpx;
  background: rgba(245, 245, 245, 1);
}
.cat-btn__text {
  font-size: 24rpx;
  color: #333;
}

/* 个性化入口行 */
.personal-bar {
  margin-top: 18rpx;
  display: flex;
  align-items: center;
  gap: 16rpx;
  background: linear-gradient(135deg, rgba(254, 165, 0, 0.1), rgba(254, 165, 0, 0.04));
  border-radius: 20rpx;
  padding: 18rpx 20rpx;
}
.personal-icon-wrap {
  width: 56rpx;
  height: 56rpx;
  border-radius: 28rpx;
  background: rgba(255, 255, 255, 0.85);
  display: flex;
  align-items: center;
  justify-content: center;
  flex-shrink: 0;
}
.personal-icon {
  width: 60%;
  height: 60%;
}
.personal-text {
  flex: 1;
  display: flex;
  flex-direction: column;
  gap: 6rpx;
  min-width: 0;
}
.personal-title {
  font-size: 26rpx;
  font-weight: 600;
  color: #232227;
}
.personal-sub {
  font-size: 22rpx;
  color: #666;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}

/* Feed */
.feed-scroll {
  /* 高度完全由 JS 计算后内联写入：
     flex-basis 若是 0%（flex:1），内联的 height 会被忽略，
     实际视口就会比 setViewportHeight 传进去的值大一截（差一个 TabBar），
     虚拟列表按错的视口算渲染窗口 → 滚到底时底部露白。
     flex:none（0 0 auto）才会让 height 生效。 */
  flex: none;
  /* 内联高度还没算出来时的兜底：宁可首屏只显示一点点，也不要整屏空白 */
  min-height: 200px;
  overflow: hidden;
}
.feed-head {
  display: flex;
  align-items: center;
  justify-content: space-between;
  padding: 18rpx 30rpx 6rpx;
}
.feed-title {
  font-size: 30rpx;
  font-weight: 600;
  color: #111;
}
.feed-more {
  font-size: 24rpx;
  color: #888;
}
/* 窗口化测量锚点：padding-bottom 计入 border-box，测量才能拿到真实高度 */
.vl-item {
  overflow: hidden;
}
.feed-footer {
  text-align: center;
  padding: 20rpx 0 40rpx;
}
.feed-footer-text {
  font-size: 22rpx;
  color: #999;
}

/* 空态 */
.empty {
  display: flex;
  flex-direction: column;
  align-items: center;
  padding: 100rpx 60rpx 0;
  gap: 12rpx;
}
.empty-icon {
  font-size: 60rpx;
}
.empty-text {
  font-size: 30rpx;
  color: #666;
}
.empty-hint {
  font-size: 24rpx;
  color: #999;
}
.empty-actions {
  display: flex;
  flex-wrap: wrap;
  justify-content: center;
  gap: 20rpx;
  margin-top: 24rpx;
}
.empty-btn {
  height: 76rpx;
  padding: 0 32rpx;
  border-radius: 38rpx;
  background: rgba(245, 245, 245, 1);
  display: flex;
  align-items: center;
  justify-content: center;
}
.empty-btn--primary {
  background: rgba(254, 165, 0, 0.12);
}
.empty-btn__text {
  font-size: 26rpx;
  color: #333;
}
.empty-btn--primary .empty-btn__text {
  color: #8a5600;
  font-weight: 600;
}

/* 全屏暗色遮罩（阻止背景滚动） */
.search-backdrop {
  position: fixed;
  left: 0;
  right: 0;
  top: 0;
  bottom: 0;
  background: rgba(50, 50, 50, 0.88);
  z-index: 98;
}
/* 搜索结果/建议面板 */
.search-layer {
  position: fixed;
  left: 0;
  right: 0;
  z-index: 99;
}
/* 面板按内容高度自适应（不能铺满）：铺满就会把暗色遮罩全盖住，
   遮罩上的 closeSearch 再也点不到（原生 scroll-view 还会吃掉触摸）。 */
.search-mask {
  max-height: 70vh;
  padding: 20rpx 30rpx 30rpx;
  box-sizing: border-box;
}

.notice-btn {
  width: 72rpx;
  height: 72rpx;
  border-radius: 36rpx;
  background: #f0f0f0;
  display: flex;
  align-items: center;
  justify-content: center;
  position: relative;
}
.notice-icon {
  width: 90%;
  height: 90%;
}
.notice-badge {
  position: absolute;
  top: -6rpx;
  right: -6rpx;
  min-width: 32rpx;
  height: 32rpx;
  border-radius: 16rpx;
  background: rgba(243, 108, 108, 1);
  display: flex;
  align-items: center;
  justify-content: center;
  padding: 0 6rpx;
}
.notice-badge-text {
  font-size: 18rpx;
  font-weight: 600;
  color: #fff;
  line-height: 1;
}
</style>
