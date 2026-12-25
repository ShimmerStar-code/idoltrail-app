<!--
  EntityPicker  已有实体（偶像 / 场馆 / 活动）搜索选择器
  ─────────────────────────────────────
  上报情报时经常要挂到「库里已有的东西」上：
    · 参演偶像 → 已有偶像
    · 场次场馆 → 已有场馆
    · 加场次   → 已有活动
  这些搜索接口都是公开的（/search/artists、/search/places、/search/events），
  不需要登录态。

  ⚠️ 弹层高度必须**写死**（height），不能用 max-height ——
  见 .ep-popup 的注释：内容一变、底部对齐的弹层顶部就跳，
  正在聚焦的 input 被移动 → 失焦 → 键盘收起 → 再跳 ⇒ 表现为「搜索框闪退」。

  ⚠️ 搜索框用的是**偶像页同一个组件**（components/SearchInput）：
  两处长得一样、用起来也一样，用户不用每进一处就重新适应。
  挑偶像时额外带**偶像搜索历史**（本地存、上限 20 条），
  点历史词直接回填并搜索 ⇒ 反复挑同一位/同一组偶像时不用重新打字。

  props:
    visible        boolean
    kind           'artist' | 'venue' | 'event'
    title          string        弹层标题
    excludeIds     string[]      已选中的 id（不再出现在结果里）

  emits:
    update:visible
    pick           { id, name, subtitle, raw }
