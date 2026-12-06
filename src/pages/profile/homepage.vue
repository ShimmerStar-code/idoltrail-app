<!--
  pages/profile/homepage  我的主页 / 他人主页
  ─────────────────────────────────────────────
  入口:
    - 个人中心「我的主页」→ 自己的主页（可编辑社交链接）
    - 友人帐点某人 → 「查看 TA 的主页」→ 他人主页（只读）

  这页是「引流工具」的落点:
    1. 成绩(收录条数 / 星币 / 名次) —— 让贡献被看见
    2. 个性化(头像 / 昵称 / 签名 / 加入时间)
    3. 社交主页链接(小红书 / 微博 / B站 / 公众号 / 抖音 / 其他) —— 粉丝的出口

  注意:
    - 社交链接是**用户主动填写**的公开信息，默认不填 = 不展示
    - 链接的合法性(平台白名单 / 域名白名单)由服务端校验，前端只做提示
    - 未登录也能看别人的主页（公开可读）
    - 星币只是友人帐的记分，不兑换任何实物或权益，文案里不要写成「赚星币」
-->
<template>
  <PageLayout>
    <view class="page">
      <view class="nav" :style="{ paddingTop: statusBarHeight + 'px' }">
        <uni-icons type="left" size="large" color="#333" @click="goBack" />
        <text class="nav-title">{{ isPlatformPublisher ? '官方主页' : isMe ? '我的主页' : 'TA 的主页' }}</text>
        <view v-if="!isPlatformPublisher" class="nav-action" @click="onShare">
          <uni-icons type="paperplane" size="18" color="#8A8F99" />
        </view>
        <view v-else class="nav-action" />
      </view>

      <scroll-view scroll-y class="scroll-body">
        <!-- 加载中 -->
        <view v-if="loading && !profile" class="state">
          <text class="state__text">加载中…</text>
        </view>

        <!-- 加载失败 -->
        <view v-else-if="loadError && !profile" class="state">
          <text class="state__text">{{ loadError }}</text>
          <text class="state__retry" @click="load">重新加载</text>
        </view>

        <view v-else-if="profileIntro" class="profile-card">
          <image class="avatar" :src="avatarSrc" mode="aspectFill" />
          <view class="profile-main">
            <view class="name-row">
              <text class="name">{{ profileIntro.nickname || '未设置昵称' }}</text>
              <image v-if="genderIcon" class="gender-icon" :src="genderIcon" mode="aspectFit" />
            </view>
            <text v-if="profileIntro.bio" class="bio">{{ profileIntro.bio }}</text>
            <view v-if="profileTags.length" class="tag-list">
              <view
                v-for="tag in profileTags"
                :key="tag.code"
                class="tag"
                :style="{ background: tag.color + '1A', borderColor: tag.color }"
              >
                <text class="tag__text" :style="{ color: tag.color }">{{ tag.label }}</text>
              </view>
            </view>
            <template v-if="profile">
              <text class="joined">加入于 {{ profile.user.register_at || '—' }}</text>
              <view class="coins">
                <image class="coin-icon" src="/static/icons/star_coin.svg" mode="aspectFit" />
                <text class="coins__num">{{ profile.stats.star_coins }}</text>
              </view>
            </template>
          </view>
        </view>

        <view v-if="isPlatformPublisher" class="section">
          <view class="chip-list">
            <view class="chip" @click="openLink(APP_WEBSITE_URL, '官方网站')">
              <view class="chip__head">
                <text class="chip__text">官方网站</text>
                <uni-icons type="right" size="10" color="#8A8F99" />
              </view>
              <text class="chip__account">{{ APP_WEBSITE_URL.replace('https://', '') }}</text>
            </view>
          </view>
        </view>

        <template v-if="profile">
          <!-- 成绩 -->
          <view class="stats-card">
            <view class="stat">
              <text class="stat__num">{{ profile.stats.submitted_count ?? 0 }}</text>
              <text class="stat__label">上传情报</text>
            </view>
            <view class="stat__divider" />
            <view class="stat">
              <text class="stat__num">{{ profile.stats.adopted_count ?? 0 }}</text>
              <text class="stat__label">被采纳</text>
            </view>
            <view class="stat__divider" />
            <view class="stat">
              <text class="stat__num stat__num--gold">{{ adoptionRateText }}</text>
              <text class="stat__label">采纳率</text>
            </view>
            <view class="stat__divider" />
            <view class="stat">
              <text class="stat__num stat__num--rank">{{ rankText }}</text>
              <text class="stat__label">总榜名次</text>
            </view>
          </view>

          <!-- 审核中的情报：说明「上传了但还没算数」的那部分 -->
          <view v-if="(profile.stats.pending_count ?? 0) > 0" class="pending-tip">
            <uni-icons type="info" size="14" color="#FEA500" />
            <text class="pending-tip__text"
              >还有 {{ profile.stats.pending_count }} 条情报在审核中，采纳后会计入成绩</text
            >
          </view>

          <!-- 社交主页链接 -->
          <view class="section">
            <view class="section-head">
              <text class="section-title">社交主页</text>
              <text v-if="isMe && !editing" class="section-action" @click="startEdit">编辑</text>
              <text v-else-if="isMe" class="section-action" @click="cancelEdit">取消</text>
            </view>

            <view v-if="editing" class="link-edit-list">
              <view v-for="(l, i) in draft" :key="i" class="link-edit-item">
                <view class="dot" :style="{ background: metaOf(l.platform).color }" />
                <view class="link-edit-main">
                  <text class="link-edit-title">{{ metaOf(l.platform).accountLabel }}</text>
                  <!-- 编辑态展示完整 URL，方便核对填的是不是这个平台的地址 -->
                  <text class="link-edit-url">{{ l.url }}</text>
                </view>
                <view class="link-del" @click="removeLink(i)">
                  <uni-icons type="close" size="16" color="#bbb" />
                </view>
              </view>
              <view
                v-if="draft.length < SOCIAL_LINK_MAX_COUNT"
                class="link-add"
                @click="openAddLink"
              >
                <uni-icons type="plus" size="16" color="#fea500" />
                <text class="link-add__text">添加主页链接</text>
              </view>
            </view>

            <view v-else-if="profile.social_links.length" class="chip-list">
              <view
                v-for="(l, i) in profile.social_links"
                :key="i"
                class="chip"
                :style="{ borderColor: metaOf(l.platform).color }"
                @click="openLink(l.url, l.title)"
              >
                <view class="chip__head">
                  <view class="dot" :style="{ background: metaOf(l.platform).color }" />
                  <text
                    class="chip__text"
                    :style="{ color: metaOf(l.platform).color }"
                    >{{ metaOf(l.platform).accountLabel }}</text
                  >
                  <uni-icons type="right" size="10" :color="metaOf(l.platform).color" />
                </view>
                <text class="chip__account">{{ linkAccount(l) }}</text>
              </view>
            </view>

            <view v-else class="empty-hint">
              <text class="empty-hint__text">{{
                isMe ? '还没有添加主页链接，分享你的小红书 / 微博 / B站给同好' : 'TA 还没有添加主页链接'
              }}</text>
            </view>
          </view>

          <!-- 收录的演出 -->
          <view class="section">
            <view class="section-head">
              <text class="section-title">{{ isMe ? '我收录的演出' : 'TA 收录的演出' }}</text>
              <text class="section-tip">{{ profile.contributions.length }} 场</text>
            </view>

            <view v-if="profile.contributions.length" class="contrib-list">
              <view
                v-for="c in profile.contributions"
                :key="c.id"
                class="contrib"
                @click="goEvent(c.event_id)"
              >
                <image
                  v-if="c.poster_url"
                  class="contrib__poster"
                  :src="c.poster_url"
                  mode="aspectFill"
                />
                <view v-else class="contrib__poster contrib__poster--empty" />
                <view class="contrib__main">
                  <text class="contrib__title">{{ c.title || '（未命名演出）' }}</text>
                  <text class="contrib__date">{{ dateOf(c) }}</text>
                </view>
                <uni-icons type="right" size="10" color="#ccc" />
              </view>
            </view>
            <view v-else class="empty-hint">
              <text class="empty-hint__text">{{
                isMe ? '还没有被收录的情报，去上传第一条吧' : 'TA 还没有收录过演出'
              }}</text>
            </view>
          </view>
        </template>

        <view class="bottom-spacer" />
      </scroll-view>

      <!-- 底部：编辑态保存 / 视图态去上传 -->
      <view v-if="isMe" class="cta-bar">
        <button v-if="editing" class="cta-btn" @click="save">
          {{ saving ? '保存中…' : '保存' }}
        </button>
        <button v-else class="cta-btn" @click="goSubmit">分享新情报</button>
      </view>

      <!-- 添加链接表单 -->
      <uni-popup
        ref="linkPopup"
        type="bottom"
        background-color="#fff"
        :is-mask-click="true"
        class="link-popup"
      >
        <view class="link-form">
          <text class="link-form__title">添加主页链接</text>

          <picker
            :range="platformLabels"
            :value="formIndex"
            @change="onPlatformChange"
          >
            <view class="link-form__row">
              <text class="link-form__label">平台</text>
              <view class="link-form__value">
                <text>{{ platformLabels[formIndex] }}</text>
                <uni-icons type="right" size="10" color="#bbb" />
              </view>
            </view>
          </picker>

          <view class="link-form__row">
            <text class="link-form__label">名称</text>
            <input
              v-model="form.title"
              class="link-form__input"
              placeholder="选填，如「日常更新」"
              placeholder-class="ph"
              :maxlength="24"
            />
          </view>

          <view class="link-form__row link-form__row--block">
            <text class="link-form__label">链接</text>
            <input
              v-model="form.url"
              class="link-form__input"
              :placeholder="currentMeta.placeholder"
              placeholder-class="ph"
              :maxlength="300"
            />
            <text class="link-form__hint">{{ currentMeta.hint }}</text>
            <!-- 实时预览：用户能立刻确认这个链接会被展示成什么样 -->
            <text v-if="previewAccount" class="link-form__preview"
              >主页将展示为：{{ currentMeta.accountLabel }} · {{ previewAccount }}</text
            >
          </view>

          <text v-if="formError" class="link-form__error">{{ formError }}</text>

          <button class="link-form__btn" @click="submitLink">添加</button>
        </view>
      </uni-popup>
    </view>
  </PageLayout>
