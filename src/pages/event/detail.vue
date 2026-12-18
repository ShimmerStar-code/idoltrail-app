<template>
  <PageLayout>
    <view class="page">
      <!-- NavBar -->
      <view class="navbar" :style="{ paddingTop: statusBarHeight + 'px' }">
        <view class="navbar-inner" :style="{ paddingRight: navRightPadding + 'px' }">
          <view class="nav-back" @tap="goBack">
            <uni-icons type="left" size="large" color="#333" />
            <text class="nav-back-label">{{ isPreview ? "预览" : "活动详情" }}</text>
          </view>
          <view class="nav-actions">
            <!-- <text class="nav-icon">👁</text> -->
            <!-- <text class="nav-icon">🔖</text> -->
            <!-- 分享入口：App 端没有微信那种「右上角胶囊 → 转发」的系统入口，
                 必须由业务代码主动调起分享面板（见 onShare）。
                 预览模式不显示：还没提交，没有可分享的活动。 -->
            <view
              v-if="!isPreview"
              class="nav-share-btn"
              @click="onShareTap"
              hover-class="nav-subscribe-btn--hover"
            >
              <uni-icons type="redo" size="20" color="#333" />
            </view>
            <view
              v-if="!isPreview"
              class="nav-subscribe-btn"
              @click="onToggleSubscribeTap"
              hover-class="nav-subscribe-btn--hover"
            >
              <image
                class="nav-subscribe-icon"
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
      </view>

      <!-- 骨架屏：数据清空后显示，避免空白闪烁（预览模式读本地快照时也走这里） -->
      <view v-if="(store.loading || previewLoading) && !d" class="skeleton">
        <view class="sk-card">
          <view class="sk-avatar" />
          <view class="sk-line sk-title" />
          <view class="sk-chips">
            <view class="sk-chip" />
            <view class="sk-chip" />
            <view class="sk-chip sk-chip-sm" />
          </view>
          <view class="sk-line sk-short" />
          <view class="sk-row">
            <view class="sk-cell" />
            <view class="sk-cell" />
            <view class="sk-cell" />
          </view>
        </view>
        <view class="sk-section">
          <view class="sk-line sk-half" />
          <view class="sk-artist-row">
            <view v-for="i in 4" :key="i" class="sk-artist" />
          </view>
        </view>
        <view class="sk-section">
          <view class="sk-line sk-half" />
          <view class="sk-poster" />
        </view>
      </view>

      <view v-if="d" class="content">
        <!-- 信息卡片：底色用主偶像主题色（与活动卡片/偶像详情页同色） -->
        <view class="card" :style="{ background: theme.base }">
          <view class="avatar-wrap">
            <image class="avatar" :src="firstArtistAvatar" mode="aspectFill" />
          </view>
          <view class="card-body">
            <view class="title-card">
              <!-- 状态胶囊：已结束/已取消/已售罄等（取服务端有效态，每次进入页面即取）。
                   预览模式不显示：还没提交，运营态由用户在向导里自己填。 -->
              <view
                v-if="statusPillText && !isPreview"
                class="event-status-pill"
                :style="{ background: statusPillStyle.bg }"
              >
                <text
                  class="event-status-pill-text"
                  :style="{ color: statusPillStyle.fg }"
                >{{ statusPillText }}</text>
              </view>
              <!--
                标题右侧的「信息有误」入口。
                ⚠️ 入口贴在**错的那一行**旁边，而不是塞到页面底部 ——
                  用户看到的是标题错了，让他去底部找「信息有误」是反直觉的。
              -->
              <view class="title-row">
                <text class="event-title">{{ d.title }}</text>
                <view
                  v-if="canCorrect"
                  class="title-edit"
                  hover-class="title-edit--hover"
                  @tap="goCorrectEvent('title')"
                >
                  <uni-icons type="compose" size="14" color="#999" />
                </view>
              </view>
            </view>

            <!-- 偶像标签 chips -->
            <view class="chips">
              <template v-if="validArtists.length > 0">
                <view v-for="a in displayedArtists" :key="a.artist_name" class="chip">
                  {{ a.artist_name }}
                </view>
              </template>
              <view v-else class="chip chip--pending">待定</view>
            </view>
            <view
              v-if="validArtists.length > CHIP_LIMIT"
              class="see-all"
              @tap="expanded = !expanded"
            >
              <text class="see-all-text" :style="{ color: theme.ink }">{{ expanded ? "▴ 收起" : "▾ 查看所有" }}</text>
            </view>

            <view v-if="eventGenres.length" class="event-genres">
              <image class="card-type-icon" src="/static/detail_icon/genre.svg" mode="aspectFit" />
              <text class="card-type-text">标签</text>
              <text v-for="genre in eventGenres" :key="genre" class="event-genre">{{ genre }}</text>
            </view>

            <view v-if="d.organizer?.trim()" class="card-attribution-row">
              <image
                class="card-type-icon"
                src="/static/detail_icon/organizer.svg"
                mode="aspectFit"
              />
              <text class="card-type-text card-type-text--ellipsis">举办方：{{ d.organizer }}</text>
            </view>
            <view v-if="!isPreview || d.publisher" class="card-attribution-row" @tap="goPublisher">
              <image class="card-type-icon card-publisher-icon" :src="publisher.id === PLATFORM_PUBLISHER_ID ? '/static/logo.png' : getUserAvatarSrc(publisher)" mode="aspectFill" />
              <text class="card-type-text card-type-text--ellipsis">发布者：{{ publisher.nickname }}</text>
              <uni-icons type="right" size="12" color="#777" />
            </view>

            <!-- 活动类型 + 收藏数 + 点赞数 -->
            <view class="card-type-row">
              <view class="card-type-item">
                <image
                  class="card-type-icon"
                  src="/static/detail_icon/event-type.svg"
                  mode="aspectFit"
                />
                <text class="card-type-text card-type-text--ellipsis">{{
                  typeLabel || "待定"
                }}</text>
              </view>
              <!-- 收藏数 / 点赞数是服务端数据，预览模式没有 ⇒ 不显示 -->
              <template v-if="!isPreview">
                <view
                  class="card-stat card-stat--clickable"
                  :class="{ 'card-stat--subscribed': isSubscribed }"
                  hover-class="card-stat--hover"
                  @click="onToggleSubscribe"
                >
                  <image
                    class="card-stat-icon"
                    :src="
                      isSubscribed
                        ? '/static/icons/subscribed.svg'
                        : '/static/detail_icon/collect.svg'
                    "
                    mode="aspectFit"
                  />
                  <text
                    class="card-stat-val"
                    :class="{ 'card-stat-val--active': isSubscribed }"
                    >{{ subscribeCount }}</text
                  >
                </view>
                <view class="card-stat card-stat--clickable" @click="onToggleLike">
                  <image
                    class="card-stat-icon"
                    :src="
                      isLiked
                        ? '/static/detail_icon/like_active.svg'
                        : '/static/detail_icon/like.svg'
                    "
                    mode="aspectFit"
                  />
                  <text
                    class="card-stat-val"
                    :class="{ 'card-stat-val--liked': isLiked }"
                    >{{ likesCount }}</text
                  >
                </view>
              </template>
            </view>

            <!-- 贡献者：这条活动信息是谁提供的。粉丝上报并被采用才有，运营直接录入的没有 -->
            <view v-if="contributors.length" class="card-contributor-row">
              <image
                class="card-type-icon"
                src="/static/detail_icon/contributor.svg"
                mode="aspectFit"
              />
              <text class="card-contributor-label">贡献者：</text>
              <view class="card-contributor-list">
                <view
                  v-for="(contributor, index) in contributors"
                  :key="contributor.profile_id || index"
                  class="card-contributor-item"
                >
                  <view
                    v-if="contributor.profile_id"
                    class="card-contributor-link"
                    hover-class="card-contributor-link--pressed"
                    @tap="goPublicProfile(contributor.profile_id)"
                  >
                    <text class="card-contributor-name">{{ contributor.nickname.trim() }}</text>
                    <uni-icons type="right" size="10" color="#8c5c00" />
                  </view>
                  <text v-else class="card-contributor-name">{{ contributor.nickname.trim() }}</text>
                </view>
              </view>
            </view>
          </view>
        </view>

        <!-- 系统推送提醒统一入口（通知权限 + App 内开关 + 小米订阅授权）。
             与上面的「收藏活动」是两件事：那是业务订阅，这是系统通道授权。
             三项全满足时整块隐藏，只在个人中心保留常驻入口。
             预览模式不显示：还没提交，不该去要通知权限。 -->
        <PushRemindEntry v-if="!isPreview" ref="pushRemindEntryRef" hide-when-satisfied />

        <!-- ── 场次信息 ──
             原本是 swiper 轮播，但 swiper 必须写死高度，场次时间一多内容就被
             .session-content 的 overflow-y:auto 关进卡片内部，得在卡片里再上下拉一次，
             嵌套滚动很难受。改为「顶部横向场次导航 + 下方只渲染当前场次」：
             卡片高度随内容自适应，整页滚动即可看完，不再有内部滚动区。 -->
        <view
          v-if="d.sessions && d.sessions.length > 0"
          class="sessions-section"
        >
          <!-- 多场次才给导航条；单场次时标题本身已经说清楚了一切 -->
          <scroll-view
            v-if="d.sessions.length > 1"
            scroll-x
            class="session-tabs-scroll"
            :scroll-into-view="selectedSessionID ? `event-session-${selectedSessionID}` : undefined"
            :show-scrollbar="false"
          >
            <view class="session-tabs">
              <view
                v-for="(s, i) in visibleSessions"
                :key="s.id || i"
                :id="`event-session-${s.id}`"
                class="session-tab"
                :class="{ 'session-tab--active': i === activeSessionIdx }"
                :style="
                  i === activeSessionIdx
                    ? {
                        background: withAlpha(theme.ink, 0.1),
                        borderColor: withAlpha(theme.ink, 0.3),
                      }
                    : {}
                "
                @tap="selectSession(i)"
              >
                <text
                  class="session-tab-text"
                  :style="
                    isSessionExpired(s)
                      ? { color: '#e64340' }
                      : i === activeSessionIdx
                        ? { color: theme.ink }
                        : {}
                  "
                  >{{ sessionLabel(s, i, d.sessions.length) }}</text
                >
              </view>
            </view>
          </scroll-view>

          <view v-if="currentSession" class="session-card">
            <view
              class="session-header"
              :style="{ background: withAlpha(theme.ink, 0.08) }"
            >
              <view class="session-badge">
                <text
                  class="session-badge-text"
                  :style="{ color: isSessionExpired(currentSession) ? '#e64340' : theme.ink }"
                  >{{
                  sessionLabel(
                    currentSession,
                    activeSessionIdx,
                    d.sessions.length
                  )
                }}</text>
              </view>
              <view v-if="d.sessions.length > 1" class="session-count">
                <text class="session-count-text" :style="{ color: theme.ink }">{{
                  activeSessionIdx + 1 }} / {{ d.sessions.length }}</text
                >
              </view>
              <!-- 场次级「信息有误」入口：改日期 / 时间 / 场馆 / 城市 -->
              <view
                v-if="canCorrect && currentSession"
                class="session-edit"
                hover-class="session-edit--hover"
                @tap="goCorrectSession(currentSession.id)"
              >
                <uni-icons type="compose" size="13" color="#999" />
              </view>
            </view>

            <view
              class="session-content"
              :style="{
                '--ti': withAlpha(theme.ink, 0.12),
                '--ti-soft': withAlpha(theme.ink, 0.07),
              }"
            >
              <view v-if="currentSessionStatus" class="detail-row">
                <view class="detail-icon-wrap">
                  <image class="dico-img" src="/static/detail_icon/status.svg" mode="aspectFit" />
                </view>
                <text class="session-status-label">状态</text>
                <view class="session-status-tag" :style="{ background: currentSessionStatus.bg }">
                  <text class="session-status-tag-text" :style="{ color: currentSessionStatus.fg }">
                    {{ currentSessionStatus.text }}
                  </text>
                </view>
              </view>
              <!-- 城市 -->
              <view class="detail-row">
                <view class="detail-icon-wrap">
                  <image
                    class="dico-img"
                    src="/static/detail_icon/city.svg"
                    mode="aspectFit"
                  />
                </view>
                <text class="dtxt">{{
                  formatCityCountry(currentSession.city, currentSession.country) || "待定"
                }}</text>
              </view>

              <view v-if="currentSession.sale_times?.length" class="detail-row detail-row--times">
                <view class="detail-icon-wrap">
                  <image class="dico-img" src="/static/detail_icon/date.svg" mode="aspectFit" />
                </view>
                <view class="stime-list">
                  <text class="stime-local-label">开票时间（场馆当地时间）</text>
                  <text v-for="sale in currentSession.sale_times" :key="sale" class="stime-row">{{ sale }}</text>
                  <text v-if="!['CANCELLED', 'ENDED'].includes(currentSession.status)" class="stime-local-label">
                    订阅活动、参演偶像或本场馆后，开票前 1 天、1 小时推送，前 5 分钟由已授权的设备提醒。
                  </text>
                  <text v-if="alarmStatus === 'permission' && !['CANCELLED', 'ENDED'].includes(currentSession.status)"
                    class="alarm-settings-link" @tap="openAlarmSettings">允许精确闹钟，避免提醒延迟 ›</text>
                </view>
              </view>

              <!-- 时间列表：点击打开场次日历（看今天在哪、这场活动哪天演） -->
              <view
                v-if="currentSession.times && currentSession.times.length > 0"
                :class="[
                  'detail-row',
                  currentSession.times.length > 1 && 'detail-row--times',
                ]"
                :hover-class="sessionDates.length ? 'detail-row-hover' : ''"
                :hover-stay-time="120"
                @tap="openCalendar"
              >
                <view class="detail-icon-wrap">
                  <image
                    class="dico-img"
                    src="/static/detail_icon/time.svg"
                    mode="aspectFit"
                  />
                </view>
                <!-- 三列（日期 / 周几 / 时间）分行渲染：
                     整串拼一个 <text> 时字宽随内容变，「周六」「19:30」的
                     起始位置会跟着漂，多条日期竖排参差不齐。 -->
                <view class="stime-list">
                  <text class="stime-local-label">演出时间（当地时间）</text>
                  <view
                    v-for="(row, i) in visibleSessionTimeRows"
                    :key="i"
                    class="stime-row"
                    :class="{ 'stime-row--expired': row.expired }"
                  >
                    <text class="stime-date">{{ row.date }}</text>
                    <text class="stime-week">{{ row.weekday }}</text>
                    <text class="stime-clock">{{ row.clock }}</text>
                  </view>
                </view>
                <text v-if="sessionDates.length" class="dtxt-arrow">›</text>
              </view>

              <!-- 场馆：绑定了 place_id 才可点，跳场馆详情页 -->
              <view
                v-if="currentSession.place_name"
                class="detail-row"
                :hover-class="currentSession.place_id ? 'detail-row-hover' : ''"
                :hover-stay-time="120"
                @tap="goPlace(currentSession)"
              >
                <view class="detail-icon-wrap">
                  <image
                    class="dico-img"
                    src="/static/detail_icon/venue.svg"
                    mode="aspectFit"
                  />
                </view>
                <text class="dtxt">{{ currentSession.place_name }}</text>
                <text v-if="currentSession.place_id" class="dtxt-arrow"
                  >›</text
                >
              </view>

              <!-- 地址：有经纬度才可点，调起系统地图 -->
              <view
                v-if="currentSession.address"
                class="detail-row"
                :hover-class="hasCoords(currentSession) ? 'detail-row-hover' : ''"
                :hover-stay-time="120"
                @tap="openMap(currentSession)"
              >
                <view class="detail-icon-wrap">
                  <image
                    class="dico-img"
                    src="/static/detail_icon/location.svg"
                    mode="aspectFit"
                  />
                </view>
                <text class="dtxt">{{ currentSession.address }}</text>
                <text v-if="hasCoords(currentSession)" class="dtxt-arrow"
                  >›</text
                >
              </view>
            </view>
          </view>
        </view>

        <!-- ── 演出阵容 ── -->
        <view v-if="d.artists.length" class="section">
          <view class="notice-title-wrap">
            <view class="notice-title-bar"></view>
            <text class="section-title notice-section-title">演出阵容</text>
            <!-- 通知入口的变更标记：阵容有改动 -->
            <view v-if="changedKinds.has('artist')" class="changed-tag">
              <text class="changed-tag-text">有变更</text>
            </view>
          </view>
          <scroll-view scroll-x class="artist-scroll">
            <view class="artist-list">
              <view
                v-for="(a, i) in visibleArtists"
                :key="`${a.artist_name}-${i}`"
                class="artist-card"
                @tap="a.artist_id ? goToArtist(a.artist_id) : undefined"
                :style="a.artist_id ? 'cursor:pointer' : ''"
              >
                <image
                  class="artist-avatar"
                  :src="getArtistAvatarSrc(a)"
                  mode="aspectFill"
                />
                <text class="artist-name">{{ a.artist_name }}</text>
                <text class="artist-role">{{
                  ROLE_MAP[a.role_type] ?? a.role_type
                }}</text>
              </view>
            </view>
          </scroll-view>
        </view>

        <!-- ── 购票 ── -->
        <!--
          ⚠️ 预览**也要显示**购票入口：情报向导里填的购票链接就在预览里，
            不显示的话用户看不到自己填了什么。
            但预览里**不可点**（点了会跳出 App，用户还以为提交了）。
        -->
        <view v-if="ticketList.length" class="section">
          <view class="notice-title-wrap">
            <view class="notice-title-bar"></view>
            <text class="section-title notice-section-title">购票</text>
          </view>
          <!-- 只展示渠道名称，链接在点击时才拿出去：详情页上铺开一排
               长 URL 既没人读，也会把有限的屏幕挤成乱流 -->
          <view class="ticket-list">
            <view
              v-for="(t, i) in ticketList"
              :key="`${t.name}-${i}`"
              class="ticket-item"
              :hover-class="isPreview ? '' : 'ticket-item-hover'"
              @tap="isPreview ? undefined : goTicket(t)"
            >
              <text class="ticket-name">{{ t.name }}</text>
              <text v-if="!isPreview" class="ticket-arrow">›</text>
            </view>
          </view>
        </view>

        <!-- 最近更新：与通知共用变更记录。 -->
        <view v-if="!isPreview && changeList.length > 0" id="event-recent-changes" class="section">
          <view
            class="change-head"
            :class="{ 'change-head--collapsed': changeCollapsed }"
            hover-class="change-head-hover"
            @tap="changeCollapsed = !changeCollapsed"
          >
            <view class="notice-title-wrap">
              <view class="notice-title-bar"></view>
              <text class="section-title notice-section-title">最近更新</text>
            </view>
            <text class="change-toggle">{{ changeCollapsed ? "展开" : "收起" }}</text>
          </view>
          <view v-if="!changeCollapsed" class="change-list">
            <view
              v-for="(change, i) in changeRows"
              :id="change.id ? `event-change-${change.id}` : undefined"
              :key="change.id || i"
              class="change-item"
              :class="{ 'change-item--focused': focusedChangeID && change.id === focusedChangeID }"
            >
              <view class="change-item-head">
                <text class="change-title">{{ change.title }}</text>
                <text v-if="change.time" class="change-time">{{ change.time }}</text>
              </view>
              <text v-if="change.detail" class="change-text">{{ change.detail }}</text>
            </view>
          </view>
        </view>

        <!-- ── 演出介绍 ── -->
        <view class="section">
          <view class="notice-title-wrap">
            <view class="notice-title-bar"></view>
            <text class="section-title notice-section-title">演出介绍</text>
            <!-- 通知入口的变更标记：介绍/信息有改动 -->
            <view v-if="changedKinds.has('info')" class="changed-tag">
              <text class="changed-tag-text">有变更</text>
            </view>
          </view>
          <image
            v-if="d.poster_url"
            :src="posterSrc"
            class="poster"
            mode="widthFix"
            lazy-load
          />
          <text v-if="d.description" class="event-description">{{ d.description }}</text>
          <text v-if="!d.poster_url && !d.description" class="no-content">暂无介绍</text>
        </view>

        <!-- ── 观演须知 ── -->
        <view v-if="!isPreview" class="section">
          <view class="notice-title-wrap">
            <view class="notice-title-bar"></view>
            <text class="section-title notice-section-title">观演须知</text>
          </view>
          <view class="notice-box">
            <view v-for="(item, i) in noticeItems" :key="i" class="notice-item">
              <view class="notice-head">
                <text class="notice-bullet">•</text>
                <text class="notice-title">{{ item.title }}</text>
              </view>
              <text class="notice-body">{{ item.body }}</text>
            </view>
          </view>
        </view>

        <!--
          补充场次入口：用户正在看一场活动，最可能发现的是「这场还有一场没被收录」。
          放在免责声明上方，做成低调的次级按钮，不抢内容。
          ⚠️ 只对已发布的活动显示（草稿用户看不到）。
        -->
        <view v-if="canReportSession" class="report-row" @tap="goReportSession">
          <uni-icons type="compose" size="14" color="#3B82F6" />
          <text class="report-text">发现遗漏？补充这场活动的其他场次</text>
          <uni-icons type="right" size="10" color="#3B82F6" />
        </view>

        <!--
          信息修正入口：这场活动的信息有错？
          ⚠️ 与「补充场次」并列但独立 —— 一个是「缺了」，一个是「错了」。
        -->
        <view v-if="canCorrect" class="report-row" @tap="goCorrectEvent()">
          <uni-icons type="info" size="14" color="#3B82F6" />
          <text class="report-text">信息有误？提交修正</text>
          <uni-icons type="right" size="10" color="#3B82F6" />
        </view>

        <!--
          数据免责声明：常驻在详情页底部，不再在启动时弹窗。
          放在这里是语境最贴合的位置 —— 用户正在看一条可能来自众包上传的情报，
          顺手就能看到「数据来自网络」与举报渠道。
          预览模式不显示：内容还没提交，此时说「数据来自网络」是误导。
        -->
        <view v-if="!isPreview" class="disclaimer-row" @tap="copyReportEmail">
          <text class="disclaimer-text">{{ DISCLAIMER_SHORT }}</text>
          <text class="disclaimer-link">侵权举报</text>
        </view>
      </view>

      <!-- 空态：活动不存在或已下架（加载中走骨架屏，两者互斥）。
           只在**内容区**出现一次（旧的「活动信息不存在」空态曾与它同时渲染）。
           避免旧空态与新空态同时渲染出两段互相矛盾的文案。
           文案不下「已下架」的定论：接口失败（网络抖动）也会走到这里。 -->
      <view v-else-if="!store.loading && !previewLoading" class="unavailable">
        <text class="unavailable-title">活动不存在或已下架</text>
        <text class="unavailable-desc">你可以在消息中心查看这条通知的完整内容</text>
        <view class="unavailable-btn" @click="goNotificationCenter">查看消息中心</view>
      </view>
    </view>

    <!-- 场次日历：点场次的日期行弹出 -->
    <SessionCalendar
      v-model:visible="calendarVisible"
      :mark-dates="sessionDates"
      :current-date="currentSessionDate"
      :today="todayYmdStr"
      :theme-color="theme.ink"
      :theme-base="theme.base"
      @pick="onCalendarPick"
    />
  </PageLayout>
