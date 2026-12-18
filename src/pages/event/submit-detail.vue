<!--
  pages/event/submit-detail  情报管理（结构化情报上报向导）
  ─────────────────────────────────────────────
  页面标题：未选类型时显示「情报管理」（locale: submit.title）；
            选定类型后显示该类型的标题（新建活动 / 新增场次 / 新建偶像 / 新建场馆）。

  入口:
    1. pages/event/submit.vue 顶部的「上传情报」入口卡
    2. pages/event/detail.vue 底部的「补充场次」按钮
       （带 ?type=event_session&eventId=xxx 直达「给已有活动加场次」）

  五种情报类型（target_type）:
    event         新建活动（参演偶像 / 场馆 / 场次）
    event_session 给已有活动新增场次
    artist        新建偶像，填写后直接提交
    venue         新建场馆，填写后直接提交
    correction    信息修正（改一条**已有记录**的字段，见 utils/correctionDraft.ts）

  流程（用户视角的顺序）:
    1. 选类型          简要上报（拍海报）或结构化上报（本页）
    2. 活动基础信息    名称 / 类型 / 主办方 / 参演偶像 / 风格标签
                       （+ 描述 / 官方链接 / 海报）
    3. 演出场次        场次列表：每个场次里选城市、场馆、演出时间
                       （+ 购票入口，活动级）
    4. 预览提交        活动详情页样式预览 → 证据图 + 说明 → 提交

  ⚠️ 2026-12 重构：**与 admin-web 的「新建活动」录入对齐**。
     运营那边是「基础信息（含偶像 / 标签）一张表 → 场次管理」，
     App 端曾经多插了一步「偶像与场馆」，用户要先备实体才能填活动，
     顺序与运营的直觉相反 ⇒ 现在改成上面这两步。

  为什么场馆不再是独立的一步：
    场次要挂场馆，而「本地新建的场馆」在库里还不存在 ——
    先建清单、再让场次引用（venue_index），同一个新场馆被多场引用时只建一次档，
    不会撞 uk_places_name_city。
    ⚠️ 这个「清单」现在**藏在场次里**：每个场次直接点开 EntityPicker 选场馆，
       选中的按 place_id 去重收进同一份清单，场次仍用 venue_index 引用 ——
       载荷契约与服务端完全不变，用户却不用再单独备一遍。

  ─── 三条踩过坑的约定 ─────────────────────────────────────────────

  1. **错误必须就地显示**。
     早期版本只在最后一步渲染 errorMsg，而校验是**每步**都跑的 ⇒
     用户没备场馆就点「下一步」**毫无反应**（错误写进了 errors.venues，
     而那个 key 全仓没有渲染处）。
     现在：每个卡片自带错误位 + 步骤顶部再兜一条横幅，两处都不可能漏。


  2. 活动和场次人工审核，来源可用链接、截图或补充说明。

  3. **城市不手打，国家自动带出**。
     CityPicker 产出的是库内真实写法（英文），手打筛不出活动；
     它同时带出地区代码 ⇒ 场馆 / 场次的 country 不用用户手打两位字母。