</template>

<script setup lang="ts">
import { computed, ref } from 'vue'
import { onLoad, onShow } from '@dcloudio/uni-app'
import PageLayout from '@/components/PageLayout/index.vue'
import { publicUserApi, socialApi } from '@/api/social'
import { useUserStore } from '@/stores/user'
import { getNavBarMetrics } from '@/utils/system'
import { getUserAvatarSrc } from '@/utils/avatar'
import { openExternalUrl } from '@/utils/openExternal'
import { sharePage } from '@/utils/share'
import { switchTabPage } from '@/utils/pages'
import {
  SOCIAL_LINK_MAX_COUNT,
  SOCIAL_PLATFORM_KEYS,
  SOCIAL_PLATFORMS,
  socialPlatformMeta,
} from '@/constants/social'
import { interestTags } from '@/constants/interests'
import { APP_WEBSITE_URL, PLATFORM_PUBLISHER_ID, PLATFORM_PUBLISHER_NAME } from '@/constants/appInfo'
import { socialAccountText } from '@/utils/socialAccount'
import type { SocialPlatform } from '@/constants/social'
import type { PublicUserProfile, SocialLink } from '@/types/social'
import { useDelayedRedirect } from '@/composables/useDelayedRedirect'

/** 延迟跳转：组件卸载时自动取消，避免用户自己返回后又被弹回 */
const { schedule: scheduleRedirect } = useDelayedRedirect()