</template>

<script setup lang="ts">
import PageLayout from "@/components/PageLayout/index.vue";
import SessionCalendar from "@/components/SessionCalendar/index.vue";
import PushRemindEntry from "@/components/PushRemindEntry/index.vue";
import { getArtistAvatarSrc, getUserAvatarSrc } from "@/utils/avatar";
import { useEventStore } from "@/stores/event";
import { alarmStatus, openAlarmSettings } from "@/utils/ticketAlarms";
import { useSubscribeStore } from "@/stores/subscribe";
import { useUserStore } from "@/stores/user";
import { useNotificationStore } from "@/stores/notification";
import { syncPushToken } from "@/composables/usePush";
import { switchTabPage } from "@/utils/pages";
import { getNavBarMetrics } from "@/utils/system";
import { openExternalUrl } from "@/utils/openExternal";
import { shareApp } from "@/utils/share";
import { eventShareURL, positiveRouteID } from "@/utils/eventShare";
import { stopProp } from "@/utils/event";
import { track } from "@/utils/analytics";
import { ANALYTICS_EVENTS } from "@/constants/analytics";
import { posterThumb } from "@/utils/image";
import { sessionTitle } from "@/utils/sessionLabel";
import { formatCity } from "@/constants/cities";
import { formatCityCountry } from "@/constants/countries";
import { resolveArtistTheme, withAlpha } from "@/constants/artistTheme";
import { DISCLAIMER_SHORT, REPORT_EMAIL } from "@/constants/disclaimer";
import { PLATFORM_PUBLISHER_ID, PLATFORM_PUBLISHER_NAME } from "@/constants/appInfo";
import type { EventChange, EventDetail, EventSession } from "@/types/event";
import {
  buildPreviewDetail,
  clearPreviewSnapshot,
  readPreviewSnapshot,
} from "@/utils/submissionPreview";
import { eventApi } from "@/api/event";
import {
  EVENT_TYPE_LABEL,
  SESSION_STATUS_LABEL,
  SESSION_BADGE_STYLE,
  todayYMD,
} from "@/constants/eventMeta";
import { getGenreByCode } from "@/constants/genres";
import { useEventStatus } from "@/composables/useEventStatus";
import {
  isSessionExpired as isSessionExpiredOn,
  sessionRank as sessionRankOn,
  isTimeRowExpired,
} from "@/utils/sessionStatus";
import { onLoad, onShow, onUnload } from "@dcloudio/uni-app";
import { computed, nextTick, onMounted, ref } from "vue";

