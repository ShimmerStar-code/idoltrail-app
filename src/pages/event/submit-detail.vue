<!--
  pages/event/submit-detail  详细上报（结构化情报）
  ─────────────────────────────────────────────
  入口:
    1. pages/event/submit.vue 顶部的「详细上报」入口卡
    2. pages/event/detail.vue 底部的「补充场次」按钮
       （带 ?type=event_session&eventId=xxx 直达「给已有活动加场次」）

  五种情报类型（target_type）:
    event         新建活动（参演偶像 / 场馆 / 场次）
    event_session 给已有活动新增场次
    artist        新建偶像
    venue         新建场馆
    correction    信息修正（改一条**已有记录**的字段，见 utils/correctionDraft.ts）

  流程（用户视角的顺序）:
    1. 选类型          简要上报（拍海报）或详细上报（本页）
    2. 偶像与场馆      先把「这场演出要用的偶像 / 场馆」准备好：
                       库里有就搜出来，没有的就本地新建一条
    3. 活动与场次      活动信息 + 场次（场次从「已备场馆」里挑）
    4. 预览提交        活动详情页样式预览 → 证据图 + 说明 → 提交

  为什么把「偶像与场馆」提到场次之前：
    场次要挂场馆，而「本地新建的场馆」在库里还不存在 ——
    先建清单、再让场次引用（venue_index），同一个新场馆被多场引用时只建一次档，
    不会撞 uk_places_name_city。

  ─── 三条踩过坑的约定 ─────────────────────────────────────────────

  1. **错误必须就地显示**。
     早期版本只在最后一步渲染 errorMsg，而校验是**每步**都跑的 ⇒
     用户在「偶像与场馆」步没备场馆，点「下一步」**毫无反应**
     （错误写进了 errors.venues，而那个 key 全仓没有渲染处）。
     现在：每个卡片自带错误位 + 步骤顶部再兜一条横幅，两处都不可能漏。

  2. **证据（图片）是所有情报的必备项**。
     早期版本只有「快速上报」通道有图，结构化通道（真正写进公开库的那条）
     反而没有证据 ⇒ 运营点开一条「加场次」情报屏幕上什么都没有。
     现在证据图统一放在最后一步，所有通道都要给。

  3. **城市不手打，国家自动带出**。
     CityPicker 产出的是库内真实写法（英文），手打筛不出活动；
     它同时带出地区代码 ⇒ 场馆 / 场次的 country 不用用户手打两位字母。