const userStore = useUserStore()
const { statusBarHeight } = getNavBarMetrics()

const uid = ref('')
const profile = ref<PublicUserProfile | null>(null)
const loading = ref(false)
const loadError = ref('')

// 编辑态
const editing = ref(false)
const saving = ref(false)
const draft = ref<SocialLink[]>([])

// 添加链接表单
const linkPopup = ref<any>(null)
const formIndex = ref(0)
const form = ref({ title: '', url: '' })
const formError = ref('')

const isPlatformPublisher = computed(() => uid.value === PLATFORM_PUBLISHER_ID)
const isMe = computed(() => !!profile.value && profile.value.user.id === userStore.user?.id)

// 官方主页使用随 App 发布的资料，旧版服务端也能打开。
const profileIntro = computed(() => isPlatformPublisher.value
  ? {
      nickname: PLATFORM_PUBLISHER_NAME,
      bio: 'idoltrail 官方账号。运营团队核实并发布全球偶像活动行程，也会审核粉丝分享的活动线索。',
    }
  : profile.value?.user,
)

const avatarSrc = computed(() => {
  if (isPlatformPublisher.value) return '/static/logo.png'
  return profile.value
    ? getUserAvatarSrc({
        avatar_url: profile.value.user.avatar_url,
        gender: profile.value.user.gender,
      })
    : ''
})

