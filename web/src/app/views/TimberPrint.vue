<template>
  <div class="ct-page">
    <div class="ct-bar no-print">
      <UiButton icon="printer" variant="primary" @click="print">{{ $t('طباعة') }}</UiButton>
      <div class="grow"></div>
      <UiButton variant="ghost" @click="back">{{ $t('رجوع') }}</UiButton>
    </div>
    <UiSkeleton v-if="!x" :lines="10" style="max-width:800px;margin:20px auto" />
    <article v-else class="ct-sheet">
      <header class="ct-head">
        <div><h1>{{ $t('قايمة تقطيع') }}</h1><p>{{ me?.tenant.name }}</p></div>
        <div class="ct-code"><strong class="ltr">{{ x.code }}</strong><span>{{ dayText(String(x.created_at).slice(0, 10), true) }}</span></div>
      </header>
      <table class="ct-kv"><tbody>
        <tr><th>{{ $t('العميل') }}</th><td>{{ x.customer_label }}</td><th>{{ $t('اللوح') }}</th><td>{{ x.sheet_name }} ({{ x.sheet_w }}×{{ x.sheet_h }})</td></tr>
        <tr><th>{{ $t('الألواح') }}</th><td>{{ x.sheets }}</td><th>{{ $t('القطعات') }}</th><td>{{ x.cuts }}، {{ $t('سلاح {0} سم', [x.kerf]) }}</td></tr>
      </tbody></table>
      <table class="ct-lines">
        <thead><tr><th>{{ $t('القطعة') }}</th><th class="n">{{ $t('العرض') }}</th><th class="n">{{ $t('الطول') }}</th><th class="n">{{ $t('العدد') }}</th></tr></thead>
        <tbody><tr v-for="(p, i) in x.pieces" :key="i"><td>{{ p.label }}</td><td class="n">{{ p.w }}</td><td class="n">{{ p.h }}</td><td class="n">{{ p.qty }}</td></tr></tbody>
      </table>
      <div class="tp-grid"><CutLayout v-for="s in x.layout" :key="s.sheet" :sheet="s" :w="x.sheet_w" :h="x.sheet_h" /></div>
    </article>
  </div>
</template>
<script setup lang="ts">
import { onMounted, ref } from 'vue';
import { useRoute, useRouter } from 'vue-router';
import CutLayout from '../components/CutLayout.vue';
import { UiButton, UiSkeleton, toast } from '../../ui';
import { api, errText } from '../../api';
import { me } from '../session';
import { dayText } from '../bookings';
import '../contract.css';

/** The cutting list for the saw: the pieces and each sheet's layout, on A4. */
const route = useRoute(); const router = useRouter();
const x = ref<any>(null);
const print = () => window.print();
const back = () => (history.length > 1 ? router.back() : router.push('/timber'));
onMounted(async () => { try { x.value = await api.get(`/api/v1/timber/cut-lists/${route.params.id}`); } catch (e) { toast.error(errText(e)); } });
</script>
<style>
.tp-grid{display:grid;grid-template-columns:repeat(3,1fr);gap:16px;margin-top:10px}
</style>