-->
<template>
  <!--
    遮罩与弹层是**平级**的两个元素（不是父子）。

    ⚠️ 为什么要这么写（真机实测踩出来的）：
    uni-app App 端 ① 不支持 `.stop` 修饰符、② Vue handler 收到的事件对象里
    `target` 是**绑定 handler 的元素本身**、`currentTarget` 是 undefined
    ⇒ 靠「判断点击目标是不是遮罩自己」来区分「点空白关闭 / 点内容不关」**行不通**。

    改成平级后：
      · 弹层内部的 click **不会冒泡到遮罩**（遮罩不是它的祖先）⇒ 天然不误关；
      · 遮罩只覆盖弹层以上的区域 ⇒ 点遮罩必然是「点空白」⇒ 直接 close 即可。
  -->
  <view v-if="visible" class="ep-mask" @click="close" @touchmove="onMaskTouchmove" />
  <view v-if="visible" class="ep-popup" @touchmove="onPopupTouchmove">
      <view class="ep-header">
        <text class="ep-title">{{ dialogTitle }}</text>
        <text class="ep-close" @click="close">✕</text>
      </view>

      <!--
        搜索框：与偶像页共用 SearchInput 组件。
        ⚠️ showClear 绑在 keyword 上（不是 focus 状态）：
          弹层里用户点一下输入框又立刻清空时，焦点仍在输入框里，
          若按 focus 显示清除按钮，会出现「有 ✕ 但点了没反应」的错觉。
      -->
      <view class="ep-search">
        <SearchInput
          v-model="keyword"
          :placeholder="searchPlaceholder"
          :active="!!keyword"
          :show-clear="!!keyword"
          @input="onInput"
          @confirm="onConfirm"
          @clear="clearKeyword"
        />
      </view>

      <scroll-view scroll-y class="ep-list" @touchmove="onListTouchmove">
        <!--
          偶像快捷区：**最近添加过的偶像**（一键加）+ **最近搜过的词**（一键搜）。

          ⚠️ 为什么只给偶像做：
            场馆/活动的搜索历史对用户没意义（用户找场馆时想的是「我见过的那家店」，
            不是「我搜过的词」）；而偶像是巡演里反复出现的同一批人，
            上报第 3 场时大概率还在加同一批偶像 ⇒ 一键加比重新搜省事得多。
        -->
        <template v-if="kind === 'artist' && !keyword">
          <view v-if="recentPicks.length" class="ep-history">
            <text class="ep-history-title">{{ t('submit.pickerRecentTitle') }}</text>
            <view class="ep-history-tags">
              <view
                v-for="a in recentPicks"
                :key="a.id"
                class="ep-history-tag ep-history-tag--pick"
                @click="pickRecent(a)"
              >
                <text class="ep-history-tag-text">{{ a.name }}</text>
              </view>
            </view>
          </view>

          <view v-if="artistHistory.length" class="ep-history">
            <text class="ep-history-title">{{ t('submit.pickerHistoryTitle') }}</text>
            <view class="ep-history-tags">
              <view
                v-for="item in artistHistory"
                :key="item.q"
                class="ep-history-tag"
                @click="pickHistory(item.q)"
              >
                <text class="ep-history-tag-text">{{ item.q }}</text>
              </view>
            </view>
          </view>
        </template>

        <view v-if="loading" class="ep-state">
          <text class="ep-state-text">{{ t('submit.searching') }}</text>
        </view>
        <template v-else>
          <view
            v-for="item in results"
            :key="item.id"
            class="ep-item"
          >
            <view class="ep-row">
              <view class="ep-row-main" @click="pick(item)">
                <view class="ep-row-left">
                  <text class="ep-row-name">{{ item.name }}</text>
                  <text v-if="item.subtitle" class="ep-row-sub">{{ item.subtitle }}</text>
                </view>
              </view>
              <view class="ep-row-right">
                <!-- 详情操作与可选中区域并列，避免 App 端事件冒泡误触发选择。 -->
                <view class="ep-detail-btn" @click="toggleDetail(item)">
                  <text class="ep-detail-btn-text">
                    {{ expandedId === item.id ? t('submit.detailHide') : t('submit.detailShow') }}
                  </text>
                </view>
                <view class="ep-pick-btn" @click="pick(item)">
                  <uni-icons type="right" size="12" color="#ccc" />
                </view>
              </view>
            </view>

            <!--
              详情面板：**先看清楚再选**。

              ⚠️ 偶像尤其需要：库里同名偶像很常见（不同国家 / 同名的不同组合 /
                本名 vs 艺名），只看一行名字没法确认是哪一个 ⇒
                展开后能看到头像、国别、类型、性别、别名、简介。
            -->
            <view v-if="expandedId === item.id" class="ep-detail">
              <view v-if="detailLoadingId === item.id" class="ep-detail-state">
                <text class="ep-detail-state-text">{{ t('submit.detailLoading') }}</text>
              </view>
              <view v-else-if="detailRows(item).length" class="ep-detail-body">
                <image
                  v-if="detailAvatar(item)"
                  class="ep-detail-avatar"
                  :src="detailAvatar(item)"
                  mode="aspectFill"
                  @error="markAvatarFailed(detailCache[item.id])"
                />
                <view class="ep-detail-rows">
                  <view v-for="row in detailRows(item)" :key="row.label" class="ep-detail-row">
                    <text class="ep-detail-label">{{ row.label }}</text>
                    <text class="ep-detail-value">{{ row.value }}</text>
                  </view>
                </view>
              </view>
              <text v-else class="ep-detail-state-text">{{ t('submit.detailEmpty') }}</text>
            </view>
          </view>
          <view v-if="!results.length" class="ep-state">
            <text class="ep-state-text">{{ emptyText }}</text>
            <view v-if="searchFailed" class="ep-create-inline" @click="runSearch">
              <text class="ep-create-inline-text">{{ t('submit.targetRetry') }}</text>
            </view>
            <!--
              搜不到时的**下一步指引**。
              ⚠️ 以前这里放的是「新建「xxx」」按钮 —— 但向导里并没有接这个事件
                （EntityPicker 的 create 事件全仓无监听），点了什么也不会发生，
                是个死按钮。现在改成明确指向「个人中心 - 上传情报 - 新建偶像」
                这条真实存在的路径。
            -->
            <text v-else-if="notFoundHint" class="ep-create-inline-text ep-create-inline-text--hint">
              {{ notFoundHint }}
            </text>
          </view>
        </template>
      </scroll-view>
  </view>
