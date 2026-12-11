<!--
  CityPicker  城市选择底部弹窗
  ─────────────────────────────────────
  两种数据源（优先级从高到低）：
  1. availableCities prop（英文数组）：由 list.vue 从 /events/cities 动态获取，
     反映当前 type/genre/status 下真实有活动的城市；用 formatCity 转为中文展示。
  2. regionApi.listCities()：兜底，从后端 regions 表拉全量城市（订阅页等其他场景）。

  pick() 始终 emit 中文城市名（"北京"），上层统一以中文存储 selectedCity。
  同时 emit 英文写法 code —— 界面用中文显示，筛活动要用英文库内写法，
  两者不是一回事（静态映射表里的"规范码"对不上库内真实写法，
  Xian→0 而 Xi'an→38、HongKong→0 而 Xianggang→18）。

  props:
    visible           boolean
    selectedCity      string   当前选中（中文名，用于高亮）
    availableCities   string[] 可选，英文城市名数组（动态过滤后的）
    subscribedIds     string[] 可选，已订阅的 region.id，显示"已订阅"标记

  emits:
    update:visible
    select        { name, id, code }   选中的城市（中文名 / region.id / 英文写法）
-->
<template>
  <view v-if="visible" class="city-mask" @click="onMaskClick" @touchmove="onMaskTouchmove">
    <view class="city-popup" @click="onPopupClick">
      <view class="city-popup-header">
        <text class="city-popup-title">{{ t('cityPicker.title') }}</text>
        <text class="city-popup-close" @click="close">✕</text>
      </view>
      <view class="city-search">
        <uni-icons type="search" size="14" color="#999" />
        <input
          v-model="keyword"
          class="city-search-input"
          :placeholder="t('cityPicker.searchPlaceholder')"
          placeholder-class="city-search-placeholder"
          confirm-type="search"
          @input="onSearch"
        />
        <text v-if="keyword" class="city-search-clear" @click="keyword = ''">✕</text>
      </view>
      <!-- 当前定位行：仅在未搜索时显示 -->
      <view v-if="!keyword" class="city-locate-row">
        <text class="city-locate-label">{{ t('cityPicker.currentLocation') }}</text>
        <view class="city-locate-btn" @click="reLocate">
          <uni-icons type="location" size="12" color="rgba(32,180,170,1)" />
          <text class="city-locate-text">{{ locating ? t('cityPicker.locating') : t('cityPicker.relocate') }}</text>
        </view>
      </view>
      <!-- 定位结果内联提示：不能用 uni.showToast —— .city-mask 的 z-index 是 9999，
           弹窗打开时 toast 会被遮住，用户看不到任何反馈 -->
      <text v-if="locateMsg && !keyword" class="city-locate-msg" :class="{ 'city-locate-msg--error': locateError }">{{ locateMsg }}</text>
      <scroll-view
        scroll-y
        class="city-list-scroll"
        @touchmove="onListTouchmove"
        @scrolltolower="onScrollToLower"
      >
        <view v-if="loading" class="city-loading">
          <text class="city-loading-text">{{ t('cityPicker.loading') }}</text>
        </view>
        <template v-else>
          <!-- 热门城市：仅在未搜索时显示 -->
          <view v-if="!keyword && hotCities.length" class="city-hot-section">
            <text class="city-section-title">{{ t('cityPicker.hot') }}</text>
            <view class="city-hot-grid">
              <view
                v-for="c in hotCities"
                :key="c.id"
                class="city-hot-item"
                :class="{ 'city-hot-item--active': isSelected(c) }"
                @click="pick(c)"
              >
                <text class="city-hot-item-text">{{ c.displayName }}</text>
              </view>
            </view>
          </view>
          <!-- 全部城市列表 -->
          <view v-if="displayList.length" class="city-section">
            <text v-if="!keyword" class="city-section-title">{{ t('cityPicker.all') }}</text>
          </view>
          <view
            v-for="c in displayList"
            :key="c.id"
            class="city-row"
            :class="{ 'city-row--active': isSelected(c) }"
            @click="pick(c)"
          >
            <view class="city-row-left">
              <HighlightText :text="c.displayName" :keyword="keyword" />
            </view>
            <view class="city-row-right">
              <text v-if="isSubscribed(c.id)" class="subscribed-badge">已订阅</text>
              <text v-else class="city-row-region">{{ c.region }}</text>
              <uni-icons type="right" size="12" color="rgba(220,80,80,1)" />
            </view>
          </view>
          <view v-if="!displayList.length && !loading" class="city-empty">
            <text class="city-empty-text">{{ t('cityPicker.empty') }}</text>
          </view>
          <!-- 加载更多提示 -->
          <view v-if="loadingMore" class="city-loading-more">
            <text class="city-loading-more-text">{{ t('cityPicker.loading') }}</text>
          </view>
          <view v-else-if="hasMore && !keyword" class="city-loading-more">
            <text class="city-loading-more-text">{{ t('cityPicker.loadMore') }}</text>
          </view>
        </template>
      </scroll-view>
    </view>
  </view>
