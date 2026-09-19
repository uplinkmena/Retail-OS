<template>
  <div class="ui-secret" role="region" :aria-label="$t('سر يُعرض مرة واحدة')">
    <div class="ui-secret-head"><UiIcon name="lock" :size="14" /><strong>{{ title || $t('يُعرض مرة واحدة فقط') }}</strong></div>
    <p class="sm t-2">{{ text || $t('انسخه الآن واحفظه في مكان آمن. لن تستطيع رؤيته مرة أخرى، ويمكنك إنشاء آخر في أي وقت.') }}</p>
    <UiCopy :value="secret" block />
    <label class="ui-secret-ack"><input type="checkbox" v-model="ack" @change="$emit('acknowledge', ack)" /> {{ $t('نسختُ السر وحفظته') }}</label>
  </div>
</template>
<script setup lang="ts">
import { ref } from 'vue';
import UiIcon from './UiIcon.vue';
import UiCopy from './UiCopy.vue';
defineProps<{ secret: string; title?: string; text?: string }>();
defineEmits(['acknowledge']);
const ack = ref(false);
</script>
<style>
.ui-secret{display:flex;flex-direction:column;gap:10px;padding:14px 16px;border:1.5px solid var(--brand);border-radius:var(--r-3);background:var(--tile)}
.ui-secret-head{display:flex;align-items:center;gap:8px;color:var(--brand-text);font-size:var(--fs-sm)}
.ui-secret-ack{display:flex;align-items:center;gap:8px;font-size:var(--fs-sm);cursor:pointer}
.ui-secret-ack input{width:16px;height:16px;accent-color:var(--accent)}
</style>
