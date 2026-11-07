<template>
  <main class="nk-page">
    <div class="nk-bar no-print">
      <strong>{{ $t('كروت الأطفال') }}</strong>
      <span class="caption t-3">{{ $t('{0} كارت — مقاس الكارت البنكي، اطبع على A4 وقص.', [items.length]) }}</span>
      <span class="grow"></span>
      <UiButton variant="ghost" icon="close" @click="$router.back()">{{ $t('رجوع') }}</UiButton>
      <UiButton variant="primary" icon="printer" :disabled="!items.length" @click="print">{{ $t('اطبع') }}</UiButton>
    </div>
    <UiSkeleton v-if="loading" :lines="6" />
    <div v-else class="nk-sheet">
      <article v-for="k in items" :key="k.id" class="nk-card" :style="k.room_color ? { '--rc': k.room_color } : {}">
        <header class="nk-head"><strong>{{ me?.tenant.name }}</strong><span>{{ k.room || '' }}</span></header>
        <div class="nk-body">
          <img v-if="k.photo_media_id" :src="staffPhoto(k.photo_media_id, 'md')!" alt="" class="nk-photo" />
          <div v-else class="nk-photo nk-ph">{{ k.name.charAt(0) }}</div>
          <div class="nk-info">
            <strong class="nk-name">{{ k.nickname || k.name }}</strong>
            <span v-if="k.nickname" class="nk-small">{{ k.name }}</span>
            <span v-if="k.allergies?.length" class="nk-allergy">⚠ {{ allergyNames(k.allergies) }}</span>
            <span class="nk-line">{{ $t('يستلمه: {0}', [(k.pickup || []).slice(0, 3).map((p: any) => p.name.split(' ')[0] + ` (${relationText(p.relation)})`).join('، ') || '—']) }}</span>
          </div>
        </div>
        <div class="nk-code" v-html="code(k.code)"></div>
      </article>
    </div>
  </main>
</template>
<script setup lang="ts">
import { onMounted, ref } from 'vue';
import { useRoute } from 'vue-router';
import { UiButton, UiSkeleton, toast } from '../../ui';
import { api, errText, qs } from '../../api';
import { printIfCopy, printPage } from '../printing';
import { me } from '../session';
import { toSvg } from '../../lib/barcode';
import { allergyNames, relationText, staffPhoto } from '../nursery';

/** The child's card for the gate: face, name, allergies in red, who may collect, and the code the scanner reads. */
const route = useRoute();
const items = ref<any[]>([]); const loading = ref(true);
const code = (c: string) => toSvg(c, { module: 2, height: 46, text: true });
function print() { void printPage('a4'); }
onMounted(async () => {
  try { items.value = (await api.get(`/api/v1/nursery/print/cards${qs({ child_ids: route.query.child_ids || undefined, room_id: route.query.room_id || undefined })}`)).items; }
  catch (e) { toast.error(errText(e)); } finally { loading.value = false; }
  printIfCopy('a4');
});
</script>
<style>
.nk-page{padding:20px;background:var(--bg);min-height:100vh}
.nk-bar{display:flex;gap:12px;align-items:center;margin-bottom:16px;flex-wrap:wrap}
.nk-sheet{display:grid;grid-template-columns:repeat(auto-fill,85.6mm);gap:6mm;justify-content:center}
.nk-card{--rc:#5B8DEF;width:85.6mm;height:54mm;box-sizing:border-box;border-radius:3mm;background:#fff;color:#111;border:1px solid #ddd;display:flex;flex-direction:column;overflow:hidden;font-size:9pt}
.nk-head{display:flex;justify-content:space-between;padding:1.5mm 3mm;background:var(--rc);color:#fff;font-size:8pt}
.nk-body{display:flex;gap:3mm;padding:2mm 3mm;flex:1;min-height:0}
.nk-photo{width:20mm;height:20mm;border-radius:2mm;object-fit:cover;flex:none}
.nk-ph{display:grid;place-items:center;background:#eef;font-size:18pt;font-weight:700;color:#557}
.nk-info{display:flex;flex-direction:column;gap:.8mm;min-width:0}
.nk-name{font-size:12pt;line-height:1.2}
.nk-small{font-size:7pt;color:#555;overflow:hidden;text-overflow:ellipsis;display:-webkit-box;-webkit-line-clamp:2;-webkit-box-orient:vertical}
.nk-line{font-size:7pt;color:#555;white-space:nowrap;overflow:hidden;text-overflow:ellipsis}
.nk-allergy{font-size:7.5pt;color:#c0392b;font-weight:700}
.nk-code{display:flex;justify-content:center;padding:0 3mm 1.5mm}
.nk-code svg{height:12mm;width:auto;max-width:100%}
@media print{
  @page{size:A4;margin:10mm}
  body{background:#fff!important}
  .no-print{display:none!important}
  .nk-page{padding:0;background:#fff}
  .nk-card{break-inside:avoid;border-color:#bbb}
}
</style>