</template>

<script setup lang="ts">
import { computed, ref, watch } from 'vue'
import { useI18n } from 'vue-i18n'
import { searchApi } from '@/api/search'
import { artistApi } from '@/api/artist'
import { eventApi } from '@/api/event'
import { venueApi } from '@/api/venue'
import { preventOutsidePopup, stopPropagation } from '@/utils/event'
import { getArtistAvatarSrc, markAvatarFailed } from '@/utils/avatar'
import { formatCity } from '@/constants/cities'
import {
  ARTIST_GENDER_OPTIONS,
  ARTIST_TYPE_OPTIONS,
  PLACE_TYPE_OPTIONS,
} from '@/constants/submissionMeta'
import {
  addArtistSearchHistory,
  addRecentArtistPick,
  getArtistSearchHistory,
  getRecentArtistPicks,
  type ArtistSearchHistoryItem,
  type RecentArtistPick,
} from '@/utils/artistSearchHistory'
import SearchInput from '@/components/SearchInput/index.vue'
import type { SearchResponse } from '@/types/search'

const { t } = useI18n()

const props = defineProps<{
  visible: boolean
  kind: 'artist' | 'venue' | 'event'
  title?: string
  excludeIds?: string[]
}>()

const emit = defineEmits<{
  (e: 'update:visible', v: boolean): void
  (e: 'pick', v: { id: string; name: string; subtitle: string; raw: any }): void
}>()

interface PickerItem {
  id: string
  name: string
  subtitle: string
  raw: any
}

const keyword = ref('')
const loading = ref(false)
const searchFailed = ref(false)
const results = ref<PickerItem[]>([])

/** 偶像搜索历史（本地存，上限 20 条）—— 只在 kind==='artist' 时展示 */
const artistHistory = ref<ArtistSearchHistoryItem[]>([])

/** 最近添加过的偶像（本地存，上限 20 条）—— 一键加入用 */
const recentPicks = ref<RecentArtistPick[]>([])

/** 竞态保护：只采纳最近一次发起的搜索 */
let seq = 0
let timer: ReturnType<typeof setTimeout> | null = null

const kindLabel = computed(() => {
  switch (props.kind) {
    case 'artist': return t('submit.pickerKindArtist')
    case 'venue': return t('submit.pickerKindVenue')
    default: return t('submit.pickerKindEvent')
  }
})

const searchPlaceholder = computed(() => {
  if (props.kind === 'artist') return t('submit.searchArtist')
  if (props.kind === 'venue') return t('submit.searchVenue')
  return t('submit.searchEvent')
})

const dialogTitle = computed(() => props.title || t('submit.pickerTitle') + kindLabel.value)

/**
 * 空态文案：还没输入关键字 ⇒ 提示开始搜索；搜过了 ⇒ 说明没匹配到。
 *
 * ⚠️ 这两种情况**不能**共用一句话：刚打开弹层就说「没有找到匹配的偶像」
 * 会让用户以为是自己输错了。
 */
const emptyText = computed(() => {
  if (searchFailed.value) return t('submit.pickerSearchFailed')
  if (!keyword.value.trim()) return t('submit.pickerSearchHint')
  return t('submit.noMatch') + kindLabel.value
})

/**
 * 搜不到时的下一步指引。
 *
 * ⚠️ 偶像：库里没有 ⇒ 让他去「个人中心 - 上传情报 - 新建偶像」建一条，
 *   建完（审核通过入库）之后就能在这里搜到了。
 *   这是向导里**真实存在**的路径，不是死按钮。
 */
const notFoundHint = computed(() => {
  if (props.kind === 'artist') return t('submit.pickerArtistNotFound')
  if (props.kind === 'venue') return t('submit.pickerVenueNotFound')
  return ''
})

