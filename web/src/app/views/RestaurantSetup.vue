<template>
  <div class="stack lg">
    <PageHeader :title="$t('إعداد المطعم')" :description="$t('الترابيزات والأماكن، محطات المطبخ، الاختيارات والإضافات، تكلفة كل طبق، وخدمة الصالة.')" />
    <UiTabs v-model="tab" :tabs="tabs" />
    <UiSkeleton v-if="!d" :lines="6" />

    <!-- tables -->
    <template v-else-if="tab === 'tables'">
      <div class="row wrap">
        <UiSelect v-if="d.branches.length > 1" v-model="branchId" :options="d.branches.map((b: any) => ({ value: b.id, label: b.name }))" />
        <div class="grow"></div>
        <UiButton icon="plus" @click="addArea">{{ $t('مكان جديد') }}</UiButton>
        <UiButton variant="primary" icon="plus" @click="tbl.open = true">{{ $t('ضيف ترابيزات') }}</UiButton>
      </div>
      <UiEmpty v-if="!branchTables.length" icon="coffee" :title="$t('لسه مفيش ترابيزات')" :text="$t('ضيف مثلاً من 1 لـ 12 مرة واحدة، وقسّمهم على الصالة والتراس.')" />
      <section v-for="a in areaGroups" :key="a.id || 'none'" class="panel">
        <div class="panel-head"><h2>{{ a.name }}</h2><span class="caption t-3">{{ $t('{0} ترابيزة · {1} كرسي', [a.tables.length, a.tables.reduce((n: number, x: any) => n + x.seats, 0)]) }}</span></div>
        <div class="panel-body rs-tables">
          <button v-for="x in a.tables" :key="x.id" type="button" class="rs-table" @click="editTable(x)"><strong>{{ x.name }}</strong><span class="caption t-3">{{ $t('{0} كرسي', [x.seats]) }}</span></button>
        </div>
      </section>
    </template>

    <!-- stations -->
    <template v-else-if="tab === 'stations'">
      <UiAlert tone="info">{{ $t('كل محطة بتشوف الأصناف اللي من تصنيفاتها بس. محطة من غير تصنيفات بتاخد أي حاجة مالهاش محطة. الأصناف اللي مالهاش محطة خالص (زي المياه) مابتروحش المطبخ.') }}</UiAlert>
      <div class="row"><div class="grow"></div><UiButton variant="primary" icon="plus" @click="editStation(null)">{{ $t('محطة جديدة') }}</UiButton></div>
      <UiEmpty v-if="!d.stations.length" icon="coffee" :title="$t('مفيش محطات')" :text="$t('من غير محطات، كل الطلبات بتظهر على شاشة مطبخ واحدة.')" />
      <div class="rs-cards">
        <button v-for="s in d.stations" :key="s.id" type="button" class="rs-card" @click="editStation(s)">
          <strong>{{ s.name }}</strong>
          <span class="caption t-3">{{ s.category_ids.length ? s.category_ids.map(catName).join('، ') : $t('أي حاجة مالهاش محطة') }}</span>
        </button>
      </div>
    </template>

    <!-- menu choices -->
    <template v-else-if="tab === 'choices'">
      <UiAlert tone="info">{{ $t('اعمل المجموعة مرة واحدة (مثلاً «الحجم» أو «إضافات») واربطها بالأصناف من صفحة الصنف. الكاشير والويتر والعميل على التطبيق بيختاروا منها، والسعر بيتحسب لوحده.') }}</UiAlert>
      <div class="row"><div class="grow"></div><UiButton variant="primary" icon="plus" @click="editGroup(null)">{{ $t('مجموعة جديدة') }}</UiButton></div>
      <UiEmpty v-if="!d.groups.length" icon="sliders" :title="$t('مفيش اختيارات لسه')" />
      <div class="rs-cards">
        <button v-for="g in d.groups" :key="g.id" type="button" class="rs-card" @click="editGroup(g)">
          <span class="row between"><strong>{{ g.name }}</strong><span class="caption t-3">{{ rule(g) }}</span></span>
          <span class="row wrap" style="gap:4px"><UiBadge v-for="o in g.options" :key="o.id" :tone="o.is_default ? 'primary' : 'neutral'">{{ o.name }}<template v-if="o.price_delta"> +{{ fmtDec(o.price_delta) }}</template></UiBadge></span>
          <span class="caption t-3">{{ $t('على {0} صنف', [g.products]) }}</span>
        </button>
      </div>
    </template>

    <!-- plate cost -->
    <template v-else-if="tab === 'costs'">
      <UiAlert tone="info">{{ $t('التكلفة من الوصفة بمتوسط تكلفة الخامات النهارده. المطاعم الناجحة بتحاول تخلي تكلفة الخامات 25–35% من سعر الطبق.') }}</UiAlert>
      <section class="panel">
        <UiTable :columns="costCols" :rows="costs" row-key="product_id" :loading="costsLoading" :empty-title="$t('مفيش أطباق ليها وصفة لسه')" clickable @row-click="(r: any) => router.push(`/products/${r.product_id}`)">
          <template #cell-price="{ row }"><span class="num">{{ fmtMoney(row.price, currency) }}</span></template>
          <template #cell-cost="{ row }"><span class="num">{{ fmtMoney(row.cost, currency) }}</span></template>
          <template #cell-margin="{ row }"><span class="num">{{ fmtMoney(row.margin, currency) }}</span></template>
          <template #cell-pct="{ row }"><UiBadge :tone="row.food_cost_pct === null ? 'neutral' : row.food_cost_pct > 40 ? 'danger' : row.food_cost_pct > 35 ? 'warning' : 'success'">{{ row.food_cost_pct === null ? '—' : `${row.food_cost_pct}%` }}</UiBadge></template>
        </UiTable>
      </section>
    </template>

    <!-- settings -->
    <template v-else-if="tab === 'settings'">
      <section class="panel"><div class="panel-body stack">
        <UiField :label="$t('خدمة الصالة %')" :hint="$t('بتتضاف على حساب الترابيزة كسطر في الفاتورة. صفر = مفيش خدمة.')" v-slot="x"><UiInput :id="x.id" v-model="cfg.service_pct" dir="ltr" inputmode="decimal" /></UiField>
        <UiSwitch v-model="cfg.service_on_takeaway" :label="$t('الخدمة على التيك أواي كمان')" />
        <UiField :label="$t('الطلب يتأخر بعد كام دقيقة؟')" :hint="$t('التذكرة بتحمر على شاشة المطبخ بعد الوقت ده.')" v-slot="x"><UiInput :id="x.id" v-model="cfg.ticket_ready_minutes" dir="ltr" inputmode="numeric" /></UiField>
        <UiButton variant="primary" class="self-start" :loading="busy" @click="saveCfg">{{ $t('حفظ') }}</UiButton>
      </div></section>
    </template>

    <!-- editors -->
    <UiDrawer :open="tbl.open" :title="$t('ضيف ترابيزات')" @close="tbl.open = false">
      <div class="stack">
        <UiField :label="$t('المكان')" v-slot="x"><UiSelect :id="x.id" v-model="tbl.area_id" :options="[{ value: '', label: $t('من غير مكان') }, ...branchAreas.map((a: any) => ({ value: a.id, label: a.name }))]" /></UiField>
        <div class="form-grid">
          <UiField :label="$t('من رقم')" v-slot="x"><UiInput :id="x.id" v-model="tbl.from" dir="ltr" inputmode="numeric" /></UiField>
          <UiField :label="$t('لحد رقم')" v-slot="x"><UiInput :id="x.id" v-model="tbl.to" dir="ltr" inputmode="numeric" /></UiField>
        </div>
        <div class="form-grid">
          <UiField :label="$t('قبل الرقم (اختياري)')" :hint="$t('مثلاً «ت » تبقى «ت 1، ت 2…»')" v-slot="x"><UiInput :id="x.id" v-model="tbl.prefix" /></UiField>
          <UiField :label="$t('كراسي لكل ترابيزة')" v-slot="x"><UiInput :id="x.id" v-model="tbl.seats" dir="ltr" inputmode="numeric" /></UiField>
        </div>
      </div>
      <template #footer><UiButton variant="primary" :loading="busy" :disabled="!(Number(tbl.from) > 0 && Number(tbl.to) >= Number(tbl.from))" @click="addTables">{{ $t('ضيف') }}</UiButton></template>
    </UiDrawer>

    <UiDrawer :open="!!station" :title="station?.id ? $t('تعديل محطة') : $t('محطة جديدة')" @close="station = null">
      <div v-if="station" class="stack">
        <UiField :label="$t('الاسم')" v-slot="x"><UiInput :id="x.id" v-model="station.name" :placeholder="$t('مثلاً: الشواية')" /></UiField>
        <span class="sm">{{ $t('بتعمل أنهي تصنيفات؟') }}</span>
        <label v-for="c in d.categories" :key="c.id" class="rs-check"><input type="checkbox" :checked="station.category_ids.includes(c.id)" @change="toggleCat(c.id)" /> {{ c.name }}</label>
      </div>
      <template #footer>
        <UiButton variant="primary" :loading="busy" :disabled="!station?.name?.trim()" @click="saveStation">{{ $t('حفظ') }}</UiButton>
        <div class="grow"></div>
        <UiButton v-if="station?.id" variant="ghost" @click="archiveStation">{{ $t('شيل المحطة') }}</UiButton>
      </template>
    </UiDrawer>

    <UiDrawer :open="!!group" :title="group?.id ? $t('تعديل مجموعة') : $t('مجموعة اختيارات جديدة')" width="560px" @close="group = null">
      <div v-if="group" class="stack">
        <UiField :label="$t('اسم المجموعة')" v-slot="x"><UiInput :id="x.id" v-model="group.name" :placeholder="$t('مثلاً: الحجم، الصوص، إضافات')" /></UiField>
        <div class="form-grid">
          <UiField :label="$t('أقل عدد يختاره')" :hint="$t('0 = اختياري')" v-slot="x"><UiInput :id="x.id" v-model="group.min_select" dir="ltr" inputmode="numeric" /></UiField>
          <UiField :label="$t('أكتر عدد')" v-slot="x"><UiInput :id="x.id" v-model="group.max_select" dir="ltr" inputmode="numeric" /></UiField>
        </div>
        <span class="sm">{{ $t('الاختيارات') }}</span>
        <div v-for="(o, i) in group.options" :key="i" class="rs-opt">
          <UiInput v-model="o.name" :placeholder="$t('الاسم')" />
          <UiInput v-model="o.price_delta" dir="ltr" inputmode="decimal" :placeholder="$t('+السعر')" class="rs-price" />
          <label class="rs-check caption"><input type="checkbox" v-model="o.is_default" /> {{ $t('افتراضي') }}</label>
          <UiButton size="sm" variant="ghost" icon="trash" :aria-label="$t('شيل')" :disabled="group.options.length < 2" @click="group.options.splice(i, 1)" />
        </div>
        <UiButton size="sm" icon="plus" class="self-start" @click="group.options.push({ name: '', price_delta: '0', is_default: false })">{{ $t('اختيار تاني') }}</UiButton>
      </div>
      <template #footer>
        <UiButton variant="primary" :loading="busy" :disabled="!groupValid" @click="saveGroup">{{ $t('حفظ') }}</UiButton>
        <div class="grow"></div>
        <UiButton v-if="group?.id" variant="ghost" @click="archiveGroup">{{ $t('شيل المجموعة') }}</UiButton>
      </template>
    </UiDrawer>
  </div>