-->
<template>
  <PageLayout>
    <view class="page">
      <view class="nav" :style="{ paddingTop: statusBarHeight + 'px' }">
        <uni-icons type="left" size="large" color="#333" @click="goBack" />
        <text class="nav-title">{{ navTitle }}</text>
        <view class="nav-placeholder" />
      </view>

      <!-- 类型选择（没带 type 参数时的第一屏） -->
      <scroll-view v-if="!draft.target_type" scroll-y class="scroll-body">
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

        <view class="card">
          <text class="card-desc">{{ t('submit.quickHint') }}</text>
          <view class="quick-link" @click="goQuickSubmit">
            <text class="quick-link-text">{{ t('submit.goQuick') }}</text>
          </view>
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

          <!-- ── 偶像与场馆（备实体） ── -->
          <template v-if="stepKey === 'entities'">
            <!-- 参演偶像：只有「新建活动」需要 -->
            <view v-if="draft.target_type === 'event'" class="card">
              <view class="card-head">
                <text class="card-title">{{ t('submit.stepArtists') }}</text>
                <text class="card-tip">{{ t('submit.multiSelect') }}</text>
              </view>
              <text class="card-desc">{{ t('submit.artistsDesc') }}</text>

              <view v-if="draft.event.artists.length" class="chip-list">
                <view v-for="(a, i) in draft.event.artists" :key="i" class="chip">
                  <text class="chip-text">{{ a.artist_name }}</text>
                  <text v-if="a.is_new" class="chip-tag">{{ t('submit.chipNew') }}</text>
                  <text class="chip-del" @click="removeArtist(i)">✕</text>
                </view>
              </view>

              <view class="btn-row">
                <view class="btn btn--ghost" @click="openArtistPicker">
                  <text class="btn-text">{{ t('submit.artistsFromLib') }}</text>
                </view>
                <view class="btn btn--ghost" @click="showNewArtist = !showNewArtist">
                  <text class="btn-text">{{ t('submit.artistsCreate') }}</text>
                </view>
              </view>

              <view v-if="showNewArtist" class="new-block">
                <view class="inline-hint">
                  <text class="inline-hint-text">{{ t('submit.newArtistHint') }}</text>
                </view>
                <view class="field">
                  <text class="field-label">{{ t('submit.fieldName') }}</text>
                  <FieldEditor
                    kind="text"
                    :value="newArtist.name"
                    :placeholder="t('submit.phArtistName')"
                    :maxlength="60"
                    :error="errors.newArtist"
                    @update:value="newArtist.name = $event"
                  />
                </view>
                <view class="field">
                  <text class="field-label">{{ t('submit.fieldTypeGeneric') }}</text>
                  <FieldEditor
                    kind="enum"
                    :value="newArtist.type"
                    :options="artistTypeOptions"
                    :placeholder="t('submit.pickType')"
                    @update:value="newArtist.type = $event"
                  />
                </view>
                <view class="field">
                  <text class="field-label">{{ t('submit.fieldGender') }}</text>
                  <FieldEditor
                    kind="enum"
                    :value="newArtist.gender"
                    :options="genderOptions"
                    :placeholder="t('submit.pickType')"
                    @update:value="newArtist.gender = $event"
                  />
                </view>
                <view class="field">
                  <text class="field-label">{{ t('submit.fieldCountry') }}</text>
                  <FieldEditor
                    kind="text"
                    :value="newArtist.country"
                    :placeholder="t('submit.phCountry')"
                    :maxlength="2"
                    @update:value="newArtist.country = $event"
                  />
                </view>
                <view class="btn btn--primary btn--block" @click="addNewArtist">
                  <text class="btn-text btn-text--light">{{ t('submit.artistsAdd') }}</text>
                </view>
              </view>
            </view>

            <!-- 已备场馆 -->
            <view class="card">
              <view class="card-head">
                <text class="card-title">{{ t('submit.venuesTitle') }}</text>
                <text class="card-tip">{{ draft.venues.length }}</text>
              </view>
              <text class="card-desc">{{ t('submit.venuesDesc') }}</text>

              <view v-if="draft.venues.length" class="chip-list">
                <view v-for="(v, i) in draft.venues" :key="i" class="chip">
                  <text class="chip-text">{{ v.name }}</text>
                  <text v-if="v.is_new" class="chip-tag">{{ t('submit.chipNew') }}</text>
                  <text class="chip-del" @click="removeVenue(i)">✕</text>
                </view>
              </view>
              <text v-if="errors.venues" class="field-error field-error--block">{{ errors.venues }}</text>

              <view class="btn-row">
                <view class="btn btn--ghost" @click="openVenuePicker">
                  <text class="btn-text">{{ t('submit.venuesFromLib') }}</text>
                </view>
                <view class="btn btn--ghost" @click="showNewVenue = !showNewVenue">
                  <text class="btn-text">{{ t('submit.venuesCreate') }}</text>
                </view>
              </view>

              <view v-if="showNewVenue" class="new-block">
                <view class="inline-hint">
                  <text class="inline-hint-text">{{ t('submit.newVenueHint') }}</text>
                </view>
                <VenueFieldCard
                  v-model="newVenue"
                  :title="t('submit.venueNewTitle')"
                  :field-errors="{
                    city: errors.newVenueCity,
                    name: errors.newVenueName,
                    address: errors.newVenueAddress,
                  }"
                  @pick-city="openNewVenueCityPicker"
                />
                <view class="btn btn--primary btn--block" @click="addNewVenue">
                  <text class="btn-text btn-text--light">{{ t('submit.venuesAdd') }}</text>
                </view>
                <text v-if="errors.newVenue" class="field-error field-error--block">{{ errors.newVenue }}</text>
              </view>
            </view>
          </template>

          <!-- ── 活动信息 ── -->
          <template v-else-if="stepKey === 'event'">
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
                  <text class="target-sub">{{ t('submit.targetDates') }}{{ existingDates.length ? existingDates.join('、') : '-' }}</text>
                </view>
                <view class="target-change" @click="openEventPicker">
                  <text class="target-change-text">{{ t('submit.targetChange') }}</text>
                </view>
              </view>

              <view v-else class="btn btn--ghost btn--block" @click="openEventPicker">
                <text class="btn-text">{{ t('submit.targetSearch') }}</text>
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
              <view v-if="!draft.venues.length" class="inline-warn">
                <text class="inline-warn-text">{{ t('submit.sessionsNeedVenueFirst') }}</text>
              </view>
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
            />

            <view class="btn btn--ghost btn--block" @click="addSession">
              <text class="btn-text">{{ t('submit.sessionsAdd') }}</text>
            </view>
            <text v-if="draft.sessions.length >= MAX_SESSIONS" class="field-hint">
              {{ t('submit.sessionsMax', { n: MAX_SESSIONS }) }}
            </text>
            <text v-if="errors.sessions" class="field-error field-error--block">{{ errors.sessions }}</text>
          </template>

          <!-- ── 偶像信息 ── -->
          <template v-else-if="stepKey === 'artist'">
            <view class="card">
              <view class="card-head">
                <text class="card-title">{{ t('submit.stepArtist') }}</text>
                <text class="card-tip">{{ t('submit.requiredTag') }}</text>
              </view>
              <view class="field">
                <text class="field-label">{{ t('submit.fieldName') }}</text>
                <FieldEditor
                  kind="text"
                  :value="draft.artist.name"
                  :placeholder="t('submit.phArtistName')"
                  :maxlength="60"
                  :error="errors.artistName"
                  @update:value="draft.artist.name = $event"
                />
              </view>
              <!-- 头像：选完即上传（草稿里存 URL，重进页面不用重传） -->
              <view class="field">
                <text class="field-label">{{ t('submit.fieldAvatar') }}</text>
                <view class="img-grid">
                  <view v-if="draft.artist.avatar_url" class="img-item">
                    <image class="img-preview" :src="draft.artist.avatar_url" mode="aspectFill" />
                    <view class="img-del" @click="draft.artist.avatar_url = ''">
                      <text class="img-del__x">✕</text>
                    </view>
                  </view>
                  <view v-else class="img-item img-add" @click="pickAvatar">
                    <uni-icons type="plusempty" size="20" color="#bbb" />
                    <text class="img-add__text">{{ avatarUploading ? t('submit.uploading') : t('submit.uploadAvatar') }}</text>
                  </view>
                </view>
              </view>
              <view class="field">
                <text class="field-label">{{ t('submit.fieldSortName') }}</text>
                <FieldEditor
                  kind="text"
                  :value="draft.artist.sort_name"
                  :placeholder="t('submit.phSortName')"
                  :maxlength="60"
                  @update:value="draft.artist.sort_name = $event"
                />
              </view>
              <view class="field">
                <text class="field-label">{{ t('submit.fieldTypeGeneric') }}</text>
                <FieldEditor
                  kind="enum"
                  :value="draft.artist.type"
                  :options="artistTypeOptions"
                  :placeholder="t('submit.pickType')"
                  @update:value="draft.artist.type = $event"
                />
              </view>
              <view class="field">
                <text class="field-label">{{ t('submit.fieldGender') }}</text>
                <FieldEditor
                  kind="enum"
                  :value="draft.artist.gender"
                  :options="genderOptions"
                  :placeholder="t('submit.pickType')"
                  @update:value="draft.artist.gender = $event"
                />
              </view>
              <view class="field">
                <text class="field-label">{{ t('submit.fieldCountry') }}</text>
                <FieldEditor
                  kind="text"
                  :value="draft.artist.country"
                  :placeholder="t('submit.phCountry')"
                  :maxlength="2"
                  @update:value="draft.artist.country = $event"
                />
              </view>
              <view class="field">
                <text class="field-label">{{ t('submit.fieldDesc') }}</text>
                <FieldEditor
                  kind="textarea"
                  :value="draft.artist.description"
                  :placeholder="t('submit.phOptional')"
                  :maxlength="300"
                  @update:value="draft.artist.description = $event"
                />
              </view>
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
            <!--
              新建偶像 / 新建场馆：**没有「活动详情页」可预览**
              ⇒ 就地渲染一份资料卡（硬套活动详情页会渲染出一个无场次、无艺人的空活动）。
            -->
            <view v-if="draft.target_type === 'artist'" class="card">
              <view class="card-head">
                <text class="card-title">{{ t('submit.previewArtistTitle') }}</text>
              </view>
              <view class="review-block">
                <text class="review-label">{{ t('submit.fieldName') }}</text>
                <text class="review-value">{{ draft.artist.name || t('submit.reviewNoneName') }}</text>
              </view>
              <view class="review-block">
                <text class="review-label">{{ t('submit.fieldTypeGeneric') }}</text>
                <text class="review-value">{{ artistTypeLabel(draft.artist.type) || '-' }}</text>
              </view>
              <view class="review-block">
                <text class="review-label">{{ t('submit.fieldGender') }}</text>
                <text class="review-value">{{ artistGenderLabel(draft.artist.gender) || '-' }}</text>
              </view>
              <view class="review-block">
                <text class="review-label">{{ t('submit.fieldCountry') }}</text>
                <text class="review-value">{{ draft.artist.country || '-' }}</text>
              </view>
              <view class="review-block">
                <text class="review-label">{{ t('submit.fieldDesc') }}</text>
                <text class="review-value">{{ draft.artist.description || '-' }}</text>
              </view>
            </view>

            <view v-else-if="draft.target_type === 'venue'" class="card">
              <view class="card-head">
                <text class="card-title">{{ t('submit.previewVenueTitle') }}</text>
              </view>
              <view class="review-block">
                <text class="review-label">{{ t('submit.fieldVenueName') }}</text>
                <text class="review-value">{{ draft.venue.name || t('submit.reviewNoneName') }}</text>
              </view>
              <view class="review-block">
                <text class="review-label">{{ t('submit.fieldCity') }}</text>
                <text class="review-value">
                  {{ draft.venue.city_label || draft.venue.city || '-' }}
                </text>
              </view>
              <view class="review-block">
                <text class="review-label">{{ t('submit.fieldTypeGeneric') }}</text>
                <text class="review-value">{{ venueTypeLabel(draft.venue.type) || '-' }}</text>
              </view>
              <view class="review-block">
                <text class="review-label">{{ t('submit.fieldAddress') }}</text>
                <text class="review-value">{{ draft.venue.address || '-' }}</text>
              </view>
            </view>

            <view v-else class="card">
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
              <view v-if="draft.target_type === 'artist'" class="review-block">
                <text class="review-label">{{ t('submit.reviewArtist') }}</text>
                <text class="review-value">{{ draft.artist.name || t('submit.reviewNoneName') }}</text>
              </view>
              <view v-if="draft.target_type === 'venue'" class="review-block">
                <text class="review-label">{{ t('submit.reviewVenue') }}</text>
                <text class="review-value">
                  {{ draft.venue.name || t('submit.reviewNoneName') }}
                  <text v-if="draft.venue.city_label" class="review-sub">· {{ draft.venue.city_label }}</text>
                </text>
              </view>
            </view>

            <!--
              证据图：所有情报的必备项。
              ⚠️ 早期版本只有「快速上报」通道有图，结构化通道（真正写进公开库的
              那条）反而没有证据 ⇒ 运营点开一条「加场次」情报屏幕上什么都没有。
            -->
            <view class="card">
              <EvidenceUploader
                v-model="draft.images"
                :max="MAX_IMAGES"
                immediate
                :title="t('submit.evidenceTitle')"
                :hint="t('submit.evidenceHint')"
                @error="onEvidenceError"
              />
              <text v-if="errors.images" class="field-error field-error--block">{{ errors.images }}</text>
            </view>

            <!-- 说明 / 原因 + 来源链接 -->
            <view class="card">
              <ReasonCard
                v-model:reason="draft.note"
                v-model:source-url="draft.source_url"
                :title="t('submit.noteTitle')"
                :error="errors.note"
              />
            </view>

            <view class="card">
              <text class="card-desc">{{ DISCLAIMER_SHORT }}{{ t('submit.contributorNotice') }}</text>
            </view>

            <view class="bottom-spacer" />
          </template>
        </scroll-view>

        <!-- 底部操作条 -->
        <view class="submit-bar">
          <view class="submit-row">
            <template v-if="submitted">
              <view class="btn btn--ghost btn--block">
                <text class="btn-text">{{ t('submit.submitSuccess') }}</text>
              </view>
            </template>
            <template v-else>
              <view v-if="step > 0" class="btn btn--ghost btn--half" @click="prevStep">
                <text class="btn-text">{{ t('submit.prev') }}</text>
              </view>
              <view class="btn btn--primary btn--half" @click="nextStep">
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
          @create="onEntityCreate"
        />
      </template>
    </view>
  </PageLayout>
