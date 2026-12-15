<!--
  FieldEditor  单个字段的编辑器（情报类提交共用）
  ─────────────────────────────────────
  一个字段的编辑器就这几种形态，全部收敛在这里：
    text / textarea / number  → 输入框
    enum                     → 下拉（options 由外部给）
    city                     → 只读行，点开 CityPicker（外部处理）
    date / time              → 原生 picker
    venue                    → 只读行，点开 EntityPicker（外部处理）

  ⚠️ **值一律是 string**：载荷里的 new_value 就是字符串
     （服务端按字段语义解析），编辑器不做类型转换，
     免得「编辑器转一次、服务端再转一次」两处口径打架。

  ⚠️ city / venue 这两类是**引用型**：
     值是主键（region.id / place.id），显示要用另一个字符串
     ⇒ 走 valueLabel（显示名）；没有 valueLabel 时退化成显示值本身。

  props:
    kind        字段类型
    value       当前值（string）
    valueLabel  显示名（引用型字段用）
    options     enum 类型的选项 [{ label, value }]
    placeholder 占位文案
    maxlength   文本最大长度
    disabled    置灰
    row         true = 只读行（配合 kind=city/venue）
    error       错误提示

  emits:
    update:value
    pick-city
    pick-venue
-->
<template>
  <view class="fe">
    <!-- 文本 -->
    <input
      v-if="kind === 'text' || kind === 'number'"
      class="fe-input"
      :value="value"
      :placeholder="placeholder"
      placeholder-class="fe-ph"
      :maxlength="maxlength"
      :disabled="disabled"
      @input="onInput"
    />

    <!-- 多行文本 -->
    <textarea
      v-else-if="kind === 'textarea'"
      class="fe-textarea"
      :value="value"
      :placeholder="placeholder"
      placeholder-class="fe-ph"
      :maxlength="maxlength"
      :disabled="disabled"
      @input="onInput"
    />

    <!-- 枚举下拉 -->
    <picker
      v-else-if="kind === 'enum'"
      :range="optionLabels"
      :value="optionIndex"
      :disabled="disabled"
      @change="onOptionChange"
    >
      <view class="fe-row" :class="{ 'fe-row--disabled': disabled }">
        <text class="fe-value" :class="{ 'fe-value--ph': !value }">
          {{ enumLabel || placeholder }}
        </text>
        <uni-icons type="right" size="8" color="#999" />
      </view>
    </picker>

    <!-- 日期 / 时间 -->
    <picker
      v-else-if="kind === 'date'"
      mode="date"
      :value="value"
      start="2000-01-01"
      :disabled="disabled"
      @change="onPickerChange"
    >
      <view class="fe-row" :class="{ 'fe-row--disabled': disabled }">
        <text class="fe-value" :class="{ 'fe-value--ph': !value }">
          {{ value || placeholder }}
        </text>
        <uni-icons type="right" size="8" color="#999" />
      </view>
    </picker>
    <picker
      v-else-if="kind === 'time'"
      mode="time"
      :value="value"
      :disabled="disabled"
      @change="onPickerChange"
    >
      <view class="fe-row" :class="{ 'fe-row--disabled': disabled }">
        <text class="fe-value" :class="{ 'fe-value--ph': !value }">
          {{ value || placeholder }}
        </text>
        <uni-icons type="right" size="8" color="#999" />
      </view>
    </picker>

    <!-- 城市（引用型：值 = region.id，显示名走 valueLabel） -->
    <view
      v-else-if="kind === 'city'"
      class="fe-row fe-row--tap"
      :class="{ 'fe-row--disabled': disabled }"
      @click="onPickCity"
    >
      <text class="fe-value" :class="{ 'fe-value--ph': !display }">
        {{ display || placeholder }}
      </text>
      <uni-icons type="right" size="8" color="#999" />
    </view>

    <!-- 场馆（引用型：值 = place.id） -->
    <view
      v-else-if="kind === 'venue'"
      class="fe-row fe-row--tap"
      :class="{ 'fe-row--disabled': disabled }"
      @click="onPickVenue"
    >
      <text class="fe-value" :class="{ 'fe-value--ph': !display }">
        {{ display || placeholder }}
      </text>
      <uni-icons type="right" size="8" color="#999" />
    </view>

    <text v-if="error" class="fe-error">{{ error }}</text>
  </view>