</template>
<script setup lang="ts">
import { computed, onMounted, reactive, ref, watch } from 'vue';
import { useRoute, useRouter } from 'vue-router';
import PageHeader from '../../shell/PageHeader.vue';
import { UiAlert, UiBadge, UiButton, UiDrawer, UiEmpty, UiField, UiInput, UiSelect, UiSkeleton, UiSwitch, UiTable, UiTabs, confirm, fmtDec, fmtMoney, prompt, toast } from '../../ui';
import { api, errText } from '../../api';
import { hasModule, me } from '../session';
import { t } from '../../i18n';

const route = useRoute(); const router = useRouter();
const d = ref<any>(null); const busy = ref(false);
const tab = ref(String(route.query.tab || (hasModule('restaurant') ? 'tables' : 'choices')));
watch(tab, (v) => { router.replace({ query: { tab: v } }); if (v === 'costs') loadCosts(); });
const tabs = computed(() => [
  ...(hasModule('restaurant') ? [{ key: 'tables', label: t('الترابيزات') }] : []),
  ...(hasModule('kitchen') ? [{ key: 'stations', label: t('محطات المطبخ') }] : []),
  ...(hasModule('modifiers') ? [{ key: 'choices', label: t('الاختيارات والإضافات') }] : []),
  ...(hasModule('recipes') ? [{ key: 'costs', label: t('تكلفة الأطباق') }] : []),
  { key: 'settings', label: t('الإعدادات') },
]);
const currency = computed(() => me.value?.tenant.currency || 'EGP');
const branchId = ref('');
const branchAreas = computed(() => (d.value?.areas || []).filter((a: any) => a.branch_id === branchId.value));
const branchTables = computed(() => (d.value?.tables || []).filter((x: any) => x.branch_id === branchId.value));
const areaGroups = computed(() => {
  const groups = branchAreas.value.map((a: any) => ({ id: a.id, name: a.name, tables: branchTables.value.filter((x: any) => x.area_id === a.id) }));
  const loose = branchTables.value.filter((x: any) => !x.area_id || !branchAreas.value.some((a: any) => a.id === x.area_id));
  if (loose.length) groups.push({ id: '', name: t('من غير مكان'), tables: loose });
  return groups;
});
const catName = (id: string) => d.value?.categories.find((c: any) => c.id === id)?.name || '—';
function rule(g: any) { return g.min_select >= 1 ? (g.max_select === 1 ? t('لازم يختار واحد') : t('من {0} لـ {1}', [g.min_select, g.max_select])) : t('اختياري · لحد {0}', [g.max_select]); }