</template>

<script setup lang="ts">
import { computed, reactive, ref, watch, nextTick } from 'vue'
import { useI18n } from 'vue-i18n'
import { onLoad, onHide } from '@dcloudio/uni-app'
import PageLayout from '@/components/PageLayout/index.vue'
import SubmitSteps from '@/components/SubmitSteps/index.vue'
import SessionFieldCard from '@/components/SessionFieldCard/index.vue'
import VenueFieldCard from '@/components/VenueFieldCard/index.vue'
import FieldEditor from '@/components/FieldEditor/index.vue'
import EntityPicker from '@/components/EntityPicker/index.vue'
import CityPicker from '@/components/CityPicker/index.vue'
import EvidenceUploader from '@/components/EvidenceUploader/index.vue'
import ReasonCard from '@/components/ReasonCard/index.vue'
import { submissionApi } from '@/api/submission'
import { eventApi } from '@/api/event'
import { searchApi } from '@/api/search'
import { useUserStore } from '@/stores/user'
import { getNavBarMetrics } from '@/utils/system'
import { goBackOrTab } from '@/utils/pages'
import { getKv, setKv, removeKv } from '@/utils/kv'
import { savePreviewSnapshot } from '@/utils/submissionPreview'
import { DISCLAIMER_SHORT } from '@/constants/disclaimer'
import { EVENT_TYPE_OPTIONS } from '@/constants/eventMeta'
import { formatCity } from '@/constants/cities'
import {
  ARTIST_GENDER_OPTIONS,
  ARTIST_TYPE_OPTIONS,
  PLACE_TYPE_OPTIONS,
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
  SubmissionSession,
  SubmissionTargetType,
} from '@/types/submission'