</template>

<script setup lang="ts">
import { computed } from 'vue'

export type FieldEditorKind =
  | 'text'
  | 'textarea'
  | 'number'
  | 'enum'
  | 'city'
  | 'date'
  | 'time'
  | 'venue'

export interface FieldEditorOption {
  label: string
  value: string
}

const props = withDefaults(
  defineProps<{
    kind: FieldEditorKind
    value: string
    valueLabel?: string
    options?: FieldEditorOption[]
    placeholder?: string
    maxlength?: number
    disabled?: boolean
    error?: string
  }>(),
  {
    valueLabel: '',
    options: () => [],
    placeholder: '',
    maxlength: 200,
    disabled: false,
    error: '',
  },
)

const emit = defineEmits<{
  (e: 'update:value', v: string): void
  (e: 'pick-city'): void
  (e: 'pick-venue'): void
}>()

/**
 * uni-app 的 input/textarea 事件在类型层是 DOM 的 InputEvent（detail 是 number），
 * 但运行时 detail.value 才是字符串。这里统一收口。
 */
type InputEvt = Event | { detail: { value: string | number } }

function inputValue(e: InputEvt): string {
  const v = (e as { detail?: { value?: unknown } })?.detail?.value
  return v === undefined || v === null ? '' : String(v)
}

const optionLabels = computed(() => props.options.map((o) => o.label))

/** picker 的 value 不能是 -1（没有这一项），没选中时给 0。 */
const optionIndex = computed(() => {
  const i = props.options.findIndex((o) => o.value === props.value)
  return i < 0 ? 0 : i
})

/**
 * 枚举字段的显示文本：**显示选项名，不显示底层 code**。
 *
 * ⚠️ 为什么：值是英文 code（CONCERT / TBD / Person），
 *    而下拉框里显示的是中文/本地化名称（演唱会 / 待定 / 个人）⇒
 *    收起状态下显示 code、下拉展开显示名称 ⇒ 两处对不上，
 *    用户以为点开后才是真名。统一显示选项名即可。
 *
 * 兜底顺序：选项名 → valueLabel（外部给的当前值标签）→ 原值。
 * 找不到对应选项时（旧 code / 服务端脏数据）不至于空白。
 */
const enumLabel = computed(() => {
  if (!props.value) return ''
  const hit = props.options.find((o) => o.value === props.value)
  if (hit) return hit.label
  return props.valueLabel || props.value
})

/** 引用型字段的显示：有显示名用显示名，否则显示值本身。 */
const display = computed(() => props.valueLabel || props.value)

function onInput(e: InputEvt) {
  emit('update:value', inputValue(e))
}

function onOptionChange(e: { detail: { value: string | number } }) {
  const opt = props.options[Number(e.detail.value)]
  if (opt) emit('update:value', opt.value)
}

function onPickerChange(e: { detail: { value: string } }) {
  emit('update:value', e.detail.value)
}

function onPickCity() {
  if (props.disabled) return
  emit('pick-city')
}

function onPickVenue() {
  if (props.disabled) return
  emit('pick-venue')
}
</script>

<style scoped>
.fe {
  width: 100%;
}

.fe-input {
  width: 100%;
  height: 88rpx;
  padding: 0 20rpx;
  background: #f7f7f7;
  border-radius: 16rpx;
  font-size: 26rpx;
  color: #333;
}

.fe-textarea {
  width: 100%;
  height: 200rpx;
  padding: 20rpx;
  background: #f7f7f7;
  border-radius: 16rpx;
  font-size: 26rpx;
  color: #333;
  line-height: 1.6;
}

.fe-ph {
  color: #bbb;
  font-size: 26rpx;
}

.fe-row {
  display: flex;
  align-items: center;
  justify-content: space-between;
  min-height: 76rpx;
  padding: 0 20rpx;
  background: #f7f7f7;
  border-radius: 16rpx;
}

.fe-row--tap:active {
  background: #efefef;
}

.fe-row--disabled {
  opacity: 0.5;
}

.fe-value {
  flex: 1;
  font-size: 26rpx;
  color: #333;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.fe-value--ph {
  color: #bbb;
}

.fe-error {
  display: block;
  margin-top: 10rpx;
  font-size: 24rpx;
  color: #f36c6c;
}
</style>
