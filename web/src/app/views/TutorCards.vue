<template>
  <div class="ct-page">
    <div class="ct-bar no-print">
      <UiButton icon="printer" variant="primary" :disabled="!list.length" @click="print">{{ $t('طباعة') }}</UiButton>
      <span class="caption t-2">{{ $t('{0} كارنيه، 8 في الورقة', [list.length]) }}</span>
      <div class="grow"></div>
      <UiButton variant="ghost" @click="back">{{ $t('رجوع') }}</UiButton>
    </div>
    <div class="tcd-sheet">
      <article v-for="s in list" :key="s.id" class="tcd">
        <header class="tcd-head"><img v-if="logo" :src="logo" alt="" class="tcd-logo" /><strong>{{ me?.tenant.name }}</strong></header>
        <div class="tcd-name">{{ s.name }}</div>
        <div class="tcd-sub">{{ [s.grade, s.groups].filter(Boolean).join('، ') }}</div>
        <div class="tcd-bar" v-html="toSvg(s.code, { height: 34, text: true })"></div>
      </article>
    </div>
  </div>
</template>
<script setup lang="ts">
import { computed, onMounted, ref } from 'vue';
import { useRoute, useRouter } from 'vue-router';
import { UiButton, toast } from '../../ui';
import { api, errText } from '../../api';
import { me } from '../session';
import { toSvg } from '../../lib/barcode';
import '../contract.css';

/** Student cards on A4, eight to a sheet, each with the student's code as a barcode for the scanner at the door. */
const route = useRoute(); const router = useRouter();
const all = ref<any[]>([]);
const ids = computed(() => String(route.query.ids || '').split(',').filter(Boolean));
const list = computed(() => (ids.value.length ? all.value.filter((s) => ids.value.includes(s.id)) : all.value));
const logo = computed(() => me.value?.tenant.branding?.logo_url || null);
const print = () => window.print();
const back = () => (history.length > 1 ? router.back() : router.push('/tutor/students'));
onMounted(async () => { try { all.value = (await api.get('/api/v1/tutoring/students')).items; } catch (e) { toast.error(errText(e)); } });
</script>
<style>
.tcd-sheet{width:210mm;max-width:calc(100% - 32px);margin:20px auto;display:grid;grid-template-columns:1fr 1fr;gap:6mm;background:#fff;padding:8mm}
.tcd{border:1.5px solid #222;border-radius:4mm;padding:4mm 5mm;height:55mm;display:flex;flex-direction:column;gap:2mm;color:#111;break-inside:avoid;background:#fff}
.tcd-head{display:flex;align-items:center;gap:3mm;border-bottom:2px solid var(--brand);padding-bottom:2mm;font-size:12px}
.tcd-logo{height:8mm;width:auto}
.tcd-name{font-size:18px;font-weight:800;margin-top:1mm}
.tcd-sub{font-size:11px;color:#444;min-height:14px}
.tcd-bar{margin-top:auto;display:flex;justify-content:center}
.tcd-bar svg{max-width:100%;height:auto}
@media print{.tcd-sheet{margin:0;box-shadow:none;width:100%;max-width:none}}
</style>