const { statusBarHeight } = getNavBarMetrics()
const { t } = useI18n()
const userStore = useUserStore()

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
const DRAFT_KEY = computed(() => `${DRAFT_KEY_PREFIX}:${userStore.user?.id || 0}`)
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
 * `event`：偶像与场馆 → 活动信息 → 演出场次 → 预览提交
 * `event_session`：选择活动 → 场馆 → 演出场次 → 预览提交
 * `artist` / `venue`：填资料 → 预览提交
 */
const STEPS: Record<SubmissionTargetType, { key: string; label: string }[]> = {
  '': [],
  // 信息修正有独立的修正页（pages/profile/correction），不走这个向导。
  correction: [],
  event: [
    { key: 'entities', label: t('submit.stepEntities') },
    { key: 'event', label: t('submit.stepEvent') },
    { key: 'sessions', label: t('submit.stepSessions') },
    { key: 'preview', label: t('submit.stepPreview') },
  ],
  event_session: [
    { key: 'target', label: t('submit.stepTarget') },
    { key: 'entities', label: t('submit.stepEntities') },
    { key: 'sessions', label: t('submit.stepSessions') },
    { key: 'preview', label: t('submit.stepPreview') },
  ],
  artist: [
    { key: 'artist', label: t('submit.stepArtist') },
    { key: 'preview', label: t('submit.stepPreview') },
  ],
  venue: [
    { key: 'venue', label: t('submit.stepVenue') },
    { key: 'preview', label: t('submit.stepPreview') },
  ],
}

