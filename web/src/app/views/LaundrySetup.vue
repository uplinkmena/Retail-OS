<template>
  <div class="stack lg">
    <PageHeader :title="$t('إعداد المغسلة')" :description="$t('الأسعار، الاشتراكات، والمواعيد.')" />
    <UiTabs v-model="tab" :tabs="tabs" />
    <UiSkeleton v-if="!s" :lines="8" />

    <!-- the price list -->
    <template v-else-if="tab === 'prices'">
      <div class="row between"><span class="sm t-2">{{ $t('اضغط على أي صنف عشان تغيّر أسعاره. الخانة الفاضية = الخدمة مش متاحة.') }}</span>
        <UiButton v-if="can('laundry.manage')" variant="primary" icon="plus" @click="openItem()">{{ $t('صنف جديد') }}</UiButton></div>
      <UiTable :columns="priceCols" :rows="s.items" clickable @row-click="(x: any) => can('laundry.manage') && openItem(x)" :empty-title="$t('لسه مفيش أسعار')">
        <template #cell-name="{ row }"><span class="stack" style="gap:0"><strong class="sm">{{ row.name }}</strong><span class="caption t-3">{{ row.category || '' }}<template v-if="row.unit !== 'piece'"> · {{ $t('بالـ{0}', [UNIT()[row.unit]]) }}</template></span></span></template>
        <template v-for="k in SERVICE_KEYS" :key="k" #[`cell-${k}`]="{ row }"><span class="num" :class="row.prices[k] == null ? 't-3' : ''">{{ row.prices[k] == null ? '—' : fmtMoney(row.prices[k], cur) }}</span></template>
      </UiTable>
    </template>

    <!-- subscriptions -->
    <template v-else-if="tab === 'plans'">
      <div class="row between"><span class="sm t-2">{{ $t('اشتراك = عدد قطع بسعر ثابت لمدة. القطع بتتخصم لوحدها من أي تذكرة للمشترك.') }}</span>
        <div class="row" style="gap:8px">
          <UiButton v-if="s.plans.length && can('laundry.counter') && can('pos.sell')" icon="cash" @click="openSell">{{ $t('بيع اشتراك') }}</UiButton>
          <UiButton v-if="can('laundry.manage')" variant="primary" icon="plus" @click="openPlan()">{{ $t('اشتراك جديد') }}</UiButton>
        </div></div>
      <UiEmpty v-if="!s.plans.length" icon="refresh" :title="$t('لسه مفيش اشتراكات')" :text="$t('مثال: 30 قطعة في الشهر بـ 600 جنيه — للعائلات والشركات.')" />
      <div class="es-cards">
        <article v-for="p in s.plans" :key="p.id" class="panel"><div class="panel-body stack sm-gap">
          <div class="row between"><strong>{{ p.name }}</strong><UiButton v-if="can('laundry.manage')" size="sm" variant="ghost" icon="edit" :aria-label="$t('تعديل')" @click="openPlan(p)" /></div>
          <span class="sm">{{ $t('{0} قطعة · {1} يوم', [p.pieces, p.days]) }}</span><strong class="num">{{ fmtMoney(p.price, cur) }}</strong>
        </div></article>
      </div>
      <section v-if="subs?.length" class="panel">
        <div class="panel-head"><h2>{{ $t('المشتركين') }}</h2></div>
        <UiTable :columns="subCols" :rows="subs">
          <template #cell-customer="{ row }"><span class="stack" style="gap:0"><strong class="sm">{{ row.customer }}</strong><span class="caption mono ltr t-3">{{ row.phone }}</span></span></template>
          <template #cell-left="{ row }"><span class="num">{{ row.pieces_left }} / {{ row.pieces_total }}</span></template>
          <template #cell-ends_on="{ row }"><span class="sm">{{ dayText(row.ends_on) }}</span></template>
        </UiTable>
      </section>
    </template>

    <!-- settings -->
    <template v-else-if="tab === 'rules'">
      <section class="panel"><div class="panel-head"><h2>{{ $t('المواعيد') }}</h2></div>
        <div class="panel-body stack">
          <div class="form-grid">
            <UiField :label="$t('العادي بيجهز بعد (ساعة)')" v-slot="x"><UiInput :id="x.id" v-model="r.normal_hours" type="number" dir="ltr" /></UiField>
            <UiField :label="$t('المستعجل بيجهز بعد (ساعة)')" v-slot="x"><UiInput :id="x.id" v-model="r.express_hours" type="number" dir="ltr" /></UiField>
            <UiField :label="$t('زيادة المستعجل %')" v-slot="x"><UiInput :id="x.id" v-model="r.express_pct" type="number" dir="ltr" /></UiField>
            <UiField :label="$t('الخدمة اللي بتبدأ بيها')" v-slot="x"><UiSelect :id="x.id" v-model="r.default_service" :options="SERVICE_KEYS.map((k) => ({ value: k, label: SERVICE()[k] }))" /></UiField>
          </div>
        </div></section>
      <section class="panel"><div class="panel-head"><h2>{{ $t('العملاء') }}</h2></div>
        <div class="panel-body stack">
          <UiField :label="$t('فكّر العميل لو ماستلمش بعد (يوم)')" :hint="$t('0 = من غير تذكير')" v-slot="x"><UiInput :id="x.id" v-model="r.remind_days" type="number" dir="ltr" style="max-width:200px" /></UiField>
          <UiSwitch v-model="r.home_pickup" :label="$t('العميل يقدر يطلب استلام من البيت من التطبيق')" />
        </div></section>
      <section class="panel"><div class="panel-head"><h2>{{ $t('اختيارات الاستلام') }}</h2></div>
        <div class="panel-body stack">
          <UiField :label="$t('العيوب')" :hint="$t('افصل بفاصلة — بتظهر أزرار سريعة على كل قطعة')" v-slot="x"><UiInput :id="x.id" v-model="r.defectsText" /></UiField>
          <UiField :label="$t('الألوان')" :hint="$t('افصل بفاصلة')" v-slot="x"><UiInput :id="x.id" v-model="r.colorsText" /></UiField>
        </div></section>
      <div><UiButton v-if="can('laundry.manage')" variant="primary" icon="check" :loading="busy === 'rules'" @click="saveRules">{{ $t('حفظ') }}</UiButton></div>
    </template>

    <!-- an item -->
    <UiModal :open="itOpen" :title="it.id ? $t('تعديل الصنف') : $t('صنف جديد')" size="sm" @close="itOpen = false">
      <div class="stack">
        <UiField :label="$t('الاسم')" v-slot="x"><UiInput :id="x.id" v-model="it.name" :placeholder="$t('قميص')" /></UiField>
        <div class="form-grid">
          <UiField :label="$t('القسم')" v-slot="x"><UiInput :id="x.id" v-model="it.category" :placeholder="$t('ملابس')" /></UiField>
          <UiField :label="$t('بيتحسب بالـ')" v-slot="x"><UiSelect :id="x.id" v-model="it.unit" :options="Object.entries(UNIT()).map(([value, label]) => ({ value, label }))" /></UiField>
        </div>
        <div class="form-grid">
          <UiField v-for="k in SERVICE_KEYS" :key="k" :label="SERVICE()[k]" v-slot="x"><UiInput :id="x.id" v-model="it.prices[k]" type="number" dir="ltr" :placeholder="$t('مش متاحة')" /></UiField>
        </div>
      </div>
      <template #footer>
        <UiButton variant="primary" icon="check" :disabled="it.name?.trim().length < 2 || !SERVICE_KEYS.some((k) => it.prices[k] !== '' && it.prices[k] != null)" :loading="busy === 'item'" @click="saveItem(false)">{{ $t('حفظ') }}</UiButton>
        <UiButton v-if="it.id" variant="ghost" icon="trash" @click="saveItem(true)">{{ $t('شيل') }}</UiButton>
      </template>
    </UiModal>

    <!-- a plan -->
    <UiModal :open="plOpen" :title="pl.id ? $t('تعديل الاشتراك') : $t('اشتراك جديد')" size="sm" @close="plOpen = false">
      <div class="stack">
        <UiField :label="$t('الاسم')" v-slot="x"><UiInput :id="x.id" v-model="pl.name" :placeholder="$t('اشتراك 30 قطعة')" /></UiField>
        <div class="form-grid">
          <UiField :label="$t('عدد القطع')" v-slot="x"><UiInput :id="x.id" v-model="pl.pieces" type="number" dir="ltr" /></UiField>
          <UiField :label="$t('السعر')" v-slot="x"><UiInput :id="x.id" v-model="pl.price" type="number" dir="ltr" /></UiField>
          <UiField :label="$t('المدة (يوم)')" v-slot="x"><UiInput :id="x.id" v-model="pl.days" type="number" dir="ltr" /></UiField>
        </div>
      </div>
      <template #footer>
        <UiButton variant="primary" icon="check" :disabled="pl.name?.trim().length < 2 || !(Number(pl.pieces) > 0)" :loading="busy === 'plan'" @click="savePlan(false)">{{ $t('حفظ') }}</UiButton>
        <UiButton v-if="pl.id" variant="ghost" icon="trash" @click="savePlan(true)">{{ $t('شيل') }}</UiButton>
      </template>
    </UiModal>

    <!-- selling one -->
    <UiModal :open="sellOpen" :title="$t('بيع اشتراك')" size="sm" @close="sellOpen = false">
      <div class="stack">
        <UiInput v-model="cq" icon="search" :placeholder="$t('دوّر على العميل بالموبايل أو الاسم')" :aria-label="$t('بحث عن عميل')" />
        <div v-if="hits.length" class="bk-hits"><button v-for="h in hits" :key="h.id" type="button" @click="sell.customer = h; hits = []; cq = ''"><strong class="sm grow">{{ h.name }}</strong><span class="caption mono ltr t-3">{{ h.phone }}</span></button></div>
        <UiAlert v-if="sell.customer" tone="info">{{ sell.customer.name }} · <span class="mono ltr">{{ sell.customer.phone }}</span></UiAlert>
        <UiField :label="$t('الاشتراك')" v-slot="x"><UiSelect :id="x.id" v-model="sell.plan_id" :options="s?.plans.map((p: any) => ({ value: p.id, label: `${p.name} — ${fmtMoney(p.price, cur)}` })) || []" /></UiField>
        <UiField :label="$t('طريقة الدفع')" v-slot="x"><UiSelect :id="x.id" v-model="sell.method" :options="METHODS()" /></UiField>
        <UiField v-if="registers.length > 1" :label="$t('الخزنة')" v-slot="x"><UiSelect :id="x.id" v-model="sell.register_id" :options="registers.map((g: any) => ({ value: g.id, label: g.name }))" /></UiField>
      </div>
      <template #footer><UiButton variant="primary" icon="check" :disabled="!sell.customer || !sell.plan_id || !sell.register_id" :loading="busy === 'sell'" @click="doSell">{{ $t('بيع') }}</UiButton></template>
    </UiModal>
  </div>