-->
<template>
  <PageLayout>
    <!--
      ⚠️ 弹层打开时锁住页面滚动（与首页 / 活动列表页同一口径）：
      键盘弹起时原生 input 的 adjust-position 会**滚动页面**把输入框顶上来，
      而弹层是 position: fixed ⇒ 页面一滚，弹层里的原生 input 被推出可视区
      ⇒ Android 收起键盘 ⇒ 页面滚回 ⇒ 死循环，表现为「点搜索框就闪退」。
      页面不可滚（overflow: hidden）时 adjust-position 无处可滚，输入框不会被动。
    -->
    <page-meta :page-style="cityPickerVisible || pickerVisible ? 'overflow: hidden' : ''" />
    <view class="page">
      <view class="nav" :style="{ paddingTop: statusBarHeight + 'px' }">
        <uni-icons type="left" size="large" color="#333" @click="goBack" />
        <text class="nav-title">{{ navTitle }}</text>
        <text class="nav-link" @tap="goMySubmissions">{{ t('submissions.title') }}</text>
      </view>

      <!-- 类型选择（没带 type 参数时的第一屏） -->
      <scroll-view v-if="!draft.target_type || offerResume" scroll-y class="scroll-body">
        <view class="card quick-entry" @click="goQuickSubmit">
          <view class="card-head">
            <text class="card-title">{{ t('submit.goQuick') }}</text>
            <uni-icons type="right" size="14" color="#8c5c00" />
          </view>
          <text class="card-desc">{{ t('submit.quickHint') }}</text>
        </view>

        <view v-if="offerResume" class="card" @click="resumeDraft">
          <view class="card-head">
            <text class="card-title">{{ t('submit.resumeDetailedDraft') }}</text>
            <uni-icons type="right" size="14" color="#777" />
          </view>
          <text v-if="draft.event.title || draft.target.title" class="card-desc">{{ draft.event.title || draft.target.title }}</text>
        </view>

        <view class="card">
          <view class="card-head">
            <text class="card-title">{{ t('submit.typeTitle') }}</text>
          </view>
          <text class="card-desc">{{ t('submit.typeDesc') }}</text>

          <view class="type-list">
            <view
              v-for="opt in TYPE_OPTIONS"
              :key="opt.value"
              class="type-item"
              @click="chooseType(opt.value)"
            >
              <view class="type-icon" :style="{ background: opt.bg }">
                <uni-icons :type="opt.icon" size="18" color="#fff" />
              </view>
              <view class="type-body">
                <text class="type-name">{{ opt.label }}</text>
                <text class="type-desc">{{ opt.desc }}</text>
              </view>
              <uni-icons type="right" size="12" color="#ccc" />
            </view>
          </view>
        </view>

        <view class="card" @click="goMySubmissions">
          <view class="card-head">
            <text class="card-title">{{ t('submissions.title') }}</text>
            <uni-icons type="right" size="14" color="#777" />
          </view>
          <text class="card-desc">{{ t('submissions.entryHint') }}</text>
        </view>

        <view class="bottom-spacer" />
      </scroll-view>

      <!-- 步骤内容 -->
      <template v-else>
        <SubmitSteps :steps="steps" :current="step" />

        <scroll-view scroll-y class="scroll-body" :scroll-top="scrollTop" :scroll-with-animation="true">
          <!-- 草稿恢复提示 -->
          <view v-if="restored" class="card card--tip">
            <text class="tip-text">{{ t('submit.draftRestored') }}</text>
            <text class="tip-action" @click="discardDraft">{{ t('submit.draftDiscard') }}</text>
          </view>

          <!--
            步骤级错误横幅：兜底。
            ⚠️ 校验是每步都跑的，而错误可能挂在任何一张卡上 ——
            横幅保证「点下一步没反应」这种静默失败**不可能**发生。
          -->
          <view v-if="errors.step" class="card card--error">
            <uni-icons type="info" size="15" color="#f36c6c" />
            <text class="banner-text">{{ errors.step }}</text>
          </view>

          <!-- ── 活动信息（活动基础信息） ── -->
          <template v-if="stepKey === 'event'">
            <view class="card">
              <view class="card-head">
                <text class="card-title">{{ t('submit.stepEvent') }}</text>
                <text class="card-tip">{{ t('submit.requiredTag') }}</text>
              </view>
              <view class="field">
                <text class="field-label">{{ t('submit.fieldTitle') }}</text>
                <FieldEditor
                  kind="text"
                  :value="draft.event.title"
                  :placeholder="t('submit.phEventTitle')"
                  :maxlength="60"
                  :error="errors.title"
                  @update:value="draft.event.title = $event"
                />
              </view>

              <!--
                相似活动提示：**新建活动前先查重**。
                ⚠️ 为什么必须有：服务端 apply 建活动时**完全不查重** ⇒
                  用户报一个库里已有的演出，就会多出一条重复活动（运营也很难发现）。
                  提示 + 一键转「加场次」= 少填一半 + 不会重复。
              -->
              <view v-if="similarEvents.length" class="similar-card">
                <text class="similar-title">{{ t('submit.similarTitle') }}</text>
                <view v-for="ev in similarEvents" :key="ev.id" class="similar-row">
                  <view class="similar-info">
                    <text class="similar-name">{{ ev.title }}</text>
                    <text v-if="ev.sub" class="similar-sub">{{ ev.sub }}</text>
                  </view>
                  <view class="similar-btn" @click="switchToAddSession(ev)">
                    <text class="similar-btn-text">{{ t('submit.similarAddSession') }}</text>
                  </view>
                </view>
              </view>

              <view class="field">
                <text class="field-label">{{ t('submit.fieldEventType') }}</text>
                <FieldEditor
                  kind="enum"
                  :value="draft.event.type"
                  :options="eventTypeOptions"
                  :placeholder="t('submit.pickType')"
                  :error="errors.eventType"
                  @update:value="draft.event.type = $event"
                />
              </view>

              <view class="field">
                <text class="field-label">{{ t('submit.fieldOrganizer') }}</text>
                <FieldEditor
                  kind="text"
                  :value="draft.event.organizer"
                  :placeholder="t('submit.phOptional')"
                  :maxlength="60"
                  @update:value="draft.event.organizer = $event"
                />
              </view>

              <!--
                参演偶像：**从活动基础信息这一步就选**，不再单独开一步。
                ⚠️ 与 admin-web 的「新建活动」表单对齐（偶像与基础信息同屏提交）。
              -->
              <view class="field">
                <text class="field-label">{{ t('submit.stepArtists') }}</text>
                <text class="field-desc">{{ t('submit.artistsDesc') }}</text>

                <view v-if="draft.event.artists.length" class="chip-list">
                  <view v-for="(a, i) in draft.event.artists" :key="i" class="chip">
                    <text class="chip-text">{{ a.artist_name }}</text>
                    <picker mode="selector" :range="roleLabels" :value="Math.max(0, roleCodes.indexOf(a.role_type))"
                      @change="a.role_type = roleCodes[Number($event.detail.value)]">
                      <text class="chip-tag">{{ roleLabels[Math.max(0, roleCodes.indexOf(a.role_type))] }} ▾</text>
                    </picker>
                    <!--
                      「重新选择」只在**老草稿**里出现（老版本允许在向导里
                      本地新建偶像，库里没有对应记录 ⇒ artist_id 为空）。
                      新流程里偶像只能从库里选（搜不到就去个人中心新建），
                      所以这条分支平时不会命中 —— 留着是为了让老草稿能救回来。
                    -->
                    <text v-if="!a.artist_id" class="chip-tag" @tap="openArtistPicker(i)">{{ t('submit.chooseAgain') }}</text>
                    <text class="chip-del" @click="removeArtist(i)">✕</text>
                  </view>
                </view>

                <view class="btn-row">
                  <view class="btn btn--ghost" @click="openArtistPicker()">
                    <text class="btn-text">{{ t('submit.artistsAdd') }}</text>
                  </view>
                </view>
                <text v-if="errors.artists" class="field-error field-error--block">{{ errors.artists }}</text>
              </view>

              <!--
                风格标签（event_genres）。
                ⚠️ 与 admin-web 的「流派标签」是同一套 code（constants/genres.ts 的 GENRES），
                  创建时自动合并所有参演偶像的风格。
              -->
              <view class="field">
                <text class="field-label">{{ t('submit.fieldGenres') }}</text>
                <text class="field-desc">{{ t('submit.eventGenresHint') }}</text>
                <view class="chip-list">
                  <view
                    v-for="g in genreOptions"
                    :key="g.code"
                    class="chip"
                    :class="{ 'chip--on': draft.event.genres.includes(g.code) }"
                    @tap="toggleGenre(g.code)"
                  >
                    <text class="chip-text">{{ g.label }}</text>
                  </view>
                </view>
              </view>

              <view class="field">
                <text class="field-label">{{ t('submit.fieldDesc') }}</text>
                <FieldEditor
                  kind="textarea"
                  :value="draft.event.description"
                  :placeholder="t('submit.phEventDesc')"
                  :maxlength="300"
                  @update:value="draft.event.description = $event"
                />
              </view>

              <view class="field">
                <text class="field-label">{{ t('submit.fieldUrl') }}</text>
                <FieldEditor
                  kind="text"
                  :value="draft.event.official_url"
                  :placeholder="t('submit.phUrl')"
                  :maxlength="200"
                  @update:value="draft.event.official_url = $event"
                />
              </view>
            </view>

            <view class="card">
              <view class="card-head">
                <text class="card-title">{{ t('submit.fieldPoster') }}</text>
                <text class="card-tip">{{ draft.event.poster_url ? '1/1' : '0/1' }}</text>
              </view>
              <view class="img-grid">
                <view v-if="draft.event.poster_url" class="img-item">
                  <image class="img-preview" :src="draft.event.poster_url" mode="aspectFill" />
                  <view class="img-del" @click="draft.event.poster_url = ''">
                    <text class="img-del__x">✕</text>
                  </view>
                </view>
                <view v-else class="img-item img-add" @click="pickPoster">
                  <uni-icons type="plusempty" size="20" color="#bbb" />
                  <text class="img-add__text">{{ uploading ? t('submit.uploading') : t('submit.uploadPoster') }}</text>
                </view>
              </view>
              <text v-if="errors.poster" class="field-error field-error--block">{{ errors.poster }}</text>
            </view>
          </template>

          <!-- ── 选择已有活动（加场次） ── -->
          <template v-else-if="stepKey === 'target'">
            <view class="card">
              <view class="card-head">
                <text class="card-title">{{ t('submit.targetTitle') }}</text>
              </view>

              <view v-if="draft.target.id" class="target-card">
                <view class="target-info">
                  <text class="target-title">{{ draft.target.title || t('submit.unnamedActivity') }}</text>
                  <text class="target-sub">{{ t('submit.targetDates') }}{{ targetLoading ? t('submit.loadingTarget') : existingDates.length ? existingDates.join('、') : '-' }}</text>
                </view>
                <view v-if="!entryEventId" class="target-change" @click="openEventPicker">
                  <text class="target-change-text">{{ t('submit.targetChange') }}</text>
                </view>
              </view>

              <view v-else-if="!entryEventId" class="btn btn--ghost btn--block" @click="openEventPicker">
                <text class="btn-text">{{ t('submit.targetSearch') }}</text>
              </view>

              <view v-if="!targetLoading && !targetReady && (entryEventId || draft.target.id)" class="btn btn--ghost btn--block" @click="loadTargetEvent(entryEventId || draft.target.id)">
                <text class="btn-text">{{ t('submit.targetRetry') }}</text>
              </view>
              <text class="card-desc">{{ t('submit.targetDesc') }}</text>
              <text v-if="errors.target" class="field-error field-error--block">{{ errors.target }}</text>
            </view>
          </template>

          <!-- ── 场次 ── -->
          <template v-else-if="stepKey === 'sessions'">
            <view class="card">
              <view class="card-head">
                <text class="card-title">{{ t('submit.stepSessions') }}</text>
                <text class="card-tip">{{ t('submit.atLeastOne') }}</text>
              </view>
              <text class="card-desc">{{ t('submit.sessionsDesc') }}</text>
              <view class="card-tip" @click="sharePartial">{{ t('submit.switchQuick') }} ›</view>
            </view>

            <view v-if="draft.sessions.length === 0" class="card card--empty">
              <text class="card-desc">{{ t('submit.sessionsEmpty') }}</text>
            </view>

            <SessionFieldCard
              v-for="(s, i) in draft.sessions"
              :key="i"
              :model-value="s"
              :index="i"
              :error="errors.sessionIndex === String(i) ? errors.sessions : ''"
              :duplicate-dates="existingDates"
              :venues="draft.venues"
              @update:model-value="updateSession(i, $event)"
              @remove="removeSession(i)"
              @pick-city="openSessionCityPicker(i)"
              @pick-venue="openSessionVenuePicker(i)"
            />

            <view class="btn btn--ghost btn--block" @click="addSession">
              <text class="btn-text">{{ t('submit.sessionsAdd') }}</text>
            </view>
            <text v-if="draft.sessions.length >= MAX_SESSIONS" class="field-hint">
              {{ t('submit.sessionsMax', { n: MAX_SESSIONS }) }}
            </text>
            <text v-if="errors.sessions" class="field-error field-error--block">{{ errors.sessions }}</text>

            <!--
              购票入口（**活动级**）。

              ⚠️ 为什么放在「场次」这一步、却是活动级的：
                服务端 `event_tickets` 挂在活动上（一活动多行：大麦 / 猫眼 / 主办方
                小程序同时开票），App 详情页也是一张平铺的列表。
                放在这一步，是因为它跟「这场演出在哪、什么时候」是同一批信息 ——
                巡演多城各用各的链接时，名称写成「北京站 · 大麦」即可。
              -->
            <view v-if="draft.target_type === 'event'" class="card">
              <view class="card-head">
                <text class="card-title">{{ t('submit.ticketsTitle') }}</text>
                <text class="card-tip">{{ t('submit.ticketsOptional') }}</text>
              </view>
              <text class="card-desc">{{ t('submit.ticketsDesc') }}</text>

              <view v-for="(tk, i) in draft.tickets" :key="i" class="ticket-row">
                <view class="ticket-row__main">
                  <FieldEditor
                    kind="text"
                    :value="tk.name"
                    :placeholder="t('submit.phTicketName')"
                    :maxlength="64"
                    :error="errors.ticketIndex === String(i) ? errors.tickets : ''"
                    @update:value="setTicket(i, 'name', $event)"
                  />
                  <FieldEditor
                    kind="text"
                    :value="tk.url"
                    :placeholder="t('submit.phTicketUrl')"
                    :maxlength="500"
                    @update:value="setTicket(i, 'url', $event)"
                  />
                </view>
                <text class="ticket-del" @click="removeTicket(i)">✕</text>
              </view>

              <view class="btn btn--ghost btn--block" @click="addTicket">
                <text class="btn-text">{{ t('submit.ticketsAdd') }}</text>
              </view>
              <text v-if="errors.tickets" class="field-error field-error--block">{{ errors.tickets }}</text>
            </view>
          </template>

          <!-- ── 偶像信息 ── -->
          <template v-else-if="stepKey === 'artist'">
            <view class="card">
              <view class="card-head">
                <text class="card-title">{{ t('submit.stepArtist') }}</text>
                <text class="card-tip">{{ t('submit.requiredTag') }}</text>
              </view>
              <ArtistFieldCard
                :model-value="draft.artist"
                :name-error="errors.artistName"
                :avatar-error="errors.avatar"
                :avatar-uploading="avatarUploading"
                :country-error="errors.artistCountry"
                :type-error="errors.artistType"
                :gender-error="errors.artistGender"
                @update:model-value="Object.assign(draft.artist, $event)"
                @pick-avatar="pickAvatar()"
                @pick-member="openGroupMemberPicker"
              />
            </view>
          </template>

          <!-- ── 场馆信息（整个情报就是「新建场馆」） ── -->
          <template v-else-if="stepKey === 'venue'">
            <VenueFieldCard
              v-model="draft.venue"
              :title="t('submit.stepVenue')"
              :field-errors="{
                city: errors.venueCity,
                name: errors.venueName,
                address: errors.venueAddress,
              }"
              @pick-city="openVenueCityPicker"
            />
          </template>

          <!-- ── 预览并提交 ── -->
          <template v-else-if="stepKey === 'preview'">
            <view class="card">
              <view class="card-head">
                <text class="card-title">{{ t('submit.previewTitle') }}</text>
              </view>
              <text class="card-desc">{{ t('submit.previewDesc') }}</text>
              <!--
                预览用**活动详情页本体**渲染（所见即所得），
                不另写一个长得像的卡片 —— 详见 utils/submissionPreview.ts。
              -->
              <view class="btn btn--primary btn--block" @click="openPreview">
                <text class="btn-text btn-text--light">{{ t('submit.previewOpen') }}</text>
              </view>
            </view>

            <!-- 上报类型 / 目标活动（不在活动详情卡片里的信息） -->
            <view class="card">
              <view class="review-block">
                <text class="review-label">{{ t('submit.reviewType') }}</text>
                <text class="review-value">{{ typeLabel }}</text>
              </view>
              <view v-if="draft.target_type === 'event_session'" class="review-block">
                <text class="review-label">{{ t('submit.reviewTarget') }}</text>
                <text class="review-value">{{ draft.target.title || t('submit.reviewNonePick') }}</text>
              </view>
            </view>

            <view v-if="draft.target_type === 'event' && !draft.event.artists.length" class="card">
              <text class="card-desc">{{ t('submit.noArtistHint') }}</text>
            </view>
            <view class="card">
              <text class="card-title">{{ t('submit.noteTitle') }}</text>
              <FieldEditor kind="textarea" :value="draft.note" :placeholder="t('submit.notePlaceholder')"
                :maxlength="500" @update:value="draft.note = $event" />
            </view>
            <view class="card">
              <EvidenceUploader
                v-model="draft.images"
                :max="MAX_IMAGES"
                immediate
                :title="t('submit.evidenceTitle')"
                :hint="t('submit.evidenceHint')"
                @error="onEvidenceError"
                @uploading="evidenceUploading = $event"
              />
              <text v-if="errors.images" class="field-error field-error--block">{{ errors.images }}</text>
            </view>

            <view class="card">
              <view class="card-head">
                <text class="card-title">{{ t('submit.sourceUrlLabel') }}</text>
                <text class="card-tip">{{ t('submit.phOptional') }}</text>
              </view>
              <FieldEditor
                kind="text"
                :value="draft.source_url"
                :placeholder="t('submit.phSourceUrl')"
                :maxlength="500"
                @update:value="draft.source_url = $event"
              />
            </view>

            <view class="card">
              <text class="card-desc">{{ t('submit.contributorNotice') }}</text>
            </view>

            <view class="bottom-spacer" />
          </template>
          <view v-if="isDirectEntity && similarEntries.length" class="card">
            <text class="similar-title">{{ t('submit.existingHint') }}</text>
            <view v-for="item in similarEntries" :key="item.url" class="similar-row" @click="openSimilar(item.url)">
              <text class="similar-name">{{ item.label }}</text>
              <uni-icons type="right" size="14" color="#777" />
            </view>
          </view>
        </scroll-view>

        <!-- 底部操作条 -->
        <view class="submit-bar">
          <view v-if="isDirectEntity && !submitted" class="direct-submit-note">{{ t('submit.directHint') }}</view>
          <view class="submit-row">
            <template v-if="submitted">
              <view class="btn btn--ghost btn--block">
                <text class="btn-text">{{ submissionSuccess }}</text>
              </view>
            </template>
            <template v-else>
              <view v-if="step > 0" class="btn btn--ghost btn--half" @click="prevStep">
                <text class="btn-text">{{ t('submit.prev') }}</text>
              </view>
              <view class="btn btn--primary" :class="isDirectEntity ? 'btn--block' : 'btn--half'" @click="nextStep">
                <text class="btn-text btn-text--light">
                  {{ isLastStep ? (submitting ? t('submit.submitting') : t('submit.submit')) : t('submit.next') }}
                </text>
              </view>
            </template>
          </view>
        </view>

        <!-- 城市选择器（场次 / 场馆 / 新建场馆 共用一个实例） -->
        <CityPicker
          :visible="cityPickerVisible"
          :selected-city="cityPickerSelected"
          @update:visible="cityPickerVisible = $event"
          @select="onCitySelect"
        />

        <!-- 已有偶像 / 场馆 / 活动 选择器 -->
        <EntityPicker
          :visible="pickerVisible"
          :kind="pickerKind"
          :exclude-ids="pickerExcludeIds"
          @update:visible="pickerVisible = $event"
          @pick="onEntityPick"
        />
      </template>
    </view>
  </PageLayout>