const store = useEventStore();
const subscribeStore = useSubscribeStore();
const userStore = useUserStore();
const notificationStore = useNotificationStore();
const CHIP_LIMIT = 6;
const expanded = ref(false);
const statusBarHeight = ref(uni.getWindowInfo?.()?.statusBarHeight ?? 44);
const navRightPadding = ref(16);
const pushRemindEntryRef = ref<InstanceType<
  typeof PushRemindEntry
> | null>(null);

/**
 * 活动最近变更（详情页「最近更新」）。
 *
 * 为什么要有它：推送只说「活动时间变了」，用户点进详情页仍然不知道
 * 是哪一场、旧值是什么 ⇒ 运营改了什么必须在这里能看见。
 */
const changeList = ref<EventChange[]>([]);
const focusedChangeID = ref('');
let detailUnloaded = false;

function changeSessionLabel(change: EventChange) {
  const session = change.session_id ? d.value?.sessions.find((item) => item.id === change.session_id) : undefined;
  const name = change.session_name?.trim() || session?.session_name?.trim();
  const city = change.session_city || session?.city;
  const index = d.value?.sessions.findIndex((item) => item.id === change.session_id) ?? -1;
  return name || city || index >= 0 ? sessionTitle(name, city, index, d.value?.sessions.length ?? 1) : "";
}

function changeFieldLabel(change: EventChange) {
  const field = change.field_name?.trim();
  if (field === "演出日期" && change.action === "update") return "演出改期";
  if (field && change.action !== "remove") return `${field}变更`;
  switch (change.type) {
    case "time_change": return change.action === "create" ? "新增演出时间" : change.action === "remove" ? "取消日期" : "演出时间变更";
    case "venue_change": return "场馆变更";
    case "session_change": return change.action === "create" ? "新增场次" : change.action === "remove" ? "取消场次" : "场次调整";
    case "artist_change": return change.action === "create" ? "新增演出成员" : change.action === "remove" ? "移除演出成员" : "阵容调整";
    default: return "活动信息更新";
  }
}

function changeDisplayValue(value?: string, dateOnly = false) {
  return value?.trim()
    .replace(/(^|；)日期 (?=\d{4}-\d{2}-\d{2})/g, "$1")
    .replace(
      /(\d{4}-\d{2}-\d{2})[T ](\d{2}:\d{2})(?::\d{2}(?:\.\d+)?)?(?:Z|[+-]\d{2}:?\d{2})/g,
      dateOnly ? "$1" : "$1 $2",
    ) ?? "";
}

function sameDayScheduleChange(before: string, after: string) {
  const [beforeDate, ...beforeTimes] = before.split(" · ");
  const [afterDate, ...afterTimes] = after.split(" · ");
  if (beforeDate !== afterDate || !/^\d{4}-\d{2}-\d{2}$/.test(beforeDate)) return "";
  if ([...beforeTimes, ...afterTimes].some((item) => !/^(开演|结束|入场) \d{1,2}:\d{2}$/.test(item))) return "";

  const changes = ["开演", "结束", "入场"].flatMap((label) => {
    const time = (items: string[]) => items.find((item) => item.startsWith(`${label} `))?.slice(label.length + 1);
    const oldTime = time(beforeTimes);
    const newTime = time(afterTimes);
    return oldTime === newTime ? [] : [`${label} ${oldTime || "待定"} → ${newTime || "待定"}`];
  });
  return changes.length ? `${beforeDate} · ${changes.join("；")}` : "";
}

function changeDetails(change: EventChange) {
  const field = change.field_name?.trim() ?? "";
  const compactInfo = ["活动名称", "主办方", "举办方", "场次名", "场次名称", "售票状态", "场次状态"].includes(field);
  if (change.type === "info_change" && !compactInfo) return "";

  const dateOnly = field.endsWith("日期");
  let oldValue = changeDisplayValue(change.old_value, dateOnly);
  let newValue = changeDisplayValue(change.new_value, dateOnly);
  if (field === "售票状态" || field === "场次状态") {
    oldValue = SESSION_STATUS_LABEL[oldValue] ?? oldValue;
    newValue = SESSION_STATUS_LABEL[newValue] ?? newValue;
  }
  if (change.type === "time_change" && change.action === "remove") {
    const detail = change.detail?.trim() || change.summary?.trim() || "";
    const legacy = detail.match(/(?:取消了\s*|^)(?:日期\s*)?(\d.+?)\s*的演出(?:时间(?:已经|已)取消)?(?:[，。]|$)/)?.[1];
    const pending = newValue === "待定" || detail.startsWith("演出日期待定");
    return [oldValue || changeDisplayValue(legacy), pending ? "新日期待定" : ""].filter(Boolean).join(" · ");
  }
  if (oldValue && newValue && oldValue !== newValue) {
    if (change.type === "time_change") {
      const schedule = sameDayScheduleChange(oldValue, newValue);
      if (schedule) return schedule;
    }
    return `${oldValue} → ${newValue}`;
  }
  if (newValue) return newValue;
  if (oldValue) return change.action === "remove" ? oldValue : `原 ${oldValue}`;
  if (change.type === "time_change" || (change.type === "session_change" && change.action === "update")) {
    return changeDisplayValue(change.detail, dateOnly)
      .replace(/，请留意(?:后续安排|最新场次安排|最新安排)[。]?$/, "")
      .replace(/，该站还有 \d+ 场演出[。]?$/, "") ?? "";
  }
  return "";
}

const changeRows = computed(() => changeList.value.map((change) => ({
  id: change.id,
  title: [changeSessionLabel(change), changeFieldLabel(change)].filter(Boolean).join(" · "),
  time: formatChangeTime(change.created_at),
  detail: changeDetails(change),
})));

/**
 * 「最近更新」是否折叠。
 *
 * 默认展开（变更信息是这次改动的重点，不能默认藏起来），
 * 用户点标题行即可收起 / 展开。
 */
const changeCollapsed = ref(false);