/* ── 状态 ──────────────────────────────────────────────────────────── */

function emptyArtist(): DraftArtist {
  return { name: '', sort_name: '', type: '', gender: '', country: '', description: '', avatar_url: '' }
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
    latitude: 0,
    longitude: 0,
  }
}

function emptySession(): DraftSession {
  return {
    session_name: '',
    city: '',
    city_id: '',
    city_label: '',
    country: '',
    venue_index: -1,
    address: '',
    // ⚠️ 默认「待定」而不是「售票中」：
    //   用户报的是一场还没开卖的演出，默认售票中会让活动的聚合有效态直接
    //   变成「售票中」，C 端角标是错的（场次过期判定按状态走）。
    //   「待定」最保守，运营按实际改。
    status: 'TBD',
    // 一个场次默认带一个空时间点（用户填日期即可）
    times: [{ date: '', start_time: '', end_time: '' }],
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
  },
  target: { id: '', title: '' },
  venues: [],
  sessions: [],
  artist: emptyArtist(),
  venue: emptyVenue(),
  note: '',
  source_url: '',
  images: [],
})

const step = ref(0)
const submitting = ref(false)
/** 提交成功后锁住按钮：防止用户连点重复提交（服务端也会拒，但体验差） */
const submitted = ref(false)
/** 滚动区位置：出错时拉回顶部（否则错误横幅在屏幕外） */
const scrollTop = ref(0)
const uploading = ref(false)
/** 正在跳预览（防止连点） */
const previewOpening = ref(false)
/** 偶像头像的上传中状态（与海报分开，避免两个按钮互相锁） */
const avatarUploading = ref(false)
const restored = ref(false)
/**
 * 错误集合。
 *
 * ⚠️ `errors.step` 是**步骤级横幅**，任何一步校验不过都会写它 ——
 *    这样「点下一步没反应」的静默失败在结构上就不可能发生。
 *    其余 key 是字段级的，就地显示在对应卡片上。
 */
const errors = reactive<Record<string, string>>({})
const showNewArtist = ref(false)
const newArtist = reactive<DraftArtist>(emptyArtist())
const showNewVenue = ref(false)
const newVenue = ref<DraftVenue>(emptyVenue())

const cityPickerVisible = ref(false)
const cityPickerSelected = ref('')
/** 正在选城市的对象 */
const cityTarget = ref<{ kind: 'session'; index: number } | { kind: 'new-venue' } | { kind: 'venue' }>(
  { kind: 'venue' },
)

const pickerVisible = ref(false)
const pickerKind = ref<'artist' | 'venue' | 'event'>('artist')
const pickerExcludeIds = ref<string[]>([])
/** EntityPicker 选中的对象要放到哪里 */
const pickerTarget = ref<'artist' | 'venue-list' | 'event'>('artist')

/** 目标活动已有的演出日期（查重用） */
const existingDates = ref<string[]>([])