</template>

<script setup lang="ts">
import { computed, reactive, ref, watch, nextTick } from 'vue'
import { useI18n } from 'vue-i18n'
import { onBackPress, onLoad, onHide } from '@dcloudio/uni-app'
import PageLayout from '@/components/PageLayout/index.vue'
import SubmitSteps from '@/components/SubmitSteps/index.vue'
import { saleIssue, saleMinutes, toPayloadSession } from '@/utils/submissionSession'
import SessionFieldCard from '@/components/SessionFieldCard/index.vue'
import VenueFieldCard from '@/components/VenueFieldCard/index.vue'
import ArtistFieldCard from '@/components/ArtistFieldCard/index.vue'
import FieldEditor from '@/components/FieldEditor/index.vue'
import EntityPicker from '@/components/EntityPicker/index.vue'
import CityPicker from '@/components/CityPicker/index.vue'
import EvidenceUploader from '@/components/EvidenceUploader/index.vue'
import { submissionApi } from '@/api/submission'
import { eventApi } from '@/api/event'
import { searchApi } from '@/api/search'
import { useUserStore } from '@/stores/user'
import { getNavBarMetrics } from '@/utils/system'
import { goBackOrTab } from '@/utils/pages'
import { getKv, setKv, removeKv } from '@/utils/kv'
import { savePreviewSnapshot } from '@/utils/submissionPreview'
import {
  DEFAULT_SESSION_DURATION,
  durationFromTimes,
} from '@/utils/sessionTime'
import { EVENT_TYPE_OPTIONS } from '@/constants/eventMeta'
import { GENRES } from '@/constants/genres'
import { formatCity } from '@/constants/cities'
import {
  SUBMISSION_TARGET_LABEL,
} from '@/constants/submissionMeta'
import type {
  DraftArtist,
  DraftArtistRef,
  DraftSession,
  DraftSubmission,
  DraftVenue,
  DraftVenueRef,
  SubmissionPayload,
  SubmissionTargetType,
} from '@/types/submission'

const { statusBarHeight } = getNavBarMetrics()
const { t } = useI18n()
const userStore = useUserStore()
const roleCodes = ['PERFORMER', 'SPECIAL_GUEST', 'HOST']
const roleLabels = computed(() => [t('submit.performer'), t('submit.specialGuest'), t('submit.hostRole')])

const DRAFT_KEY_PREFIX = 'submission:draft:v2'
/** 分区改造之前的老 key（只用于一次性搬迁） */
const LEGACY_DRAFT_KEY = 'submission:draft:v2'
/**
 * 草稿 key **按用户分区**。
 *
 * ⚠️ 为什么：草稿里存着用户填的偶像/场馆/场次与**已上传的证据图**。
 *    不分区的话，同一台设备换了账号就能看到上一个人的情报内容。
 *    （快速上报那边一直按 userId 分区，这里之前漏了。）
 */
const entryEventId = ref('')
const targetReady = ref(false)
const targetLoading = ref(false)
const draftReady = ref(false)
const generalDraftKey = computed(() => `${DRAFT_KEY_PREFIX}:${userStore.user?.id || 0}`)
const DRAFT_KEY = computed(() => entryEventId.value
  ? `${generalDraftKey.value}:event_session:${entryEventId.value}`
  : generalDraftKey.value)
/** 结构化情报最多 9 张证据图（与服务端 model.SubmissionMaxStructuredImages 对齐） */
const MAX_IMAGES = 9
/** 单条情报最多 10 个场次（与服务端 model.SubmissionMaxStructuredSessions 对齐） */
const MAX_SESSIONS = 10

/* ── 常量 ──────────────────────────────────────────────────────────── */

const TYPE_OPTIONS: { value: SubmissionTargetType; label: string; desc: string; icon: string; bg: string }[] = [
  {
    value: 'event',
    label: t('submit.typeEvent'),
    desc: t('submit.typeEventDesc'),
    icon: 'calendar',
    bg: 'linear-gradient(135deg, #fea500 0%, #ffd200 100%)',
  },
  {
    value: 'event_session',
    label: t('submit.typeEventSession'),
    desc: t('submit.typeEventSessionDesc'),
    icon: 'paperplane',
    bg: 'linear-gradient(135deg, #4facfe 0%, #00f2fe 100%)',
  },
  {
    value: 'artist',
    label: t('submit.typeArtist'),
    desc: t('submit.typeArtistDesc'),
    icon: 'person',
    bg: 'linear-gradient(135deg, #a18cd1 0%, #fbc2eb 100%)',
  },
  {
    value: 'venue',
    label: t('submit.typeVenue'),
    desc: t('submit.typeVenueDesc'),
    icon: 'location',
    bg: 'linear-gradient(135deg, #43e97b 0%, #38f9d7 100%)',
  },
]

/**
 * 步骤编排。
 *
 * `event`：活动基础信息（含参演偶像 / 风格标签）→ 演出场次 → 预览提交
 * `event_session`：选择活动 → 演出场次 → 预览提交
 * `artist` / `venue`：填写资料后直接提交
 *
 * ⚠️ 2026-12 重构：与 admin-web 的「新建活动」录入**对齐** ——
 *    运营那边是「基础信息（含偶像 / 标签）一张表 → 场次管理」，
 *    App 端曾经多插了一步「偶像与场馆」，用户要先备实体才能填活动，
 *    顺序与运营的直觉相反。
 *    现在场馆改为**在场次里直接选**（与 admin-web 的场次弹窗一致），
 *    偶像与标签并入活动基础信息。
 */
const STEPS: Record<SubmissionTargetType, { key: string; label: string }[]> = {
  '': [],
  // 信息修正有独立的修正页（pages/profile/correction），不走这个向导。
  correction: [],
  event: [
    { key: 'event', label: t('submit.stepEvent') },
    { key: 'sessions', label: t('submit.stepSessions') },
    { key: 'preview', label: t('submit.stepPreview') },
  ],
  event_session: [
    { key: 'target', label: t('submit.stepTarget') },
    { key: 'sessions', label: t('submit.stepSessions') },
    { key: 'preview', label: t('submit.stepPreview') },
  ],
  artist: [{ key: 'artist', label: t('submit.stepArtist') }],
  venue: [{ key: 'venue', label: t('submit.stepVenue') }],
}

/* ── 状态 ──────────────────────────────────────────────────────────── */

function emptyArtist(): DraftArtist {
  // 名称之外的选项都预填默认值，用户只改要改的那几项即可。
  // ⚠️ 国籍=中国 / 类型=个人 / 性别=女 是产品口径的默认值（运营多数填这几项），
  //    提交前仍会在 validateStep 里做必填校验。
  return {
    name: '',
    sort_name: '',
    type: 'Person',
    gender: 'Female',
    country: 'CN',
    description: '',
    avatar_url: '',
    aliases: [],
    member_ids: [],
    member_names: [],
    // 主题色：空串 = 不指定，App 端按 artist_id 哈希自动分配浅色板
    theme_color: '',
    // 风格（tag）：与活动的风格同一套 code
    genres: [],
  }
}

function emptyVenue(): DraftVenue {
  return {
    name: '',
    city_id: '',
    city: '',
    city_label: '',
    country: '',
    type: '',
    address: '',
    official_url: '',
    latitude: 0,
    longitude: 0,
    aliases: [],
  }
}

function emptySession(): DraftSession {
  return {
    city: '',
    city_id: '',
    city_label: '',
    country: '',
    venue_index: -1,
    session_name: '',
    sale_slots: [],
    address: '',
    // ⚠️ 默认「待定」而不是「售票中」：
    //   用户报的是一场还没开卖的演出，默认售票中会让活动的聚合有效态直接
    //   变成「售票中」，C 端角标是错的（场次过期判定按状态走）。
    //   「待定」最保守，运营按实际改。
    status: 'TBD',
    // 一个场次默认带一个空时间点（用户填日期即可）
    // ⚠️ 时长默认 120 分钟（绝大多数演出就是两小时左右）。
    times: [{ date: '', start_time: '', duration: DEFAULT_SESSION_DURATION }],
  }
}