const genderIcon = computed(() => {
  const g = profile.value?.user.gender
  if (g === 1) return '/static/icons/male.svg'
  if (g === 2) return '/static/icons/female.svg'
  return ''
})

/** 兴趣标签（用户自己勾选的音乐风格） */
const profileTags = computed(() => interestTags(profile.value?.user.interests))

const rankText = computed(() => {
  const r = profile.value?.stats.rank ?? 0
  return r > 0 ? `#${r}` : '未上榜'
})

/**
 * 采纳率。
 *
 * 三个都要兜底：
 *   - 后端未升级到含该字段的版本 → submitted_count / adoption_rate 都是 undefined；
 *   - 没上传过 → 显示「—」而不是 0%（会显得像「一条都没被采纳」）；
 *   - 正常 → 「62%」。
 */
const adoptionRateText = computed(() => {
  const s = profile.value?.stats
  const submitted = s?.submitted_count ?? 0
  if (!s || submitted <= 0) return '—'
  return `${s.adoption_rate ?? 0}%`
})

const platformLabels = SOCIAL_PLATFORMS.map((p) => p.label)
const currentMeta = computed(() => SOCIAL_PLATFORMS[formIndex.value])

/** 添加弹窗里的实时预览：这条链接会被展示成什么 */
const previewAccount = computed(() => {
  const url = form.value.url.trim()
  if (!url) return ''
  const platform = SOCIAL_PLATFORM_KEYS[formIndex.value]
  return socialAccountText(platform, url, form.value.title)
})

function metaOf(platform: string) {
  return socialPlatformMeta(platform)
}

/** 链接副标题：账号标识（@123456 之类），解析不出来退回域名 */
function linkAccount(l: { platform: SocialPlatform; url: string; title?: string }) {
  return socialAccountText(l.platform, l.url, l.title)
}

function dateOf(c: { start_date: string | null; reviewed_at: string }): string {
  if (c.start_date) return String(c.start_date).slice(0, 10)
  if (c.reviewed_at) return `收录于 ${c.reviewed_at}`
  return ''
}

// ─── 数据 ───
async function load() {
  if (!uid.value || isPlatformPublisher.value) return
  loading.value = true
  loadError.value = ''
  try {
    profile.value = await publicUserApi.profile(uid.value)
  } catch (e: any) {
    loadError.value = e?.message || '加载失败'
  } finally {
    loading.value = false
  }
}

onLoad((options) => {
  const raw = options?.uid
  // ⚠️ 这里**不能**用 Number() 转：用户 id 是雪花 id（9e17 量级），
  // 超过 JS 的 Number.MAX_SAFE_INTEGER，转成数字会丢精度，
  // 拿着舍入后的 id 去查用户，后端就找不到人 → 「用户不存在或已不可见」。
  if (raw) {
    uid.value = String(raw)
  } else {
    if (!userStore.isLoggedIn) {
      uni.showToast({ title: '请先登录', icon: 'none' })
      scheduleRedirect('/pages/profile/index', 600)
      return
    }
    uid.value = userStore.user?.id ?? ''
  }
  void load()
})

onShow(() => {
  // 从「个人信息修改」返回时，头像/昵称/签名可能变了
  if (uid.value && profile.value) void load()
})

// ─── 编辑 ───
function startEdit() {
  draft.value = (profile.value?.social_links || []).map((l) => ({ ...l }))
  editing.value = true
}

function cancelEdit() {
  editing.value = false
  draft.value = []
  formError.value = ''
}

async function save() {
  if (saving.value) return
  saving.value = true
  try {
    const res = await socialApi.saveLinks(draft.value)
    if (profile.value) {
      profile.value.social_links = res?.links || []
    }
    editing.value = false
    uni.showToast({ title: '已保存', icon: 'success' })
  } catch {
    // request.ts 已弹 toast，这里不重复弹
  } finally {
    saving.value = false
  }
}

