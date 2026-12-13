<template>
  <main class="ct-page">
    <div class="ct-bar no-print">
      <strong>{{ title }}</strong>
      <span class="grow"></span>
      <UiButton variant="ghost" icon="close" :to="`/used/reports?kind=${kind}&from=${from}&to=${to}`">{{ $t('رجوع') }}</UiButton>
      <UiButton variant="primary" icon="printer" :disabled="!d" @click="printPage('a4')">{{ $t('اطبع') }}</UiButton>
    </div>
    <p v-if="error" class="ct-sheet">{{ error }}</p>
    <article v-if="d" class="ct-sheet">
      <header class="ct-head"><div><h1>{{ me?.tenant.name }}</h1><p>{{ title }}</p></div><div class="ct-code"><strong class="ltr">{{ from }} ← {{ to }}</strong><span>{{ $t('{0} سطر', [d.rows.length]) }}</span></div></header>
      <table class="ct-lines">
        <thead><tr><th v-for="c in d.columns" :key="c.key" :class="{ n: c.num }">{{ $t(c.label) }}</th></tr></thead>
        <tbody><tr v-for="(r, i) in d.rows" :key="i"><td v-for="c in d.columns" :key="c.key" :class="{ n: c.num }">{{ c.num ? fmtNum(r[c.key], 2) : r[c.key] }}</td></tr></tbody>
        <tfoot v-if="Object.keys(d.totals).length"><tr class="big"><td v-for="(c, i) in d.columns" :key="c.key" :class="{ n: c.num }">{{ i === 0 ? $t('الإجمالي') : c.num && d.totals[c.key] != null ? fmtNum(d.totals[c.key], 2) : '' }}</td></tr></tfoot>
      </table>
    </article>
  </main>
</template>
<script setup lang="ts">
import { computed, onMounted, ref } from 'vue';
import { useRoute } from 'vue-router';
import { UiButton, fmtNum } from '../../ui';
import { api, errText, qs } from '../../api';
import { printIfCopy, printPage } from '../printing';
import { me } from '../session';
import { t } from '../../i18n';
import '../contract.css';

/** A used-goods report on A4. */
const route = useRoute();
const kind = String(route.query.kind || 'sales'); const from = String(route.query.from || ''); const to = String(route.query.to || '');
const NAMES: Record<string, string> = { sales: t('مبيعات المستعمل'), purchases: t('مشتريات المستعمل'), stock: t('الأجهزة في المحل'), returns: t('مرتجعات المستعمل'), box: t('حركة خزنة المستعمل'), expenses: t('مصروفات المستعمل'), people: t('حسابات المستعمل'), staff: t('الموظفين في المستعمل') };
const title = computed(() => NAMES[kind] || t('تقرير المستعمل'));
const d = ref<any>(null); const error = ref('');
onMounted(async () => {
  try { d.value = await api.get(`/api/v1/used/reports/${kind}${qs({ from, to })}`); document.title = title.value; } catch (e) { error.value = errText(e); }
  printIfCopy('a4', { failed: error.value || null });
});
</script>