const draft = reactive<DraftSubmission>({
  target_type: '',
  step: 0,
  event: {
    title: '',
    type: '',
    description: '',
    organizer: '',
    official_url: '',
    poster_url: '',
    artists: [],
    genres: [],
  },
  target: { id: '', title: '' },
  venues: [],
  sessions: [],
  artist: emptyArtist(),
  venue: emptyVenue(),
  note: '',
  source_url: '',
  images: [],
  tickets: [],
})

const step = ref(0)
const submitting = ref(false)
/** 提交成功后锁住按钮：防止用户连点重复提交（服务端也会拒，但体验差） */
const isDirectEntity = computed(() => draft.target_type === 'artist' || draft.target_type === 'venue')
const submitted = ref(false)
const publishedOnSubmit = ref(false)
const submissionSuccess = computed(() => t(publishedOnSubmit.value ? 'submit.directSuccess' : 'submit.submitSuccess'))
/** 滚动区位置：出错时拉回顶部（否则错误横幅在屏幕外） */
const scrollTop = ref(0)
const uploading = ref(false)
const evidenceUploading = ref(false)
/** 正在跳预览（防止连点） */
const previewOpening = ref(false)
/** 偶像头像的上传中状态（与海报分开，避免两个按钮互相锁） */
const avatarUploading = ref(false)
const restored = ref(false)
const offerResume = ref(false)
const canChooseType = ref(false)
/**
 * 错误集合。
 *
 * ⚠️ `errors.step` 是**步骤级横幅**，任何一步校验不过都会写它 ——
 *    这样「点下一步没反应」的静默失败在结构上就不可能发生。
 *    其余 key 是字段级的，就地显示在对应卡片上。
 */
const errors = reactive<Record<string, string>>({})
const cityPickerVisible = ref(false)
const cityPickerSelected = ref('')
/** 正在选城市的对象 */
const cityTarget = ref<{ kind: 'session'; index: number } | { kind: 'venue' }>(
  { kind: 'venue' },
)

const pickerVisible = ref(false)
const pickerKind = ref<'artist' | 'venue' | 'event'>('artist')
const pickerExcludeIds = ref<string[]>([])
/** EntityPicker 选中的对象要放到哪里 */
const pickerTarget = ref<'artist' | 'artist-members' | 'session-venue' | 'event'>('artist')

/** 目标活动已有的演出日期（查重用） */
const existingDates = ref<string[]>([])

/**
 * 相似活动（新建活动时按标题搜出来的库里已有活动）。
 *
 * ⚠️ 目的是**防重复建活动**：服务端 apply 建活动不查重，
 *    用户报一个已有的演出就会多一条重复活动。
 */
const similarEntries = ref<{ label: string; url: string }[]>([])
function openSimilar(url: string) {
  void saveDraft()
  uni.navigateTo({ url })
}
watch(() => [draft.target_type, draft.artist.name.trim(), draft.venue.name.trim()], ([kind, artist, venue], _, cleanup) => {
  similarEntries.value = []
  const q = kind === 'artist' ? artist : kind === 'venue' ? venue : ''
  if (!q) return
  let active = true
  const timer = setTimeout(async () => {
    try {
      const result = kind === 'artist' ? await searchApi.artists({ q }) : await searchApi.places({ q })
      if (!active) return
      const hits = Array.isArray(result) ? result : result.hits || []
      similarEntries.value = hits.slice(0, 3).map(hit => ({
        label: [hit.name || ('artist_name' in hit ? hit.artist_name : ''), 'city' in hit ? hit.city : '', hit.country].filter(Boolean).join(' · '),
        url: '/pages/' + (kind === 'artist' ? 'artist' : 'place') + '/detail?id=' + encodeURIComponent(hit.id),
      }))
    } catch { /* Suggestions are optional when search is offline. */ }
  }, 400)
  cleanup(() => { active = false; clearTimeout(timer) })
})

const similarEvents = ref<{ id: number; title: string; sub: string }[]>([])
let similarTimer: ReturnType<typeof setTimeout> | null = null

// 标题一变就搜一次（防抖 500ms）
watch(
  () => draft.event.title,
  (title) => {
    if (draft.target_type !== 'event') return
    if (similarTimer) clearTimeout(similarTimer)
    similarTimer = setTimeout(() => {
      void searchSimilarEvents(title)
    }, 500)
  },
)

async function searchSimilarEvents(title: string) {
  const q = title.trim()
  // 太短的标题搜出来全是噪音（Meili 是模糊匹配）
  if (q.length < 4) {
    similarEvents.value = []
    return
  }
  try {
    const res = await searchApi.events({ q })
    const hits = (Array.isArray(res) ? res : res?.hits || []) as any[]
    similarEvents.value = hits
      .filter((h) => h?.title)
      .slice(0, 3)
      .map((h) => ({ id: Number(h.id), title: h.title, sub: eventDatesLabel(h) }))
  } catch (e) {
    // 查重失败不该打断填表
    similarEvents.value = []
  }
}

/** 已有场次的日期范围（副标题） */
function eventDatesLabel(h: any): string {
  const dates: string[] = []
  for (const s of h.sessions || []) {
    for (const tm of s.times || []) {
      if (tm.event_date && !dates.includes(tm.event_date)) dates.push(tm.event_date)
    }
  }
  dates.sort()
  if (!dates.length) return ''
  return dates.length === 1 ? dates[0] : `${dates[0]} ~ ${dates[dates.length - 1]}`
}

/**
 * 一键切换成「给已有活动加场次」。
 *
 * ⚠️ 切换后保留已备好的场馆与场次（用户已经填了，不该丢），
 *    只把「目标活动」定下来 ⇒ 用户少填一半，运营也不会拿到重复活动。
 */
async function switchToAddSession(ev: { id: number; title: string }) {
  draft.target_type = 'event_session'
  step.value = 0
  clearErrors()
  await loadTargetEvent(String(ev.id))
  similarEvents.value = []
  void saveDraft()
}

/* ── 计算属性 ──────────────────────────────────────────────────────── */

const steps = computed(() => STEPS[draft.target_type] || [])
const stepKey = computed(() => steps.value[step.value]?.key || '')
const isLastStep = computed(() => step.value >= steps.value.length - 1)

const navTitle = computed(() => {
  if (!draft.target_type) return t('submit.title')
  // ⚠️ 与首屏入口卡的标题**用同一套文案**（type*）：
  //    点「新建活动」进去，标题就该是「新建活动」，不能再是「上报新活动」。
  switch (draft.target_type) {
    case 'event': return t('submit.typeEvent')
    case 'event_session': return t('submit.typeEventSession')
    case 'artist': return t('submit.typeArtist')
    case 'venue': return t('submit.typeVenue')
    default: return t('submit.title')
  }
})

const typeLabel = computed(() => {
  const hit = TYPE_OPTIONS.find((o) => o.value === draft.target_type)
  return hit ? hit.label : SUBMISSION_TARGET_LABEL['']
})

const eventTypeOptions = computed(() =>
  EVENT_TYPE_OPTIONS.map((o) => ({ label: o.label, value: o.code })),
)

/**
 * 风格标签的可选项。
 *
 * ⚠️ 与 admin-web 的「流派标签」是**同一套 code**（GENRES），
 *   服务端按 `event_genre_ref` 白名单过滤，填了不认的 code 会被丢掉。
 */
const genreOptions = computed(() =>
  GENRES.map((g) => ({ code: g.code, label: g.label })),
)

/** 勾选 / 取消一个风格标签 */
function toggleGenre(code: string) {
  const list = draft.event.genres
  const idx = list.indexOf(code)
  if (idx >= 0) list.splice(idx, 1)
  else list.push(code)
  void saveDraft()
}
/* ── 生命周期 ──────────────────────────────────────────────────────── */

onLoad(async (query) => {
  // ⚠️ 登录门槛（2026-12 补）：结构化情报必须挂到具体用户身上
  //    （要能追溯、要能发星币、要能在「我的情报」里找到）。
  //    此前只在各入口用 requireLogin 拦 ⇒ 直接打开这条路由会一路填到提交才 401，
  //    表现是「填了半天点提交被踢去登录」。
  if (!userStore.isLoggedIn) {
    userStore.requireLogin({
      dismissible: true,
      reason: 'submit_detail',
      onSuccess: () => {
        void initPage(query)
      },
    })
    return
  }
  await initPage(query)
})

/** 恢复草稿 + 处理入口参数（登录通过后也会走这里） */
async function initPage(query?: Record<string, string | undefined>) {
  const type = String(query?.type || '') as SubmissionTargetType
  canChooseType.value = !type
  const requestedId = String(query?.eventId || '')
  entryEventId.value = type === 'event_session' && /^[1-9]\d*$/.test(requestedId) ? requestedId : ''

  let saved = await getKv<DraftSubmission>(DRAFT_KEY.value)
  if (entryEventId.value) {
    const matchesEntry = (item?: DraftSubmission | null) =>
      item?.target_type === 'event_session' && String(item.target?.id) === entryEventId.value
    if (!matchesEntry(saved)) {
      saved = null
      const general = await getKv<DraftSubmission>(generalDraftKey.value)
      if (general && matchesEntry(general)) {
        // Migrate only a draft for this same activity. Other drafts stay at their existing key.
        await setKv(DRAFT_KEY.value, general)
        await removeKv(generalDraftKey.value)
        saved = general
      }
    }
  } else if (!saved) {
    const legacy = await getKv<DraftSubmission>(LEGACY_DRAFT_KEY)
    if (legacy?.target_type) {
      saved = legacy
      await setKv(DRAFT_KEY.value, legacy)
      await removeKv(LEGACY_DRAFT_KEY)
    }
  }
  if (saved && saved.target_type) {
    Object.assign(draft, saved)
    // 旧草稿没有 venues 字段 ⇒ 补一个空数组，避免后续 .push 报错
    if (!Array.isArray(draft.venues)) draft.venues = []
    if (!Array.isArray(draft.images)) draft.images = []
    if (!Array.isArray(draft.artist.aliases)) draft.artist.aliases = []
    if (!Array.isArray(draft.artist.member_ids)) draft.artist.member_ids = []
    if (!Array.isArray(draft.artist.member_names)) draft.artist.member_names = []
    // 旧草稿没有主题色 / 风格字段 ⇒ 补默认
    if (typeof draft.artist.theme_color !== 'string') draft.artist.theme_color = ''
    if (!Array.isArray(draft.artist.genres)) draft.artist.genres = []
    // 旧草稿没有活动的风格标签 / 购票入口 ⇒ 补默认
    if (!Array.isArray(draft.event.genres)) draft.event.genres = []
    if (!Array.isArray(draft.tickets)) draft.tickets = []
    if (!Array.isArray(draft.venue.aliases)) draft.venue.aliases = []
    if (typeof draft.venue.official_url !== 'string') draft.venue.official_url = ''
    if (typeof draft.source_url !== 'string') draft.source_url = ''
    // 旧草稿的场馆/场次没有 city_label ⇒ 补上（否则显示会空）
    for (const v of draft.venues) {
      if (typeof v.city_label !== 'string') v.city_label = ''
    }
    for (const s of draft.sessions) {
      if (typeof s.city_label !== 'string') s.city_label = ''
      // ⚠️ 老草稿存的是 start_time + end_time，新版本存 duration。
      //    用两者差值换算时长，换算不出来（只填了开始时间）就用默认值。
      for (const tm of s.times || []) {
        const legacyEnd = tm.end_time
        if (typeof tm.duration !== 'number' || !Number.isFinite(tm.duration)) {
          tm.duration =
            durationFromTimes(tm.start_time, legacyEnd) ?? DEFAULT_SESSION_DURATION
        }
        delete tm.end_time
      }
    }
    step.value = Math.min(saved.step || 0, Math.max(0, (STEPS[saved.target_type] || []).length - 1))
    restored.value = true
  }
  offerResume.value = !!saved && !type && !entryEventId.value
  if (entryEventId.value) {
    draft.target_type = 'event_session'
    if (!saved) step.value = 0
    await loadTargetEvent(entryEventId.value)
  } else {
    if (type && type !== draft.target_type) {
      resetDraft()
      draft.target_type = type
    }
    if (!offerResume.value && draft.target_type === 'event_session' && draft.target.id) {
      await loadTargetEvent(draft.target.id)
    }
  }
  draftReady.value = true
}