</template>

<script setup lang="ts">
import { ref, computed, watch, onUnmounted } from "vue"
import { useI18n } from 'vue-i18n'

const { t, locale } = useI18n()
import { regionApi, type RegionItem } from "@/api/region"
import { formatCity, ALL_CITIES_META, HOT_CITIES } from "@/constants/cities"
import { regionName } from '@/utils/regionDict'
import HighlightText from "@/components/SearchOverlay/HighlightText.vue"
import { locateCity } from "@/utils/location"
import { useHotStore } from "@/stores/hot"
import { isInsidePopup, preventOutsidePopup, stopPropagation } from "@/utils/event"

interface CityOption {
  id: string        // 用于 isSubscribed 判断；动态模式下复用英文名
  displayName: string  // 当前语言展示名
  matchNames: string[] // 中文 / 英文等名称，只用于匹配，不用于展示
  region: string    // 省份 / 国家标签
  /**
   * 英文写法：筛活动时直接用它（或它的等价写法集合）当 /events?city= 的值。
   *
   * 两种数据源都能给出：
   *   · availableCities → /events/cities 的原值（就是库内真实写法，最准）
   *   · regions API   → regions.name（如 "Xi'an" / "Hong Kong"）
   */
  code: string
  /**
   * 国家两位代码（ISO 3166-1 alpha-2，如 CN / JP）。
   *
   * ⚠️ 只有 regions API 那条数据源有值（regions.iso）；
   *   availableCities 路径（只给英文名）拿不到 ⇒ 空串。
   *   上报流程用的就是 regions API 路径 ⇒ 场馆 / 场次的 country 能自动填上，
   *   不用让用户手打两位字母代码。
   */
  iso: string
}

const props = defineProps<{
  visible: boolean
  selectedCity: string       // 中文城市名，用于高亮当前行
  availableCities?: string[] // 英文城市名（由 list.vue 动态传入），非空时跳过 regions API
  subscribedIds?: string[]   // 已订阅的 region.id，显示"已订阅"标记
}>()

const emit = defineEmits<{
  (e: "update:visible", v: boolean): void
  (e: "select", city: { name: string; id: string; code: string; iso: string }): void
}>()

const keyword        = ref("")
const loading        = ref(false)
const allCities      = ref<CityOption[]>([])
const searchResults  = ref<CityOption[]>([])
const isSearching    = ref(false)
const displayList    = ref<CityOption[]>([])
const locating       = ref(false) // 定位状态
const locateMsg      = ref('')    // 定位结果内联提示文案（不用 toast：会被 .city-mask 遮住）
const locateError    = ref(false) // 上述文案是否为错误态（决定配色）
const currentPage    = ref(1)    // 当前页码
const totalCount     = ref(0)    // 总数量
const loadingMore    = ref(false) // 是否正在加载更多
const hasMore        = computed(() => allCities.value.length < totalCount.value) // 是否还有更多

// 运营配置的热门城市（后台可配，拉不到时回落到内置名单）
const hotStore = useHotStore()