async function load() {
  try { d.value = await api.get('/api/v1/restaurant/setup'); if (!branchId.value) branchId.value = d.value.branches[0]?.id || ''; Object.assign(cfg, d.value.settings); }
  catch (e) { toast.error(errText(e)); }
}

/* tables */
const tbl = reactive({ open: false, area_id: '', from: '1', to: '10', prefix: '', seats: '4' });
async function addArea() {
  const name = await prompt({ title: t('مكان جديد'), label: t('الاسم'), placeholder: t('مثلاً: التراس') });
  if (!name) return;
  try { await api.post('/api/v1/restaurant/areas', { branch_id: branchId.value, name }); await load(); } catch (e) { toast.error(errText(e)); }
}
async function addTables() {
  busy.value = true;
  try {
    const r = await api.post('/api/v1/restaurant/tables', { branch_id: branchId.value, area_id: tbl.area_id || null, from: Number(tbl.from), to: Number(tbl.to), prefix: tbl.prefix, seats: Number(tbl.seats) || 4 });
    toast.success(t('اتضاف {0} ترابيزة', [r.made])); tbl.open = false; await load();
  } catch (e) { toast.error(errText(e)); } finally { busy.value = false; }
}
async function editTable(x: any) {
  const name = await prompt({ title: t('تعديل «{0}»', [x.name]), label: t('الاسم (فاضي = شيل الترابيزة)'), placeholder: x.name });
  if (name === null) return;
  try {
    if (!name.trim()) {
      if (!(await confirm({ title: t('تشيل «{0}»؟', [x.name]), danger: true }))) return;
      await api.put(`/api/v1/restaurant/tables/${x.id}`, { name: x.name, area_id: x.area_id, seats: x.seats, status: 'archived' });
    } else await api.put(`/api/v1/restaurant/tables/${x.id}`, { name: name.trim(), area_id: x.area_id, seats: x.seats });
    await load();
  } catch (e) { toast.error(errText(e)); }
}

