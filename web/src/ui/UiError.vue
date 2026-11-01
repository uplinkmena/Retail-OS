<template>
  <div class="ui-error" role="alert">
    <UiIcon name="alert" :size="20" class="ui-error-icon" />
    <div class="ui-error-body">
      <h3>{{ title || $t('تعذّر تحميل البيانات') }}</h3>
      <p class="t-2 sm">{{ text || (onThisPc ? $t('مقدرناش نجيب البيانات دلوقتي. استنى ثواني وجرّب تاني.') : $t('حدث خطأ أثناء الاتصال بالخادم. تحقق من اتصالك ثم أعد المحاولة.')) }}</p>
      <p v-if="requestId" class="caption t-3">{{ $t('مرجع الطلب:') }} <span class="mono ltr">{{ requestId }}</span></p>
      <div class="row" style="margin-top:8px"><UiButton size="sm" icon="refresh" @click="$emit('retry')">{{ $t('إعادة المحاولة') }}</UiButton><slot /></div>
    </div>
  </div>
</template>
<script setup lang="ts">
import UiIcon from './UiIcon.vue';
import UiButton from './UiButton.vue';
// the Windows program (its own system on 127.0.0.1) never blames the network: see ON_THIS_PC in api.ts
const onThisPc = typeof location !== 'undefined' && /^(127\.0\.0\.1|\[::1\])$/.test(location.hostname);
defineProps<{ title?: string; text?: string; requestId?: string }>();
defineEmits(['retry']);
</script>
<style>
.ui-error{display:flex;gap:12px;padding:16px 18px;border:1px solid color-mix(in srgb,var(--bad) 35%,var(--line));border-radius:var(--r-3);background:var(--bad-soft)}
.ui-error-icon{color:var(--bad);margin-top:3px;flex:none}
.ui-error-body{display:flex;flex-direction:column;gap:4px}
.ui-error-body h3{font-family:var(--display);font-size:17px}
</style>