/**
 * 相似活动（新建活动时按标题搜出来的库里已有活动）。
 *
 * ⚠️ 目的是**防重复建活动**：服务端 apply 建活动不查重，
 *    用户报一个已有的演出就会多一条重复活动。
 */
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
  switch (draft.target_type) {
    case 'event': return t('submit.navEvent')
    case 'event_session': return t('submit.navEventSession')
    case 'artist': return t('submit.navArtist')
    case 'venue': return t('submit.navVenue')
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
const artistTypeOptions = computed(() =>
  ARTIST_TYPE_OPTIONS.map((o) => ({ label: t(o.labelKey), value: o.value })),
)
const genderOptions = computed(() =>
  ARTIST_GENDER_OPTIONS.map((o) => ({ label: t(o.labelKey), value: o.value })),
)

/** 枚举值 → 展示文案（预览卡用：用户填的是枚举 code，不是中文） */
function artistTypeLabel(value: string) {
  return artistTypeOptions.value.find((o) => o.value === value)?.label || ''
}
function artistGenderLabel(value: string) {
  return genderOptions.value.find((o) => o.value === value)?.label || ''
}
function venueTypeLabel(value: string) {
  const hit = PLACE_TYPE_OPTIONS.find((o) => o.value === value)
  return hit ? t(hit.labelKey) : ''
}

/* ── 生命周期 ──────────────────────────────────────────────────────── */

onLoad(async (query) => {
  // ⚠️ 登录门槛（2026-12 补）：结构化情报必须挂到具体用户身上
  //    （要能追溯、要能发星币、要能在「我的上报」里找到）。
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
  let saved = await getKv<DraftSubmission>(DRAFT_KEY.value)
  // 兼容：草稿 key 改成按用户分区之前存的老草稿（submission:draft:v2）
  // ⇒ 找到就搬过来（搬完删掉老的，避免下次又搬）。
  if (!saved) {
    const legacy = await getKv<DraftSubmission>(LEGACY_DRAFT_KEY)
    if (legacy && legacy.target_type) {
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
    if (typeof draft.source_url !== 'string') draft.source_url = ''
    // 旧草稿的场馆/场次没有 city_label ⇒ 补上（否则显示会空）
    for (const v of draft.venues) {
      if (typeof v.city_label !== 'string') v.city_label = ''
    }
    for (const s of draft.sessions) {
      if (typeof s.city_label !== 'string') s.city_label = ''
    }
    step.value = Math.min(saved.step || 0, Math.max(0, (STEPS[saved.target_type] || []).length - 1))
    restored.value = true
  }
  const type = String(query?.type || '') as SubmissionTargetType
  if (type && type !== draft.target_type) {
    draft.target_type = type
    step.value = 0
    if (type === 'event_session' && query?.eventId) {
      await loadTargetEvent(String(query.eventId))
    }
  }
  if (draft.target_type === 'event_session' && draft.target.id) {
    await loadTargetEvent(draft.target.id)
  }
}

onHide(() => {
  void saveDraft()
})

/* ── 草稿 ──────────────────────────────────────────────────────────── */

async function saveDraft() {
  if (!draft.target_type) return
  // 没有实质内容就不存，免得下次进来是空表单
  const hasContent =
    draft.event.title ||
    draft.event.artists.length ||
    draft.venues.length ||
    draft.sessions.length ||
    draft.artist.name ||
    draft.venue.name ||
    draft.note ||
    draft.images.length
  if (!hasContent) return
  draft.step = step.value
  await setKv(DRAFT_KEY.value, JSON.parse(JSON.stringify(draft)))
}

async function discardDraft() {
  await removeKv(DRAFT_KEY.value)
  restored.value = false
  resetDraft()
}

function resetDraft() {
  draft.target_type = ''
  draft.event = { title: '', type: '', description: '', organizer: '', official_url: '', poster_url: '', artists: [] }
  draft.target = { id: '', title: '' }
  draft.venues = []
  draft.sessions = []
  draft.artist = emptyArtist()
  draft.venue = emptyVenue()
  draft.note = ''
  draft.source_url = ''
  draft.images = []
  step.value = 0
  existingDates.value = []
  clearErrors()
}

/* ── 步骤切换 ──────────────────────────────────────────────────────── */

function chooseType(value: SubmissionTargetType) {
  draft.target_type = value
  step.value = 0
  clearErrors()
  void saveDraft()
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
function validateStep(): boolean {
  switch (stepKey.value) {
    case 'entities':
      // 场次要挂场馆 ⇒ 至少备好一个场馆（偶像不是必填）
      if (!draft.venues.length) {
        errors.venues = t('submit.requiredVenueList')
        errors.step = t('submit.requiredVenueList')
      }
      break
    case 'event':
      if (!draft.event.title.trim()) {
        errors.title = t('submit.requiredTitle')
        errors.step = t('submit.requiredTitle')
      }
      if (!draft.event.type) {
        errors.eventType = t('submit.requiredEventType')
        errors.step = errors.eventType
      }
      break
    case 'target':
      if (!draft.target.id) {
        errors.target = t('submit.requiredTarget')
        errors.step = errors.target
      }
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
        if (s.venue_index < 0 || s.venue_index >= draft.venues.length) {
          errors.sessions = t('submit.sessionVenueMissing', { n: no })
          errors.step = errors.sessions
          errors.sessionIndex = String(i)
          break
        }
      }
      break
    }
    case 'artist':
      if (!draft.artist.name.trim()) {
        errors.artistName = t('submit.requiredArtistName')
        errors.step = errors.artistName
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
      // 证据图：所有情报至少给一张，运营才有东西可核实。
      if (!draft.images.length) {
        errors.images = t('submit.requiredEvidence')
        errors.step = errors.images
      }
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
  if (avatarUploading.value) return
  uni.chooseImage({
    count: 1,
    sizeType: ['compressed'],
    sourceType: ['album', 'camera'],
    success(res) {
      const path = res.tempFilePaths?.[0]
      if (!path) return
      avatarUploading.value = true
      submissionApi
        .uploadImage(path)
        .then((url) => {
          draft.artist.avatar_url = url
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

function openArtistPicker() {
  pickerKind.value = 'artist'
  pickerTarget.value = 'artist'
  pickerExcludeIds.value = draft.event.artists.map((a) => a.artist_id).filter(Boolean)
  pickerVisible.value = true
}

function addNewArtist() {
  const name = newArtist.name.trim()
  if (!name) {
    errors.newArtist = t('submit.requiredArtistName')
    return
  }
  // ⚠️ 同名去重：用户可能重复添加同一个偶像，
  //    而服务端 createArtistTx **不查重** ⇒ 会建出两条同名偶像记录。
  const dup = draft.event.artists.find((a) => a.artist_name.trim() === name)
  if (dup) {
    errors.newArtist = t('submit.artistDuplicate', { name })
    return
  }
  const ref: DraftArtistRef = {
    artist_id: '',
    artist_name: name,
    role_type: 'PERFORMER',
    is_new: true,
    new_artist: { ...newArtist, name },
  }
  draft.event.artists.push(ref)
  Object.assign(newArtist, emptyArtist())
  showNewArtist.value = false
  void saveDraft()
}

function removeArtist(index: number) {
  draft.event.artists.splice(index, 1)
  void saveDraft()
}

/* ── 场馆 ──────────────────────────────────────────────────────────── */

function openVenuePicker() {
  pickerKind.value = 'venue'
  pickerTarget.value = 'venue-list'
  pickerExcludeIds.value = draft.venues.map((v) => v.place_id).filter(Boolean)
  pickerVisible.value = true
}

function addNewVenue() {
  const name = newVenue.value.name.trim()
  const address = (newVenue.value.address || '').trim()
  // ⚠️ 校验顺序与表单顺序一致（城市 → 名称 → 地址）。
  //    地址必填：场馆的唯一键是「名称 + 城市」，同名场馆靠地址区分；
  //    没有地址的话运营无法判断这是不是同一个场馆，只能退回。
  if (!newVenue.value.city) {
    errors.newVenueCity = t('submit.requiredVenueCity')
    errors.newVenue = t('submit.requiredVenueCity')
    return
  }
  if (!name) {
    errors.newVenueName = t('submit.requiredVenueName')
    errors.newVenue = t('submit.requiredVenueName')
    return
  }
  if (!address) {
    errors.newVenueAddress = t('submit.requiredVenueAddress')
    errors.newVenue = t('submit.requiredVenueAddress')
    return
  }
  const ref: DraftVenueRef = {
    place_id: '',
    name,
    city: newVenue.value.city,
    city_id: newVenue.value.city_id,
    city_label: newVenue.value.city_label,
    country: newVenue.value.country,
    type: newVenue.value.type,
    address,
    latitude: newVenue.value.latitude,
    longitude: newVenue.value.longitude,
    is_new: true,
  }
  draft.venues.push(ref)
  newVenue.value = emptyVenue()
  showNewVenue.value = false
  void saveDraft()
}

function removeVenue(index: number) {
  draft.venues.splice(index, 1)
  // 场次按下标引用 ⇒ 删掉一个场馆后，下标要整体前移，否则会指错场馆
  for (const s of draft.sessions) {
    if (s.venue_index === index) {
      s.venue_index = -1
    } else if (s.venue_index > index) {
      s.venue_index -= 1
    }
  }
  void saveDraft()
}

/* ── 目标活动 ──────────────────────────────────────────────────────── */

function openEventPicker() {
  pickerKind.value = 'event'
  pickerTarget.value = 'event'
  pickerExcludeIds.value = draft.target.id ? [draft.target.id] : []
  pickerVisible.value = true
}

async function loadTargetEvent(id: string) {
  try {
    const detail = await eventApi.detail(Number(id))
    draft.target.id = String(id)
    draft.target.title = detail.title || ''
    existingDates.value = collectDates(detail)
  } catch (e) {
    console.warn('[submit-detail] 加载目标活动失败', e)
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

/* ── 城市 / 场馆选择 ───────────────────────────────────────────────── */

/** 从场次卡打开城市选择器 */
function openSessionCityPicker(index: number) {
  cityTarget.value = { kind: 'session', index }
  cityPickerSelected.value = draft.sessions[index]?.city_label || ''
  cityPickerVisible.value = true
}

/** 新建场馆（清单里的）打开城市选择器 */
function openNewVenueCityPicker() {
  cityTarget.value = { kind: 'new-venue' }
  cityPickerSelected.value = newVenue.value.city_label
  cityPickerVisible.value = true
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
      // 场次名默认城市名（用户没自己起名时才填）——
      // 与「选场馆自动带城市」的路径保持一致，两条路都会走到这里。
      if (!s.session_name) s.session_name = payload.name
    }
  } else if (target.kind === 'new-venue') {
    newVenue.value.city = payload.code || payload.name
    newVenue.value.city_id = payload.id || ''
    newVenue.value.city_label = payload.name
    if (payload.iso) newVenue.value.country = payload.iso
  } else {
    draft.venue.city = payload.code || payload.name
    draft.venue.city_id = payload.id || ''
    draft.venue.city_label = payload.name
    if (payload.iso) draft.venue.country = payload.iso
  }
  void saveDraft()
}

function onEntityPick(payload: { id: string; name: string; subtitle: string; raw: any }) {
  if (pickerTarget.value === 'artist') {
    draft.event.artists.push({
      artist_id: payload.id,
      artist_name: payload.name,
      role_type: 'PERFORMER',
      is_new: false,
      new_artist: emptyArtist(),
    })
  } else if (pickerTarget.value === 'venue-list') {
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
    draft.venues.push(ref)
  } else if (pickerTarget.value === 'event') {
    draft.target.id = payload.id
    draft.target.title = payload.name
    void loadTargetEvent(payload.id)
  }
  void saveDraft()
}

/**
 * 用户在选择器里点了「新建」。
 *
 * keyword 是他在搜索框里输入的内容（弹层里搜过一次、确认库里没有），
 * 这里**直接预填**新建表单 ⇒ 不用把名字再手打一遍（= 少搜一次）。
 */
function onEntityCreate(keyword = '') {
  if (pickerTarget.value === 'artist') {
    showNewArtist.value = true
    if (keyword) newArtist.name = keyword
  } else if (pickerTarget.value === 'venue-list') {
    showNewVenue.value = true
    if (keyword) newVenue.value.name = keyword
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

function toPayloadSession(s: DraftSession): SubmissionSession {
  return {
    session_name: s.session_name.trim(),
    address: s.address.trim() || undefined,
    city: s.city,
    country: s.country || '',
    status: s.status || 'TBD',
    venue_index: s.venue_index,
    // ⚠️ 多个时间点：一场多日期（三晚连演 = 1 场 3 时间点），
    //    与 event_sessions + event_times 的数据模型一致。
    //    没填日期的时间点直接丢掉（服务端要求至少一个有效时间点）。
    times: s.times
      .filter((tm) => !!tm.date)
      .map((tm) => ({
        event_date: tm.date,
        start_time: tm.start_time || undefined,
        end_time: tm.end_time || undefined,
      })),
  }
}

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
        is_new: a.is_new || undefined,
        new_artist: a.is_new
          ? {
              name: a.new_artist.name.trim(),
              sort_name: a.new_artist.sort_name.trim(),
              type: a.new_artist.type,
              gender: a.new_artist.gender,
              country: a.new_artist.country.trim().toUpperCase(),
              description: a.new_artist.description.trim(),
            }
          : undefined,
      })),
    }
    payload.venues = toPayloadVenues()
    payload.sessions = draft.sessions.map(toPayloadSession)
  } else if (draft.target_type === 'event_session') {
    payload.target = { type: 'event', id: draft.target.id, title: draft.target.title }
    payload.venues = toPayloadVenues()
    payload.sessions = draft.sessions.map(toPayloadSession)
  } else if (draft.target_type === 'artist') {
    payload.artist = {
      name: draft.artist.name.trim(),
      sort_name: draft.artist.sort_name.trim(),
      type: draft.artist.type,
      gender: draft.artist.gender,
      country: draft.artist.country.trim().toUpperCase(),
      description: draft.artist.description.trim(),
      avatar_url: draft.artist.avatar_url,
    }
  } else if (draft.target_type === 'venue') {
    payload.venue = {
      name: draft.venue.name.trim(),
      city_id: draft.venue.city_id,
      city: draft.venue.city,
      country: draft.venue.country.trim().toUpperCase(),
      type: draft.venue.type,
      address: draft.venue.address.trim(),
      latitude: draft.venue.latitude || 0,
      longitude: draft.venue.longitude || 0,
    }
  }
  payload.note = draft.note.trim()
  payload.source_url = draft.source_url.trim()
  return payload
}

async function submit() {
  if (submitting.value || submitted.value) return
  clearErrors()
  submitting.value = true
  try {
    const payload = buildPayload()
    await submissionApi.create({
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
    submitted.value = true
    uni.showToast({ title: t('submit.submitSuccess'), icon: 'success' })
    setTimeout(() => {
      goBackOrTab('/pages/profile/submissions')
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

function goBack() {
  void saveDraft()
  goBackOrTab('/pages/profile/index')
}

function goQuickSubmit() {
  void saveDraft()
  uni.navigateTo({ url: '/pages/event/submit' })
}
</script>

<style scoped>
.page {
  min-height: 100vh;
  background: #f5f5f5;
  display: flex;
  flex-direction: column;
}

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

.nav-placeholder {
  width: 40rpx;
}

.scroll-body {
  flex: 1;
  padding: 20rpx 24rpx 0;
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

.quick-link {
  padding-top: 8rpx;
}

.quick-link-text {
  font-size: 26rpx;
  color: #fea500;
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
  height: 60rpx;
}

.submit-bar {
  padding: 18rpx 24rpx calc(18rpx + env(safe-area-inset-bottom));
  background: #fff;
  box-shadow: 0 -8rpx 24rpx rgba(0, 0, 0, 0.06);
}

.submit-row {
  display: flex;
  gap: 16rpx;
}
</style>
