<template>
  <picker :range="countryLabels" :value="selectedIndex" @change="onChange">
    <view class="country-field">
      <text :class="{ placeholder: !displayValue }">{{ displayValue || placeholder }}</text>
      <uni-icons type="right" size="8" color="#999" />
    </view>
  </picker>
</template>
<script setup lang="ts">
import { computed, onMounted, ref } from 'vue'
import { regionApi, type RegionItem } from '@/api/region'
const props = withDefaults(defineProps<{ value: string; placeholder?: string }>(), { placeholder: '' })
const emit = defineEmits<{ (e: 'update:value', value: string): void }>()
const countries = ref<RegionItem[]>([])
const countryLabels = computed(() => countries.value.map((country) => country.name))
const selectedIndex = computed(() => Math.max(0, countries.value.findIndex((country) => country.iso === props.value)))
const displayValue = computed(() => countries.value.find((country) => country.iso === props.value)?.name || props.value)
onMounted(async () => {
  try {
    const firstPage = await regionApi.listCountries(1, 100)
    const list = [...(firstPage.list || [])]
    for (let page = 2; list.length < firstPage.total; page += 1) {
      const nextPage = await regionApi.listCountries(page, 100)
      if (!nextPage.list?.length) break
      list.push(...nextPage.list)
    }
    countries.value = list.filter((country) => country.iso).sort((a, b) => a.name.localeCompare(b.name))
  } catch (error) {
    console.warn('[CountryPickerField] 国家列表加载失败', error)
  }
})
function onChange(event: { detail: { value: string | number } }) {
  const country = countries.value[Number(event.detail.value)]
  if (country?.iso) emit('update:value', country.iso.toUpperCase())
}
</script>
<style scoped>
.country-field { min-height: 76rpx; display: flex; align-items: center; justify-content: space-between; padding: 0 20rpx; border: 1rpx solid #e8e8e8; border-radius: 12rpx; background: #fff; color: #333; font-size: 25rpx; }
.placeholder { color: #aaa; }
</style>