function readHits<T>(res: SearchResponse<T> | undefined): T[] {
  if (Array.isArray(res)) return res
  return res?.hits ?? []
}

async function runSearch() {
  if (timer) clearTimeout(timer)
  const q = keyword.value.trim()
  if (!q) {
    results.value = []
    return
  }
  const my = ++seq
  loading.value = true
  searchFailed.value = false
  try {
    if (props.kind === 'artist') {
      const res = await searchApi.artists({ q })
      if (my !== seq) return
      results.value = readHits(res)
        .filter((h: any) => !props.excludeIds?.includes(String(h.id)))
        .map((h: any) => ({
          id: String(h.id),
          name: h.name || h.artist_name || '',
          subtitle: [h.country, h.type].filter(Boolean).join(' · '),
          raw: h,
        }))
    } else if (props.kind === 'venue') {
      const res = await searchApi.places({ q })
      if (my !== seq) return
      results.value = readHits(res)
        .filter((h: any) => !props.excludeIds?.includes(String(h.id)))
        .map((h: any) => ({
          id: String(h.id),
          name: h.name || '',
          subtitle: [h.city, h.country].filter(Boolean).join(' · '),
          raw: h,
        }))
    } else {
      const res = await searchApi.events({ q, status: 'all', purpose: 'add_session' })
      if (my !== seq) return
      results.value = readHits(res)
        .filter((h: any) => !props.excludeIds?.includes(String(h.id)))
        .map((h: any) => ({
          id: String(h.id),
          name: h.title || '',
          subtitle: eventSubtitle(h),
          raw: h,
        }))
    }
  } catch (e) {
    if (my === seq) {
      results.value = []
      searchFailed.value = true
    }
  } finally {
    if (my === seq) loading.value = false
  }
}

/** 活动副标题：首场日期 + 城市 */
function eventSubtitle(h: any) {
  const dates: string[] = []
  for (const s of h.sessions || []) {
    for (const t of s.times || []) {
      if (t.event_date && !dates.includes(t.event_date)) dates.push(t.event_date)
    }
  }
  dates.sort()
  const range = dates.length
    ? dates.length === 1
      ? dates[0]
      : `${dates[0]} ~ ${dates[dates.length - 1]}`
    : String(h.start_date || '').slice(0, 10)
  const city = h.sessions?.[0]?.city || ''
  return [formatCity(city), range].filter(Boolean).join(' · ')
}

function onInput() {
  if (timer) clearTimeout(timer)
  seq++
  searchFailed.value = false
  results.value = []
  loading.value = !!keyword.value.trim()
  if (!loading.value) return
  timer = setTimeout(() => {
    void runSearch()
  }, 300)
}

/**
 * 回车：立刻搜索，并把关键词记进**偶像搜索历史**。
 *
 * ⚠️ 只在 kind==='artist' 时记录 —— 场馆/活动的搜索词对「快速添加」没意义。
 * ⚠️ 只在**用户真的发起搜索**时记录，不挂在输入防抖上：
 *   否则 "Y"、"YO"、"YOA" 每个中间态都会进历史。
 */
function onConfirm() {
  const q = keyword.value.trim()
  if (!q) return
  void runSearch()
  if (props.kind === 'artist') {
    addArtistSearchHistory(q)
    loadArtistHistory()
  }
}

/** 点历史词：回填并直接搜 */
function pickHistory(q: string) {
  keyword.value = q
  void runSearch()
}

/**
 * 点「最近添加过的偶像」：直接选中。
 *
 * ⚠️ 走的是与搜索结果**同一条** pick 通道（emit 'pick'），
 *   上层拿到的结构完全一样 ⇒ 上层不需要区分「搜到的」还是「历史里的」。
 * ⚠️ 已在 excludeIds 里的（用户已经选过的）不再展示，避免重复添加。
 */
