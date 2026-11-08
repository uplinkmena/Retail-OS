<template>
  <div class="stack lg">
    <PageHeader :title="$t('التقطيع والتكعيب')" :description="$t('قايمة التقطيع بتحسب كام لوح وكام قطعة وبترسم التقطيع للمنشار. والحاسبة بتطلع المتر المكعب من مقاسات الخشب.')" />
    <div class="vci-chips" role="tablist">
      <button v-for="tb in TABS" :key="tb.value" type="button" role="tab" class="bk-chip" :class="{ on: tab === tb.value }" :aria-selected="tab === tb.value" @click="tab = tb.value; if (tb.value === 'lists') loadLists()">{{ tb.label }}</button>
    </div>

    <!-- the cutting list -->
    <div v-if="tab === 'cut'" class="vh-grid">
      <div class="stack">
        <section class="panel">
          <div class="panel-head"><h2>{{ $t('اللوح') }}</h2></div>
          <div class="panel-body stack">
            <div class="tr-grid2">
              <UiField :label="$t('اللوح')"><UiSelect v-model="c.sheet_variant_id" :options="goods.sheets.map((s: any) => ({ value: s.variant_id, label: s.name }))" :placeholder="$t('اختار')" @update:model-value="relayout" /></UiField>
              <UiField :label="$t('العميل')" required><UiInput v-model="c.customer_label" :placeholder="$t('ورشة عم حسن')" /></UiField>
              <UiField :label="$t('مقاس اللوح (سم)')"><div class="row" style="gap:6px"><UiInput v-model="c.sheet_w" class="tr-input-num" inputmode="decimal" :aria-label="$t('عرض اللوح')" @update:model-value="relayout" /><span class="t-3">×</span><UiInput v-model="c.sheet_h" class="tr-input-num" inputmode="decimal" :aria-label="$t('طول اللوح')" @update:model-value="relayout" /></div></UiField>
              <UiField :label="$t('سُمك سلاح المنشار (سم)')"><UiInput v-model="c.kerf" class="tr-input-num" inputmode="decimal" @update:model-value="relayout" /></UiField>
            </div>
          </div>
        </section>
        <section class="panel">
          <div class="panel-head"><h2>{{ $t('القطع') }}</h2><UiButton size="sm" variant="outline" icon="plus" @click="c.pieces.push({ label: '', w: '', h: '', qty: '1' })">{{ $t('قطعة') }}</UiButton></div>
          <div class="panel-body flush tr-scroll"><table class="tr-table">
            <thead><tr><th>{{ $t('اسمها') }}</th><th class="n">{{ $t('العرض') }}</th><th class="n">{{ $t('الطول') }}</th><th class="n">{{ $t('العدد') }}</th><th></th></tr></thead>
            <tbody><tr v-for="(p, i) in c.pieces" :key="i">
              <td><UiInput v-model="p.label" :placeholder="$t('جنب')" :aria-label="$t('اسم القطعة')" @update:model-value="relayout" /></td>
              <td class="n"><UiInput v-model="p.w" class="tr-input-num" inputmode="decimal" :aria-label="$t('العرض')" @update:model-value="relayout" /></td>
              <td class="n"><UiInput v-model="p.h" class="tr-input-num" inputmode="decimal" :aria-label="$t('الطول')" @update:model-value="relayout" /></td>
              <td class="n"><UiInput v-model="p.qty" class="tr-input-num" inputmode="numeric" :aria-label="$t('العدد')" @update:model-value="relayout" /></td>
              <td class="n"><UiButton size="sm" variant="ghost" icon="close" :aria-label="$t('شيل القطعة')" :disabled="c.pieces.length < 2" @click="c.pieces.splice(i, 1); relayout()" /></td>
            </tr></tbody>
          </table></div>
        </section>
        <section v-if="lay" class="panel">
          <div class="panel-head"><h2>{{ $t('رسمة التقطيع') }}</h2></div>
          <div class="panel-body"><div class="tc-sheets"><CutLayout v-for="s in lay.sheets" :key="s.sheet" :sheet="s" :w="toNum(c.sheet_w)" :h="toNum(c.sheet_h)" /></div></div>
        </section>
      </div>
      <aside class="stack">
        <section class="panel">
          <div class="panel-head"><h2>{{ $t('الحساب') }}</h2></div>
          <div class="panel-body stack">
            <UiAlert v-if="lay?.unplaced.length" tone="danger">{{ $t('القطعة «{0}» أكبر من اللوح.', [lay.unplaced[0]]) }}</UiAlert>
            <div class="tr-sum"><span>{{ $t('الألواح') }} <b>{{ lay ? lay.sheets.length : '–' }}</b></span><span>{{ $t('القطعات') }} <b>{{ lay ? lay.cuts : '–' }}</b></span><span>{{ $t('الاستفادة') }} <b>{{ lay ? fmtNum(lay.used_pct, 1) + '٪' : '–' }}</b></span></div>
            <div v-if="lay" class="stack" style="gap:4px">
              <div class="row"><span class="grow t-2">{{ $t('الألواح') }}</span><span class="tr-num">{{ fmtMoney(sheetPrice * lay.sheets.length, cur) }}</span></div>
              <div class="row"><span class="grow t-2">{{ $t('التقطيع ({0} × {1})', [lay.cuts, fmtNum(lay.cut_price, 2)]) }}</span><span class="tr-num">{{ fmtMoney(lay.cut_total, cur) }}</span></div>
              <div class="qe-total"><span>{{ $t('الإجمالي') }}</span><b>{{ fmtMoney(sheetPrice * lay.sheets.length + lay.cut_total, cur) }}</b></div>
            </div>
            <UiButton variant="primary" icon="check" block :loading="busy" :disabled="!readyCut" @click="saveCut">{{ $t('احفظ القايمة') }}</UiButton>
            <p class="caption t-3" style="margin:0">{{ $t('سعر القطعة الواحدة بيتغيّر من صنف «تقطيع على المقاس» في الأصناف.') }}</p>
          </div>
        </section>
      </aside>
    </div>

    <!-- the volume calculator -->
    <section v-else-if="tab === 'calc'" class="panel">
      <div class="panel-head"><h2>{{ $t('حاسبة التكعيب') }}</h2><UiButton size="sm" variant="outline" icon="plus" @click="v.rows.push({ l: '', w: '', t: '', n: '1' })">{{ $t('مقاس') }}</UiButton></div>
      <div class="panel-body stack">
        <UiField :label="$t('نوع الخشب')"><UiSelect v-model="v.wood" :options="goods.woods.map((w: any) => ({ value: w.variant_id, label: `${w.name} (${fmtNum(w.price, 0)} ${$t('للمتر')})` }))" :placeholder="$t('اختار')" /></UiField>
        <div class="tr-scroll"><table class="tr-table">
          <thead><tr><th class="n">{{ $t('الطول (سم)') }}</th><th class="n">{{ $t('العرض (سم)') }}</th><th class="n">{{ $t('التخانة (سم)') }}</th><th class="n">{{ $t('العدد') }}</th><th class="n">{{ $t('م³') }}</th><th></th></tr></thead>
          <tbody><tr v-for="(r, i) in v.rows" :key="i">
            <td class="n"><UiInput v-model="r.l" class="tr-input-num" inputmode="decimal" :aria-label="$t('الطول')" /></td>
            <td class="n"><UiInput v-model="r.w" class="tr-input-num" inputmode="decimal" :aria-label="$t('العرض')" /></td>
            <td class="n"><UiInput v-model="r.t" class="tr-input-num" inputmode="decimal" :aria-label="$t('التخانة')" /></td>
            <td class="n"><UiInput v-model="r.n" class="tr-input-num" inputmode="numeric" :aria-label="$t('العدد')" /></td>
            <td class="n">{{ fmtNum(rowM3(r), 3) }}</td>
            <td class="n"><UiButton size="sm" variant="ghost" icon="close" :aria-label="$t('شيل المقاس')" :disabled="v.rows.length < 2" @click="v.rows.splice(i, 1)" /></td>
          </tr></tbody>
        </table></div>
        <div class="tr-sum"><span>{{ $t('المجموع') }} <b>{{ fmtNum(m3, 3) }}</b> {{ $t('م³') }}</span><span v-if="wood">{{ $t('السعر') }} <b>{{ fmtMoney(m3 * wood.price, cur) }}</b></span></div>
        <div><UiButton v-if="can('quote.manage')" variant="primary" icon="file" :disabled="!wood || m3 <= 0" @click="toQuote">{{ $t('ضيفها لعرض سعر') }}</UiButton></div>
      </div>
    </section>

    <!-- saved lists -->
    <section v-else class="panel">
      <UiSkeleton v-if="!lists" :lines="5" style="padding:18px" />
      <UiEmpty v-else-if="!lists.length" icon="cut" :title="$t('لسه مفيش قوايم تقطيع')" />
      <ul v-else class="tr-list">
        <li v-for="x in lists" :key="x.id" class="tr-row">
          <span class="tr-main"><strong class="sm">{{ x.customer_label }}</strong><span class="caption t-3">{{ x.code }}، {{ x.sheet_name }}، {{ $t('{0} لوح و{1} قطعة', [x.sheets, x.cuts]) }}، {{ fmtDate(x.created_at) }}</span></span>
          <UiBadge :tone="x.status === 'cut' ? 'success' : x.status === 'open' ? 'warning' : 'danger'" dot>{{ x.status === 'cut' ? $t('اتقطعت') : x.status === 'open' ? $t('مستنية') : $t('اتلغت') }}</UiBadge>
          <UiButton size="sm" variant="ghost" icon="printer" :to="`/timber/${x.id}/print`">{{ $t('للورشة') }}</UiButton>
          <UiButton v-if="!x.quote_id && can('quote.manage')" size="sm" variant="outline" icon="file" @click="makeQuote(x)">{{ $t('عرض سعر') }}</UiButton>
          <UiButton v-else-if="x.quote_id" size="sm" variant="ghost" :to="`/quotes/${x.quote_id}`">{{ $t('العرض') }}</UiButton>
          <UiButton v-if="x.status === 'open'" size="sm" variant="ghost" icon="check" @click="done(x)">{{ $t('اتقطعت') }}</UiButton>
        </li>
      </ul>
    </section>
  </div>