/**
 * 阵容和演出介绍的变更标记取自「最近更新」记录。
 *
 * 对所有访客可见（2026-11-27 产品口径）：服务端只返回**近 7 天**的变更，
 * 「保鲜期」由服务端把关，这里无需再按入口（通知/浏览）区分。
 */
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
    changeList.value = (res?.list ?? []).filter((change) => !isDerivedScheduleDateChange(change));
  } catch {
    changeList.value = [];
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

/** 复制侵权举报邮箱（详情页底部免责声明的入口） */
function copyReportEmail() {
  uni.setClipboardData({
    data: REPORT_EMAIL,
    success: () => uni.showToast({ title: "举报邮箱已复制", icon: "none" }),
  });
}

/**
 * 活动不可用（已下架/已删除）时去消息中心。
 *
 * 推送点进来的活动可能已经下架 ⇒ 详情页拿不到数据。
 * 这时**不要**把用户留在空白页，通知正文仍在消息中心里可读。
 */
function goNotificationCenter() {
  uni.navigateTo({ url: "/pages/profile/messages" });
}

/**
 * 是否展示「补充场次」入口。
 *
 * 只对已发布的活动展示：草稿对外不可见，用户根本看不到它，
 * 上报的场次也就无从谈起（服务端也会拒）。
 */
const canReportSession = computed(() => {
  const ev = d.value;
  return !!ev && !!ev.id && ev.status === "PUBLISHED";
});

/** 去「补充场次」向导（带活动 id 直达「选择活动」那一步） */
function goReportSession() {
  const ev = d.value;
  if (!ev?.id) return;
  userStore.requireLogin({
    dismissible: true,
    reason: "event_detail_report_session",
    onSuccess: () => {
      uni.navigateTo({
        url: `/pages/event/submit-detail?type=event_session&eventId=${ev.id}`,
      });
    },
  });
}

/**
 * 是否展示「信息有误」入口。
 *
 * 与「补充场次」同门槛：只对**已发布**的记录开放
 * —— 草稿对外不可见，用户看不到它，也就无从发现它错了。
 */
const canCorrect = computed(() => {
  const ev = d.value;
  return !!ev && !!ev.id && ev.status === "PUBLISHED" && !isPreview.value;
});

/**
 * 去「信息修正」页。
 *
 * @param field  进入时聚焦的字段（可空 = 展开全部字段）
 */
function goCorrectEvent(field = "") {
  const ev = d.value;
  if (!ev?.id) return;
  userStore.requireLogin({
    dismissible: true,
    reason: "event_detail_correction",
    onSuccess: () => {
      const q = field ? `&field=${encodeURIComponent(field)}` : "";
      uni.navigateTo({
        url: `/pages/correction/index?type=event&id=${ev.id}${q}`,
      });
    },
  });
}

/**
 * 场次级修正（改日期 / 时间 / 场馆 / 城市）。
 *
 * ⚠️ 场次 id 存在 event_sessions.id（数字），
 * 修正页需要活动 id 才能取到场次详情 ⇒ 两个都带上。
 */
function goCorrectSession(sessionId: number, field = "") {
  const ev = d.value;
  if (!ev?.id || !sessionId) return;
  userStore.requireLogin({
    dismissible: true,
    reason: "event_detail_correction",
    onSuccess: () => {
      uni.navigateTo({
        url: `/pages/correction/index?type=event_session&id=${sessionId}&eventId=${ev.id}${field ? `&field=${encodeURIComponent(field)}` : ""}`,
      });
    },
  });
}

onMounted(() => {
  const metrics = getNavBarMetrics();
  statusBarHeight.value = metrics.statusBarHeight;
  navRightPadding.value = metrics.navRightPadding;
});

onLoad(async (options) => {
  // ── 预览模式：?preview=1 ──
  // 上报向导的「预览」直接用本页渲染本地草稿（所见即所得），
  // 不请求服务端、不埋点、不拉订阅状态。
  // 数据结构映射见 utils/submissionPreview.ts。
  if (String(options?.preview || "") === "1") {
    previewLoading.value = true;
    try {
      const draft = await readPreviewSnapshot();
      if (draft) {
        const preview = buildPreviewDetail(draft);
        if (draft.target_type === "event" && userStore.user) {
          const { id, nickname, avatar_url } = userStore.user;
          preview.publisher = { id: String(id), nickname: nickname || "热心粉丝", avatar_url };
        }
        previewDetail.value = preview;
        return;
      }
      // 没有快照（直接打开预览路由）⇒ 按普通详情页处理，但 id 缺失会提示
    } finally {
      previewLoading.value = false;
    }
  }

  const id = options?.id;
  const numId = Number(id);
  if (!id || id === "undefined" || !Number.isFinite(numId) || numId <= 0) {
    uni.showToast({ title: "活动ID缺失", icon: "none" });
    return;
  }
  // 不在此处 invalidateDetailCache：详情缓存有 3 分钟 TTL，本意就是覆盖
  // 「详情 → 返回 → 再进」的往返复用；每次进页都清掉会让命中率恒为 0，
  // 缓存只写不读，纯属浪费一次内存与一次 putBounded 淘汰开销。
  // 管理端改动最多延迟 3 分钟生效 —— 对活动类数据可接受。
  // 缓存内的动态字段已各自保证新鲜度：is_liked / likes_count 由
  // store.toggleLike 写回，subscribe_count 由 store.adjustSubscribeCount 就地修正。
  selectedSessionID.value = positiveRouteID(options?.sessionId);
  const changeID = /^[1-9]\d*$/.test(String(options?.changeId || "")) ? String(options?.changeId) : "";
  const detailRequest = store.fetchDetail(numId);
  const changesRequest = loadChanges(numId, changeID || undefined);
  if (changeID || options?.focusChanges === "1") {
    void Promise.allSettled([detailRequest, changesRequest]).then(() => focusChangeFromNotification(changeID));
  }
  // 埋点：详情页曝光（source 由列表页跳转时带上，缺失则为 unknown）
  track(ANALYTICS_EVENTS.EVENT_DETAIL_VIEW, {
    event_id: numId,
    source: String(options?.source || "unknown"),
  });
  // 让已结束活动的“已订阅”判断准确（支持对已订阅的过期活动退订；含外部深链进入）
  if (userStore.isLoggedIn) {
    subscribeStore.fetchMySubscribedIds().catch(() => {});
  }
});

const ROLE_MAP: Record<string, string> = {
  PERFORMER: "演出",
  SPECIAL_GUEST: "嘉宾",
  HOST: "主持",
};

const d = computed(() => previewDetail.value ?? store.detail);

/**
 * 预览模式：上报向导的「预览」用本页渲染本地草稿。
 *
 * ⚠️ 不能把草稿写进 store.detail（那是全局状态，会污染正常流程），
 *   所以用本地 ref 覆盖，`d` 优先读它。
 */
const previewDetail = ref<EventDetail | null>(null);
const previewLoading = ref(false);
const isPreview = computed(() => !!previewDetail.value);
const publisher = computed(() => d.value?.publisher ?? {
  id: PLATFORM_PUBLISHER_ID,
  nickname: PLATFORM_PUBLISHER_NAME,
});

function goPublisher() {
  goPublicProfile(publisher.value.id);
}

function goPublicProfile(id: string) {
  uni.navigateTo({ url: `/pages/profile/homepage?uid=${encodeURIComponent(id)}` });
}

/** 海报缩略图：原图解码后动辄数 MB，详情页也不该下原图 */
const posterSrc = computed(() => posterThumb(d.value?.poster_url ?? ""));

// ---- 场次导航 ----
// 场次区以前是 swiper 轮播，swiper 必须写死高度，于是 .session-content 只能
// overflow-y:auto 把多出来的场次时间关在卡片内部，形成「卡片里再下拉一次」的
// 嵌套滚动。现在改为顶部横向导航 + 只渲染当前场次，卡片高度自适应内容。
const selectedSessionID = ref<number | null>(null);

/**
 * 各区块的展示上限。
 *
 * 这些字段来自运营配置，正常量级很小（场次 1~20、阵容 1~8），但**没有硬上限**：
 * 一旦后台配错数据（导入几百场次），这一页会直接撑爆、点都点不动。
 * 加切片是零成本的防御，超过部分给出提示而不是静默丢弃。
 */
const SESSIONS_MAX = 30;
const SESSION_TIMES_MAX = 20;
const ARTISTS_MAX = 12;

/** 周几（索引 = Date.getDay()，0 为周日） */
const WEEKDAYS = ["日", "一", "二", "三", "四", "五", "六"];

/**
 * 今天的日期（YYYY-MM-DD）——「今天 / 已结束」的唯一口径。
 *
 * 用 onShow 触发的 tick 派生而不是模块加载时的常量：App 长时间挂在后台，
 * 跨零点回到前台时「今天」必须跟着变，否则会把昨天当成今天、
 * 把今天当成已结束。
 */
const todayTick = ref(0);
const todayYmdStr = computed(() => {
  // 依赖 tick：每次页面回到前台重算
  void todayTick.value;
  return todayYMD();
});
onShow(() => {
  todayTick.value += 1;
  pushRemindEntryRef.value?.refreshState();
});

/**
 * 预览模式离开时清掉快照。
 *
 * 快照只是「把草稿递给详情页」的通道（路由参数带不了大对象），
 * 用完即弃 ⇒ 不然下次误开预览会拿到上一次的旧草稿。
 */
onUnload(() => {
  detailUnloaded = true;
  if (isPreview.value) {
    clearPreviewSnapshot().catch(() => {});
  }
});

function isSessionExpired(session: EventSession, now?: Date): boolean {
  // 不传 now 时走 todayYmdStr：它是响应式的，跨零点回到前台会重算，
  // 模板里读它的场次也会跟着重新渲染。判定本体在 utils/sessionStatus。
  return isSessionExpiredOn(session, now ? todayYMD(now) : todayYmdStr.value);
}

/**
 * 场次档位：0 有效 / 1 待定 / 2 过期。
 *
 * 待定**不算过期活动**，排在有效之后、过期之前（与后端 SessionOrderBy 同口径）。
 * 判定本体在 utils/sessionStatus；这里只接「今天」的响应式（不传时取 todayYmdStr）。
 */
function sessionRank(session: EventSession, now?: Date): number {
  return sessionRankOn(session, now ? todayYMD(now) : todayYmdStr.value);
}

const visibleSessions = computed(() => {
  // 依赖 todayYmdStr：跨零点回到前台时场次的「有效/过期」排序要重排
  void todayYmdStr.value;
  const all = [...(d.value?.sessions ?? [])].sort((a, b) => sessionRank(a) - sessionRank(b));
  const visible = all.slice(0, SESSIONS_MAX);
  // A directly shared session remains available even beyond the display limit.
  const selected = all.find((s) => s.id === selectedSessionID.value);
  if (selected && !visible.some((s) => s.id === selected.id)) visible[visible.length - 1] = selected;
  return visible;
});

const activeSessionIdx = computed(() =>
  Math.max(0, visibleSessions.value.findIndex((s) => s.id === selectedSessionID.value))
);

const currentSession = computed<EventSession | null>(() => {
  return visibleSessions.value[activeSessionIdx.value] ?? null;
});

const currentSessionStatus = computed(() => {
  if (!currentSession.value) return null;
  const raw = currentSession.value.status?.trim().toUpperCase();
  const status = raw && SESSION_BADGE_STYLE[raw] ? raw : "TBD";
  return { text: SESSION_STATUS_LABEL[status], ...SESSION_BADGE_STYLE[status] };
});

/**
 * 场次时间的一行（日期 / 周几 / 时间 三列）。
 *
 * 为什么要拆成三列而不是拼成一个字符串：
 * 字体是比例宽度，"2026.11.07" 与 "19:30" 的实际占宽会随数字变化
 * （"1" 比 "8" 窄），拼成一整串时后面的列跟着前面的字符漂移，
 * 多条日期竖排就参差不齐。拆列 + 定宽 + 日期/时间用等宽字体
 * 才能让「周几」「时间」严格列对齐（见样式 .stime-*）。
 */
interface SessionTimeRow {
  /** 2026.11.07 */
  date: string;
  /** 周六 */
  weekday: string;
  /** 19:30，无则空 */
  clock: string;
  /** 该条已过期（日期早于今天） */
  expired: boolean;
}

const visibleSessionTimeRows = computed<SessionTimeRow[]>(() => {
  const session = currentSession.value;
  if (!session) return [];
  const today = todayYmdStr.value;
  return (session.times ?? []).slice(0, SESSION_TIMES_MAX).map((t) => {
    const datePart = String(t.event_date ?? "").split("T")[0];
    const [y, m, day] = datePart.split("-").map(Number);
    const mm = String(m).padStart(2, "0");
    const dd = String(day).padStart(2, "0");
    return {
      date: datePart ? `${y}.${mm}.${dd}` : "",
      weekday: datePart ? `周${WEEKDAYS[new Date(y, m - 1, day).getDay()]}` : "",
      clock: t.start_time ? String(t.start_time).slice(0, 5) : "",
      // 过期口径：场次被标 ENDED/CANCELLED，或这一条的日期早于今天。
      // 与 isSessionExpired 的场次级判定同源（utils/sessionStatus），但**逐条**判定 ——
      // 跨多天的演出（11-08~11-10）里 11-08 那条已经过了，该红；
      // 场次整体未过期不代表每一条都没过期。
      expired: isTimeRowExpired(session.status, datePart, today),
    };
  });
});

const visibleArtists = computed(() => (d.value?.artists ?? []).slice(0, ARTISTS_MAX));

function selectSession(idx: number) {
  selectedSessionID.value = visibleSessions.value[idx]?.id ?? null;
}

// ── 场次日历 ────────────────────────────────────────────────────
const calendarVisible = ref(false);

/**
 * 日历上要标记的演出日期（YYYY-MM-DD）。
 *
 * ⚠ **只取当前场次的日期**，不是整个活动所有场次的并集。
 * 之前把全活动所有场次的日期都标上，日历上几十个点却分不清哪些属于
 * 现在看的那一场 —— 用户根本对不上号（场次导航条在顶部另有一套切换）。
 * 这里跟当前场次一一对应，日历只回答「这一场在哪几天演」。
 */
const sessionDates = computed<string[]>(() => {
  const s = currentSession.value;
  if (!s) return [];
  const set = new Set<string>();
  if (s.event_date) set.add(String(s.event_date).slice(0, 10));
  for (const t of s.times ?? []) {
    if (t.event_date) set.add(String(t.event_date).slice(0, 10));
  }
  return Array.from(set).sort();
});

/**
 * 当前场次的「代表日期」——日历上的定位、下划线标记都用它。
 *
 * 取**离今天最近的那一天**，不是最早的那天：
 * · 场次已过了大半（11-08/11-09/11-10，今天 11-09）→ 标记 11-09，
 *   而不是 11-08（那已经是过去的事了，看着像过期）；
 * · 场次全是未来（12-20/12-21）→ 标记 12-20，即最早的那天；
 * · 场次全过期（10-01/10-02，今天 11-09）→ 标记 10-02（最晚的那天，
 *   也就是离今天最近的一天），而不是 10-01。
 */
const currentSessionDate = computed<string>(() => {
  const s = currentSession.value;
  if (!s) return "";
  const dates = [
    s.event_date,
    ...(s.times ?? []).map((t) => t.event_date),
  ]
    .filter((x): x is string => !!x)
    .map((x) => String(x).slice(0, 10))
    .sort();
  if (!dates.length) return "";
  const today = todayYmdStr.value;
  // 今天及以后的最早那天 = 离今天最近的「还没演」的
  const upcoming = dates.find((d) => d >= today);
  return upcoming ?? dates[dates.length - 1];
});

function openCalendar() {
  if (!sessionDates.value.length) return;
  calendarVisible.value = true;
}

/**
 * 点了日历上的某个演出日。
 *
 * 日历只标记当前场次的日期，所以点到的必然属于当前场次 ——
 * 不再切场次（切场次由顶部的场次导航条负责，两者职责分开），
 * 点了只是关闭日历。
 */
function onCalendarPick(_payload: { date: string }) {
  calendarVisible.value = false;
}

// ---- 偶像 chips ----
// 后端 artists 里可能混入空名条目（如脏数据 / 拆分演出场次产生的空行），
// 直接 v-for 会渲染出空白 chip，先过滤掉。
const validArtists = computed(() =>
  (d.value?.artists ?? []).filter((a) => !!a.artist_name)
);
// 展开前只显示前 CHIP_LIMIT 个
const displayedArtists = computed(() =>
  expanded.value ? validArtists.value : validArtists.value.slice(0, CHIP_LIMIT)
);
// 头像取第一个有效偶像，缺省走 getArtistAvatarSrc 内部的占位图
const firstArtistAvatar = computed(() => getArtistAvatarSrc(validArtists.value[0]));

// ---- 主题色 ----
// 必须取「未过滤」的 artists[0] 而不是 validArtists[0]：
// EventCard 也是按 artists[0] 取色的，两边口径要一致，
// 否则首个偶像 artist_name 为空的脏数据会让同一活动在两页显示不同颜色。
const theme = computed(() => {
  const a = (d.value?.artists ?? [])[0];
  return resolveArtistTheme(a?.theme_color, a?.artist_id);
});

// ---- 点赞 ----
const isLiked = computed(() => {
  const id = d.value?.id;
  return id ? (store.likedMap[id] ?? false) : false;
});
const likesCount = computed(() => {
  const id = d.value?.id;
  return id ? (store.likesCountMap[id] ?? 0) : 0;
});

async function onToggleLike() {
  const event = d.value;
  if (!event) return;
  userStore.requireLogin({
    dismissible: true,
    reason: "event_detail_like",
    onSuccess: () => {
      store.toggleLike(event.id).catch((e: unknown) => {
        uni.showToast({ title: (e as Error)?.message || "操作失败", icon: "none" });
      });
    },
  });
}

// ---- 订阅数 ----
// 直接读 store.detail.subscribe_count：订阅/退订时由 store.adjustSubscribeCount
// 就地修正，既驱动本页重渲染，也同步写入详情缓存（见该函数注释）。
// 早先用页面级 subscribeCountDelta 累加，那个 ref 随页面销毁而清零，
// 而缓存里的基线仍是订阅前的旧值 —— 3 分钟内二次进入本页会显示错误订阅数。
const subscribeCount = computed(() => d.value?.subscribe_count ?? 0);

function sessionLabel(session: EventSession, idx: number, total: number): string {
  return sessionTitle(session.session_name, session.city, idx, total);
}

/** 场次坐标是否可用：未录入经纬度时判为未知，不能调起地图 */
function hasCoords(
  s: EventSession,
): s is EventSession & { latitude: number; longitude: number } {
  return Number.isFinite(s.latitude) && Number.isFinite(s.longitude)
    && s.latitude !== 0 && s.longitude !== 0;
}

/**
 * 跳场馆详情页。
 *
 * place_id 为空说明后台没给这个场次绑定场馆记录，此时跳转只会进到一个空页面，
 * 所以直接静默返回，并靠模板上不渲染箭头告诉用户「这里点不动」。
 */
function goPlace(session: EventSession) {
  if (!session.place_id) return;
  uni.navigateTo({ url: `/pages/place/detail?id=${encodeURIComponent(session.place_id)}` });
}

/**
 * 调起系统地图导航到场馆。
 *
 * 用 uni.openLocation 而非 uni.getLocation：前者只把目标坐标交给系统地图，
 * 不读取用户位置，因此无需定位权限、也不需要高德 key（见 utils/location.ts 的说明）。
 * name/address 传场馆信息，系统地图会用它做气泡标题与搜索词。
 */
function openMap(session: EventSession) {
  if (!hasCoords(session)) return;
  const cityName = formatCity(session.city);
  uni.openLocation({
    latitude: session.latitude,
    longitude: session.longitude,
    name: session.place_name || cityName || "演出场馆",
    address: [cityName, session.address].filter(Boolean).join(""),
    fail: () => {
      uni.showToast({ title: "未能打开地图，请稍后重试", icon: "none" });
    },
  });
}

function goBack() {
  const pages = getCurrentPages();
  if (pages.length > 1) {
    uni.navigateBack();
  } else {
    // 从推送通知直接打开时没有上一页，回到首页 tab
    switchTabPage("/pages/home/index");
  }
}

// ---- 分享 ----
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

function goToArtist(artistId: string) {
  if (!artistId) return;
  uni.navigateTo({ url: `/pages/artist/detail?id=${artistId}` });
}

// ---- 购票 ----
// 名称与链接都非空才算一条可用入口：只渲染名称会让用户点到一个没反应的地方
const ticketList = computed(() =>
  (d.value?.tickets ?? []).filter((t) => !!t.name?.trim() && !!t.url?.trim())
);

function goTicket(t: { name: string; url: string }) {
  openExternalUrl(t.url, `购票链接（${t.name}）`);
}

// ---- 贡献者 ----
// 通过「上传情报」上报该演出、被运营核实采用的粉丝。
const contributors = computed(() =>
  (d.value?.contributors ?? []).filter((c) => !!c.nickname?.trim())
);

// ── 订阅功能 ──
const isSubscribed = computed(() =>
  d.value ? subscribeStore.isEventSubscribed(d.value.id) : false
);

// ── 展示状态：服务端下发的有效态（按场次聚合）。
// 徽章规则（售票中不显示 / 查表文案 / 配色）收敛到 useEventStatus，
// 与 EventCard 共用一份，不再各写一遍。
const {
  code: effStatus,
  label: statusPillText,
  style: statusPillStyle,
} = useEventStatus(d);

/**
 * 订阅数的本地修正由 store.adjustSubscribeCount 承担（写 detail.value 即写透缓存）。
 * 页面这里只负责在切换成功后把 ±1 交给 store，无需再维护页面级增量。
 */
async function onToggleSubscribe() {
  const event = d.value;
  if (!event) return;

  // 已结束：未订阅则禁止再订阅；已订阅则维持原流程（点一次 = 退订）
  if (effStatus.value === "ENDED" && !isSubscribed.value) {
    uni.showToast({ title: "该活动已结束", icon: "none" });
    return;
  }

  userStore.requireLogin({
    dismissible: true,
    reason: "event_detail_subscribe",
    onSuccess: async () => {
      try {
        const nowSubscribed = await subscribeStore.toggleEvent(event.id);
        store.adjustSubscribeCount(event.id, nowSubscribed ? 1 : -1);
        // App 端：订阅成功后确保拿到系统通知权限并上报 cid
        if (nowSubscribed) {
          const granted = await notificationStore.requestSystemNotifyPermission();
          if (granted) {
            await syncPushToken();
          } else {
            uni.showToast({
              title: "已订阅，请到系统设置中允许通知",
              icon: "none",
              duration: 2500,
            });
          }
        }
        uni.showToast({
          title: nowSubscribed ? "已订阅" : "已退订",
          icon: "success",
        });
      } catch (e: any) {
        uni.showToast({ title: e?.message || "操作失败", icon: "none" });
      }
    },
  });
}

/**
 * 导航栏上的分享 / 订阅按钮：挡住冒泡。
 *
 * ⚠️ uni-app App 端不支持 `.stop` 修饰符（编译产物里 `withModifiers` 0 次），
 * 模板上原来的 `@click.stop="..."` 等于没写 stop。详见 utils/event.ts。
 */
const onShareTap = stopProp(() => onShare());
const onToggleSubscribeTap = stopProp(() => onToggleSubscribe());

const eventGenres = computed(() => {
  const labels = (d.value?.genres ?? []).map(({ genre_code }) => {
    const code = genre_code?.trim() || "";
    const genre = getGenreByCode(code.toUpperCase());
    if (!genre) return code;
    return genre.code.endsWith("POP") ? genre.subtitle : genre.label;
  });
  return [...new Set(labels.filter(Boolean))];
});

const typeLabel = computed(
  () => EVENT_TYPE_LABEL[d.value?.type ?? ""] ?? d.value?.type ?? ""
);

const noticeItems = computed(() => {
  const raw = d.value?.notice ?? "";
  return raw
    .split(/\n(?=•)/)
    .filter(Boolean)
    .map((block) => {
      const lines = block.split("\n").filter(Boolean);
      return {
        title: lines[0]?.replace(/^•\s*/, "") ?? "",
        body: lines.slice(1).join("\n"),
      };
    });
});

</script>

<style scoped>
.page {
  min-height: 100vh;
  padding-bottom: 60rpx;
}

/* ── 活动不可用空态（已下架 / 已删除）── */
.unavailable {
  padding: 160rpx 48rpx 48rpx;
  display: flex;
  flex-direction: column;
  align-items: center;
  gap: 16rpx;
}
.unavailable-title {
  font-size: 32rpx;
  color: #333;
  font-weight: 600;
}
.unavailable-desc {
  font-size: 26rpx;
  color: #999;
  text-align: center;
}
.unavailable-btn {
  margin-top: 24rpx;
  padding: 18rpx 44rpx;
  border-radius: 999rpx;
  background: #f2f3f5;
  font-size: 28rpx;
  color: #333;
}

/* ── NavBar ── */
.navbar {
  background: #fff;
  position: sticky;
  top: 0;
  z-index: 100;
}
.navbar-inner {
  display: flex;
  align-items: center;
  justify-content: space-between;
  height: 88rpx;
  padding: 0 32rpx;
}
.nav-back {
  display: flex;
  align-items: center;
  gap: 4rpx;
}
.nav-back-label {
  font-size: 32rpx;
  color: #333;
  font-weight: 500;
}
.nav-actions {
  display: flex;
  gap: 28rpx;
}
.nav-icon {
  font-size: 36rpx;
}
.nav-subscribe-btn {
  width: 64rpx;
  height: 64rpx;
  border-radius: 50%;
  background: #f8f8f8;
  display: flex;
  align-items: center;
  justify-content: center;
  flex-shrink: 0;
  transition: opacity 0.15s;
}
.nav-subscribe-btn--hover {
  opacity: 0.7;
}
.nav-subscribe-icon {
  width: 90%;
  height: 90%;
}
/* 分享按钮：与订阅按钮同规格，只是里面放的是图标而不是图片 */
.nav-share-btn {
  width: 64rpx;
  height: 64rpx;
  border-radius: 50%;
  background: #f8f8f8;
  display: flex;
  align-items: center;
  justify-content: center;
  flex-shrink: 0;
  transition: opacity 0.15s;
}

/* ── 信息卡片（底色由内联 theme.base 覆盖，见模板）── */
.card {
  margin: 60rpx 24rpx 0;
  background: #e4e5e9;
  border-radius: 24rpx;
  padding-bottom: 28rpx;
  position: relative;
  padding-top: 64rpx;
  /* 用 box-shadow 模拟设计稿的"白色外框 + 轻微阴影"：
     spread 8rpx 的白色阴影形成白色描边效果，再叠一层灰色阴影做浮起感。 */
  box-shadow: 0 0 0 6rpx #fff, 0 6rpx 20rpx rgba(0, 0, 0, 0.08);
}
.avatar-wrap {
  position: absolute;
  top: -48rpx;
  left: 50%;
  transform: translateX(-50%);
  width: 96rpx;
  height: 96rpx;
  border-radius: 50%;
  overflow: hidden;
  border: 4rpx solid #fff;
  box-shadow: 0 2rpx 12rpx rgba(0, 0, 0, 0.1);
}
.avatar {
  width: 100%;
  height: 100%;
}
.card-body {
  padding: 0 28rpx;
}
.title-card {
  background: #fff;
  border-radius: 20rpx;
  padding: 24rpx 28rpx;
  margin-bottom: 24rpx;
  box-shadow: 0 2rpx 8rpx rgba(0, 0, 0, 0.04);
}
.event-title {
  font-size: 30rpx;
  font-weight: bold;
  color: #1a1a1a;
  display: block;
  line-height: 1.4;
}

/* 标题行：标题 + 右侧「信息有误」小按钮 */
.title-row {
  display: flex;
  align-items: flex-start;
  gap: 12rpx;
}
.title-row .event-title {
  flex: 1;
  min-width: 0;
}
.title-edit {
  flex-shrink: 0;
  width: 44rpx;
  height: 44rpx;
  border-radius: 22rpx;
  display: flex;
  align-items: center;
  justify-content: center;
  background: rgba(0, 0, 0, 0.04);
  margin-top: 2rpx;
}
.title-edit--hover {
  background: rgba(0, 0, 0, 0.1);
}
/* 场次头部的「信息有误」小按钮 */
.session-edit {
  flex-shrink: 0;
  width: 40rpx;
  height: 40rpx;
  border-radius: 20rpx;
  display: flex;
  align-items: center;
  justify-content: center;
  background: rgba(0, 0, 0, 0.05);
  margin-left: 8rpx;
}
.session-edit--hover {
  background: rgba(0, 0, 0, 0.12);
}
.event-status-pill {
  display: inline-flex;
  align-self: flex-start;
  border-radius: 20rpx;
  padding: 4rpx 18rpx;
  margin-bottom: 12rpx;
}
.event-status-pill-text {
  font-size: 20rpx;
  color: #fff;
  font-weight: 500;
  letter-spacing: 1rpx;
}

/* Chips */
.chips {
  display: flex;
  flex-wrap: wrap;
  gap: 12rpx;
  margin-bottom: 10rpx;
}
.chip {
  background: #fff;
  border-radius: 32rpx;
  padding: 6rpx 22rpx;
  font-size: 24rpx;
  color: #333;
}
.chip--pending {
  color: #999;
  font-style: italic;
}
.see-all {
  text-align: center;
  padding: 8rpx 0 4rpx;
}
.see-all-text {
  font-size: 24rpx;
  /* 底色已改为浅色主题底，白字不可读；实际颜色由内联 theme.ink 覆盖 */
  color: #333;
}

/* 统计项（收藏数 / 点赞数） */
.card-stat {
  display: flex;
  align-items: center;
  gap: 6rpx;
  flex: 1;
  min-width: 0;
  background: rgba(255, 255, 255, 0.9);
  border-radius: 24rpx;
  padding: 10rpx 16rpx;
}
.card-stat-icon {
  width: 28rpx;
  height: 28rpx;
  flex-shrink: 0;
}
.card-stat-val {
  font-size: 22rpx;
  color: #333;
  line-height: 1.3;
  flex: 1;
  min-width: 0;
  display: -webkit-box;
  -webkit-line-clamp: 1;
  -webkit-box-orient: vertical;
  overflow: hidden;
  word-break: break-all;
}
.card-stat-val--liked {
  color: #fea500;
  font-weight: 600;
}
.card-stat--clickable {
    cursor: pointer;
  }
  .card-stat--hover {
    opacity: 0.6;
  }
  /* 已订阅：胶囊底色微染 + 数字高亮，与导航栏订阅态保持一致 */
  .card-stat--subscribed {
    background: rgba(254, 165, 0, 0.08);
  }
  .card-stat-val--active {
    color: #fea500;
    font-weight: 600;
  }

  .card-attribution-row {
    display: flex;
    align-items: center;
    gap: 8rpx;
    min-width: 0;
    background: rgba(255, 255, 255, 0.9);
    border-radius: 24rpx;
    padding: 10rpx 16rpx;
    margin-top: 16rpx;
    margin-bottom: 12rpx;
  }
  .card-publisher-icon {
    border-radius: 50%;
  }

  /* 卡片内活动类型行：活动类型 / 订阅数 / 点赞数 三个独立胶囊并排 */
  .card-type-row {
    display: flex;
    align-items: center;
    gap: 12rpx;
  }
  /* 活动类型自身也是一个独立胶囊，与订阅/点赞同规格 */
  .card-type-item {
    display: flex;
    align-items: center;
    gap: 8rpx;
    flex: 1;
    min-width: 0;
    background: rgba(255, 255, 255, 0.9);
    border-radius: 24rpx;
    padding: 10rpx 16rpx;
  }
  .event-genres {
    display: flex;
    align-items: center;
    flex-wrap: wrap;
    gap: 8rpx;
    margin-top: 16rpx;
    padding: 10rpx 16rpx;
    background: rgba(255, 255, 255, 0.9);
    border-radius: 24rpx;
  }
  .event-genre {
    padding: 6rpx 16rpx;
    border-radius: 24rpx;
    background: rgba(60, 60, 67, 0.08);
    color: #333;
    font-size: 22rpx;
    overflow-wrap: anywhere;
  }
  .card-type-icon {
    width: 28rpx;
    height: 28rpx;
    flex-shrink: 0;
  }
  .card-type-text {
    font-size: 22rpx;
    color: #333;
    line-height: 1.3;
  }
  .card-type-text--ellipsis {
    flex: 1;
    min-width: 0;
    overflow: hidden;
    white-space: nowrap;
    text-overflow: ellipsis;
  }

  /* 同一活动的贡献者可以分别打开各自的公开主页。 */
  .card-contributor-row {
    display: flex;
    align-items: center;
    gap: 8rpx;
    background: rgba(255, 255, 255, 0.9);
    border-radius: 24rpx;
    padding: 10rpx 16rpx;
    margin-top: 12rpx;
  }
  .card-contributor-label {
    font-size: 22rpx;
    color: #999;
    line-height: 1.3;
    flex-shrink: 0;
  }
  .card-contributor-list {
    flex: 1;
    min-width: 0;
    display: flex;
    flex-wrap: wrap;
    gap: 6rpx 12rpx;
  }
  .card-contributor-item,
  .card-contributor-link {
    min-width: 0;
    max-width: 100%;
    display: flex;
    align-items: center;
  }
  .card-contributor-link {
    gap: 4rpx;
    padding: 8rpx 0;
  }
  .card-contributor-link--pressed {
    opacity: 0.65;
  }
  .card-contributor-name {
    min-width: 0;
    font-size: 22rpx;
    font-weight: 600;
    color: #8c5c00;
    line-height: 1.3;
    overflow: hidden;
    white-space: nowrap;
    text-overflow: ellipsis;
  }

.divider {
  height: 1rpx;
  background: rgba(0, 0, 0, 0.08);
  margin: 20rpx 0;
}

/* ── 统计信息卡片 ── */
.stats-section {
  background: #fff;
  margin: 20rpx 24rpx 0;
  border-radius: 24rpx;
  padding: 28rpx 32rpx;
  border: 1rpx solid rgba(0, 0, 0, 0.08);
  box-shadow: 0 2rpx 12rpx rgba(0, 0, 0, 0.1);
}

/* 统计行 */
.stats-row {
  display: flex;
  gap: 24rpx;
  margin-bottom: 24rpx;
}
.stat {
  display: flex;
  align-items: center;
  gap: 8rpx;
  flex: 1;
  min-width: 0;
  background: #f5f5f5;
  border-radius: 32rpx;
  padding: 12rpx 20rpx;
}
.sico-img {
  width: 32rpx;
  height: 32rpx;
  flex-shrink: 0;
}
.sval {
  font-size: 24rpx;
  color: #333;
  line-height: 1.3;
  flex: 1;
  min-width: 0;
  /* 短内容（数字）单行；长内容（组织者名）允许 2 行后省略 */
  display: -webkit-box;
  -webkit-line-clamp: 2;
  -webkit-box-orient: vertical;
  overflow: hidden;
  word-break: break-all;
}
.sval--liked {
  color: #fea500;
  font-weight: 600;
}
.stat--clickable {
  cursor: pointer;
}

/* ── 场次容器 ── */
.sessions-section {
  margin: 20rpx 24rpx 0;
  padding: 0 4rpx; /* 给阴影留出空间 */
}

/* ── 场次导航条（仅多场次时出现） ── */
.session-tabs-scroll {
  width: 100%;
  margin-bottom: 16rpx;
}
.session-tabs {
  display: flex;
  gap: 16rpx;
  padding: 4rpx 4rpx 8rpx;
  white-space: nowrap;
}
.session-tab {
  flex-shrink: 0;
  padding: 12rpx 28rpx;
  border-radius: 32rpx;
  background: #f2f3f5;
  border: 1rpx solid transparent;
}
.session-tab--active {
  /* 底色与描边由内联 theme 覆盖，见模板 */
  background: rgba(0, 0, 0, 0.06);
  border-color: rgba(0, 0, 0, 0.15);
}
.session-tab-text {
  font-size: 26rpx;
  font-weight: 500;
  color: #6b6b6b;
}
.session-tab--active .session-tab-text {
  font-size: 26rpx;
  font-weight: 600;
  /* 实际颜色由内联 theme.ink 覆盖 */
  color: #333;
}

/* ── 单个场次卡片 ── */
.session-card {
  /* 高度跟着内容走：场次时间再多也只是把页面撑长，不会关出内部滚动条 */
  display: flex;
  flex-direction: column;
  background: linear-gradient(135deg, #ffffff 0%, #f8f9fa 100%);
  border-radius: 28rpx;
  /* border: 2rpx solid rgba(254, 165, 0, 0.15); */
  /* box-shadow: 0 8rpx 24rpx rgba(254, 165, 0, 0.12), 0 2rpx 8rpx rgba(0, 0, 0, 0.08); */
  overflow: visible;
}

/* ── 场次头部 ── */
/* 底色由内联 withAlpha(theme.ink, ...) 覆盖（见模板）：
   用「淡墨色」而非 theme.base，是为了跟下方白色的 .session-content 拉开层次——
   两者都是浅色，直接都用 base 会糊成一片。 */
.session-header {
  background: rgba(0, 0, 0, 0.06);
  padding: 20rpx 32rpx;
  display: flex;
  justify-content: space-between;
  align-items: center;
  border-radius: 28rpx 28rpx 0 0; /* 只圆化顶部两个角 */
}

.session-badge {
  display: inline-flex;
  min-width: 0;
  background: rgba(255, 255, 255, 0.55);
  border-radius: 24rpx;
  padding: 8rpx 20rpx;
  backdrop-filter: blur(10rpx);
}

.session-badge-text {
  min-width: 0;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
  font-size: 26rpx;
  font-weight: 600;
  /* 底色已改为浅色主题底，白字不可读；实际颜色由内联 theme.ink 覆盖 */
  color: #333;
  letter-spacing: 1rpx;
}

.session-count {
  display: flex;
  align-items: center;
  flex-shrink: 0;
  white-space: nowrap;
}

.session-count-text {
  font-size: 24rpx;
  /* 同上，实际颜色由内联 theme.ink 覆盖 */
  color: #333;
  font-weight: 500;
}

/* ── 场次内容区 ── */
.session-content {
  padding: 20rpx;
}

/* ── 详情行（带图标） ── */
.detail-row {
  display: flex;
  align-items: flex-start;
  gap: 16rpx;
  margin-bottom: 24rpx;
  padding: 16rpx 20rpx;
  background: rgba(255, 255, 255, 0.8);
  border-radius: 16rpx;
  /* --ti 由 .session-content 上的内联主题色注入，见模板 */
  border: 1rpx solid var(--ti-soft, rgba(0, 0, 0, 0.07));
}

.detail-row:last-child {
  margin-bottom: 0;
}

.detail-row--times {
  align-items: flex-start;
}

.detail-icon-wrap {
  width: 40rpx;
  height: 40rpx;
  border-radius: 50%;
  /* 原为橙色渐变；改为墨色单层，色相跟随偶像主题 */
  background: var(--ti, rgba(0, 0, 0, 0.12));
  display: flex;
  align-items: center;
  justify-content: center;
  flex-shrink: 0;
}

.dico-img {
  width: 24rpx;
  height: 24rpx;
}

.dtxt {
  font-size: 28rpx;
  color: #333;
  line-height: 1.6;
  flex: 1;
}

/* ── 信息 / 统计 / 地址 白色卡片 ── */
.info-section {
  background: #fff;
  margin: 20rpx 24rpx 0;
  border-radius: 24rpx;
  padding: 28rpx 32rpx;
  border: 1rpx solid rgba(0, 0, 0, 0.08);
  box-shadow: 0 2rpx 12rpx rgba(0, 0, 0, 0.1);
}

/* 三列信息行 */
.info-row {
  display: flex;
  gap: 24rpx;
  margin-bottom: 24rpx;
}
.info-cell {
  display: flex;
  align-items: center;
  gap: 8rpx;
  flex: 1;
  min-width: 0;
  background: #f5f5f5;
  border-radius: 32rpx;
  padding: 12rpx 20rpx;
}
/* 日期 cell 比另外两个稍宽一点，容纳 "8-8 周六 19:00" 单行 */
.info-cell--date {
  flex: 1.4;
}
/* 单行 + ellipsis 的文本样式，覆盖 .itxt 默认的 2 行 line-clamp */
.itxt--single {
  display: block;
  -webkit-line-clamp: unset;
  -webkit-box-orient: unset;
  white-space: nowrap;
  overflow: hidden;
  text-overflow: ellipsis;
  font-size: 22rpx;
}
.iico-img {
  width: 32rpx;
  height: 32rpx;
  flex-shrink: 0;
}
.itxt {
  font-size: 26rpx;
  color: #333;
  line-height: 1.4;
  flex: 1;
  min-width: 0;
  /* 短内容单行显示，长内容最多 2 行后省略，避免 "北京..." 这类硬截断 */
  display: -webkit-box;
  -webkit-line-clamp: 2;
  -webkit-box-orient: vertical;
  overflow: hidden;
  word-break: break-all;
}

/* 单行详情（时间 / 地址 / 场馆）：图标 + 文字 */
.detail-row {
  display: flex;
  align-items: center;
  gap: 12rpx;
  margin-bottom: 18rpx;
  background: #f5f5f5;
  border-radius: 32rpx;
  padding: 14rpx 20rpx;
}
/* 多条时间时图标对齐顶部 */
.detail-row--times {
  align-items: flex-start;
}
.detail-row:last-of-type {
  margin-bottom: 0;
}
.dico-img {
  width: 32rpx;
  height: 32rpx;
  flex-shrink: 0;
}
.dtxt {
  font-size: 26rpx;
  color: #333;
  flex: 1;
  line-height: 1.4;
  min-width: 0;
  /* 地址/场馆长文本允许 2 行后省略，避免 "北京市海淀..." 硬截断 */
  display: -webkit-box;
  -webkit-line-clamp: 2;
  -webkit-box-orient: vertical;
  overflow: hidden;
  word-break: break-all;
}
/* 可点击行（跳场馆详情 / 调起地图）的按压反馈，与购票行的 hover 一致 */
.detail-row-hover {
  background: #ebebeb;
}
/* 行尾箭头：仅在真的有 place_id / 经纬度时渲染，靠它表达「这行能点」 */
.dtxt-arrow {
  font-size: 32rpx;
  color: #bbb;
  flex-shrink: 0;
  line-height: 1;
}

/* ── 场次时间三列（日期 / 周几 / 时间） ──
   每列定宽：列与列的**起始位置**因此与内容无关，多条日期竖排时
   「周几」「时间」严格列对齐（不定宽的话，日期里的 "1" 比 "8" 窄，
   整串拼一个 <text> 时后面的列会跟着漂）。
   列内再用 tabular-nums（等宽数字）让日期的个位与时间的小时对齐。 */
.stime-list {
  flex: 1;
  min-width: 0;
  display: flex;
  flex-direction: column;
  gap: 8rpx;
}
.alarm-settings-link {
  font-size: 24rpx;
  color: #ad3968;
  padding: 8rpx 0;
}
.stime-local-label {
  color: #666;
  font-size: 22rpx;
  line-height: 1.4;
}
.stime-row {
  display: flex;
  align-items: baseline;
  font-size: 26rpx;
  line-height: 1.5;
  color: #333;
}
.stime-date {
  /* 2026.11.07 —— 10 个字符的定宽槽 */
  width: 176rpx;
  flex-shrink: 0;
  font-variant-numeric: tabular-nums;
}
.stime-week {
  /* 周六 —— 两个汉字的定宽槽 */
  width: 72rpx;
  flex-shrink: 0;
}
.stime-clock {
  /* 19:30 —— 5 个字符的定宽槽 */
  width: 104rpx;
  flex-shrink: 0;
  font-variant-numeric: tabular-nums;
}
/* 已过期的条目：整行标红 */
.stime-row--expired {
  color: #e64340;
}

/* ── Section ── */
.section {
  background: #fff;
  margin-top: 20rpx;
  padding: 32rpx 28rpx;
  /* flex column 让直接子元素每个独占一行；
     align-items: flex-start 让子元素不强制 stretch 到 100% 宽，
     这样 .notice-title-wrap 这种"宽度跟随文字"的容器才能 shrink-to-fit。 */
  display: flex;
  flex-direction: column;
  align-items: flex-start;
}
.section-title {
  font-size: 32rpx;
  font-weight: bold;
  color: #1a1a1a;
  display: block;
  margin-bottom: 20rpx;
}
.event-description {
  display: block;
  width: 100%;
  font-size: 28rpx;
  color: #333;
  line-height: 1.6;
  white-space: pre-wrap;
  word-break: break-all;
}
.poster {
  width: 100%;
  border-radius: 16rpx;
}

/* 观演须知 / 演出阵容 / 演出介绍 */
.notice-title-wrap {
  position: relative;
  /* 跟随文字宽度：让内部 .notice-title-bar 的 left/right 锚定到文字宽度而非整行 */
  display: inline-flex;
  align-items: center;
  margin-bottom: 24rpx;
}
.notice-title-bar {
  position: absolute;
  bottom: 0;
  left: -4rpx;
  right: -4rpx;
  height: 45%;
  background: #f5a623;
  border-radius: 10rpx;
  z-index: 0;
}
.notice-section-title {
  position: relative;
  z-index: 1;
  margin-bottom: 0 !important;
}
.notice-box {
  width: 100%;
  border: 2rpx solid #e8e8e8;
  border-radius: 16rpx;
  padding: 24rpx 28rpx;
  box-sizing: border-box;
}
/* 底部免责声明：常驻说明，不是弹窗；点击复制举报邮箱 */
.disclaimer-row {
  display: flex;
  align-items: center;
  gap: 12rpx;
  margin: 24rpx 30rpx 8rpx;
  padding: 18rpx 24rpx;
  border-radius: 16rpx;
  background: #f6f7f8;
}.disclaimer-text {
  flex: 1;
  color: #8a8f99;
  font-size: 23rpx;
  line-height: 1.6;
}
.disclaimer-link {
  flex-shrink: 0;
  color: rgba(254, 165, 0, 1);
  font-size: 23rpx;
}

/* 补充场次入口：低调的次级按钮，不抢正文 */
.report-row {
  display: flex;
  align-items: center;
  gap: 10rpx;
  margin: 12rpx 30rpx 0;
  padding: 16rpx 24rpx;
  border-radius: 16rpx;
  background: rgba(59, 130, 246, 0.06);
}
.report-text {
  flex: 1;
  color: #3b82f6;
  font-size: 23rpx;
}
.notice-item {
  margin-bottom: 24rpx;
}
.notice-item:last-child {
  margin-bottom: 0;
}
.notice-head {
  display: flex;
  align-items: center;
  gap: 8rpx;
  margin-bottom: 6rpx;
}
.notice-bullet {
  font-size: 28rpx;
  color: #1a1a1a;
}
.notice-title {
  font-size: 26rpx;
  font-weight: bold;
  color: #1a1a1a;
}
.notice-body {
  font-size: 24rpx;
  color: #666;
  line-height: 1.6;
  padding-left: 20rpx;
  display: block;
}

/* ── 购票 ── */
.ticket-list {
  width: 100%;
  border: 2rpx solid #e8e8e8;
  border-radius: 16rpx;
  overflow: hidden;
}
.ticket-item {
  display: flex;
  align-items: center;
  justify-content: space-between;
  padding: 26rpx 28rpx;
  border-bottom: 2rpx solid #f0f0f0;
}
.ticket-item:last-child {
  border-bottom: none;
}
.ticket-item-hover {
  background: #f7f7f7;
}
.ticket-name {
  font-size: 28rpx;
  color: #1a1a1a;
  font-weight: 500;
}
.ticket-arrow {
  font-size: 32rpx;
  color: #bbb;
}

/* ── 演出阵容 ── */
.artist-scroll {
  width: 100%;
}
.artist-list {
  display: flex;
  gap: 24rpx;
  padding: 4rpx 4rpx 12rpx;
  white-space: nowrap;
}
.artist-card {
  display: inline-flex;
  flex-direction: column;
  align-items: center;
  width: 120rpx;
}
.artist-avatar {
  width: 96rpx;
  height: 96rpx;
  border-radius: 50%;
  background: #f0f0f0;
}
.artist-name {
  font-size: 22rpx;
  color: #1a1a1a;
  margin-top: 10rpx;
  text-align: center;
  max-width: 120rpx;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}
.artist-role {
  font-size: 20rpx;
  color: #e86c8a;
  margin-top: 4rpx;
}

/* ── 骨架屏 ── */
@keyframes sk-shimmer {
  0% {
    background-position: -400rpx 0;
  }
  100% {
    background-position: 400rpx 0;
  }
}
.sk-card {
  margin: 60rpx 24rpx 0;
  background: #fff;
  border-radius: 24rpx;
  padding: 80rpx 28rpx 28rpx;
  position: relative;
}
.sk-section {
  background: #fff;
  margin-top: 20rpx;
  padding: 32rpx 28rpx;
}
.sk-avatar {
  position: absolute;
  top: -48rpx;
  left: 50%;
  transform: translateX(-50%);
  width: 96rpx;
  height: 96rpx;
  border-radius: 50%;
  background: #e8e8e8;
}
.sk-line,
.sk-chip,
.sk-cell,
.sk-artist,
.sk-poster {
  background: linear-gradient(90deg, #f0f0f0 25%, #e0e0e0 50%, #f0f0f0 75%);
  background-size: 400rpx 100%;
  animation: sk-shimmer 1.4s infinite linear;
  border-radius: 8rpx;
}
.sk-title {
  height: 40rpx;
  width: 80%;
  margin-bottom: 24rpx;
}
.sk-short {
  height: 24rpx;
  width: 40%;
  margin: 16rpx 0;
}
.sk-half {
  height: 32rpx;
  width: 50%;
  margin-bottom: 20rpx;
}
.sk-chips {
  display: flex;
  gap: 12rpx;
  margin-bottom: 20rpx;
}
.sk-chip {
  height: 44rpx;
  width: 120rpx;
  border-radius: 32rpx;
}
.sk-chip-sm {
  width: 80rpx;
}
.sk-row {
  display: flex;
  gap: 12rpx;
}
.sk-cell {
  flex: 1;
  height: 60rpx;
  border-radius: 32rpx;
}
.sk-artist-row {
  display: flex;
  gap: 24rpx;
}
.sk-artist {
  width: 96rpx;
  height: 96rpx;
  border-radius: 50%;
  flex-shrink: 0;
}
.sk-poster {
  width: 100%;
  height: 320rpx;
  border-radius: 16rpx;
}
.session-status-label {
  font-size: 26rpx;
  color: #333;
}
.session-status-tag {
  padding: 2rpx 14rpx;
  border-radius: 999rpx;
  flex-shrink: 0;
  align-self: center;
  white-space: nowrap;
}
.session-status-tag-text {
  font-size: 24rpx;
  font-weight: 600;
}
/* 阵容与介绍的变更标记，明细在「最近更新」。 */
.changed-tag {
  margin-left: 12rpx;
  padding: 2rpx 14rpx;
  border-radius: 999rpx;
  background: rgba(255, 149, 0, 0.14);
  flex-shrink: 0;
  align-self: center;
}
.changed-tag-text {
  font-size: 20rpx;
  font-weight: 600;
  color: rgba(230, 126, 0, 1);
  line-height: 1.6;
}

/* ── 最近更新 ─────────────────────────────────────────────────── */
/* 标题行：左边沿用其它 section 的「黄底条 + 标题」，右边放折叠开关。
   整行可点，按下时给一点透明度反馈（与购票行的 hover 一致）。 */
.change-head {
  width: 100%;
  display: flex;
  align-items: center;
  justify-content: space-between;
  margin-bottom: 12rpx;
}
/* 折叠时标题行下面没有内容，别留一段空白 */
.change-head--collapsed {
  margin-bottom: 0;
}
.change-head-hover {
  opacity: 0.6;
}
.change-head .notice-title-wrap {
  margin-bottom: 0;
}
.change-toggle {
  flex-shrink: 0;
  font-size: 24rpx;
  color: #666;
}
/* .section 是 align-items: flex-start 的 flex 列 ⇒ 直接子元素会按内容宽度收缩，
   这里必须显式撑满，否则变更明细的换行会失效。 */
.change-list {
  width: 100%;
}
.change-item {
  display: flex;
  flex-direction: column;
  gap: 6rpx;
  padding: 16rpx 8rpx;
  border-top: 1rpx solid #f2f2f2;
}
.change-item--focused {
  background: #fff7e6;
  border-radius: 12rpx;
}
.change-item-head {
  display: flex;
  align-items: baseline;
  justify-content: space-between;
  gap: 8rpx 16rpx;
  flex-wrap: wrap;
}
.change-title {
  font-size: 26rpx;
  font-weight: 600;
  color: #242424;
  flex: 1;
  min-width: 0;
  overflow-wrap: anywhere;
}
.change-time {
  flex-shrink: 0;
  font-size: 22rpx;
  white-space: nowrap;
  color: #777;
}
.change-text {
  font-size: 24rpx;
  line-height: 1.5;
  color: #555555;
  min-width: 0;
  overflow-wrap: anywhere;
}
</style>