// 热门城市：优先用运营在后台配置的名单，拉不到再回落到内置的 HOT_CITIES。
//
// 为什么不直接用 allCities 过滤 HOT_CITIES：
//   内置名单是写死的 13 个城市，运营想换一批只能改代码发版；
//   而且过滤口径依赖 allCities —— 当前筛选下没有活动的城市会被整条滤掉，
//   运营配好的热门城市可能一个都显示不出来。
// 运营配置的名单不按 allCities 过滤：热门入口的意义就是「跳到那边看看」，
// 哪怕当前筛选下那个城市没有活动，也应该能被看到和点到。
const hotCities = computed<CityOption[]>(() => {
  const configured = hotStore.cityOptions
  if (configured.length) {
    return configured.map((c) => ({
      id: c.id,
      displayName: locale.value === 'zh-Hans'
        ? c.displayName
        : allCities.value.find((city) => city.id === c.id)?.displayName || c.displayName,
      matchNames: [c.displayName, ...(allCities.value.find((city) => city.id === c.id)?.matchNames || [])],
      region: "",
      // 后台配置的热门城市只给了中文名与 region.id；
      // code 用中文名兜底（上层会走后端归一化换出真实写法）。
      code: c.displayName,
      iso: '',
    }))
  }
  const all = allCities.value
  if (!all.length) return []
  return HOT_CITIES.map((zhName) => all.find((c) => c.matchNames.includes(zhName))).filter(Boolean) as CityOption[]
})

// 键盘避让说明：之前用 @keyboardheightchange + adjust-position=false 手动上移
// 弹层（2026-12-02 移除）。实测键盘弹起瞬间改 marginBottom 会让正在获取焦点的
// input 丢失焦点 → 键盘秒收，表现为「搜索框闪退/无法输入」（Android/鸿蒙同现）。
// 现在用默认 adjust-position（true）：键盘弹起时 webview 视口收缩，
// fixed 底部的弹层自动停在键盘上方，不需要手动算高度。

// ── 将英文城市名数组转为 CityOption ──
//
// 数据源：/events/cities（当前筛选下真实有活动的城市），值是库内原始写法。
//
// ⚠️ 这条数据源**只有英文原值**，没有其它语言的译名 ⇒ 展示名只能来自词典。
//    词典不可用时（老版本服务端）：中文界面回落到包内静态表，
//    其它语言界面回落到英文原值（与升级前行为一致）。
function enListToOptions(enList: string[]): CityOption[] {
  return enList.map((en) => {
    const dictName = regionName(en)
    const hasDict = !!dictName && dictName !== en
    const zh = formatCity(en) || en
    const displayName = hasDict
      ? dictName
      : (locale.value === 'zh-Hans' ? zh : en)
    // 从 ALL_CITIES_META 里找省份标签，找不到留空
    const meta = ALL_CITIES_META.find((m) => m.name === zh)
    // code 直接用 /events/cities 返回的原值：那就是库内真实写法，最准
    // ⚠️ iso 拿不到：这条数据源只有英文名，没有国家代码
    return { id: en, displayName, matchNames: [en, zh], region: meta?.region ?? "", code: en, iso: '' }
  })
}

// ── 将 regions API 返回的列表转为 CityOption ──
function regionListToOptions(list: RegionItem[]): CityOption[] {
  return list.map((r) => {
    // 展示名：优先走地区词典（与服务端 /regions 的多语字段口径一致），
    // 词典不可用时回落 /regions 返回的 name_zh/name_en 等字段。
    const localizedName = locale.value === 'zh-Hans' ? r.name_zh
      : locale.value === 'ja' ? r.name_ja
      : locale.value === 'ko' ? r.name_ko
      : r.name_en
    const dictName = regionName(r.name)
    const displayName = (dictName && dictName !== r.name)
      ? dictName
      : (localizedName || r.display_name || r.name_en || r.name)
    return {
      id: r.id,
      displayName,
      matchNames: [...new Set([r.name, r.name_en, r.name_zh, r.name_ja, r.name_ko, formatCity(r.name)].filter((name): name is string => Boolean(name)))],
      region: r.iso || "",
      // code 用 regions.name（英文），上层再走后端归一化换出全部等价写法
      code: r.name,
      // iso 用 regions.iso（国家两位代码）—— 上报流程据此自动填 country
      iso: r.iso || '',
    }
  })
}

