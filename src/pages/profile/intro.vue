<template>
  <PageLayout>
    <view class="page">
      <view class="nav" :style="{ paddingTop: statusBarHeight + 'px' }">
        <view class="back" role="button" :aria-label="t('common.back')" @tap="goBack">
          <uni-icons type="left" :size="22" color="#213636" />
        </view>
        <text class="nav-title">{{ t('intro.title') }}</text>
      </view>

      <scroll-view scroll-y class="scroll-body">
        <view class="content">
          <view class="hero">
            <image class="concert" src="/static/intro/concert.svg" mode="widthFix" aria-hidden="true" />
            <view class="hero-copy">
              <text class="headline">{{ t('intro.headline') }}</text>
              <text class="tagline">{{ t('intro.tagline') }}</text>
            </view>
          </view>

          <view class="section">
            <text class="heading">{{ t('intro.sources') }}</text>
            <view class="flow">
              <view class="step">
                <image class="symbol" src="/static/intro/tips.svg" mode="aspectFit" aria-hidden="true" />
                <text>{{ t('intro.fans') }}</text>
              </view>
              <text class="operator">+</text>
              <view class="step">
                <image class="symbol" src="/static/intro/search.svg" mode="aspectFit" aria-hidden="true" />
                <text>{{ t('intro.ai') }}</text>
              </view>
              <text class="operator">→</text>
              <view class="step">
                <image class="symbol" src="/static/intro/review.svg" mode="aspectFit" aria-hidden="true" />
                <text>{{ t('intro.review') }}</text>
              </view>
            </view>
          </view>

          <view class="section subscription">
            <view class="subscription-copy">
              <text class="heading">{{ t('intro.subscriptions') }}</text>
              <text class="description">{{ t('intro.updates') }}</text>
            </view>
            <image class="bell" src="/static/intro/bell.svg" mode="aspectFit" aria-hidden="true" />
          </view>

          <view class="section">
            <text class="heading">{{ t('intro.reminders') }}</text>
            <view class="timeline">
              <view v-for="point in reminders" :key="point.time" class="milestone">
                <text class="time">{{ t(point.time) }}</text>
                <view class="dot" />
                <text>{{ t(point.type) }}</text>
              </view>
            </view>
            <text class="hint">{{ t('intro.hint') }}</text>
          </view>

          <view class="ticket-note">
            <uni-icons type="info-filled" color="#b66b27" :size="19" />
            <view class="ticket-copy">
              <text class="ticket-title">{{ t('intro.tickets') }}</text>
              <text class="ticket-detail">{{ t('intro.purchase') }}</text>
            </view>
          </view>
        </view>
      </scroll-view>
    </view>
  </PageLayout>
</template>

<script setup lang="ts">
import { useI18n } from 'vue-i18n'
import PageLayout from '@/components/PageLayout/index.vue'
import { goBackOrTab } from '@/utils/pages'
import { getNavBarMetrics } from '@/utils/system'

defineOptions({ name: 'ProductIntro' })

const { t } = useI18n()
const { statusBarHeight } = getNavBarMetrics()
const reminders = [
  { time: 'intro.day', type: 'intro.push' },
  { time: 'intro.hour', type: 'intro.push' },
  { time: 'intro.minutes', type: 'intro.alarm' },
]

function goBack() {
  goBackOrTab('/pages/profile/index')
}
</script>

<style scoped>
.page {
  height: 100vh;
  overflow: hidden;
  display: flex;
  flex-direction: column;
  color: #213636;
  background: #fff;
}
.nav {
  display: flex;
  align-items: center;
  padding-left: 8rpx;
  flex-shrink: 0;
}
.back {
  width: 44px;
  height: 44px;
  display: flex;
  align-items: center;
  justify-content: center;
}
.nav-title, .heading {
  font-size: 34rpx;
  line-height: 1.4;
  font-weight: 700;
}
/* 内层滚动：页面本身不滚（双滚动会让手势被两套容器抢走 ⇒ 滑动卡住/误点） */
.scroll-body { flex: 1; height: 0; min-height: 0; overflow: hidden; }
.content {
  max-width: 560px;
  margin: 0 auto;
  padding: 18rpx 30rpx calc(40rpx + env(safe-area-inset-bottom));
}
.hero {
  position: relative;
  overflow: hidden;
  border-radius: 32rpx;
  background: linear-gradient(115deg, #bcf6eb, #e5fbdc 54%, #fff0bc);
}
.concert {
  position: absolute;
  bottom: 0;
  right: 0;
  width: 46%;
  height: auto;
}
.hero-copy {
  position: relative;
  width: 48%;
  min-height: 212rpx;
  padding: 34rpx 0 34rpx 32rpx;
  display: flex;
  flex-direction: column;
  justify-content: center;
}
.headline {
  color: #144d45;
  font-size: 44rpx;
  font-weight: 800;
  line-height: 1.3;
}
.tagline, .description {
  display: block;
  margin-top: 12rpx;
  font-size: 28rpx;
  line-height: 1.6;
  color: #506262;
}
.tagline { max-width: 322rpx; font-size: 26rpx; color: #38625d; }
.section { margin: 0 10rpx; padding: 36rpx 0; }
.section + .section { border-top: 1px solid #edf1f0; }
.flow, .timeline {
  display: flex;
  text-align: center;
  margin-top: 26rpx;
  color: #435556;
  font-size: 26rpx;
  line-height: 1.4;
}
.step, .milestone {
  flex: 1;
  display: flex;
  flex-direction: column;
  align-items: center;
}
.symbol { width: 88rpx; height: 88rpx; margin-bottom: 12rpx; }
.operator { color: #80a6a0; font-size: 38rpx; line-height: 88rpx; }
.subscription { display: flex; align-items: center; }
.subscription-copy, .ticket-copy { flex: 1; }
.bell { width: 144rpx; height: 144rpx; margin-left: 30rpx; }
.timeline { position: relative; }
.timeline::before {
  content: '';
  position: absolute;
  left: 16.67%;
  right: 16.67%;
  top: 53rpx;
  height: 4rpx;
  background: linear-gradient(90deg, #6bd4c1 50%, #ffac98);
}
.time { font-size: 30rpx; line-height: 38rpx; color: #137c6b; font-weight: 700; }
.dot {
  position: relative;
  width: 16rpx;
  height: 16rpx;
  margin: 9rpx 0;
  border-radius: 50%;
  background: #27b69e;
  box-shadow: 0 0 0 5rpx #dcf8f0;
}
.milestone:last-child .time { color: #bd523e; }
.milestone:last-child .dot { background: #f77d62; box-shadow: 0 0 0 5rpx #ffebe5; }
.hint { display: block; margin-top: 24rpx; font-size: 24rpx; line-height: 1.6; color: #687978; }
.ticket-note {
  display: flex;
  align-items: flex-start;
  padding: 26rpx;
  background: #fff6e8;
  border-radius: 24rpx;
  color: #754821;
  line-height: 1.5;
}
.ticket-copy { margin-left: 14rpx; }
.ticket-title { display: block; font-weight: 700; font-size: 28rpx; }
.ticket-detail { display: block; margin-top: 6rpx; font-size: 26rpx; }
</style>
