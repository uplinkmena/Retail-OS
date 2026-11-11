<template>
  <div class="stack lg">
    <PageHeader :title="$t('النواقص')" :description="$t('اللي اتطلب ومكانش عندك. اللي ليه صنف بيبان «وصل» لوحده أول ما يدخل المخزن، وتبلّغ صاحبه بضغطة.')" :crumbs="[{ label: $t('الصيدلية'), to: '/' }]">
      <template #actions>
        <UiButton variant="outline" icon="printer" :disabled="!toOrder.length" @click="printList">{{ $t('ورقة الطلبية') }}</UiButton>
      </template>
    </PageHeader>

    <section v-if="can('pharmacy.dispense')" class="panel">
      <div class="panel-head"><h2>{{ $t('سجّل طلب') }}</h2></div>
      <div class="panel-body">
        <form class="ps-form" @submit.prevent="add">
          <UiField :label="$t('الدوا أو الحاجة')" required>
            <UiInput v-model="f.name" :placeholder="$t('اكتب الاسم، أو اختار من الأصناف')" @update:model-value="find" />
          </UiField>
          <UiField :label="$t('الكمية')"><UiInput v-model="f.qty" class="tr-input-num" inputmode="decimal" /></UiField>
          <UiField :label="$t('اسم العميل')"><UiInput v-model="f.customer_name" /></UiField>
          <UiField :label="$t('موبايله')"><UiInput v-model="f.phone" inputmode="tel" dir="ltr" /></UiField>
          <UiButton type="submit" variant="primary" icon="plus" :loading="busy" :disabled="f.name.trim().length < 2">{{ $t('سجّل') }}</UiButton>
        </form>
        <div v-if="found.length && !picked" class="ps-found">
          <span class="caption t-3">{{ $t('من الأصناف:') }}</span>
          <button v-for="p in found" :key="p.product_id" type="button" class="bk-chip" @click="pick(p)">{{ p.name }}</button>
        </div>
        <p v-if="picked" class="caption t-ok" style="margin:8px 0 0">{{ $t('مربوط بالصنف «{0}»: هيبان «وصل» لوحده أول ما يدخل المخزن.', [picked.name]) }} <button type="button" class="ps-unlink" @click="picked = null">{{ $t('فك الربط') }}</button></p>
      </div>
    </section>

    <section class="ps-sheet" aria-hidden="true">
      <h1>{{ $t('طلبية النواقص') }}، {{ me?.tenant.name }}</h1>
      <table><thead><tr><th>#</th><th>{{ $t('الصنف') }}</th><th>{{ $t('الكمية') }}</th></tr></thead>
        <tbody><tr v-for="(x, i) in orderSheet" :key="x.name"><td>{{ i + 1 }}</td><td>{{ x.name }}</td><td>{{ fmtNum(x.qty, 3) }}</td></tr></tbody></table>
    </section>
    <UiTabs v-model="tab" :tabs="[{ key: 'open', label: $t('مفتوحة'), count: open?.length }, { key: 'closed', label: $t('اتقفلت') }]" />
    <section class="panel">
      <div class="panel-body flush">
        <UiSkeleton v-if="!rowsShown" :lines="5" />
        <UiEmpty v-else-if="!rowsShown.length" icon="note" :title="tab === 'open' ? $t('مفيش نواقص مفتوحة') : $t('مفيش حاجة اتقفلت لسه')" :text="$t('سجّل أي حاجة حد طلبها ومكانتش عندك، عشان متضيعش البيعة.')" />
        <div v-for="s in rowsShown" v-else :key="s.id" class="tr-row">
          <span class="tr-main">
            <strong class="sm">{{ s.name }}<span v-if="s.qty > 1" class="t-3"> × {{ fmtNum(s.qty, 3) }}</span></strong>
            <span class="caption t-2">{{ s.customer_name || $t('من غير اسم') }}<template v-if="s.phone">، <a :href="`tel:${s.phone}`" dir="ltr">{{ s.phone }}</a></template></span>
            <span class="caption t-3">{{ fmtRel(s.created_at) }}، {{ s.by_label }}</span>
          </span>
          <span v-if="tab === 'open'" class="tr-chip" :class="s.status === 'notified' ? 'ok' : s.arrived ? 'ok' : s.status === 'ordered' ? '' : 'warn'">{{ s.status === 'notified' ? $t('اتبلّغ') : s.arrived ? $t('وصل') : SHORT_STATUS()[s.status] }}</span>
          <template v-if="tab === 'open' && can('pharmacy.dispense')">
            <a v-if="s.phone && s.status !== 'notified'" :href="msg(s)" target="_blank" rel="noopener" class="ui-btn sm" :class="s.arrived ? 'primary' : 'ghost'" @click="move(s, 'notified')">{{ $t('بلّغه') }}</a>
            <UiButton v-if="s.status === 'waiting'" size="sm" variant="ghost" @click="move(s, 'ordered')">{{ $t('اتطلب') }}</UiButton>
            <UiButton size="sm" variant="ghost" icon="check" :aria-label="$t('اقفل {0}', [s.name])" @click="move(s, 'closed')">{{ $t('اقفل') }}</UiButton>
          </template>
        </div>
      </div>
    </section>
  </div>