onHide(() => {
  void saveDraft()
})

/* ── 草稿 ──────────────────────────────────────────────────────────── */

function hasDraftContent() {
  return Boolean(
    draft.event.title ||
    draft.event.artists.length ||
    draft.event.genres.length ||
    draft.venues.length ||
    draft.sessions.length ||
    draft.tickets.length ||
    draft.artist.name ||
    draft.venue.name ||
    draft.venue.city ||
    draft.venue.type ||
    draft.venue.address ||
    draft.note ||
    draft.source_url ||
    draft.images.length,
  )
}

async function saveDraft() {
  if (!draftReady.value || !draft.target_type || submitted.value || submitting.value || !hasDraftContent()) return
  draft.step = step.value
  await setKv(DRAFT_KEY.value, JSON.parse(JSON.stringify(draft)))
}

async function discardDraft() {
  await removeKv(DRAFT_KEY.value)
  restored.value = false
  resetDraft()
  if (entryEventId.value) {
    draft.target_type = 'event_session'
    await loadTargetEvent(entryEventId.value)
  }
}

function resetDraft() {
  draft.target_type = ''
  draft.event = { title: '', type: '', description: '', organizer: '', official_url: '', poster_url: '', artists: [], genres: [] }
  draft.target = { id: '', title: '' }
  draft.venues = []
  draft.sessions = []
  draft.artist = emptyArtist()
  draft.venue = emptyVenue()
  draft.note = ''
  draft.source_url = ''
  draft.images = []
  draft.tickets = []
  step.value = 0
  targetLoadSequence++
  targetReady.value = false
  targetLoading.value = false
  existingDates.value = []
  clearErrors()
}

/* ── 步骤切换 ──────────────────────────────────────────────────────── */

function resumeDraft() {
  offerResume.value = false
  if (draft.target_type === 'event_session' && draft.target.id) {
    void loadTargetEvent(draft.target.id)
  }
}

function chooseType(value: SubmissionTargetType) {
  if (offerResume.value && value === draft.target_type) {
    resumeDraft()
    return
  }
  const start = () => {
    resetDraft()
    restored.value = false
    offerResume.value = false
    draft.target_type = value
  }
  if (!offerResume.value) {
    start()
    return
  }
  uni.showModal({
    title: t('submit.replaceDraftTitle'),
    content: t('submit.replaceDraftHint'),
    success: async ({ confirm }) => {
      if (!confirm) return
      await removeKv(DRAFT_KEY.value)
      start()
    },
  })
}

async function nextStep() {
  clearErrors()
  if (!validateStep()) return
  if (isLastStep.value) {
    await submit()
    return
  }
  step.value += 1
  await saveDraft()
}

async function prevStep() {
  clearErrors()
  if (step.value > 0) {
    step.value -= 1
    await saveDraft()
  }
}

function clearErrors() {
  for (const k of Object.keys(errors)) delete errors[k]
}

/**
 * 逐步校验：只校验当前步，缺失的项在对应卡片上标红。
 *
 * ⚠️ 每个失败分支都**同时**写字段级错误和 `errors.step`（步骤横幅）：
 *    横幅是兜底，保证用户一定看得到「为什么下一步点不动」。
 */
/**
 * 有没有「没关联到库里记录」的实体。
 *
 * ⚠️ 现在只在**活动基础信息**这一步检查偶像：
 *    场馆改为在场次里直接选，选中的都是库里已有的（place_id 必填），
 *    所以场馆这一侧不再有「未关联」的中间态。
 */
function hasUnlinkedEntities() {
  return draft.target_type === 'event' && draft.event.artists.some((artist) => !artist.artist_id)
}

function validateStep(): boolean {
  switch (stepKey.value) {
    case 'event':
      if (!draft.event.title.trim()) {
        errors.title = t('submit.requiredTitle')
        errors.step = t('submit.requiredTitle')
      }
      if (!draft.event.type) {
        errors.eventType = t('submit.requiredEventType')
        errors.step = errors.eventType
      }
      // 偶像必须是库里的记录（否则运营无从核对）
      if (hasUnlinkedEntities()) {
        errors.artists = t('submit.chooseExistingEntities')
        errors.step = errors.artists
      }
      break
    case 'target':
      if (targetLoading.value) {
        errors.target = t('submit.loadingTarget')
      } else if (!targetReady.value) {
        errors.target = t(draft.target.id || entryEventId.value ? 'submit.targetLoadFailed' : 'submit.requiredTarget')
      }
      if (errors.target) errors.step = errors.target
      break
    case 'sessions': {
      if (!draft.sessions.length) {
        errors.sessions = t('submit.requiredSessions')
        errors.step = errors.sessions
        break
      }
      // ⚠️ 逐场定位：多场时只说「场次缺少城市」用户根本不知道是哪一场
      //    ⇒ 带上场次序号，并在那张卡片上标红。
      for (let i = 0; i < draft.sessions.length; i++) {
        const s = draft.sessions[i]
        const no = i + 1
        if (!s.city) {
          errors.sessions = t('submit.sessionCityMissing', { n: no })
          errors.step = errors.sessions
          errors.sessionIndex = String(i)
          break
        }
        // ⚠️ 每个时间点都要有日期（一个场次可以多个时间点，但每个都得填日期）
        if (!s.times.length || s.times.some((tm) => !tm.date)) {
          errors.sessions = t('submit.sessionDateMissing', { n: no })
          errors.step = errors.sessions
          errors.sessionIndex = String(i)
          break
        }
        const issue = saleIssue(s)
        if (issue) {
          errors.sessions = t('submit.' + issue, { n: no })
          errors.step = errors.sessions
          errors.sessionIndex = String(i)
          break
        }
        if (s.venue_index < 0 || s.venue_index >= draft.venues.length) {
          errors.sessions = t('submit.sessionVenueMissing', { n: no })
          errors.step = errors.sessions
          errors.sessionIndex = String(i)
          break
        }
      }
      // 购票入口（选填，但填了就要成对且合法）
      for (let i = 0; i < draft.tickets.length; i++) {
        const tk = draft.tickets[i]
        const no = i + 1
        const name = tk.name.trim()
        const url = tk.url.trim()
        if (!name && !url) continue
        if (!name || !url) {
          errors.tickets = t('submit.ticketIncomplete', { n: no })
          errors.step = errors.tickets
          errors.ticketIndex = String(i)
          break
        }
        if (!/^https?:\/\//i.test(url)) {
          errors.tickets = t('submit.ticketUrlInvalid', { n: no })
          errors.step = errors.tickets
          errors.ticketIndex = String(i)
          break
        }
      }
      break
    }
    case 'artist':
      // ⚠️ 校验顺序与表单顺序一致（名称 → 国籍 → 类型 → 性别），
      //    否则用户填完性别被拦在「名称没填」上。
      if (avatarUploading.value) {
        errors.step = t('submit.uploading')
      } else if (draft.artist.theme_color && !/^#?[0-9a-f]{6}$/i.test(draft.artist.theme_color)) {
        errors.step = t('submit.hexError')
      } else if (!draft.artist.name.trim()) {
        errors.artistName = t('submit.requiredArtistName')
        errors.step = errors.artistName
      } else if (!draft.artist.country.trim()) {
        errors.artistCountry = t('submit.requiredArtistCountry')
        errors.step = errors.artistCountry
      } else if (!draft.artist.type) {
        errors.artistType = t('submit.requiredArtistType')
        errors.step = errors.artistType
      } else if (!draft.artist.gender) {
        errors.artistGender = t('submit.requiredArtistGender')
        errors.step = errors.artistGender
      }
      break
    case 'venue':
      // ⚠️ 校验顺序与表单顺序一致（城市 → 名称 → 地址），
      //    否则用户填完地址被拦在「城市没选」上，会不知道下一步该动哪个。
      if (!draft.venue.city) {
        errors.venueCity = t('submit.requiredVenueCity')
        errors.step = errors.venueCity
      } else if (!draft.venue.name.trim()) {
        errors.venueName = t('submit.requiredVenueName')
        errors.step = errors.venueName
      } else if (!draft.venue.address.trim()) {
        errors.venueAddress = t('submit.requiredVenueAddress')
        errors.step = errors.venueAddress
      }
      break
    case 'preview':
      // 详细表单已经包含情报，图片和链接可以按手头资料补充。
      if (evidenceUploading.value) errors.step = t('submit.uploading')
      break
    default:
      break
  }
  return Object.keys(errors).length === 0
}

/* ── 海报 / 头像 ──────────────────────────────────────────────────── */

function pickPoster() {
  if (uploading.value) return
  uni.chooseImage({
    count: 1,
    sizeType: ['compressed'],
    sourceType: ['album', 'camera'],
    success(res) {
      const path = res.tempFilePaths?.[0]
      if (!path) return
      uploading.value = true
      submissionApi
        .uploadImage(path)
        .then((url) => {
          draft.event.poster_url = url
          void saveDraft()
        })
        .catch((e) => {
          errors.poster = e?.message || t('submit.uploadFailed')
        })
        .finally(() => {
          uploading.value = false
        })
    },
    fail(err) {
      const msg = String((err as any)?.errMsg || '')
      if (/cancel/i.test(msg)) return
      errors.poster = t('submit.albumDenied')
    },
  })
}