</template>
<script setup lang="ts">
import { computed, onMounted, reactive, ref } from 'vue';
import { useRouter } from 'vue-router';
import PageHeader from '../../shell/PageHeader.vue';
import CutLayout from '../components/CutLayout.vue';
import { UiAlert, UiBadge, UiButton, UiEmpty, UiField, UiInput, UiSelect, UiSkeleton, fmtDate, fmtMoney, fmtNum, toast } from '../../ui';
import { api, errText } from '../../api';
import { can, me } from '../session';
import { t } from '../../i18n';
import { PENDING_KEY, toNum } from '../contractors';
import '../bookings.css';
import '../nursery.css';
import '../day.css';
import '../trades.css';

/** The timber yard's two sums: sheets cut to size (how many sheets, how many cuts, the layout for the saw) and timber by the cubic metre. */
const router = useRouter();
const cur = computed(() => me.value?.tenant.currency || 'EGP');
const TABS = [{ value: 'cut', label: t('قايمة تقطيع') }, { value: 'calc', label: t('حاسبة التكعيب') }, { value: 'lists', label: t('القوايم المحفوظة') }];
const tab = ref('cut'); const busy = ref(false);
const goods = reactive<any>({ sheets: [], woods: [] });
const c = reactive<any>({ sheet_variant_id: null, customer_label: '', sheet_w: '122', sheet_h: '244', kerf: '0.4', pieces: [{ label: 'جنب', w: '', h: '', qty: '2' }] });
const lay = ref<any>(null);
const sheetPrice = computed(() => goods.sheets.find((s: any) => s.variant_id === c.sheet_variant_id)?.price || 0);
const pieces = () => c.pieces.filter((p: any) => toNum(p.w) > 0 && toNum(p.h) > 0 && toNum(p.qty) > 0).map((p: any, i: number) => ({ label: String(p.label || '').trim() || t('قطعة {0}', [i + 1]), w: toNum(p.w), h: toNum(p.h), qty: Math.round(toNum(p.qty)) }));
let lt: any = null;
function relayout() {
  clearTimeout(lt);
  lt = setTimeout(async () => {
    const ps = pieces();
    if (!ps.length || toNum(c.sheet_w) <= 0 || toNum(c.sheet_h) <= 0) { lay.value = null; return; }
    try { lay.value = await api.post('/api/v1/timber/layout', { sheet_w: toNum(c.sheet_w), sheet_h: toNum(c.sheet_h), kerf: toNum(c.kerf), pieces: ps }); } catch (e) { toast.error(errText(e)); }
  }, 300);
}
const readyCut = computed(() => !!lay.value && !lay.value.unplaced.length && c.customer_label.trim().length >= 2 && pieces().length > 0);
async function saveCut() {
  busy.value = true;
  try {
    const r = await api.post('/api/v1/timber/cut-lists', { customer_label: c.customer_label.trim(), sheet_variant_id: c.sheet_variant_id || null, sheet_name: c.sheet_variant_id ? null : t('لوح {0}×{1}', [c.sheet_w, c.sheet_h]),
      sheet_w: toNum(c.sheet_w), sheet_h: toNum(c.sheet_h), kerf: toNum(c.kerf), pieces: pieces() });
    toast.success(t('القايمة {0} اتحفظت', [r.code])); tab.value = 'lists'; await loadLists();
  } catch (e) { toast.error(errText(e)); } finally { busy.value = false; }
}
const v = reactive<any>({ wood: null, rows: [{ l: '400', w: '10', t: '5', n: '1' }] });
const rowM3 = (r: any) => (toNum(r.l) * toNum(r.w) * toNum(r.t) * Math.round(toNum(r.n))) / 1e6;
const m3 = computed(() => Math.round(v.rows.reduce((s: number, r: any) => s + rowM3(r), 0) * 1000) / 1000);
const wood = computed(() => goods.woods.find((w: any) => w.variant_id === v.wood) || null);
function toQuote() {
  sessionStorage.setItem(PENDING_KEY, JSON.stringify({ variant_id: wood.value.variant_id, product_id: wood.value.product_id, name: wood.value.name, unit_symbol: wood.value.unit_symbol, qty: m3.value }));
  router.push('/quotes/new');
}
const lists = ref<any[] | null>(null);
async function loadLists() { try { lists.value = (await api.get('/api/v1/timber/cut-lists')).items; } catch (e) { toast.error(errText(e)); lists.value = []; } }
async function makeQuote(x: any) { try { const q = await api.post(`/api/v1/timber/cut-lists/${x.id}/quote`); router.push(`/quotes/${q.id}`); } catch (e) { toast.error(errText(e)); } }
async function done(x: any) { try { await api.post(`/api/v1/timber/cut-lists/${x.id}/done`); await loadLists(); } catch (e) { toast.error(errText(e)); } }
onMounted(async () => { try { Object.assign(goods, await api.get('/api/v1/timber/goods')); if (goods.sheets.length) c.sheet_variant_id = goods.sheets[0].variant_id; if (goods.woods.length) v.wood = goods.woods[0].variant_id; } catch (e) { toast.error(errText(e)); } });
</script>
<style>
.vci-chips{display:flex;flex-wrap:wrap;gap:8px}
.tc-sheets{display:grid;grid-template-columns:repeat(auto-fill,minmax(150px,1fr));gap:14px}
.qe-total{display:flex;justify-content:space-between;align-items:baseline;padding:12px 14px;border-radius:var(--r-2);background:var(--tile-2);font-size:var(--fs-h3)}
.qe-total b{font-variant-numeric:tabular-nums}
</style>
