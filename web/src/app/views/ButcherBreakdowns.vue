<template>
  <div class="stack lg">
    <PageHeader :title="$t('التشفية')" :description="$t('الذبيحة أو الفراخ أو السمك بيدخلوا بوزنهم وتمنهم، ويتقطعوا قطعيات. كل قطعية بتنزل المخزن بتكلفتها، والتكلفة بتتوزع حسب سعر بيع كل قطعية.')">
      <template #actions><UiButton v-if="can('butcher.work')" variant="primary" icon="plus" @click="openNew">{{ $t('تشفية جديدة') }}</UiButton></template>
    </PageHeader>

    <section class="panel">
      <UiSkeleton v-if="!items" :lines="6" style="padding:18px" />
      <UiEmpty v-else-if="!items.length" icon="layers" :title="$t('لسه مفيش تشفيات')" :text="$t('أول ما تقطّع ذبيحة سجّلها هنا، وهتعرف الكيلو من كل قطعية قايم عليك بكام.')">
        <UiButton v-if="can('butcher.work')" variant="primary" icon="plus" @click="openNew">{{ $t('تشفية جديدة') }}</UiButton>
      </UiEmpty>
      <ul v-else class="tr-list">
        <li v-for="b in items" :key="b.id">
          <button type="button" class="tr-row link bd-row" :aria-expanded="openId === b.id" @click="openId = openId === b.id ? '' : b.id">
            <span class="tr-main">
              <strong class="sm">{{ b.source }}<template v-if="b.heads > 1"> × {{ b.heads }}</template></strong>
              <span class="caption t-3">{{ b.code }}، {{ fmtDate(b.created_at, true) }}، {{ b.by_label }}</span>
            </span>
            <UiBadge v-if="b.status === 'void'" tone="danger">{{ $t('اتلغت') }}</UiBadge>
            <span class="tr-chip" :class="b.yield_pct >= 90 ? 'ok' : b.yield_pct >= 80 ? 'warn' : 'bad'">{{ $t('تصافي {0}٪', [fmtNum(b.yield_pct, 1)]) }}</span>
            <span class="caption t-2 tr-num">{{ $t('{0} كيلو', [fmtNum(b.weight, 1)]) }}</span>
            <span v-if="b.cost != null" class="sm tr-num"><b>{{ fmtMoney(b.cost, cur) }}</b></span>
          </button>
          <div v-if="openId === b.id" class="bd-detail">
            <div class="tr-scroll"><table class="tr-table">
              <thead><tr><th>{{ $t('القطعية') }}</th><th class="n">{{ $t('الوزن') }}</th><th class="n">{{ $t('سعر البيع') }}</th><th v-if="b.cost != null" class="n">{{ $t('الكيلو قايم بـ') }}</th><th v-if="b.cost != null" class="n">{{ $t('المكسب') }}</th></tr></thead>
              <tbody>
                <tr v-for="o in b.outputs" :key="o.variant_id"><td>{{ o.name }}</td><td class="n">{{ fmtNum(o.weight, 2) }}</td><td class="n">{{ fmtNum(o.price, 2) }}</td>
                  <td v-if="b.cost != null" class="n">{{ fmtNum(o.cost_kg, 2) }}</td><td v-if="b.cost != null" class="n">{{ o.margin_pct == null ? '—' : fmtNum(o.margin_pct, 1) + '٪' }}</td></tr>
                <tr><td class="t-2">{{ $t('هالك وفاقد') }}</td><td class="n t-2">{{ fmtNum(b.waste_weight, 2) }}</td><td></td><td v-if="b.cost != null"></td><td v-if="b.cost != null"></td></tr>
              </tbody>
            </table></div>
            <div class="row bd-foot">
              <span class="caption t-2 grow">{{ $t('القطعيات بأسعار النهارده بـ {0}', [fmtMoney(b.value, cur)]) }}<template v-if="b.margin != null">، {{ $t('المكسب المتوقع {0}', [fmtMoney(b.margin, cur)]) }}</template><template v-if="b.void_reason">، {{ $t('سبب الإلغاء: {0}', [b.void_reason]) }}</template></span>
              <UiButton v-if="b.status === 'posted' && can('butcher.manage')" size="sm" variant="ghost" icon="close" @click="voidIt(b)">{{ $t('إلغاء التشفية') }}</UiButton>
            </div>
          </div>
        </li>
      </ul>
    </section>

    <UiModal :open="newOpen" :title="$t('تشفية جديدة')" size="lg" @close="newOpen = false">
      <div class="stack">
        <div class="tr-grid2">
          <UiField :label="$t('القالب')" :hint="$t('القالب بيكتب القطعيات ونسبتها، وإنت تكتب الوزن الحقيقي')"><UiSelect v-model="f.plan_id" :options="planOptions" @update:model-value="applyPlan" /></UiField>
          <UiField :label="$t('الذبيحة أو الدفعة')" required><UiInput v-model="f.source" :placeholder="$t('عجل بلدي من المعلم حسن')" /></UiField>
          <UiField :label="$t('الوزن اللي دخل (كيلو)')" required><UiInput v-model="f.weight" inputmode="decimal" @update:model-value="fillExpected" /></UiField>
          <UiField :label="$t('العدد')" :hint="$t('فراخ أو سمك: عدد اللي دخل')"><UiInput v-model="f.heads" inputmode="numeric" /></UiField>
        </div>
        <UiSwitch v-model="fromStock" :label="$t('الذبيحة متسجلة في المخزن')" :hint="$t('لو اشتريتها بفاتورة مورد، هتتخصم من المخزن بتكلفتها')" />
        <div class="tr-grid2">
          <UiField v-if="fromStock" :label="$t('صنف الذبيحة في المخزن')"><UiSelect v-model="f.input_variant_id" :options="stockOptions" :placeholder="$t('اختار')" /></UiField>
          <UiField v-else :label="$t('اتشترت بكام في المجموع')" required><UiInput v-model="f.cost" inputmode="decimal" /></UiField>
        </div>
        <div class="tr-scroll"><table class="tr-table">
          <thead><tr><th>{{ $t('القطعية') }}</th><th class="n">{{ $t('المتوقع') }}</th><th class="n">{{ $t('الوزن الحقيقي') }}</th><th class="n">{{ $t('سعر البيع') }}</th><th v-if="!fromStock" class="n">{{ $t('الكيلو قايم بـ') }}</th></tr></thead>
          <tbody>
            <tr v-for="(o, i) in f.outputs" :key="o.variant_id">
              <td>{{ o.name }}</td><td class="n t-3">{{ o.expected ? fmtNum(o.expected, 1) : '—' }}</td>
              <td class="n"><UiInput v-model="o.weight" class="tr-input-num" inputmode="decimal" :aria-label="$t('وزن {0}', [o.name])" placeholder="0" /></td>
              <td class="n">
                <template v-if="o.price">{{ fmtNum(o.price, 2) }}</template>
                <!-- no price today: the butcher prices it here (it becomes today's price), or it carries no cost -->
                <UiInput v-else-if="can('butcher.price')" v-model="o.newPrice" class="tr-input-num" inputmode="decimal" :aria-label="$t('سعر كيلو {0}', [o.name])" :placeholder="$t('سعر الكيلو')" />
                <span v-else class="t-bad caption">{{ $t('مالوش سعر') }}</span>
              </td>
              <td v-if="!fromStock" class="n">{{ live[i]?.cost_kg ? fmtNum(live[i].cost_kg, 2) : '—' }}</td>
            </tr>
          </tbody>
        </table></div>
        <UiField :label="$t('ضيف قطعية')"><UiSelect v-model="addPick" :options="addOptions" :placeholder="$t('اختار صنف يتضاف للتشفية')" @update:model-value="addCut" /></UiField>
        <div class="tr-sum">
          <span>{{ $t('القطعيات') }} <b>{{ fmtNum(cutW, 2) }}</b> {{ $t('كيلو') }}</span>
          <span :class="wasteW < 0 ? 't-bad' : ''">{{ $t('الهالك') }} <b>{{ fmtNum(wasteW, 2) }}</b> {{ $t('كيلو') }}</span>
          <span>{{ $t('التصافي') }} <b>{{ fmtNum(yieldPct, 1) }}٪</b></span>
          <span v-if="!fromStock && costN > 0 && weightN > 0">{{ $t('الكيلو القايم') }} <b>{{ fmtNum(costN / weightN, 2) }}</b></span>
        </div>
        <UiAlert v-if="wasteW < 0" tone="danger">{{ $t('القطعيات أتقل من اللي دخل. راجع الأوزان.') }}</UiAlert>
      </div>
      <template #footer><UiButton variant="primary" icon="check" :loading="busy" :disabled="!ready" @click="save">{{ $t('سجّل التشفية') }}</UiButton></template>
    </UiModal>
  </div>
</template>
<script setup lang="ts">
import { computed, onMounted, reactive, ref } from 'vue';
import { useRoute } from 'vue-router';
import PageHeader from '../../shell/PageHeader.vue';
import { UiAlert, UiBadge, UiButton, UiEmpty, UiField, UiInput, UiModal, UiSelect, UiSkeleton, UiSwitch, fmtDate, fmtMoney, fmtNum, prompt, confirm, toast } from '../../ui';
import { api, errText } from '../../api';
import { can, me } from '../session';
import { t } from '../../i18n';
import '../nursery.css';
import '../trades.css';

/** Breakdowns: a carcass in at its weight and cost, its cuts out at theirs; each cut on the shelf at its share of the cost. */
const route = useRoute();
const cur = computed(() => me.value?.tenant.currency || 'EGP');
const items = ref<any[] | null>(null); const openId = ref('');
const n = (s: any) => { const v = Number(String(s ?? '').replace(/[٠-٩]/g, (d) => String('٠١٢٣٤٥٦٧٨٩'.indexOf(d))).replace(',', '.')); return Number.isFinite(v) ? v : 0; };
async function load() { try { items.value = (await api.get('/api/v1/butchery/breakdowns')).items; } catch (e) { toast.error(errText(e)); items.value = []; } }

const setup = ref<any>(null); const prices = ref<any[]>([]); const allItems = ref<any[]>([]);
const newOpen = ref(false); const busy = ref(false); const fromStock = ref(false); const addPick = ref<string | null>(null);
const f = reactive<any>({ plan_id: '', source: '', weight: '', heads: '1', cost: '', input_variant_id: null, outputs: [] as any[] });
const planOptions = computed(() => [{ value: '', label: t('من غير قالب') }, ...(setup.value?.plans || []).map((p: any) => ({ value: p.id, label: p.name }))]);
const stockOptions = computed(() => allItems.value.filter((x) => x.on_hand > 0).map((x) => ({ value: x.variant_id, label: `${x.name} (${fmtNum(x.on_hand, 1)} ${x.unit})` })));
const addOptions = computed(() => prices.value.filter((p) => !f.outputs.some((o: any) => o.variant_id === p.variant_id)).map((p) => ({ value: p.variant_id, label: p.name })));
async function openNew() {
  newOpen.value = true;
  Object.assign(f, { plan_id: '', source: '', weight: '', heads: '1', cost: '', input_variant_id: null, outputs: [] }); fromStock.value = false;
  try {
    const [s, p, a] = await Promise.all([api.get('/api/v1/butchery/setup'), api.get('/api/v1/butchery/prices'), api.get('/api/v1/butchery/prices?all=1')]);
    setup.value = s; prices.value = p.items; allItems.value = a.items;
    if (s.plans.length === 1) { f.plan_id = s.plans[0].id; applyPlan(); }
  } catch (e) { toast.error(errText(e)); }
}
function applyPlan() {
  const p = (setup.value?.plans || []).find((x: any) => x.id === f.plan_id);
  if (!p) return;
  if (!f.source) f.source = p.name;
  f.outputs = p.lines.map((l: any) => ({ variant_id: l.variant_id, name: l.name, pct: l.pct, price: priceOf(l.variant_id, l.price), newPrice: '', weight: '', expected: 0 }));
  fillExpected();
}
const priceOf = (id: string, fallback = 0) => prices.value.find((p) => p.variant_id === id)?.price ?? fallback;
/** today's price, or the one typed here for a cut that had none */
const priceNow = (o: any) => o.price || n(o.newPrice) || 0;
function fillExpected() { const w = n(f.weight); for (const o of f.outputs) o.expected = o.pct ? Math.round(w * o.pct) / 100 : 0; }
function addCut(id: string | null) {
  if (!id) return;
  const p = prices.value.find((x) => x.variant_id === id);
  if (p) f.outputs.push({ variant_id: p.variant_id, name: p.name, pct: 0, price: p.price, newPrice: '', weight: '', expected: 0 });
  addPick.value = null;
}
const weightN = computed(() => n(f.weight)); const costN = computed(() => n(f.cost));
const cutW = computed(() => f.outputs.reduce((s: number, o: any) => s + n(o.weight), 0));
const wasteW = computed(() => Math.round((weightN.value - cutW.value) * 1000) / 1000);
const yieldPct = computed(() => (weightN.value > 0 ? (cutW.value / weightN.value) * 100 : 0));
/** the same sharing the server does (src/modules/butchery/core.ts allocate), to show the cost of a kilo while typing */
const live = computed(() => {
  const outs = f.outputs.map((o: any) => ({ w: n(o.weight), v: n(o.weight) * priceNow(o) }));
  const total = outs.reduce((s: number, o: any) => s + o.v, 0); const tw = outs.reduce((s: number, o: any) => s + o.w, 0);
  return outs.map((o: any) => { const share = total > 0 ? o.v / total : tw > 0 ? o.w / tw : 0; const c = costN.value * share; return { cost_kg: o.w > 0 ? c / o.w : 0 }; });
});
const ready = computed(() => f.source.trim().length >= 2 && weightN.value > 0 && cutW.value > 0 && wasteW.value >= 0 && (fromStock.value ? !!f.input_variant_id : costN.value >= 0 && String(f.cost).trim() !== ''));
async function save() {
  // a weighed cut with no price carries no cost, and the priced cuts carry it all: said plainly before it is saved
  const unpriced = f.outputs.filter((o: any) => n(o.weight) > 0 && !priceNow(o));
  if (unpriced.length && !(await confirm({ title: t('فيه قطعيات من غير سعر'), message: t('{0} مالهاش سعر النهارده، فتكلفتها هتبقى صفر والقطعيات التانية هتشيل تكلفة الذبيحة كلها. ده صح لو بتديها ببلاش زي العضم. لو بتبيعها، اكتب سعر الكيلو جنبها الأول.', [unpriced.map((o: any) => o.name).join('، ')]), confirmLabel: t('سجّل من غير سعر'), cancelLabel: t('اكتب السعر') }))) return;
  busy.value = true;
  try {
    const r = await api.post('/api/v1/butchery/breakdowns', { plan_id: f.plan_id || null, source: f.source.trim(), heads: Math.max(1, Math.round(n(f.heads)) || 1), weight: weightN.value,
      cost: fromStock.value ? null : costN.value, input_variant_id: fromStock.value ? f.input_variant_id : null,
      outputs: f.outputs.filter((o: any) => n(o.weight) > 0).map((o: any) => ({ variant_id: o.variant_id, weight: n(o.weight), price: !o.price && n(o.newPrice) > 0 ? n(o.newPrice) : null })) });
    toast.success(t('التشفية {0} اتسجلت، والقطعيات نزلت المخزن', [r.code])); newOpen.value = false; openId.value = r.id; await load();
  } catch (e) { toast.error(errText(e)); } finally { busy.value = false; }
}
async function voidIt(b: any) {
  const reason = await prompt({ title: t('تلغي التشفية {0}؟', [b.code]), message: t('القطعيات هتطلع من المخزن تاني. مش هينفع لو اتباع منها.'), label: t('السبب'), danger: true, confirmLabel: t('ألغيها') });
  if (!reason || reason.trim().length < 3) return;
  try { await api.post(`/api/v1/butchery/breakdowns/${b.id}/void`, { reason: reason.trim() }); toast.success(t('التشفية اتلغت')); await load(); } catch (e) { toast.error(errText(e)); }
}
onMounted(() => { load(); if (route.query.new && can('butcher.work')) openNew(); });
</script>
<style>
.bd-row{width:100%;background:none;border:0;border-top:1px solid var(--line);font:inherit;text-align:start}
.tr-list li:first-child .bd-row{border-top:0}
.bd-detail{padding:4px 18px 14px;background:var(--tile-2)}
.bd-foot{gap:10px;align-items:center;padding-top:8px;flex-wrap:wrap}
</style>