/* stations */
const station = ref<any>(null);
function editStation(s: any) { station.value = s ? { ...s, category_ids: [...s.category_ids] } : { name: '', category_ids: [] }; }
function toggleCat(id: string) { const a = station.value.category_ids; const i = a.indexOf(id); if (i >= 0) a.splice(i, 1); else a.push(id); }
async function saveStation() {
  busy.value = true;
  try {
    const body = { name: station.value.name.trim(), category_ids: station.value.category_ids };
    if (station.value.id) await api.put(`/api/v1/restaurant/stations/${station.value.id}`, body);
    else await api.post('/api/v1/restaurant/stations', { ...body, branch_id: branchId.value });
    station.value = null; await load();
  } catch (e) { toast.error(errText(e)); } finally { busy.value = false; }
}
async function archiveStation() {
  try { await api.put(`/api/v1/restaurant/stations/${station.value.id}`, { name: station.value.name, category_ids: station.value.category_ids, status: 'archived' }); station.value = null; await load(); }
  catch (e) { toast.error(errText(e)); }
}

/* choices */
const group = ref<any>(null);
function editGroup(g: any) {
  group.value = g
    ? { id: g.id, name: g.name, min_select: String(g.min_select), max_select: String(g.max_select), options: g.options.map((o: any) => ({ id: o.id, name: o.name, price_delta: String(o.price_delta), is_default: o.is_default })) }
    : { name: '', min_select: '0', max_select: '1', options: [{ name: '', price_delta: '0', is_default: false }] };
}
const groupValid = computed(() => !!group.value?.name?.trim() && group.value.options.every((o: any) => o.name.trim()) && Number(group.value.max_select) >= Math.max(1, Number(group.value.min_select)));
async function saveGroup() {
  busy.value = true;
  try {
    const body = { name: group.value.name.trim(), min_select: Number(group.value.min_select) || 0, max_select: Number(group.value.max_select) || 1,
      options: group.value.options.map((o: any) => ({ id: o.id || null, name: o.name.trim(), price_delta: Number(o.price_delta) || 0, is_default: !!o.is_default })) };
    if (group.value.id) await api.put(`/api/v1/modifier-groups/${group.value.id}`, body); else await api.post('/api/v1/modifier-groups', body);
    group.value = null; await load();
  } catch (e) { toast.error(errText(e)); } finally { busy.value = false; }
}
async function archiveGroup() {
  if (!(await confirm({ title: t('تشيل «{0}»؟', [group.value.name]), message: t('الأصناف اللي عليها مش هتسأل عنها تاني. الفواتير القديمة زي ما هي.'), danger: true }))) return;
  try { await api.post(`/api/v1/modifier-groups/${group.value.id}/archive`, {}); group.value = null; await load(); } catch (e) { toast.error(errText(e)); }
}