function openAddLink() {
  formIndex.value = 0
  form.value = { title: '', url: '' }
  formError.value = ''
  linkPopup.value?.open?.('bottom')
}

function onPlatformChange(e: { detail: { value: string | number } }) {
  formIndex.value = +e.detail.value
  formError.value = ''
}

function removeLink(i: number) {
  draft.value.splice(i, 1)
}

function submitLink() {
  const platform = SOCIAL_PLATFORM_KEYS[formIndex.value] || 'other'
  const url = form.value.url.trim()
  if (!url) {
    formError.value = '请填写链接'
    return
  }
  if (!/^https?:\/\//i.test(url)) {
    formError.value = '链接需要以 http:// 或 https:// 开头'
    return
  }
  if (draft.value.length >= SOCIAL_LINK_MAX_COUNT) {
    formError.value = `最多只能添加 ${SOCIAL_LINK_MAX_COUNT} 个主页链接`
    return
  }
  draft.value.push({
    platform,
    title: form.value.title.trim() || SOCIAL_PLATFORMS[formIndex.value].label,
    url,
  })
  linkPopup.value?.close?.()
}

// ─── 交互 ───
function openLink(url: string, label?: string) {
  if (!url) return
  openExternalUrl(url, label || '主页链接')
}

function goEvent(eventId: number | null) {
  if (!eventId) return
  uni.navigateTo({ url: `/pages/event/detail?id=${eventId}` })
}

function goSubmit() {
  userStore.requireLogin({
    dismissible: true,
    reason: 'homepage_upload',
    onSuccess: () => {
      uni.navigateTo({ url: '/pages/event/submit-detail' })
    },
  })
}

function onShare() {
  if (!profile.value) return
  const r = profile.value.stats.rank
  const summary =
    r > 0
      ? `我在 idoltrail 友人帐排第 ${r} 名，已帮 App 收录 ${profile.value.stats.adopted_count} 场演出`
      : `我在 idoltrail 上传演出情报，已帮 App 收录 ${profile.value.stats.adopted_count} 场演出`
  sharePage(
    '/pages/profile/homepage',
    { uid: profile.value.user.id },
    summary,
  )
}

function goBack() {
  if (getCurrentPages().length > 1) uni.navigateBack()
  else switchTabPage('/pages/profile/index')
}
</script>

<style scoped>
.page {
  min-height: 100vh;
  background: #f5f5f5;
  display: flex;
  flex-direction: column;
}

/* ─── 导航 ─── */
.nav {
  display: flex;
  align-items: center;
  justify-content: space-between;
  padding: 18rpx 30rpx 20rpx;
  background: #fff;
  border-bottom: 1rpx solid rgba(236, 236, 236, 1);
}
.nav-title {
  font-size: 34rpx;
  font-weight: 600;
  color: #333;
}
.nav-action {
  width: 48rpx;
  height: 48rpx;
  display: flex;
  align-items: center;
  justify-content: center;
}

.scroll-body {
  flex: 1;
  padding: 20rpx 24rpx 0;
  box-sizing: border-box;
}

/* ─── 资料卡 ─── */
.profile-card {
  display: flex;
  gap: 24rpx;
  background: #fff;
  border-radius: 30rpx;
  padding: 28rpx;
  border: 1rpx solid rgba(236, 236, 236, 1);
  box-shadow: 0 10rpx 30rpx rgba(0, 0, 0, 0.05);
}
.avatar {
  width: 140rpx;
  height: 140rpx;
  border-radius: 70rpx;
  background: #f0f0f0;
  flex-shrink: 0;
}
.profile-main {
  flex: 1;
  min-width: 0;
  display: flex;
  flex-direction: column;
  gap: 8rpx;
  justify-content: center;
}
.name-row {
  display: flex;
  align-items: center;
  gap: 12rpx;
}
.name {
  font-size: 34rpx;
  font-weight: 700;
  color: #333;
}
.gender-icon {
  width: 32rpx;
  height: 32rpx;
}
.bio {
  font-size: 25rpx;
  color: #666;
  line-height: 1.6;
}
.joined {
  font-size: 22rpx;
  color: #aaa;
}
/* 累计星币：只用图标 + 数字，不写「累计星币」文案 */
.coins {
  display: flex;
  align-items: center;
  gap: 6rpx;
}
.coins__num {
  font-size: 24rpx;
  font-weight: 700;
  color: #ff8c00;
}
/* 星币图标 */
.coin-icon {
  width: 28rpx;
  height: 28rpx;
  flex-shrink: 0;
}