/** 选偶像头像：选完即上传（草稿存 URL，重进页面不用重传） */
function pickAvatar() {
  const artist = draft.artist
  if (avatarUploading.value) return
  uni.chooseImage({
    count: 1,
    sizeType: ['compressed'],
    sourceType: ['album', 'camera'],
    success(res) {
      const path = res.tempFilePaths?.[0]
      if (!path) return
      avatarUploading.value = true
      delete errors.avatar
      submissionApi
        .uploadImage(path)
        .then((url) => {
          artist.avatar_url = url
          void saveDraft()
        })
        .catch((e) => {
          errors.avatar = e?.message || t('submit.uploadFailed')
        })
        .finally(() => {
          avatarUploading.value = false
        })
    },
    fail(err) {
      const msg = String((err as any)?.errMsg || '')
      if (/cancel/i.test(msg)) return
      errors.avatar = t('submit.albumDenied')
    },
  })
}

/** 证据图上传失败（EvidenceUploader 自己也会显示，这里只兜步骤横幅） */
function onEvidenceError(msg: string) {
  errors.images = msg
}

/* ── 偶像 ──────────────────────────────────────────────────────────── */

let replaceEntityIndex = -1

function openGroupMemberPicker() {
  pickerKind.value = 'artist'
  pickerTarget.value = 'artist-members'
  pickerExcludeIds.value = [...draft.artist.member_ids]
  pickerVisible.value = true
}

function openArtistPicker(index = -1) {
  replaceEntityIndex = index
  pickerKind.value = 'artist'
  pickerTarget.value = 'artist'
  pickerExcludeIds.value = draft.event.artists.map((a) => a.artist_id).filter(Boolean)
  pickerVisible.value = true
}

function removeArtist(index: number) {
  draft.event.artists.splice(index, 1)
  void saveDraft()
}

/* ── 场馆 ──────────────────────────────────────────────────────────── */

/**
 * 把场馆收进清单，返回它在清单里的下标。
 *
 * ⚠️ **按 place_id 去重**：同一个场馆被多个场次选中时只占一条，
 *    载荷里 venues[] 不会出现两条同 id 的记录，
 *    也就不会在服务端撞 uk_places_name_city。
 */
function upsertVenue(ref: DraftVenueRef): number {
  const existed = draft.venues.findIndex((v) => v.place_id && v.place_id === ref.place_id)
  if (existed >= 0) {
    draft.venues[existed] = ref
    return existed
  }
  draft.venues.push(ref)
  return draft.venues.length - 1
}

/**
 * 把选好的场馆挂到某个场次上：顺手带出城市 / 地址 / 国家。
 *
 * ⚠️ 城市跟着场馆走（场次的城市必须等于场馆所在城市，
 *    否则该城市的筛选里永远看不到这场演出）⇒ 选了别的城市的场馆时
 *    场次城市会被覆盖，这正是 CLAUDE.md「场次城市必须与场馆所在城市一致」的要求。
 *    场次名默认取城市名（用户没自己起名时才填）。
 */
function applyVenueToSession(sessionIndex: number, venueIdx: number, ref: DraftVenueRef) {
  const s = draft.sessions[sessionIndex]
  if (!s) return
  s.venue_index = venueIdx
  if (ref.city) {
    s.city = ref.city
    s.city_id = ref.city_id || s.city_id
    s.city_label = ref.city_label || s.city_label
    s.country = ref.country || s.country
  }
  if (ref.address) s.address = ref.address
}

/* ── 目标活动 ──────────────────────────────────────────────────────── */

function openEventPicker() {
  replaceEntityIndex = -1
  pickerKind.value = 'event'
  pickerTarget.value = 'event'
  pickerExcludeIds.value = draft.target.id ? [draft.target.id] : []
  pickerVisible.value = true
}

let targetLoadSequence = 0
async function loadTargetEvent(id: string) {
  const sequence = ++targetLoadSequence
  targetReady.value = false
  targetLoading.value = true
  existingDates.value = []
  delete errors.target
  try {
    const detail = await eventApi.detail(Number(id))
    if (sequence !== targetLoadSequence) return
    if (detail?.status !== 'PUBLISHED') throw new Error('Event is not published')
    draft.target.id = id
    draft.target.title = detail.title || ''
    existingDates.value = collectDates(detail)
    targetReady.value = true
    delete errors.target
    delete errors.step
    void saveDraft()
  } catch {
    if (sequence !== targetLoadSequence) return
    step.value = 0
    errors.target = t('submit.targetLoadFailed')
  } finally {
    if (sequence === targetLoadSequence) targetLoading.value = false
  }
}

function collectDates(detail: any): string[] {
  const out: string[] = []
  for (const s of detail?.sessions || []) {
    for (const t of s.times || []) {
      if (t.event_date && !out.includes(t.event_date)) out.push(t.event_date)
    }
    if (!s.times?.length && s.start_date && !out.includes(s.start_date)) {
      out.push(s.start_date)
    }
  }
  return out.sort()
}

/* ── 场次 ──────────────────────────────────────────────────────────── */

function addSession() {
  // ⚠️ 服务端上限 10 个场次（model.SubmissionMaxStructuredSessions）
  //    ⇒ 前端先拦一道，别让用户填到第 11 个才被服务端拒。
  if (draft.sessions.length >= MAX_SESSIONS) {
    errors.sessions = t('submit.sessionsMax', { n: MAX_SESSIONS })
    errors.step = errors.sessions
    return
  }
  draft.sessions.push(emptySession())
  void saveDraft()
}

function updateSession(index: number, value: DraftSession) {
  draft.sessions[index] = value
  void saveDraft()
}

function removeSession(index: number) {
  draft.sessions.splice(index, 1)
  void saveDraft()
}

/* ── 购票入口（活动级）───────────────────────────────────────────── */

function addTicket() {
  draft.tickets.push({ name: '', url: '' })
  void saveDraft()
}

function removeTicket(index: number) {
  draft.tickets.splice(index, 1)
  void saveDraft()
}

function setTicket(index: number, key: 'name' | 'url', value: string) {
  const t = draft.tickets[index]
  if (!t) return
  t[key] = value
  void saveDraft()
}

/* ── 城市 / 场馆选择 ───────────────────────────────────────────────── */

/** 从场次卡打开城市选择器 */
function openSessionCityPicker(index: number) {
  cityTarget.value = { kind: 'session', index }
  cityPickerSelected.value = draft.sessions[index]?.city_label || ''
  cityPickerVisible.value = true
}

/**
 * 从场次卡打开场馆选择器（库里选）。
 *
 * ⚠️ 与 admin-web 的场次弹窗一致：**场馆在每个场次里直接选**，
 *    不再要求先在别的步骤「备好场馆清单」。
 *    选中的场馆仍然收进 draft.venues（按 place_id 去重），
 *    场次用 venue_index 引用它 —— 载荷契约与服务端保持不变。
 */
function openSessionVenuePicker(index: number) {
  replaceEntityIndex = index
  pickerKind.value = 'venue'
  pickerTarget.value = 'session-venue'
  // ⚠️ **不要**排除已选过的场馆：巡演常见「同一场馆连演好几场」，
  //    排除掉就选不到同一个场馆了。
  //    重复由 upsertVenue 按 place_id 去重处理（清单里只占一条）。
  pickerExcludeIds.value = []
  pickerVisible.value = true
}

/** 「新建场馆」情报类型打开城市选择器 */
function openVenueCityPicker() {
  cityTarget.value = { kind: 'venue' }
  cityPickerSelected.value = draft.venue.city_label
  cityPickerVisible.value = true
}

/**
 * 选中城市。
 *
 * ⚠️ CityPicker 现在同时给出：
 *   · code —— 库内真实写法（英文），落库用
 *   · id   —— region 主键，落库用
 *   · name —— 中文名，展示用
 *   · iso  —— 国家两位代码 ⇒ **场馆 / 场次的 country 自动填上**，
 *             用户不用手打「CN」这种两位代码
 */
function onCitySelect(payload: { name: string; id: string; code: string; iso: string }) {
  const target = cityTarget.value
  if (target.kind === 'session') {
    const s = draft.sessions[target.index]
    if (s) {
      s.city = payload.code || payload.name
      s.city_id = payload.id || ''
      s.city_label = payload.name
      if (payload.iso) s.country = payload.iso
    }
  } else {
    draft.venue.city = payload.code || payload.name
    draft.venue.city_id = payload.id || ''
    draft.venue.city_label = payload.name
    if (payload.iso) draft.venue.country = payload.iso
  }
  void saveDraft()
}

function onEntityPick(payload: { id: string; name: string; subtitle: string; raw: any }) {
  if (pickerTarget.value === 'artist-members') {
    if (!draft.artist.member_ids.includes(payload.id)) {
      draft.artist.member_ids.push(payload.id)
      draft.artist.member_names.push(payload.name)
    }
    void saveDraft()
    return
  }
  if (pickerTarget.value === 'artist') {
    const artist: DraftArtistRef = {
      artist_id: payload.id,
      artist_name: payload.name,
      role_type: 'PERFORMER',
      is_new: false,
      new_artist: emptyArtist(),
    }
    if (replaceEntityIndex >= 0) draft.event.artists.splice(replaceEntityIndex, 1, artist)
    else draft.event.artists.push(artist)
  } else if (pickerTarget.value === 'session-venue') {
    // 库里的场馆：id + 名字 + **城市**。
    //
    // ⚠️ 城市是搜索接口给的（places 索引文档带 city_id / city，
    //    走的是库内真实写法）⇒ 场次挑完场馆，城市自动就是对的。
    //
    //    早期版本这里 city 留空（那时索引不带城市）⇒ 用户必须手选城市
    //    ⇒ 就会挑错（场馆在 A 城、场次挂在 B 城 ⇒ 该城市筛选里永远查不到）。
    //    现在索引与降级 SQL 都带城市，这里直接用。
    const raw = payload.raw || {}
    const cityEN = raw.city || ''
    const ref: DraftVenueRef = {
      place_id: payload.id,
      name: payload.name,
      city: cityEN,
      city_id: raw.city_id || '',
      city_label: cityEN ? formatCity(cityEN) || cityEN : '',
      country: raw.country || '',
      type: '',
      address: raw.address || '',
      latitude: 0,
      longitude: 0,
      is_new: false,
    }
    // 场次里直接选场馆：同一个场馆被多个场次选中时**复用清单里那一条**
    // （载荷里 venues[] + venue_index，同一 place_id 只出现一次）。
    const idx = upsertVenue(ref)
    applyVenueToSession(replaceEntityIndex, idx, ref)
  } else if (pickerTarget.value === 'event') {
    draft.target.id = payload.id
    draft.target.title = payload.name
    void loadTargetEvent(payload.id)
  }
  void saveDraft()
}