// ── 打开弹层：数据源优先级 availableCities > regions API ──
watch(() => props.visible, async (v) => {
  // 开合都要复位定位态并停掉兜底定时器。
  // 用户在「定位中...」时手动关掉弹窗是常见操作，若 locating 残留为 true，
  // 下次打开会顶着上一轮的转圈文案；兜底定时器若留下，会在弹窗已关闭时
  // 对已卸载的 DOM 写 locateMsg。
  locating.value = false;
  clearCityPickerTimers();

  if (!v) {
    keyword.value = "";
    isSearching.value = false;
    currentPage.value = 1;
    locateMsg.value = "";
    locateError.value = false;
    return
  }
  // 每次打开都清掉上一轮的定位提示
  locateMsg.value = "";
  locateError.value = false;

  // 后台配置的热门城市：拉取不阻塞弹层显示（失败时用内置名单兜底）
  hotStore.load();

  // 优先使用父组件传入的动态城市列表（/events/cities 接口结果）
  if (props.availableCities && props.availableCities.length > 0) {
    allCities.value   = enListToOptions(props.availableCities)
    displayList.value = applyKeyword(allCities.value, keyword.value)
    return
  }

  // 兜底：从 regions API 拉全量城市（不传 availableCities 时，或列表为空时）
  if (allCities.value.length > 0) { displayList.value = allCities.value; return }
  await loadCitiesPage(1)
})

// ── availableCities 变化时清空缓存，下次打开重新计算 ──
watch(() => props.availableCities, () => { allCities.value = []; currentPage.value = 1 })

watch(locale, () => {
  allCities.value = []
  currentPage.value = 1
  if (!props.visible) return
  if (props.availableCities?.length) {
    allCities.value = enListToOptions(props.availableCities)
    displayList.value = applyKeyword(allCities.value, keyword.value)
    return
  }
  void loadCitiesPage(1)
})

// ── 加载城市分页数据 ──
/** 每页条数：50 条足够填满弹窗两三屏，再多只是白白拉大响应体 */
const CITY_PAGE_SIZE = 50
/** 累计渲染上限：城市是固定数据集（约 300 条），但仍加一道防线，
 *  万一后端把 Country 级 region 也混进来，也不会无限膨胀。 */
const CITIES_MAX = 500

async function loadCitiesPage(page: number) {
  const isFirstPage = page === 1
  if (isFirstPage) {
    loading.value = true
  } else {
    loadingMore.value = true
  }

  try {
    const r = await regionApi.listCities(page, CITY_PAGE_SIZE)
    const newCities = regionListToOptions(r.list)

    if (isFirstPage) {
      allCities.value = newCities
    } else {
      allCities.value = [...allCities.value, ...newCities].slice(0, CITIES_MAX)
    }

    totalCount.value = r.total
    currentPage.value = page
    displayList.value = allCities.value
  } catch {
    if (isFirstPage) {
      displayList.value = []
    }
  } finally {
    loading.value = false
    loadingMore.value = false
  }
}

// ── 滚动到底部加载更多 ──
function onScrollToLower() {
  // 搜索模式下不加载更多（搜索结果已全部返回）
  if (keyword.value.trim()) return
  // 正在加载 / 没有更多 / 已达渲染上限时不重复加载
  if (loadingMore.value || !hasMore.value) return
  if (allCities.value.length >= CITIES_MAX) return

  loadCitiesPage(currentPage.value + 1)
}

// ── 本地关键字过滤 ──
function applyKeyword(options: CityOption[], kw: string): CityOption[] {
  if (!kw.trim()) return options
  const lower = kw.toLowerCase()
  return options.filter(
    (c) => c.displayName.includes(kw) || c.matchNames.some((name) => name.includes(kw)) || c.id.toLowerCase().includes(lower),
  )
}