/* 审核中提示 */
.pending-tip {
  margin-top: 16rpx;
  display: flex;
  align-items: center;
  gap: 8rpx;
  padding: 14rpx 20rpx;
  background: rgba(254, 165, 0, 0.08);
  border-radius: 18rpx;
}
.pending-tip__text {
  font-size: 22rpx;
  color: #b8823a;
}

/* 兴趣标签 */
.tag-list {
  display: flex;
  flex-wrap: wrap;
  gap: 10rpx;
  margin-top: 12rpx;
}
.tag {
  padding: 4rpx 16rpx;
  border-radius: 22rpx;
  border: 1rpx solid transparent;
}
.tag__text {
  font-size: 22rpx;
}

/* ─── 成绩 ─── */
.stats-card {
  margin-top: 20rpx;
  background: #fff;
  border-radius: 30rpx;
  border: 1rpx solid rgba(236, 236, 236, 1);
  box-shadow: 0 10rpx 30rpx rgba(0, 0, 0, 0.05);
  padding: 28rpx 0;
  display: flex;
  align-items: center;
}
.stat {
  flex: 1;
  display: flex;
  flex-direction: column;
  align-items: center;
  gap: 8rpx;
}
.stat__num {
  font-size: 36rpx;
  font-weight: 800;
  color: #333;
}
.stat__num--gold {
  color: #ff8c00;
}
.stat__num--rank {
  color: #fea500;
}
.stat__label {
  font-size: 22rpx;
  color: #999;
}
.stat__divider {
  width: 1rpx;
  height: 48rpx;
  background: #f0f0f0;
}

/* ─── 区块 ─── */
.section {
  margin-top: 20rpx;
  background: #fff;
  border-radius: 30rpx;
  border: 1rpx solid rgba(236, 236, 236, 1);
  box-shadow: 0 10rpx 30rpx rgba(0, 0, 0, 0.05);
  padding: 28rpx;
}
.section-head {
  display: flex;
  align-items: baseline;
  justify-content: space-between;
  margin-bottom: 20rpx;
}
.section-title {
  font-size: 28rpx;
  font-weight: 600;
  color: #333;
}
.section-action {
  font-size: 25rpx;
  color: #fea500;
}
.section-tip {
  font-size: 22rpx;
  color: #aaa;
}

/* ─── 社交链接 ─── */
.chip-list {
  display: flex;
  flex-wrap: wrap;
  gap: 16rpx;
}
.chip {
  display: flex;
  flex-direction: column;
  gap: 6rpx;
  min-width: 260rpx;
  max-width: 100%;
  padding: 16rpx 22rpx;
  border: 1rpx solid #ddd;
  border-radius: 20rpx;
  background: #fff;
}
.chip__head {
  display: flex;
  align-items: center;
  gap: 10rpx;
}
.dot {
  width: 14rpx;
  height: 14rpx;
  border-radius: 7rpx;
  flex-shrink: 0;
}
.chip__text {
  font-size: 25rpx;
  font-weight: 600;
  flex: 1;
  min-width: 0;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}
/* 账号标识：@123456 / 昵称 / 域名 */
.chip__account {
  font-size: 21rpx;
  color: #999;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.link-edit-list {
  display: flex;
  flex-direction: column;
  gap: 16rpx;
}
.link-edit-item {
  display: flex;
  align-items: center;
  gap: 14rpx;
  background: #f7f7f7;
  border-radius: 18rpx;
  padding: 18rpx 20rpx;
}
.link-edit-main {
  flex: 1;
  min-width: 0;
}
.link-edit-title {
  display: block;
  font-size: 26rpx;
  color: #333;
}
.link-edit-url {
  display: block;
  font-size: 21rpx;
  color: #aaa;
  margin-top: 4rpx;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}
.link-del {
  width: 44rpx;
  height: 44rpx;
  display: flex;
  align-items: center;
  justify-content: center;
}
.link-add {
  display: flex;
  align-items: center;
  justify-content: center;
  gap: 8rpx;
  height: 80rpx;
  border: 2rpx dashed #ffd08a;
  border-radius: 18rpx;
}
.link-add__text {
  font-size: 26rpx;
  color: #fea500;
  font-weight: 600;
}