function pickRecent(a: RecentArtistPick) {
  if (props.excludeIds?.includes(a.id)) return
  emit('pick', { id: a.id, name: a.name, subtitle: a.subtitle || '', raw: { id: a.id } })
  close()
}

function clearKeyword() {
  keyword.value = ''
  results.value = []
  loading.value = false
  searchFailed.value = false
  seq++
  if (timer) clearTimeout(timer)
}

/** 读偶像搜索历史 + 最近添加记录（本地存储） */
function loadArtistHistory() {
  artistHistory.value = getArtistSearchHistory()
  recentPicks.value = getRecentArtistPicks().filter(
    (a) => !props.excludeIds?.includes(a.id),
  )
}

/* ── 详情展开 ──────────────────────────────────────────────────────── */

/**
 * 当前展开详情的条目 id（同一时刻只展开一个）。
 *
 * ⚠️ 为什么必须有「查看详情」：
 *   偶像重名很常见（不同国家 / 同名的不同组合 / 本名 vs 艺名），
 *   只看一行「名字 + 国别 · 类型」没法确认到底是哪一个 ⇒
 *   必须能展开看头像、国别、类型、性别、别名、简介。
 */
const expandedId = ref('')
/** 详情缓存：id → 详情对象（null = 查过但没有） */
const detailCache = ref<Record<string, any>>({})
/** 正在拉详情的条目 id */
const detailLoadingId = ref('')

/**
 * 展开 / 收起某条的详情。
 *
 * ⚠️ 详情拉不到**不影响选中**：面板显示「暂无更多资料」，
 *    用户照样可以直接点行选中。
 */
async function toggleDetail(item: PickerItem) {
  if (expandedId.value === item.id) {
    expandedId.value = ''
    return
  }
  expandedId.value = item.id
  if (detailCache.value[item.id] !== undefined) return
  detailLoadingId.value = item.id
  try {
    const detail = await fetchDetail(item)
    detailCache.value = { ...detailCache.value, [item.id]: detail }
  } catch (e) {
    detailCache.value = { ...detailCache.value, [item.id]: null }
  } finally {
    if (detailLoadingId.value === item.id) detailLoadingId.value = ''
  }
}

/**
 * 拉条目的详情。
 *
 * ⚠️ 三种 kind 的详情来源不同：
 *   · 偶像 → GET /artists/{id}（头像 / 国别 / 类型 / 性别 / 别名 / 简介）
 *   · 场馆 → **没有单查接口**，只能按城市列一次再从里面挑
 *   · 活动 → GET /events/{id}
 * 查不到就返回 null（面板显示「暂无更多资料」）。
 */
async function fetchDetail(item: PickerItem) {
  if (props.kind === 'artist') {
    const d = await artistApi.detail(item.id, { relations: 'none' })
    return d || null
  }
  if (props.kind === 'venue') {
    const cityId = String(item.raw?.city_id || '')
    if (!cityId) return null
    const res = await venueApi.listByCity(cityId, 1, 100)
    const list = res?.list || []
    return list.find((p) => String(p.id) === item.id) || null
  }
  const d = await eventApi.detail(Number(item.id))
  return d || null
}

/** 枚举 code → 展示文案 */
function artistTypeLabel(value: string) {
  const hit = ARTIST_TYPE_OPTIONS.find((o) => o.value === value)
  return hit ? t(hit.labelKey) : value
}
function artistGenderLabel(value: string) {
  const hit = ARTIST_GENDER_OPTIONS.find((o) => o.value === value)
  return hit ? t(hit.labelKey) : value
}
function venueTypeLabel(value: string) {
  const hit = PLACE_TYPE_OPTIONS.find((o) => o.value === value)
  return hit ? t(hit.labelKey) : value
}

