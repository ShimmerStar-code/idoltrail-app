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
import { useI18n } from 'vue-i18n'
const { locale } = useI18n()
const props = withDefaults(defineProps<{ value: string; placeholder?: string }>(), { placeholder: '' })
const emit = defineEmits<{ (e: 'update:value', value: string): void }>()
const countries = ref<RegionItem[]>([])
const displayCountry = (country: RegionItem) => {
  const localizedName = locale.value === 'zh-Hans' ? country.name_zh
    : locale.value === 'ja' ? country.name_ja
    : locale.value === 'ko' ? country.name_ko
    : country.name_en
  return localizedName || country.display_name || country.name_en || country.name
}
const sortedCountries = computed(() => [...countries.value].sort((a, b) =>
  displayCountry(a).localeCompare(displayCountry(b), locale.value === 'zh-Hans' ? 'zh' : locale.value)
))
const countryLabels = computed(() => sortedCountries.value.map(displayCountry))
const selectedIndex = computed(() => Math.max(0, sortedCountries.value.findIndex((country) => country.iso === props.value)))
const displayValue = computed(() => {
  const country = countries.value.find((item) => item.iso === props.value)
  return country ? displayCountry(country) : props.value
})
onMounted(async () => {
  try {
    const firstPage = await regionApi.listCountries(1, 100)
    const list = [...(firstPage.list || [])]
    for (let page = 2; list.length < firstPage.total; page += 1) {
      const nextPage = await regionApi.listCountries(page, 100)
      if (!nextPage.list?.length) break
      list.push(...nextPage.list)
    }
    // GeoNames uses HK/MO for these territories, while our region tree keeps
    // them under China rather than as Country rows.
    const territories = await Promise.allSettled([
      regionApi.search('Hong Kong', 1, 20),
      regionApi.search('Macao', 1, 20),
    ])
    const extras = territories.flatMap((result) => result.status === 'fulfilled'
      ? (result.value.list || []).filter((region) => region.iso === 'HK' || region.iso === 'MO')
      : [])
    const byISO = new Map<string, RegionItem>()
    for (const country of [...list, ...extras]) {
      if (country.iso) byISO.set(country.iso.toUpperCase(), country)
    }
    countries.value = [...byISO.values()]
  } catch (error) {
    console.warn('[CountryPickerField] 国家列表加载失败', error)
  }
})
function onChange(event: { detail: { value: string | number } }) {
  const country = sortedCountries.value[Number(event.detail.value)]
  if (country?.iso) emit('update:value', country.iso.toUpperCase())
}
</script>
<style scoped>
.country-field { min-height: 76rpx; display: flex; align-items: center; justify-content: space-between; padding: 0 20rpx; border: 1rpx solid #e8e8e8; border-radius: 12rpx; background: #fff; color: #333; font-size: 25rpx; }
.placeholder { color: #aaa; }
</style>