/* ── 预览 ──────────────────────────────────────────────────────────── */

/**
 * 打开预览：把草稿存成快照，跳到**活动详情页**渲染。
 *
 * ⚠️ 预览刻意复用详情页本体，而不是另写一个长得像的卡片 ——
 *   另写一份的话，用户看到的预览跟真实详情页不一样，预览就失去意义。
 *   详情页见 `?preview=1` 分支（pages/event/detail.vue）。
 */
async function openPreview() {
  if (previewOpening.value) return
  previewOpening.value = true
  try {
    await savePreviewSnapshot(draft)
    uni.navigateTo({ url: '/pages/event/detail?preview=1' })
  } catch (e) {
    errors.step = (e as any)?.message || t('submit.previewFailed')
  } finally {
    previewOpening.value = false
  }
}

/* ── 提交 ──────────────────────────────────────────────────────────── */

/** 已备场馆 → 载荷里的 venues 清单（下标与场次的 venue_index 一一对应） */
function toPayloadVenues() {
  return draft.venues.map((v) => ({
    place_id: v.place_id || undefined,
    name: v.name.trim(),
    city_id: v.city_id || undefined,
    city: v.city || undefined,
    country: v.country || undefined,
    type: v.type || undefined,
    address: v.address || undefined,
    latitude: v.latitude || undefined,
    longitude: v.longitude || undefined,
  }))
}