/**
 * 详情面板的头像（只有偶像有）。
 *
 * 偶像走 getArtistAvatarSrc 统一出口：库里没配头像、或地址取不到图
 * （维基百科文件页 / 404 / 弱网）时自动换成按性别分的默认头像，
 * 而不是像以前那样直接不渲染、留一块空白。
 */
function detailAvatar(item: PickerItem): string {
  const d = detailCache.value[item.id]
  if (!d || props.kind !== 'artist') return ''
  return getArtistAvatarSrc({
    avatar_url: d.avatar_url,
    type: d.type,
    gender: d.gender,
  })
}

/** 详情面板里要展示的「标签 - 值」行 */
function detailRows(item: PickerItem): { label: string; value: string }[] {
  const d = detailCache.value[item.id]
  if (!d) return []
  const rows: { label: string; value: string }[] = []
  if (props.kind === 'artist') {
    if (d.country) rows.push({ label: t('submit.detailCountry'), value: d.country })
    if (d.type) rows.push({ label: t('submit.fieldTypeGeneric'), value: artistTypeLabel(d.type) })
    if (d.gender) rows.push({ label: t('submit.fieldGender'), value: artistGenderLabel(d.gender) })
    if (d.detail?.area_name) rows.push({ label: t('submit.detailArea'), value: d.detail.area_name })
    const aliases = (d.aliases || []).map((a: any) => a.name).filter(Boolean)
    if (aliases.length) rows.push({ label: t('submit.detailAliases'), value: aliases.join(' / ') })
    if (d.detail?.description) {
      rows.push({ label: t('submit.detailIntro'), value: String(d.detail.description).slice(0, 300) })
    }
    return rows
  }
  if (props.kind === 'venue') {
    const city = item.raw?.city || ''
    if (city) rows.push({ label: t('submit.fieldCity'), value: formatCity(city) || city })
    if (d.country) rows.push({ label: t('submit.detailCountry'), value: d.country })
    if (d.type) rows.push({ label: t('submit.fieldTypeGeneric'), value: venueTypeLabel(d.type) })
    if (d.address) rows.push({ label: t('submit.fieldAddress'), value: d.address })
    if (typeof d.event_count === 'number') {
      rows.push({ label: t('submit.detailEventCount'), value: String(d.event_count) })
    }
    return rows
  }
  // 活动
  const city = d.sessions?.[0]?.city || ''
  if (city) rows.push({ label: t('submit.fieldCity'), value: formatCity(city) || city })
  if (d.type) rows.push({ label: t('submit.fieldEventType'), value: String(d.type) })
  const dates = eventDates(d)
  if (dates) rows.push({ label: t('submit.detailDates'), value: dates })
  return rows
}

/** 活动详情里的日期范围 */
function eventDates(d: any): string {
  const list: string[] = []
  for (const s of d?.sessions || []) {
    for (const tm of s.times || []) {
      if (tm.event_date && !list.includes(tm.event_date)) list.push(tm.event_date)
    }
  }
  if (!list.length) return ''
  list.sort()
  return list.length === 1 ? list[0] : `${list[0]} ~ ${list[list.length - 1]}`
}

function pick(item: PickerItem) {
  // 记一笔「最近添加过的偶像」⇒ 下次打开弹层可以一键加
  // ⚠️ 只记库里已有的偶像（id 非空）；本地新建的还没落库，记了下次点会找不到人。
  if (props.kind === 'artist') {
    addRecentArtistPick({ id: item.id, name: item.name, subtitle: item.subtitle })
  }
  emit('pick', { id: item.id, name: item.name, subtitle: item.subtitle, raw: item.raw })
  close()
}

/**
 * 遮罩点击：**直接关闭**。
 *
 * ⚠️ 遮罩与弹层是**平级**的（遮罩只覆盖弹层以上的区域），所以点遮罩必然是
 * 「点空白」；而弹层内部的 click 因为遮罩不是它的祖先，**根本到不了这里**
 * ⇒ 不用判断点击目标。
 *
 * ⚠️ 不能用「判断 target/currentTarget」的办法：uni-app App 端 Vue handler
 * 收到的事件对象里 `target` 是绑定元素本身、`currentTarget` 是 undefined。
 * 详见 utils/event.ts。
 */