/* costs */
const costs = ref<any[]>([]); const costsLoading = ref(false);
const costCols = [{ key: 'name', label: t('الطبق') }, { key: 'price', label: t('السعر'), num: true }, { key: 'cost', label: t('تكلفة الخامات'), num: true }, { key: 'margin', label: t('المكسب'), num: true }, { key: 'pct', label: t('نسبة الخامات'), width: '130px' }];
async function loadCosts() { costsLoading.value = true; try { costs.value = (await api.get('/api/v1/restaurant/dish-costs')).items; } catch (e) { toast.error(errText(e)); } finally { costsLoading.value = false; } }

/* settings */
const cfg = reactive<any>({ service_pct: 0, service_on_takeaway: false, ticket_ready_minutes: 15 });
async function saveCfg() {
  busy.value = true;
  try { await api.put('/api/v1/restaurant/settings', { service_pct: Number(cfg.service_pct) || 0, service_on_takeaway: !!cfg.service_on_takeaway, ticket_ready_minutes: Number(cfg.ticket_ready_minutes) || 15 }); toast.success(t('اتحفظ')); }
  catch (e) { toast.error(errText(e)); } finally { busy.value = false; }
}
onMounted(async () => { await load(); if (tab.value === 'costs') loadCosts(); });
</script>
<style>
.rs-tables{display:grid;grid-template-columns:repeat(auto-fill,minmax(110px,1fr));gap:10px}
.rs-table{display:flex;flex-direction:column;gap:2px;padding:12px;border-radius:var(--r-2);border:1px solid var(--line);background:var(--tile);color:var(--ink);cursor:pointer;text-align:start}
.rs-cards{display:grid;grid-template-columns:repeat(auto-fill,minmax(260px,1fr));gap:12px}
.rs-card{display:flex;flex-direction:column;gap:8px;padding:14px;border-radius:var(--r-3);border:1px solid var(--line);background:var(--tile);color:var(--ink);cursor:pointer;text-align:start}
.rs-card:hover,.rs-table:hover{border-color:var(--brand)}
.rs-check{display:flex;align-items:center;gap:8px;cursor:pointer}
.rs-check input{width:16px;height:16px;accent-color:var(--brand)}
.rs-opt{display:flex;align-items:center;gap:8px}
.rs-opt>:first-child{flex:1}
.rs-price{width:100px}
</style>
