<template>
  <div class="stack lg">
    <PageHeader :title="$t('النقلات')" :description="$t('البضاعة رايحة الموقع بعربية وسواق. لما توصل، اكتب اسم اللي استلم.')">
      <template #actions><UiButton v-if="can('trip.manage')" variant="primary" icon="plus" @click="openNew">{{ $t('نقلة جديدة') }}</UiButton></template>
    </PageHeader>
    <div class="vci-chips" role="tablist">
      <button v-for="tb in TABS" :key="tb.value" type="button" role="tab" class="bk-chip" :class="{ on: tab === tb.value }" :aria-selected="tab === tb.value" @click="tab = tb.value">{{ tb.label }}</button>
    </div>
    <UiSkeleton v-if="!items" :lines="6" />
    <UiEmpty v-else-if="!items.length" icon="truck" :title="tab === 'open' ? $t('مفيش نقلات متجهزة') : $t('مفيش حاجة هنا')" />
    <div v-else class="tr-grid2">
      <article v-for="x in items" :key="x.id" class="tr-card">
        <div class="row" style="gap:8px;align-items:center"><strong class="grow">{{ x.site_name || x.customer_label }}</strong><UiBadge :tone="TRIP_TONE[x.status]" dot>{{ TRIP_STATUS()[x.status] }}</UiBadge></div>
        <span class="caption t-2">{{ x.customer_label }}<template v-if="x.address">، {{ x.address }}</template></span>
        <span class="caption t-3">{{ x.code }}<template v-if="x.sale_code">، {{ $t('فاتورة {0}', [x.sale_code]) }}</template><template v-if="x.scheduled_at">، {{ fmtDate(x.scheduled_at, true) }}</template></span>
        <ul v-if="x.items.length" class="tp-items"><li v-for="(it, i) in x.items" :key="i">{{ it.name }}: {{ fmtNum(it.qty, 2) }} {{ it.unit || '' }}</li></ul>
        <span class="caption t-2"><template v-if="x.vehicle">{{ x.vehicle }}</template><template v-if="x.driver">، {{ x.driver }}</template><template v-if="x.driver_phone">، <a :href="`tel:${x.driver_phone}`" dir="ltr">{{ x.driver_phone }}</a></template></span>
        <span v-if="x.contact_name || x.contact_phone" class="caption t-2">{{ $t('في الموقع: {0}', [[x.contact_name, x.contact_phone].filter(Boolean).join('، ')]) }}</span>
        <span v-if="x.received_by" class="caption t-ok">{{ $t('استلم: {0}، {1}', [x.received_by, fmtDate(x.delivered_at, true)]) }}</span>
        <div v-if="can('trip.manage') && ['scheduled', 'on_way'].includes(x.status)" class="row" style="gap:8px;flex-wrap:wrap">
          <a v-if="x.map_url" :href="x.map_url" target="_blank" rel="noopener" class="ui-btn ghost sm">{{ $t('الخريطة') }}</a>
          <UiButton v-if="x.status === 'scheduled'" size="sm" variant="outline" icon="truck" :loading="busy === x.id" @click="move(x, 'on_way')">{{ $t('طلعت') }}</UiButton>
          <UiButton size="sm" variant="primary" icon="check" :loading="busy === x.id" @click="deliver(x)">{{ $t('اتسلّمت') }}</UiButton>
          <UiButton size="sm" variant="ghost" icon="close" :aria-label="$t('إلغاء النقلة {0}', [x.code])" @click="cancel(x)" />
        </div>
      </article>
    </div>

    <UiModal :open="newOpen" :title="$t('نقلة جديدة')" @close="newOpen = false">
      <div class="stack">
        <UiField :label="$t('المقاول')"><UiSelect v-model="f.customer_id" :options="contractors.map((c: any) => ({ value: c.id, label: c.name }))" :placeholder="$t('اختار')" @update:model-value="loadSites" /></UiField>
        <UiField v-if="sites.length" :label="$t('الموقع')"><UiSelect v-model="f.site_id" :options="sites.map((s: any) => ({ value: s.id, label: s.name }))" :placeholder="$t('اختار')" /></UiField>
        <UiField v-else :label="$t('العنوان')"><UiInput v-model="f.address" /></UiField>
        <UiField :label="$t('الحمولة')" :hint="$t('كل صنف في سطر، مثلًا: أسمنت 2 طن')"><UiTextarea v-model="f.items" :rows="3" /></UiField>
        <div class="tr-grid2">
          <UiField :label="$t('العربية')"><UiInput v-model="f.vehicle" /></UiField>
          <UiField :label="$t('السواق')"><UiInput v-model="f.driver" /></UiField>
          <UiField :label="$t('موبايل السواق')"><UiInput v-model="f.driver_phone" inputmode="tel" dir="ltr" /></UiField>
          <UiField :label="$t('ميعاد التحميل')"><UiInput v-model="f.at" type="datetime-local" /></UiField>
        </div>
      </div>
      <template #footer><UiButton variant="primary" icon="check" :loading="busy === 'new'" :disabled="!f.customer_id" @click="save">{{ $t('احفظ') }}</UiButton></template>
    </UiModal>
  </div>