</template>
<script setup lang="ts">
import { computed, onMounted, reactive, ref, watch } from 'vue';
import { useRoute, useRouter } from 'vue-router';
import PageHeader from '../../shell/PageHeader.vue';
import { UiAlert, UiButton, UiEmpty, UiField, UiInput, UiModal, UiSelect, UiSkeleton, UiSwitch, UiTable, UiTabs, confirm, fmtMoney, toast } from '../../ui';
import { api, errText, qs } from '../../api';
import { can, me } from '../session';
import { t } from '../../i18n';
import { dayText } from '../bookings';
import { METHODS, SERVICE, SERVICE_KEYS, UNIT } from '../laundry';
import '../bookings.css';

/** What a laundry decides once: its price list, its subscriptions, and how long things take. */
const route = useRoute(); const router = useRouter();
const s = ref<any>(null); const subs = ref<any[] | null>(null); const busy = ref(''); const tab = ref(String(route.query.tab || 'prices'));
const cur = computed(() => me.value?.tenant.currency || 'EGP');
const tabs = computed(() => [{ key: 'prices', label: t('الأسعار'), count: s.value?.items.length }, { key: 'plans', label: t('الاشتراكات'), count: s.value?.plans.length }, { key: 'rules', label: t('الإعدادات') }]);
const priceCols = computed(() => [{ key: 'name', label: t('الصنف') }, ...SERVICE_KEYS.map((k) => ({ key: k, label: SERVICE()[k], num: true, width: '120px' }))]);
const subCols = computed(() => [{ key: 'customer', label: t('العميل') }, { key: 'name', label: t('الاشتراك') }, { key: 'left', label: t('القطع الباقية'), num: true, width: '130px' }, { key: 'ends_on', label: t('بيخلص'), width: '140px' }]);
watch(tab, (v) => { router.replace({ query: { tab: v } }); if (v === 'plans') loadSubs(); });
const r = reactive<any>({});
async function load() {
  try { s.value = await api.get('/api/v1/laundry/setup'); Object.assign(r, s.value.settings, { defectsText: s.value.settings.defects.join('، '), colorsText: s.value.settings.colors.join('، ') }); } catch (e) { toast.error(errText(e)); }
}
async function loadSubs() { try { subs.value = (await api.get('/api/v1/laundry/subs')).items; } catch { subs.value = []; } }
const list = (v: string) => String(v || '').split(/[،,]/).map((x) => x.trim()).filter(Boolean);
async function saveRules() {
  busy.value = 'rules';
  try {
    await api.put('/api/v1/laundry/settings', { normal_hours: Number(r.normal_hours) || 48, express_hours: Number(r.express_hours) || 24, express_pct: Number(r.express_pct) || 0, remind_days: Number(r.remind_days) || 0,
      home_pickup: !!r.home_pickup, default_service: r.default_service, defects: list(r.defectsText), colors: list(r.colorsText) });
    toast.success(t('اتحفظ'));
  } catch (e) { toast.error(errText(e)); } finally { busy.value = ''; }
}
// an item
const itOpen = ref(false); const it = reactive<any>({ name: '', prices: {} });
function openItem(x?: any) {
  Object.assign(it, x ? { id: x.id, name: x.name, category: x.category || '', unit: x.unit, sort: x.sort, prices: Object.fromEntries(SERVICE_KEYS.map((k) => [k, x.prices[k] ?? ''])) }
    : { id: '', name: '', category: '', unit: 'piece', sort: (s.value?.items.length || 0) + 1, prices: Object.fromEntries(SERVICE_KEYS.map((k) => [k, ''])) });
  itOpen.value = true;
}
async function saveItem(archive: boolean) {
  if (archive && !(await confirm({ title: t('تشيل {0}؟', [it.name]), message: t('التذاكر القديمة بتفضل زي ما هي.'), danger: true }))) return;
  busy.value = 'item';
  const prices = Object.fromEntries(SERVICE_KEYS.map((k) => [k, it.prices[k] === '' || it.prices[k] == null ? null : Number(it.prices[k])]));
  const body = { name: it.name.trim(), category: it.category.trim() || null, unit: it.unit, prices, sort: Number(it.sort) || 0, status: archive ? 'archived' : 'active' };
  try { if (it.id) await api.put(`/api/v1/laundry/items/${it.id}`, body); else await api.post('/api/v1/laundry/items', body); itOpen.value = false; toast.success(t('اتحفظ')); await load(); }
  catch (e) { toast.error(errText(e)); } finally { busy.value = ''; }
}
// a plan
const plOpen = ref(false); const pl = reactive<any>({ name: '' });
function openPlan(x?: any) { Object.assign(pl, x ? { id: x.id, name: x.name, pieces: String(x.pieces), price: String(x.price), days: String(x.days) } : { id: '', name: '', pieces: '30', price: '', days: '30' }); plOpen.value = true; }
async function savePlan(archive: boolean) {
  if (archive && !(await confirm({ title: t('تشيل {0}؟', [pl.name]), message: t('المشتركين فيه بيكمّلوا لحد ما اشتراكهم يخلص.'), danger: true }))) return;
  busy.value = 'plan';
  const body = { name: pl.name.trim(), pieces: Number(pl.pieces), price: Number(pl.price) || 0, days: Number(pl.days) || 30, status: archive ? 'archived' : 'active' };
  try { if (pl.id) await api.put(`/api/v1/laundry/plans/${pl.id}`, body); else await api.post('/api/v1/laundry/plans', body); plOpen.value = false; toast.success(t('اتحفظ')); await load(); }
  catch (e) { toast.error(errText(e)); } finally { busy.value = ''; }
}
// selling a subscription
const sellOpen = ref(false); const registers = ref<any[]>([]); const sell = reactive<any>({ customer: null, plan_id: '', method: 'cash', register_id: '' });
const cq = ref(''); const hits = ref<any[]>([]); let ctimer: any = null;
watch(cq, (v) => { clearTimeout(ctimer); if (v.trim().length < 2) { hits.value = []; return; } ctimer = setTimeout(async () => { try { hits.value = (await api.get(`/api/v1/customers/search${qs({ q: v.trim() })}`)).items; } catch { hits.value = []; } }, 250); });
async function openSell() {
  if (!registers.value.length) { try { registers.value = (await api.get('/api/v1/pos/boot')).registers; } catch { registers.value = []; } }
  Object.assign(sell, { customer: null, plan_id: s.value.plans[0]?.id || '', method: 'cash', register_id: registers.value.find((g: any) => g.open_shifts > 0)?.id || registers.value[0]?.id || '' });
  sellOpen.value = true;
}
async function doSell() {
  busy.value = 'sell';
  try {
    const plan = s.value.plans.find((p: any) => p.id === sell.plan_id);
    await api.post('/api/v1/laundry/subs', { customer_id: sell.customer.id, plan_id: sell.plan_id, register_id: sell.register_id, payments: plan.price > 0 ? [{ method: sell.method, amount: plan.price }] : [] });
    toast.success(t('الاشتراك اتباع')); sellOpen.value = false; await loadSubs();
  } catch (e) { toast.error(errText(e)); } finally { busy.value = ''; }
}
onMounted(async () => { await load(); if (tab.value === 'plans') loadSubs(); });
</script>
<style>
.es-cards{display:grid;grid-template-columns:repeat(auto-fill,minmax(240px,1fr));gap:12px}
</style>