function isSelected(city: CityOption): boolean {
  return city.displayName === props.selectedCity || city.matchNames.includes(props.selectedCity)
}

let searchTimer: ReturnType<typeof setTimeout> | null = null
// 定位超时兜底句柄必须提到模块级：早前是 reLocate() 的局部变量，
// 用户在 3s 内直接关掉弹窗时无人能 clearTimeout，回调会对已卸载的组件写 ref
let locateSafeTimer: ReturnType<typeof setTimeout> | null = null

function clearLocateSafeTimer() {
  if (locateSafeTimer) {
    clearTimeout(locateSafeTimer)
    locateSafeTimer = null
  }
}

/** 弹窗被卸载时停掉所有在途定时器 */
function clearCityPickerTimers() {
  if (searchTimer) {
    clearTimeout(searchTimer)
    searchTimer = null
  }
  clearLocateSafeTimer()
}

onUnmounted(() => {
  clearCityPickerTimers()
})

function onSearch() {
  if (searchTimer) clearTimeout(searchTimer)
  // 开始搜索即清掉上一轮的定位提示
  locateMsg.value = ''

  if (!keyword.value.trim()) {
    isSearching.value = false
    displayList.value = allCities.value
    return
  }

  // 有 availableCities 时本地过滤即可，无需调后端搜索
  if (props.availableCities && props.availableCities.length > 0) {
    isSearching.value = true
    displayList.value = applyKeyword(allCities.value, keyword.value)
    return
  }

  // 搜索模式：调用后端搜索接口，返回所有匹配结果（不限200条）
  searchTimer = setTimeout(async () => {
    searchTimer = null
    isSearching.value = true
    loading.value = true
    try {
      const r = await regionApi.search(keyword.value.trim(), 1, 30) // 搜索结果最多 30 条
      searchResults.value = regionListToOptions(r.list)
      displayList.value   = searchResults.value
    } catch {
      displayList.value = []
    } finally {
      loading.value = false
    }
  }, 300)
}

function isSubscribed(id: string): boolean {
  return props.subscribedIds ? props.subscribedIds.includes(id) : false
}

function close() {
  emit("update:visible", false)
}

/**
 * 遮罩点击：**只有点在遮罩空白处**才关弹层。
 *
 * ⚠️ 不能靠 `@click.stop` 挡冒泡 —— uni-app App 端把 `.stop` 修饰符整个丢弃了
 * （编译产物里 `withModifiers` 出现 0 次），点搜索框时 click 会冒泡到遮罩
 * ⇒ 弹层被关、input 立刻失焦。详见 utils/event.ts。
 */
function onMaskClick(e: unknown) {
  if (isInsidePopup(e, '.city-popup')) return
  close()
}

/** 拖遮罩空白处时阻止背景跟着滚（等价于原来的 .prevent）。 */
function onMaskTouchmove(e: unknown) {
  preventOutsidePopup(e, '.city-popup')
}

/** 弹层内部：阻止冒泡到遮罩。 */
function onPopupClick(e: unknown) {
  stopPropagation(e)
}

/** 列表内部滚动：阻止冒泡到遮罩，避免背景跟着滚。 */
function onListTouchmove(e: unknown) {
  stopPropagation(e)
}

function pick(city: CityOption) {
  // emit { name, id, code, iso } 对象，上层可按需取
  //   name  = 中文显示名
  //   id    = regions 表主键（订阅流程需要）
  //   code  = 英文写法（筛活动用 / 落库用）
  //   iso   = 国家两位代码（场馆 / 场次的 country 自动填）
  // 兼容历史：name 保留中文显示名，id 为 regions 表主键（订阅流程需要），
  // code 为英文写法（筛活动用）
  emit("select", {
    name: city.displayName,
    id: city.id,
    code: city.code,
    iso: city.iso,
  })
  emit("update:visible", false)
}