/* ─── 收录的演出 ─── */
.contrib-list {
  display: flex;
  flex-direction: column;
}
.contrib {
  display: flex;
  align-items: center;
  gap: 16rpx;
  padding: 18rpx 0;
  border-top: 1rpx solid #f2f2f2;
}
.contrib:first-child {
  border-top: none;
}
.contrib__poster {
  width: 96rpx;
  height: 96rpx;
  border-radius: 12rpx;
  background: #f5f5f5;
  flex-shrink: 0;
}
.contrib__poster--empty {
  background: #f0f0f0;
}
.contrib__main {
  flex: 1;
  min-width: 0;
}
.contrib__title {
  display: block;
  font-size: 27rpx;
  color: #333;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}
.contrib__date {
  display: block;
  font-size: 22rpx;
  color: #aaa;
  margin-top: 6rpx;
}

.empty-hint {
  padding: 20rpx 0;
}
.empty-hint__text {
  font-size: 24rpx;
  color: #aaa;
  line-height: 1.6;
}

/* ─── 状态 ─── */
.state {
  padding: 90rpx 0;
  display: flex;
  flex-direction: column;
  align-items: center;
  gap: 14rpx;
}
.state__text {
  font-size: 27rpx;
  color: #999;
}
.state__retry {
  font-size: 26rpx;
  color: #fea500;
}

.bottom-spacer {
  height: 160rpx;
}

/* ─── 底部 CTA ─── */
.cta-bar {
  position: fixed;
  left: 0;
  right: 0;
  bottom: 0;
  padding: 16rpx 24rpx calc(16rpx + env(safe-area-inset-bottom));
  background: #fff;
  box-shadow: 0 -8rpx 24rpx rgba(0, 0, 0, 0.06);
  z-index: 10;
}
.cta-btn {
  width: 100%;
  height: 88rpx;
  line-height: 88rpx;
  border-radius: 44rpx;
  background: linear-gradient(135deg, #fea500 0%, #ffd200 100%);
  color: #fff;
  font-size: 30rpx;
  font-weight: 700;
  border: none;
}
.cta-btn::after {
  border: none;
}

/* ─── 添加链接表单 ─── */
.link-form {
  background: #fff;
  border-radius: 30rpx 30rpx 0 0;
  padding: 40rpx 36rpx calc(40rpx + env(safe-area-inset-bottom));
}
.link-form__title {
  display: block;
  font-size: 32rpx;
  font-weight: 700;
  color: #333;
  margin-bottom: 24rpx;
}
.link-form__row {
  display: flex;
  align-items: center;
  gap: 20rpx;
  padding: 24rpx 0;
  border-bottom: 1rpx solid #f2f2f2;
}
.link-form__row--block {
  flex-direction: column;
  align-items: stretch;
  gap: 12rpx;
}
.link-form__label {
  font-size: 27rpx;
  color: #333;
  width: 90rpx;
  flex-shrink: 0;
}
.link-form__value {
  flex: 1;
  display: flex;
  align-items: center;
  justify-content: flex-end;
  gap: 12rpx;
  font-size: 26rpx;
  color: #333;
}
.link-form__input {
  flex: 1;
  font-size: 26rpx;
  color: #333;
}
.link-form__hint {
  font-size: 21rpx;
  color: #aaa;
}
/* 实时预览：这条链接会被展示成什么样 */
.link-form__preview {
  display: block;
  margin-top: 8rpx;
  font-size: 21rpx;
  color: #fea500;
}
.link-form__error {
  display: block;
  margin-top: 16rpx;
  font-size: 24rpx;
  color: #f36c6c;
}
.link-form__btn {
  margin-top: 32rpx;
  width: 100%;
  height: 88rpx;
  line-height: 88rpx;
  border-radius: 44rpx;
  background: linear-gradient(135deg, #fea500 0%, #ffd200 100%);
  color: #fff;
  font-size: 30rpx;
  font-weight: 700;
  border: none;
}
.link-form__btn::after {
  border: none;
}
.ph {
  color: #bbb;
  font-size: 26rpx;
}
</style>

<style>
/* 弹窗层级高于底部固定 CTA（z-index: 10）*/
.link-popup {
  z-index: 9999 !important;
}
</style>