function close() {
  emit('update:visible', false)
}

/** 拖遮罩区域时阻止背景跟着滚（等价于原来的 .prevent）。 */
function onMaskTouchmove(e: unknown) {
  preventOutsidePopup(e)
}

/** 弹层内部拖动：阻止冒泡，避免背景跟着滚。 */
function onPopupTouchmove(e: unknown) {
  stopPropagation(e)
}

/** 列表内部滚动：阻止冒泡到遮罩，避免背景跟着滚。 */
function onListTouchmove(e: unknown) {
  stopPropagation(e)
}

watch(
  () => props.visible,
  (v) => {
    clearKeyword()
    if (v) {
      // 重新打开时收起详情：上次的展开状态与缓存不该带到新一轮搜索里
      expandedId.value = ''
      detailCache.value = {}
      detailLoadingId.value = ''
      // 打开时读一次偶像搜索历史（本地存储，弹层里直接展示）
      if (props.kind === 'artist') loadArtistHistory()
    }
  },
)
</script>

<style scoped>
.ep-mask {
  /*
   * 遮罩只覆盖**弹层以上**的区域。
   *
   * ⚠️ 为什么不是 `inset: 0` 的整屏遮罩 + 弹层做子元素：
   *   那样弹层内部的 click 会冒泡到遮罩 ⇒ 点搜索框就把弹层关掉（闪退）。
   *   uni-app App 端又不能靠 `.stop` / `target` 判断来区分（见 utils/event.ts）。
   * 改成「平级 + 遮罩只盖上半屏」后：
   *   · 弹层内部的 click 到不了遮罩 ⇒ 天然不误关；
   *   · 点遮罩必然是点空白 ⇒ 直接关闭即可。
   */
  position: fixed;
  top: 0;
  left: 0;
  right: 0;
  bottom: 76vh;
  background: rgba(0, 0, 0, 0.45);
  z-index: 9999;
}

.ep-popup {
  position: fixed;
  left: 0;
  right: 0;
  bottom: 0;
  z-index: 10000;
  /*
   * ⚠️ 必须用**固定高度**，不能用 max-height。
   *
   * 症状：搜索框一打字就「闪退」（输入框失焦、键盘秒收）。
   * 根因：弹层是底部对齐的，高度若跟着内容变，搜索结果一变 →
   *       弹层顶部上下跳 → 正在聚焦的 input 被移动 → 失焦 → 键盘收起
   *       → 视口变化 → 再跳 ⇒ 死循环，表现为闪退。
   * 修法：高度写死，长内容在内部 scroll-view 里滚（见 .ep-list）。
   * 同款修法见 components/CityPicker/index.vue 的 .city-popup。
   */
  height: 76vh;
  background: #fff;
  border-radius: 28rpx 28rpx 0 0;
  display: flex;
  flex-direction: column;
  overflow: hidden;
}

.ep-header {
  display: flex;
  align-items: center;
  justify-content: space-between;
  padding: 26rpx 30rpx 16rpx;
}

.ep-title {
  font-size: 30rpx;
  font-weight: 600;
  color: #333;
}

.ep-close {
  font-size: 34rpx;
  color: #999;
  padding: 0 10rpx;
}

/*
  搜索框外层：只负责留白与圆角裁剪，
  真正的输入框是共用组件 components/SearchInput（与偶像页同一个）。
*/
.ep-search {
  margin: 0 30rpx 16rpx;
}

.ep-list {
  flex: 1;
  min-height: 240rpx;
}

/* 偶像搜索历史（点一下回填并搜索） */
.ep-history {
  padding: 4rpx 30rpx 20rpx;
}