</template>
<script setup lang="ts">
import { computed, onMounted, reactive, ref, watch } from 'vue';
import PageHeader from '../../shell/PageHeader.vue';
import { UiButton, UiEmpty, UiField, UiInput, UiSkeleton, UiTabs, fmtNum, fmtRel, toast } from '../../ui';
import { api, errText, qs } from '../../api';
import { can, me } from '../session';
import { t } from '../../i18n';
import { toNum, waLink } from '../contractors';
import { SHORT_STATUS } from '../pharmacy';
import '../bookings.css';
import '../nursery.css';
import '../trades.css';

/** Shortages: asked for, not on the shelf. Linked to an item they turn «arrived» by themselves when it comes in. */
const tab = ref('open'); const open = ref<any[] | null>(null); const closed = ref<any[] | null>(null); const busy = ref(false);
const rowsShown = computed(() => (tab.value === 'open' ? open.value : closed.value));
const toOrder = computed(() => (open.value || []).filter((s) => !s.arrived && s.status !== 'notified'));
const f = reactive<any>({ name: '', qty: '1', customer_name: '', phone: '' }); const found = ref<any[]>([]); const picked = ref<any>(null);
async function load() {
  try {
    if (tab.value === 'open') open.value = (await api.get('/api/v1/pharmacy/shortages')).items;
    else closed.value = (await api.get('/api/v1/pharmacy/shortages?status=closed')).items;
  } catch (e) { toast.error(errText(e)); }
}
watch(tab, load);
let ft: any = null;
function find() { picked.value = null; clearTimeout(ft); ft = setTimeout(async () => { const s = f.name.trim(); if (s.length < 2) { found.value = []; return; } try { found.value = (await api.get('/api/v1/pharmacy/lookup' + qs({ q: s }))).items.slice(0, 6); } catch { found.value = []; } }, 250); }
function pick(p: any) { picked.value = p; f.name = p.name; found.value = []; }
async function add() {
  busy.value = true;
  try {
    await api.post('/api/v1/pharmacy/shortages', { name: f.name.trim(), product_id: picked.value?.product_id || null, qty: toNum(f.qty) || 1, customer_name: f.customer_name.trim() || null, phone: f.phone.trim() || null });
    toast.success(t('اتسجل')); Object.assign(f, { name: '', qty: '1', customer_name: '', phone: '' }); picked.value = null; tab.value = 'open'; await load();
  } catch (e) { toast.error(errText(e)); } finally { busy.value = false; }
}
async function move(s: any, to: string) { try { await api.post(`/api/v1/pharmacy/shortages/${s.id}/${to}`); await load(); } catch (e) { toast.error(errText(e)); } }
const msg = (s: any) => waLink(s.phone, s.arrived ? t('أهلًا {0}، «{1}» اللي سألت عليه وصل. مستنيينك. — صيدلية {2}', [s.customer_name || '', s.product_name || s.name, me.value?.tenant.name || ''])
  : t('أهلًا {0}، بخصوص «{1}»: هنبلّغك أول ما يوصل. — صيدلية {2}', [s.customer_name || '', s.name, me.value?.tenant.name || '']));
/** One sheet to read to the supplier on the phone: each thing once, with how many are waiting for it. */
const orderSheet = computed(() => { const by = new Map<string, number>(); for (const x of toOrder.value) by.set(x.product_name || x.name, (by.get(x.product_name || x.name) || 0) + Number(x.qty || 1)); return [...by.entries()].map(([name, qty]) => ({ name, qty })); });
const printList = () => window.print();
onMounted(load);
</script>
<style>
.ps-form{display:grid;grid-template-columns:minmax(200px,2fr) 110px minmax(140px,1fr) minmax(140px,1fr) auto;gap:12px;align-items:end}
.ps-unlink{background:none;border:0;padding:0;font:inherit;color:var(--brand-text, var(--ink));text-decoration:underline;cursor:pointer;min-height:24px}
.ps-sheet{display:none}
@media print{body *{visibility:hidden}.ps-sheet,.ps-sheet *{visibility:visible}.ps-sheet{display:block;position:absolute;inset:0;padding:16px;background:#fff;color:#000}.ps-sheet table{width:100%;border-collapse:collapse}.ps-sheet td,.ps-sheet th{border-bottom:1px solid #999;padding:6px;text-align:start}.ps-sheet h1{font-size:18px}}
.ps-found{display:flex;flex-wrap:wrap;gap:8px;align-items:center;margin-top:10px}
@media (max-width:900px){.ps-form{grid-template-columns:1fr 1fr}.ps-form>:first-child{grid-column:1 / -1}}
</style>