function toArtistPayload(artist: DraftArtist) {
  return {
    name: artist.name.trim(),
    sort_name: artist.sort_name.trim(),
    type: artist.type,
    gender: artist.gender,
    country: artist.country.trim().toUpperCase(),
    description: artist.description.trim(),
    avatar_url: artist.avatar_url,
    aliases: artist.aliases.map((alias) => alias.trim()).filter(Boolean),
    member_ids: artist.type === 'Group' ? artist.member_ids : [],
    // 主题色：空串 = 不指定，服务端按 artist_id 自动分配浅色板
    theme_color: artist.theme_color ? '#' + artist.theme_color.replace(/^#/, '').toUpperCase() : '',
    // 风格（tag）：与活动的风格同一套 code
    genres: (artist.genres || []).map((code) => code.trim().toUpperCase()).filter(Boolean),
  }
}

function buildPayload(): SubmissionPayload {
  const payload: SubmissionPayload = { version: 1, type: draft.target_type }

  if (draft.target_type === 'event') {
    payload.event = {
      title: draft.event.title.trim(),
      type: draft.event.type,
      description: draft.event.description.trim(),
      organizer: draft.event.organizer.trim(),
      official_url: draft.event.official_url.trim(),
      poster_url: draft.event.poster_url,
      artists: draft.event.artists.map((a) => ({
        artist_id: a.artist_id || undefined,
        artist_name: a.artist_name,
        role_type: a.role_type || 'PERFORMER',
      })),
    }
    payload.venues = toPayloadVenues()
    payload.sessions = draft.sessions.map(toPayloadSession)
    // 风格标签：与服务端 admin-web 的「流派标签」同一套 code（event_genres）
    // 手选标签可留空，服务端创建时统一合并参演偶像的标签。
    payload.genre_codes = draft.event.genres.map((code) => code.trim().toUpperCase()).filter(Boolean)
    // 购票入口（活动级）：只送填全了的（名称 + 链接都要有）
    payload.tickets = draft.tickets
      .filter((tk) => tk.name.trim() && tk.url.trim())
      .map((tk) => ({ name: tk.name.trim(), url: tk.url.trim() }))
  } else if (draft.target_type === 'event_session') {
    payload.target = { type: 'event', id: draft.target.id, title: draft.target.title }
    payload.venues = toPayloadVenues()
    payload.sessions = draft.sessions.map(toPayloadSession)
  } else if (draft.target_type === 'artist') {
    payload.artist = toArtistPayload(draft.artist)
  } else if (draft.target_type === 'venue') {
    payload.venue = {
      name: draft.venue.name.trim(),
      city_id: draft.venue.city_id,
      city: draft.venue.city,
      country: draft.venue.country.trim().toUpperCase(),
      type: draft.venue.type,
      address: draft.venue.address.trim(),
      official_url: draft.venue.official_url.trim(),
      latitude: draft.venue.latitude || 0,
      longitude: draft.venue.longitude || 0,
      aliases: draft.venue.aliases.map((alias) => alias.trim()).filter(Boolean),
    }
  }
  payload.note = draft.note.trim()
  payload.source_url = draft.source_url.trim()
  return payload
}

async function submit() {
  if (submitting.value || submitted.value) return
  if (hasUnlinkedEntities()) {
    // ⚠️ 偶像没关联到库里记录 ⇒ 回到「活动基础信息」那一步让它补
    step.value = Math.max(0, steps.value.findIndex(({ key }) => key === 'event'))
    errors.step = t('submit.chooseExistingEntities')
    errors.artists = errors.step
    return
  }
  if (draft.target_type === 'event_session' && !targetReady.value) {
    errors.step = t('submit.targetLoadFailed')
    return
  }
  clearErrors()
  submitting.value = true
  try {
    const payload = buildPayload()
    const result = await submissionApi.create({
      target_type: draft.target_type,
      target_id: draft.target_type === 'event_session' ? draft.target.id : undefined,
      title: draft.target_type === 'event' ? draft.event.title.trim() : draft.target.title,
      content: draft.note.trim(),
      images: draft.images.slice(),
      payload,
    })
    await removeKv(DRAFT_KEY.value)
    // ⚠️ 不要在这里 resetDraft()：那会把页面切回「选类型」的首屏，
    // 用户会看到界面闪一下变成另一个页面，像是出错了。
    publishedOnSubmit.value = result.status === 'CONVERTED'
    submitted.value = true
    uni.showToast({ title: submissionSuccess.value, icon: 'success' })
    setTimeout(() => {
      // ⚠️ 必须 redirectTo 到回执页，**不能**用 goBackOrTab：它的语义是
      //    「页面栈 >1 就 navigateBack」，而用户几乎总是从个人中心 / 详情页
      //    navigateTo 进来的（栈 ≥2）⇒ 提交后只会退回上一页，永远看不到回执。
      uni.redirectTo({ url: '/pages/profile/submissions' })
    }, 800)
  } catch (e: any) {
    // ⚠️ 失败提示必须**看得见**：
    //    错误横幅在滚动区顶部，而预览步内容很长 ⇒ 用户停在底部时横幅在屏幕外
    //    ⇒ 表现为「点了没反应」。
    // ⇒ 同时给一个 toast（这里没有弹层，toast 不会被遮住）+ 把滚动区拉回顶部。
    const msg = e?.message || t('submit.submitFailed')
    errors.step = msg
    scrollToTop()
    uni.showToast({ title: msg, icon: 'none' })
  } finally {
    submitting.value = false
  }
}

/**
 * 把滚动区拉回顶部。
 *
 * ⚠️ uni-app 的 scroll-top 给**相同值**不会再次触发滚动 ⇒ 先置 1 再置 0。
 */
function scrollToTop() {
  if (scrollTop.value === 0) {
    scrollTop.value = 1
    nextTick(() => {
      scrollTop.value = 0
    })
  } else {
    scrollTop.value = 0
  }
}

/* ── 导航 ──────────────────────────────────────────────────────────── */

function goBackWithinForm(): boolean {
  if (cityPickerVisible.value) {
    cityPickerVisible.value = false
    return true
  }
  if (pickerVisible.value) {
    pickerVisible.value = false
    return true
  }
  if (!draft.target_type || offerResume.value || submitted.value) return false
  if (submitting.value) return true
  if (step.value > 0) {
    void prevStep()
    return true
  }
  if (!canChooseType.value) return false

  if (hasDraftContent()) {
    offerResume.value = true
    void saveDraft()
  } else {
    resetDraft()
    restored.value = false
  }
  return true
}

function goBack() {
  if (goBackWithinForm()) return
  void saveDraft()
  goBackOrTab('/pages/profile/index')
}

onBackPress(({ from }) => {
  if (from === 'navigateBack') return false
  if (goBackWithinForm()) return true
  void saveDraft()
  return false
})

function goMySubmissions() {
  userStore.requireLogin({
    dismissible: true,
    reason: 'my_intel',
    onSuccess: () => {
      uni.navigateTo({ url: '/pages/profile/submissions' })
    },
  })
}

async function sharePartial() {
  if (uploading.value || evidenceUploading.value) return
  await saveDraft()
  const isSession = draft.target_type === 'event_session'
  const key = 'submission:partial:' + (userStore.user?.id || 0)
  const dates = draft.sessions.flatMap(s => s.times.map(tm => [s.city_label || s.city, tm.date].filter(Boolean).join(' ')))
  const sales = draft.sessions.flatMap(s => saleMinutes(s).map(minute =>
    [s.session_name || s.city_label || s.city, t('submit.correctionField.event_session.sale_times'), minute].join(' ')))
  const content = [draft.note, ...dates, ...sales, draft.event.description].filter(Boolean).join('\n')
  await setKv(key, {
    title: isSession ? draft.target.title : draft.event.title,
    topic: isSession ? 'session' : 'new',
    target: isSession ? { type: 'event', id: draft.target.id, title: draft.target.title } : undefined,
    content: content.slice(0, 500),
    source_url: draft.source_url || draft.event.official_url,
    images: [...new Set([...draft.images, draft.event.poster_url].filter(Boolean))].slice(0, 3),
  })
  uni.navigateTo({ url: '/pages/event/submit?partial=1' })
}

function goQuickSubmit() {
  void saveDraft()
  uni.navigateTo({ url: '/pages/event/submit' })
}
</script>

<style scoped>
.page {
  /*
    页面**锁定为视口高**，滚动只发生在内部 scroll-view 里。

    ⚠️ 为什么不能是 `min-height: 100vh`：
      那样页面本身也能滚（内容超出视口时），内层 scroll-view 又是一个滚动容器
      ⇒ 「页面 + scroll-view」双滚动，触摸手势被两套容器抢走
      ⇒ 表现为「偶尔上下滑动失效、卡在半路」。
      这是本工程的老坑，event/list.vue、home/index.vue、artist/by-country.vue
      都改成同样的写法（height + overflow hidden）。
    ⚠️ border-box 只针对 view，不影响 input / textarea（本项目的禁令只在那两类）。
  */
  height: 100vh;
  box-sizing: border-box;
  overflow: hidden;
  background: #f5f5f5;
  display: flex;
  flex-direction: column;
}

.nav {
  flex-shrink: 0;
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

.nav-link {
  color: #854f00;
  font-size: 24rpx;
}
.nav-placeholder {
  width: 40rpx;
}

.scroll-body {
  /*
    唯一的滚动容器。
    ⚠️ min-height:0 是 flex 子项能收缩到内容高度以下的前提 ——
      不写的话 flex-basis:0 也会被内容的 min-content 高度顶开，
      scroll-view 撑破视口 ⇒ 又变成「页面 + scroll-view」双滚动。
    ⚠️ padding-bottom 用来给**固定定位的提交条**让位：
      提交条是 position:fixed，内容会从它底下滚过去，
      底部留白保证最后一项能被完整滚到提交条上方。
  */
  flex: 1;
  min-height: 0;
  overflow: hidden;
  padding: 20rpx 24rpx 200rpx;
  box-sizing: border-box;
}

.card {
  background: #fff;
  border-radius: 30rpx;
  padding: 28rpx;
  margin-bottom: 20rpx;
  border: 1rpx solid rgba(236, 236, 236, 1);
  box-shadow: 0 10rpx 30rpx rgba(0, 0, 0, 0.05);
}

.card--tip {
  background: rgba(254, 165, 0, 0.08);
  border-color: rgba(254, 165, 0, 0.2);
  box-shadow: none;
  display: flex;
  align-items: center;
  justify-content: space-between;
}

/* 步骤级错误横幅：校验失败的兜底提示 */
.card--error {
  background: rgba(243, 108, 108, 0.08);
  border-color: rgba(243, 108, 108, 0.22);
  box-shadow: none;
  display: flex;
  align-items: center;
  gap: 12rpx;
}

.banner-text {
  flex: 1;
  font-size: 25rpx;
  color: #f36c6c;
  line-height: 1.5;
}

.card--empty {
  padding: 40rpx 28rpx;
  text-align: center;
}

.card-head {
  display: flex;
  align-items: baseline;
  justify-content: space-between;
  margin-bottom: 16rpx;
}

.card-title {
  font-size: 28rpx;
  font-weight: 600;
  color: #333;
}

.card-tip {
  font-size: 22rpx;
  color: #aaa;
}

.card-desc {
  display: block;
  font-size: 24rpx;
  color: #888;
  line-height: 1.6;
  margin-bottom: 16rpx;
}

/* 字段下方的说明文字（比 .card-desc 更轻，贴着字段标签用） */
.field-desc {
  display: block;
  margin: 8rpx 0 14rpx;
  font-size: 23rpx;
  color: #999;
  line-height: 1.5;
}

.tip-text {
  font-size: 25rpx;
  color: #b8791a;
}

.tip-action {
  font-size: 25rpx;
  color: #f36c6c;
}

.inline-warn {
  margin-top: 8rpx;
  padding: 14rpx 16rpx;
  border-radius: 12rpx;
  background: rgba(254, 165, 0, 0.1);
}

.inline-warn-text {
  font-size: 22rpx;
  color: #b8791a;
  line-height: 1.5;
}

/* 新建表单上方的引导提示（先确认库里有没有） */
.inline-hint {
  margin-bottom: 20rpx;
  padding: 16rpx 18rpx;
  border-radius: 14rpx;
  background: rgba(79, 172, 254, 0.08);
}

.inline-hint-text {
  font-size: 22rpx;
  color: #3d8fd6;
  line-height: 1.6;
}

.type-list {
  display: flex;
  flex-direction: column;
}

.type-item {
  display: flex;
  align-items: center;
  gap: 20rpx;
  padding: 22rpx 0;
  border-bottom: 1rpx solid #f4f4f4;
}

.type-item:last-child {
  border-bottom: none;
}

.type-icon {
  width: 76rpx;
  height: 76rpx;
  border-radius: 24rpx;
  display: flex;
  align-items: center;
  justify-content: center;
  flex-shrink: 0;
}

.type-body {
  flex: 1;
  min-width: 0;
}

.type-name {
  display: block;
  font-size: 29rpx;
  color: #333;
  font-weight: 600;
}

.type-desc {
  display: block;
  margin-top: 6rpx;
  font-size: 23rpx;
  color: #999;
}

.quick-entry {
  border: 1px solid #f3d9aa;
  background: #fff8eb;
}


.field {
  margin-bottom: 22rpx;
}

.field:last-child {
  margin-bottom: 0;
}

.field-error {
  display: block;
  margin-top: 12rpx;
  font-size: 24rpx;
  color: #f36c6c;
}

.field-error--block {
  margin: 12rpx 0 4rpx;
}

/* 灰底提示（不报错，但用户要知道） */
.field-hint {
  display: block;
  margin: 12rpx 0 4rpx;
  font-size: 23rpx;
  color: #b8791a;
  line-height: 1.5;
}

.chip-list {
  display: flex;
  flex-wrap: wrap;
  gap: 12rpx;
  margin-bottom: 20rpx;
}

.chip {
  display: flex;
  align-items: center;
  gap: 8rpx;
  padding: 10rpx 16rpx;
  border-radius: 30rpx;
  background: #f5f5f5;
  font-size: 24rpx;
  color: #333;
}

.chip-tag {
  font-size: 20rpx;
  color: #fea500;
}

.chip-del {
  font-size: 24rpx;
  color: #aaa;
  padding: 0 4rpx;
}

/* 已选中的标签（风格标签多选） */
.chip--on {
  background: rgba(254, 165, 0, 0.12);
  color: #fea500;
}

/* 购票入口：名称 + 链接两行，右侧一个删除 */
.ticket-row {
  display: flex;
  align-items: flex-start;
  gap: 12rpx;
  margin-bottom: 16rpx;
}

.ticket-row__main {
  flex: 1;
}

.ticket-del {
  font-size: 26rpx;
  color: #aaa;
  padding: 16rpx 4rpx 0 0;
}

/* 相似活动提示（新建活动时的防重复） */
.similar-card {
  margin-bottom: 22rpx;
  padding: 18rpx;
  border-radius: 16rpx;
  background: rgba(79, 172, 254, 0.07);
  border: 1rpx solid rgba(79, 172, 254, 0.18);
}
.similar-title {
  display: block;
  font-size: 23rpx;
  color: #3d8fd6;
  margin-bottom: 12rpx;
}
.similar-row {
  display: flex;
  align-items: center;
  gap: 12rpx;
  padding: 10rpx 0;
}
.similar-info {
  flex: 1;
  min-width: 0;
}
.similar-name {
  display: block;
  font-size: 25rpx;
  color: #333;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}
.similar-sub {
  display: block;
  margin-top: 4rpx;
  font-size: 21rpx;
  color: #999;
}
.similar-btn {
  flex-shrink: 0;
  padding: 10rpx 18rpx;
  border-radius: 30rpx;
  background: #fff;
  border: 1rpx solid rgba(79, 172, 254, 0.35);
}
.similar-btn-text {
  font-size: 22rpx;
  color: #3d8fd6;
}

.btn-row {
  display: flex;
  gap: 16rpx;
}

.btn {
  flex: 1;
  height: 84rpx;
  border-radius: 42rpx;
  display: flex;
  align-items: center;
  justify-content: center;
}

.btn--block {
  width: 100%;
  flex: none;
}

.btn--half {
  flex: 1;
}

.btn--primary {
  background: linear-gradient(135deg, #fea500 0%, #ffd200 100%);
}

.btn--ghost {
  background: #f5f5f5;
}

.btn-text {
  font-size: 27rpx;
  color: #555;
}

.btn-text--light {
  color: #fff;
  font-weight: 600;
}

.new-block {
  margin-top: 24rpx;
  padding-top: 24rpx;
  border-top: 1rpx dashed #eee;
}

.img-grid {
  display: flex;
  flex-wrap: wrap;
  gap: 16rpx;
}

.img-item {
  position: relative;
  width: 180rpx;
  height: 180rpx;
}

.img-preview {
  width: 100%;
  height: 100%;
  border-radius: 16rpx;
  background: #f5f5f5;
}

.img-del {
  position: absolute;
  top: -12rpx;
  right: -12rpx;
  width: 40rpx;
  height: 40rpx;
  border-radius: 20rpx;
  background: rgba(0, 0, 0, 0.55);
  display: flex;
  align-items: center;
  justify-content: center;
}

.img-del__x {
  color: #fff;
  font-size: 28rpx;
  line-height: 1;
}

.img-add {
  border: 2rpx dashed #ddd;
  display: flex;
  flex-direction: column;
  align-items: center;
  justify-content: center;
  gap: 8rpx;
}

.img-add__text {
  font-size: 22rpx;
  color: #bbb;
}

.target-card {
  display: flex;
  align-items: center;
  justify-content: space-between;
  padding: 20rpx;
  border-radius: 16rpx;
  background: #f7f7f7;
  margin-bottom: 16rpx;
}

.target-info {
  flex: 1;
  min-width: 0;
}

.target-title {
  display: block;
  font-size: 27rpx;
  color: #333;
  font-weight: 600;
}

.target-sub {
  display: block;
  margin-top: 6rpx;
  font-size: 22rpx;
  color: #999;
}

.target-change {
  padding: 10rpx 18rpx;
  border-radius: 30rpx;
  background: rgba(254, 165, 0, 0.12);
}

.target-change-text {
  font-size: 24rpx;
  color: #fea500;
}

.review-block {
  display: flex;
  align-items: flex-start;
  justify-content: space-between;
  padding: 12rpx 0;
  border-bottom: 1rpx solid #f4f4f4;
}

.review-block:last-child {
  border-bottom: none;
}

.review-label {
  font-size: 25rpx;
  color: #999;
  flex-shrink: 0;
}

.review-value {
  flex: 1;
  text-align: right;
  font-size: 25rpx;
  color: #333;
  margin-left: 20rpx;
}

.review-sub {
  font-size: 22rpx;
  color: #999;
}

.bottom-spacer {
  height: 180rpx;
}

.submit-bar {
  position: fixed;
  left: 0;
  right: 0;
  bottom: 0;
  z-index: 20;
  padding: 18rpx 24rpx calc(18rpx + env(safe-area-inset-bottom));
  background: #fff;
  box-shadow: 0 -8rpx 24rpx rgba(0, 0, 0, 0.06);
}

.direct-submit-note {
  color: #777;
  font-size: 23rpx;
  margin-bottom: 12rpx;
}
.submit-row {
  display: flex;
  gap: 16rpx;
}
</style>