.ep-history-title {
  display: block;
  font-size: 23rpx;
  color: #999;
  margin-bottom: 14rpx;
}

.ep-history-tags {
  display: flex;
  flex-wrap: wrap;
  gap: 14rpx;
}

.ep-history-tag {
  max-width: 100%;
  padding: 12rpx 24rpx;
  border-radius: 30rpx;
  background: #f5f5f5;
}

/* 「最近添加过的偶像」：品牌橙底，和「最近搜过的词」区分开 */
.ep-history-tag--pick {
  background: rgba(254, 165, 0, 0.12);
}

.ep-history-tag--pick .ep-history-tag-text {
  color: #8a5600;
  font-weight: 500;
}

.ep-history-tag-text {
  font-size: 25rpx;
  color: #555;
}

.ep-state {
  padding: 60rpx 30rpx;
  text-align: center;
}

.ep-state-text {
  font-size: 26rpx;
  color: #aaa;
}

/* 搜不到时的指引（纯文字，不是按钮） */
.ep-create-inline {
  display: flex;
  align-items: center;
  justify-content: center;
  gap: 8rpx;
  margin-top: 24rpx;
  padding: 18rpx 24rpx;
  border-radius: 40rpx;
  background: rgba(254, 165, 0, 0.08);
}

.ep-create-inline-text {
  font-size: 27rpx;
  color: #fea500;
  font-weight: 500;
}

/* 指引文案（多行、居中、不可点） */
.ep-create-inline-text--hint {
  display: block;
  margin-top: 18rpx;
  padding: 0 30rpx;
  font-size: 24rpx;
  font-weight: 400;
  color: #999;
  line-height: 1.6;
}

/* 结果条目（行 + 可展开的详情面板） */
.ep-item {
  border-bottom: 1rpx solid #f2f2f2;
}

.ep-row {
  display: flex;
  align-items: center;
  justify-content: space-between;
  padding: 22rpx 30rpx;
}

.ep-row-main {
  flex: 1;
  min-width: 0;
}

.ep-row-right {
  display: flex;
  align-items: center;
  gap: 12rpx;
  flex-shrink: 0;
}

.ep-pick-btn {
  display: flex;
  align-items: center;
  justify-content: center;
  padding: 8rpx 0 8rpx 4rpx;
}

.ep-detail-btn {
  padding: 8rpx 18rpx;
  border-radius: 24rpx;
  background: rgba(254, 165, 0, 0.08);
}

.ep-detail-btn-text {
  font-size: 22rpx;
  color: #fea500;
}

/* 详情面板 */
.ep-detail {
  padding: 4rpx 30rpx 24rpx;
  background: #fafafa;
}

.ep-detail-body {
  display: flex;
  gap: 20rpx;
  padding-top: 14rpx;
}

.ep-detail-avatar {
  width: 96rpx;
  height: 96rpx;
  border-radius: 16rpx;
  background: #eee;
  flex-shrink: 0;
}

.ep-detail-rows {
  flex: 1;
  min-width: 0;
}

.ep-detail-row {
  display: flex;
  gap: 16rpx;
  margin-bottom: 8rpx;
}

.ep-detail-label {
  font-size: 22rpx;
  color: #999;
  width: 92rpx;
  flex-shrink: 0;
}

.ep-detail-value {
  flex: 1;
  min-width: 0;
  font-size: 22rpx;
  color: #444;
  line-height: 1.5;
}

.ep-detail-state {
  padding: 20rpx 0;
}

.ep-detail-state-text {
  font-size: 22rpx;
  color: #aaa;
}

.ep-row-left {
  flex: 1;
  min-width: 0;
}

.ep-row-name {
  display: block;
  font-size: 28rpx;
  color: #333;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.ep-row-sub {
  display: block;
  margin-top: 4rpx;
  font-size: 22rpx;
  color: #999;
}
</style>