// 重新定位功能
async function reLocate() {
  locating.value = true
  locateMsg.value = ''
  locateError.value = false

  // 超时兜底：30s 内未完成则显示提示。
  //
  // 这个定时器的作用是**防挂死**，不是"给用户慢慢等"——
  // 正常路径本来就该很快：
  //   坐标定位 8s → 首选 IP 10s → 兜底 IP 10s，最坏约 28s。
  // 兜底设在最坏路径之上留 2s 余量；到点即代表链路异常（非预期挂死），
  // 立刻提示手动选择，不让用户干等。
  //
  // 为什么不是 3s（IP 时代的值）：3s 会在**绝大多数真机**上误判为失败，
  // 进而在下面 `if (!locating.value) return` 处把已经成功的结果丢掉。
  const fallback = () => {
    locateSafeTimer = null
    locating.value = false
    locateMsg.value = t('cityPicker.locateFailed')
    locateError.value = true
  }
  if (locateSafeTimer) clearTimeout(locateSafeTimer)
  locateSafeTimer = setTimeout(fallback, 30000)

  try {
    // force: true —— 用户点「重新定位」的前提就是当前城市不对（出差 / 换网络 / 用了代理），
    // 若命中 24h 缓存按下去毫无变化，这个按钮就等于坏了。
    // precise: true —— 只有用户主动点这个按钮时才申请精确位置权限，
    // 这是「权限必须在用户主动触发时申请」这条应用市场要求的落点。
    //
    // 返回的是结构化结果：name（中文显示名）+ codes（库内全部等价写法）。
    // codes 必须一并带给上层 —— 只给一个写法会漏掉同城另一批场次
    // （香港 = "Hong Kong" + "Xianggang"）。
    const located = await locateCity({ force: true, precise: true })
    clearLocateSafeTimer()
    // 接口返回与兜底定时器谁先到不确定，fallback 已把 locating 置 false 即代表它赢了
    if (!locating.value) return
    // 成功路径必须复位：pick() 只 emit 关闭，本身不碰 locating。
    // 一旦上层没有响应 visible 变化把弹窗关掉，弹窗就会留在原地、
    // 顶着「定位中...」的文案——定位其实早已成功，界面却永远转圈。
    // 失败路径经由 fallback() 复位，成功路径必须自己来，两条路径才对称。
    locating.value = false
    // 在可选列表里找这个城市：找得到就直接选中，找不到如实告知。
    // 匹配用中文显示名（列表里展示的就是它）。
    const cityOption = allCities.value.find((c) => c.displayName === located.name || c.matchNames.includes(located.name))
    if (cityOption) {
      // 定位成功后自动选择该城市
      pick(cityOption)
    } else {
      // 定位出的城市不在可选列表里（如海外城市），如实告知而非静默失败
      locateMsg.value = t('cityPicker.located', { name: located.name })
      locateError.value = false
    }
  } catch (e) {
    clearLocateSafeTimer()
    // 弹层打开期间的错误必须内联展示：mask 的 z-index 9999 会盖住 uni-toast 的 999
    console.error("[CityPicker] 定位失败", e)
    fallback()
  }
}
</script>

