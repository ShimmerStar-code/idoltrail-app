<!--
  SearchInput  共用搜索框（偶像页 / 情报向导的实体选择器 共用）
  ─────────────────────────────────────────────
  为什么抽成组件：
    「情报上报 - 新建活动」里挑参演偶像时，搜索框要和**偶像页**长得一样、
    行为也一样（回车搜索 / 聚焦即用 / 可清除），否则用户每进一处就要重新适应。
    ⇒ 抽一个组件，两边共用同一份 DOM 与样式。

  ⚠️ 输入框必须**常驻** DOM（不能用 v-if 移除它）：
     App 端原生 EditText 的视图不会被立刻回收，
     残留的原生控件继续吃掉整条搜索框区域的点击 →
     既没有 focus 事件、也点不到下面的热区，搜索框直接变成死区。
     ⇒ 本组件内部只对「清除按钮」做条件渲染，input 永远存在。

  props:
    modelValue  当前关键词
    placeholder 占位文案
    active      高亮态（聚焦/有内容时用品牌橙）
    focus       是否强制聚焦（偶像页用它保持焦点）
    showClear   是否显示清除按钮

  emits:
    update:modelValue  关键词变化
    focus              获得焦点
    input              关键词变化（与 update:modelValue 同时触发，且在其之后）
    confirm            回车
    clear              点清除
-->
<template>
  <view class="search-bar" :class="{ 'search-bar--active': active }">
    <uni-icons type="search" size="18" color="#d99a00" />
    <input
      class="search-input"
      :value="modelValue"
      :placeholder="placeholder"
      placeholder-class="search-placeholder-cls"
      :focus="focus"
      confirm-type="search"
      @input="onInput"
      @focus="$emit('focus')"
      @confirm="$emit('confirm')"
    />
    <text v-if="showClear" class="search-close" @click="$emit('clear')">✕</text>
  </view>
</template>

<script setup lang="ts">
withDefaults(
  defineProps<{
    modelValue: string
    placeholder?: string
    active?: boolean
    focus?: boolean
    showClear?: boolean
  }>(),
  {
    placeholder: '',
    active: false,
    focus: false,
    showClear: false,
  },
)

const emit = defineEmits<{
  (e: 'update:modelValue', v: string): void
  (e: 'focus'): void
  (e: 'input', v: string): void
  (e: 'confirm'): void
  (e: 'clear'): void
}>()

/**
 * uni-app 的 input 事件在类型层是 DOM 的 InputEvent（detail 是 number），
 * 但运行时 detail.value 才是字符串。这里统一收口。
 */
type InputEvt = Event | { detail: { value: string | number } }

function onInput(e: InputEvt) {
  const raw = (e as { detail?: { value?: unknown } })?.detail?.value
  const v = raw === undefined || raw === null ? '' : String(raw)
  // ⚠️ 顺序：**先**更新 modelValue，**再**抛 input。
  //    父组件的 input 回调里会读当前关键词（防抖搜索），
  //    若顺序反了，它读到的是上一轮的值 ⇒ 搜索的永远是上一个词。
  emit('update:modelValue', v)
  emit('input', v)
}
</script>

<!--
  placeholder-class 由框架渲染到原生 input 内部，
  **不会带 scoped 的 data-v 属性** ⇒ 这条规则必须写在非 scoped 样式块里，
  否则写了也不生效（占位文案会退回系统默认灰）。
-->
<style>
.search-placeholder-cls {
  color: rgba(102, 102, 102, 1);
}
</style>

<style scoped>
/*
  可见度：白底 + #ececec 细边框在屏幕上几乎看不见（用户反馈
  「搜索框太低调，都看不见」）。浅灰底也只是亮度差 2%，依旧偏淡。
  改用品牌橙淡底 + 橙色描边 —— 色相差比亮度差更容易被一眼看到。
*/
.search-bar {
  position: relative;
  background: rgba(254, 165, 0, 0.12);
  border-radius: 44rpx;
  border: 1rpx solid rgba(254, 165, 0, 0.3);
  box-shadow: 0 8rpx 24rpx 0 rgba(254, 165, 0, 0.12);
  display: flex;
  align-items: center;
  gap: 12rpx;
  padding: 16rpx 30rpx;
}
.search-bar--active {
  background: #fff;
  border-color: rgba(254, 165, 0, 1);
  box-shadow: 0 8rpx 24rpx 0 rgba(254, 165, 0, 0.22);
}
.search-input {
  flex: 1;
  font-size: 26rpx;
  color: #111;
  background: transparent;
}
.search-close {
  font-size: 30rpx;
  color: #999;
  padding: 0 8rpx;
  flex-shrink: 0;
}
</style>
