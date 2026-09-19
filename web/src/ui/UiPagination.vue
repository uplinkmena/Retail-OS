<template>
  <nav class="ui-pagination" :aria-label="$t('ترقيم الصفحات')">
    <span class="sm t-2 num">{{ (count ? `${offset + 1}–${offset + count}` : '0') + (total !== undefined ? ` ${$t('من')} ${total}` : '') }}</span>
    <div class="row">
      <UiButton size="sm" variant="outline" :icon="rtl ? 'chevron-right' : 'chevron-left'" :disabled="offset === 0" :aria-label="$t('السابق')" @click="$emit('change', Math.max(0, offset - limit))" />
      <UiButton size="sm" variant="outline" :icon="rtl ? 'chevron-left' : 'chevron-right'" :disabled="count < limit" :aria-label="$t('التالي')" @click="$emit('change', offset + limit)" />
    </div>
  </nav>
</template>
<script setup lang="ts">
import UiButton from './UiButton.vue';
import { isRtl } from '../i18n';
const rtl = isRtl;
defineProps<{ offset: number; limit: number; count: number; total?: number }>();
defineEmits(['change']);
</script>
<style>
.ui-pagination{display:flex;align-items:center;justify-content:space-between;gap:12px;width:100%}
</style>