<style scoped>
.city-mask {
  position: fixed;
  top: 0;
  left: 0;
  right: 0;
  bottom: 0;
  background: rgba(0, 0, 0, 0.5);
  z-index: 9999;
  display: flex;
  align-items: flex-end;
}
.city-popup {
  width: 100%;
  height: 80vh; /* 固定高度，防止内容变化时弹框高度跳动 */
  background: #fff;
  border-radius: 32rpx 32rpx 0 0;
  padding: 30rpx;
  /* ⚠️ 底部安全区：弹层底边紧贴屏幕底部，没有这块内边距时
     iOS 的 Home Indicator / 安卓手势条会压住最后一行城市，**点不到**。 */
  padding-bottom: calc(30rpx + env(safe-area-inset-bottom));
  display: flex;
  flex-direction: column;
}
.city-popup-header {
  display: flex;
  align-items: center;
  justify-content: space-between;
  margin-bottom: 24rpx;
}
.city-popup-title {
  font-size: 36rpx;
  font-weight: 700;
  color: #111;
}
.city-popup-close {
  font-size: 32rpx;
  color: #999;
  padding: 10rpx;
}
.city-search {
  display: flex;
  align-items: center;
  gap: 10rpx;
  background: rgba(248, 248, 248, 1);
  border: 2rpx solid rgba(254, 165, 0, 1);
  border-radius: 40rpx;
  padding: 14rpx 24rpx;
  margin-bottom: 16rpx;
}
.city-search-input {
  flex: 1;
  font-size: 26rpx;
  color: #111;
  background: transparent;
}
.city-search-placeholder {
  color: #bbb;
}
.city-search-clear {
  font-size: 24rpx;
  color: #999;
  padding: 0 4rpx;
}
.city-locate-row {
  display: flex;
  align-items: center;
  justify-content: space-between;
  margin-bottom: 16rpx;
  padding: 0 8rpx;
}
.city-locate-label {
  font-size: 24rpx;
  color: #999;
}
.city-locate-msg {
  font-size: 24rpx;
  color: rgba(32, 180, 170, 1);
  line-height: 1.5;
  padding: 0 8rpx;
  margin-bottom: 16rpx;
}
.city-locate-msg--error {
  color: #e64340;
}
.city-locate-btn {
  display: flex;
  align-items: center;
  gap: 8rpx;
  background: rgba(32, 226, 215, 0.12);
  border-radius: 30rpx;
  padding: 12rpx 24rpx;
}
.city-locate-text {
  font-size: 26rpx;
  color: rgba(32, 180, 170, 1);
  font-weight: 500;
}
.city-list-scroll {
  flex: 1;
  overflow: hidden; /* 配合 scroll-view 的 scroll-y 属性 */
}
.city-row {
  display: flex;
  align-items: center;
  justify-content: space-between;
  padding: 24rpx 8rpx;
  border-bottom: 1rpx solid rgba(240, 240, 240, 1);
}
.city-row--active {
  background: rgba(254, 165, 0, 0.06);
}
.city-row-left {
  font-size: 30rpx;
  color: rgba(254, 165, 0, 1);
  font-weight: 500;
}
.city-row-right {
  display: flex;
  align-items: center;
  gap: 6rpx;
}
.city-row-region {
  font-size: 22rpx;
  color: rgba(220, 80, 80, 1);
}
.subscribed-badge {
  font-size: 20rpx;
  color: #fea500;
  background: rgba(254, 165, 0, 0.12);
  border-radius: 20rpx;
  padding: 4rpx 14rpx;
}
.city-loading {
  padding: 60rpx 0;
  text-align: center;
}
.city-loading-text {
  font-size: 26rpx;
  color: #999;
}
.city-empty {
  padding: 60rpx 0;
  text-align: center;
}
.city-empty-text {
  font-size: 26rpx;
  color: #999;
}
.city-loading-more {
  padding: 30rpx 0;
  text-align: center;
}
.city-loading-more-text {
  font-size: 24rpx;
  color: #999;
}
/* 热门城市区块 */
.city-hot-section {
  margin-bottom: 24rpx;
}
.city-section-title {
  font-size: 24rpx;
  color: #999;
  display: block;
  margin-bottom: 16rpx;
  padding-left: 8rpx;
}
.city-hot-grid {
  display: grid;
  grid-template-columns: repeat(4, 1fr);
  gap: 16rpx;
}
.city-hot-item {
  background: rgba(248, 248, 248, 1);
  border-radius: 12rpx;
  padding: 20rpx 16rpx;
  text-align: center;
}
.city-hot-item--active {
  background: rgba(254, 165, 0, 0.12);
}
.city-hot-item-text {
  font-size: 26rpx;
  color: #333;
}
.city-hot-item--active .city-hot-item-text {
  color: rgba(254, 165, 0, 1);
  font-weight: 600;
}
/* 全部城市标题区 */
.city-section {
  margin-top: 16rpx;
  margin-bottom: 8rpx;
}
</style>