</template>
<script setup lang="ts">
import { onMounted, reactive, ref, watch } from 'vue';
import { useRoute } from 'vue-router';
import PageHeader from '../../shell/PageHeader.vue';
import { UiBadge, UiButton, UiEmpty, UiField, UiInput, UiModal, UiSelect, UiSkeleton, UiTextarea, confirm, fmtDate, fmtNum, prompt, toast } from '../../ui';
import { api, errText } from '../../api';
import { can } from '../session';
import { t } from '../../i18n';
import { TRIP_STATUS, TRIP_TONE } from '../contractors';
import '../bookings.css';
import '../nursery.css';
import '../trades.css';

/** Trips to the site: scheduled, on the way, delivered with who received it. */
const route = useRoute();
const TABS = [{ value: 'open', label: t('الجاية') }, { value: 'delivered', label: t('اتسلّمت') }, { value: 'cancelled', label: t('اتلغت') }];
const tab = ref('open'); const items = ref<any[] | null>(null); const busy = ref('');
async function load() { try { items.value = (await api.get(`/api/v1/contractors/trips/list?status=${tab.value}`)).items; } catch (e) { toast.error(errText(e)); items.value = []; } }
watch(tab, () => { items.value = null; load(); });
async function move(x: any, to: string, body: any = {}) {
  busy.value = x.id;
  try { await api.post(`/api/v1/contractors/trips/${x.id}/${to}`, body); await load(); } catch (e) { toast.error(errText(e)); } finally { busy.value = ''; }
}
async function deliver(x: any) {
  const who = await prompt({ title: t('النقلة {0} اتسلّمت', [x.code]), label: t('اسم اللي استلم'), placeholder: x.contact_name || '', confirmLabel: t('اتسلّمت') });
  if (who === null) return;
  await move(x, 'delivered', { received_by: who.trim() || null });
}
async function cancel(x: any) { if (await confirm({ title: t('تلغي النقلة {0}؟', [x.code]), danger: true, confirmLabel: t('ألغيها') })) await move(x, 'cancelled'); }
const newOpen = ref(false); const contractors = ref<any[]>([]); const sites = ref<any[]>([]);
const f = reactive<any>({ customer_id: null, site_id: null, address: '', items: '', vehicle: '', driver: '', driver_phone: '', at: '' });
async function openNew() {
  newOpen.value = true; Object.assign(f, { customer_id: null, site_id: null, address: '', items: '', vehicle: '', driver: '', driver_phone: '', at: '' }); sites.value = [];
  try { contractors.value = (await api.get('/api/v1/contractors')).items; } catch { contractors.value = []; }
}
async function loadSites() { f.site_id = null; try { sites.value = (await api.get(`/api/v1/contractors/${f.customer_id}`)).sites.filter((s: any) => s.status === 'active'); } catch { sites.value = []; } }
async function save() {
  busy.value = 'new';
  const items = String(f.items).split('\n').map((s) => s.trim()).filter(Boolean).map((s) => { const m = s.match(/^(.*?)[\s:]+([\d.,]+)\s*(.*)$/); return m ? { name: m[1].trim(), qty: Number(m[2].replace(',', '.')) || 0, unit: m[3].trim() || null } : { name: s, qty: 0, unit: null }; });
  try {
    await api.post('/api/v1/contractors/trips', { customer_id: f.customer_id, site_id: f.site_id || null, address: f.address || null, items, vehicle: f.vehicle || null, driver: f.driver || null, driver_phone: f.driver_phone || null, scheduled_at: f.at ? new Date(f.at).toISOString() : null });
    toast.success(t('النقلة اتسجلت')); newOpen.value = false; tab.value = 'open'; await load();
  } catch (e) { toast.error(errText(e)); } finally { busy.value = ''; }
}
onMounted(() => { load(); if (route.query.new && can('trip.manage')) openNew(); });
</script>
<style>
.vci-chips{display:flex;flex-wrap:wrap;gap:8px}
.tp-items{margin:0;padding-inline-start:18px;font-size:var(--fs-sm);color:var(--ink-2)}
</style>
