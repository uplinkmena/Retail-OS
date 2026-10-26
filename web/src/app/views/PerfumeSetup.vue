<template>
  <div class="stack lg">
    <PageHeader :title="$t('الروايح والأسعار')" :description="$t('الروايح وزيوتها، جدول الأسعار بالحجم والتركيز، والإعدادات.')" />
    <UiTabs v-model="tab" :tabs="tabs" />
    <UiSkeleton v-if="!s" :lines="8" />

    <!-- scents -->
    <template v-else-if="tab === 'scents'">
      <div class="row between wrap" style="gap:12px">
        <UiInput v-model="q" icon="search" :placeholder="$t('دوّر على ريحة')" style="width:240px" :aria-label="$t('بحث')" />
        <UiButton v-if="can('perfume.manage')" variant="primary" icon="plus" @click="openScent()">{{ $t('ريحة جديدة') }}</UiButton>
      </div>
      <UiTable :columns="scentCols" :rows="shownScents" clickable @row-click="(x: any) => can('perfume.manage') && openScent(x)" :empty-title="$t('لسه مفيش روايح')" :empty-text="$t('ضيف الريحة، وزيتها بيتعمل لوحده صنف في المخزون بالملّي.')">
        <template #cell-name="{ row }"><span class="stack" style="gap:0"><strong class="sm">{{ row.name }} <UiIcon v-if="row.popular" name="star" :size="12" /></strong><span v-if="row.inspired_by" class="caption t-3"><bdi>{{ row.inspired_by }}</bdi></span></span></template>
        <template #cell-family="{ row }">{{ row.family ? $t(row.family) : '—' }} · {{ GENDER()[row.gender] }}</template>
        <template #cell-premium_pct="{ row }"><span class="num">{{ row.premium_pct ? `+${row.premium_pct}%` : '—' }}</span></template>
        <template #cell-oil_ml="{ row }"><span class="num" :class="row.oil_ml < 30 ? 't-bad' : ''">{{ fmtNum(row.oil_ml, 0) }} {{ $t('مل') }}</span></template>
        <template #cell-oil_cost="{ row }"><span class="num">{{ fmtMoney(row.oil_cost, cur) }}</span></template>
      </UiTable>
      <p class="caption t-3" style="margin:0">{{ $t('رصيد الزيوت والإزايز بيزيد من المشتريات أو «التسويات» في المخزون.') }}</p>
    </template>

    <!-- the price grid -->
    <template v-else-if="tab === 'prices'">
      <section class="panel">
        <div class="panel-head"><h2>{{ $t('جدول الأسعار') }}</h2><UiButton v-if="can('perfume.manage')" size="sm" icon="plus" @click="addSize">{{ $t('حجم جديد') }}</UiButton></div>
        <div class="panel-body">
          <div class="sa-wrap">
            <table class="sa-table">
              <thead><tr><th>{{ $t('الحجم') }}</th><th v-for="l in s.levels" :key="l.id" class="num">{{ l.name }} <span class="caption t-3">({{ l.oil_pct }}%)</span></th><th class="num">{{ $t('تكلفة الإزازة') }}</th><th class="num">{{ $t('الإزايز') }}</th></tr></thead>
              <tbody>
                <tr v-for="z in grid" :key="z.id || z.key">
                  <td><span class="row" style="gap:6px"><input v-model="z.ml" type="number" class="sa-in" dir="ltr" :aria-label="$t('مل')" :disabled="!!z.id" /> {{ $t('مل') }}</span></td>
                  <td v-for="l in s.levels" :key="l.id"><input v-model="z.prices[l.id]" type="number" class="sa-in" dir="ltr" :aria-label="`${z.ml} ${l.name}`" /></td>
                  <td><input v-model="z.bottle_cost" type="number" class="sa-in" dir="ltr" :placeholder="$t('زي ما هي')" :aria-label="$t('تكلفة الإزازة')" /></td>
                  <td class="num" :class="z.bottles < 3 ? 't-bad' : ''">{{ z.id ? fmtNum(z.bottles, 0) : '—' }}</td>
                </tr>
              </tbody>
            </table>
          </div>
          <p class="caption t-3">{{ $t('السعر النهائي = سعر الجدول + زيادة الريحة لو غالية، ويتقرّب لأقرب {0} جنيه.', [s.settings.round_to]) }}</p>
          <UiButton v-if="can('perfume.manage')" variant="primary" icon="check" :loading="busy === 'grid'" @click="saveGrid">{{ $t('حفظ الجدول') }}</UiButton>
        </div>
      </section>
      <section class="panel">
        <div class="panel-head"><h2>{{ $t('التركيزات') }}</h2></div>
        <div class="panel-body stack">
          <div v-for="l in levels" :key="l.id" class="row" style="gap:8px">
            <UiInput v-model="l.name" style="max-width:200px" :aria-label="$t('الاسم')" />
            <input v-model="l.oil_pct" type="number" class="sa-in" dir="ltr" :aria-label="$t('نسبة الزيت')" /> <span class="sm t-2">{{ $t('% زيت') }}</span>
          </div>
          <div><UiButton v-if="can('perfume.manage')" icon="check" :loading="busy === 'levels'" @click="saveLevels">{{ $t('حفظ التركيزات') }}</UiButton></div>
        </div>
      </section>
    </template>

    <!-- settings -->
    <template v-else-if="tab === 'rules'">
      <section class="panel"><div class="panel-body stack">
        <div class="form-grid">
          <UiField :label="$t('المثبت لكل 100 مل (مل)')" :hint="$t('0 = من غير مثبت')" v-slot="x"><UiInput :id="x.id" v-model="r.fixative_per_100" type="number" dir="ltr" /></UiField>
          <UiField :label="$t('خصم التعبئة %')" :hint="$t('لما العميل يجيب إزازته')" v-slot="x"><UiInput :id="x.id" v-model="r.refill_discount_pct" type="number" dir="ltr" /></UiField>
          <UiField :label="$t('قرّب السعر لأقرب (جنيه)')" :hint="$t('0 = من غير تقريب')" v-slot="x"><UiInput :id="x.id" v-model="r.round_to" type="number" dir="ltr" /></UiField>
        </div>
        <p class="caption t-3" style="margin:0">{{ $t('رصيد الكحول دلوقتي: {0} مل', [fmtNum(s.alcohol_ml, 0)]) }}</p>
        <div><UiButton v-if="can('perfume.manage')" variant="primary" icon="check" :loading="busy === 'rules'" @click="saveRules">{{ $t('حفظ') }}</UiButton></div>
      </div></section>
    </template>

    <UiModal :open="scOpen" :title="sc.id ? $t('تعديل {0}', [sc.name]) : $t('ريحة جديدة')" @close="scOpen = false">
      <div class="stack">
        <div class="form-grid">
          <UiField :label="$t('الاسم')" v-slot="x"><UiInput :id="x.id" v-model="sc.name" :placeholder="$t('سوفاج')" /></UiField>
          <UiField :label="$t('مستوحى من (اختياري)')" v-slot="x"><UiInput :id="x.id" v-model="sc.inspired_by" dir="ltr" placeholder="Dior Sauvage" /></UiField>
          <UiField :label="$t('العيلة')" v-slot="x"><UiSelect :id="x.id" v-model="sc.family" :options="[{ value: '', label: '—' }, ...s.families.map((f: string) => ({ value: f, label: t(f) }))]" /></UiField>
          <UiField :label="$t('لمين')" v-slot="x"><UiSelect :id="x.id" v-model="sc.gender" :options="Object.entries(GENDER()).map(([value, label]) => ({ value, label }))" /></UiField>
          <UiField :label="$t('زيادة على السعر %')" :hint="$t('للزيوت الغالية')" v-slot="x"><UiInput :id="x.id" v-model="sc.premium_pct" type="number" dir="ltr" /></UiField>
          <UiField :label="$t('تكلفة الملّي من الزيت')" v-slot="x"><UiInput :id="x.id" v-model="sc.oil_cost_per_ml" type="number" dir="ltr" /></UiField>
        </div>
        <UiField :label="$t('وصف (اختياري)')" v-slot="x"><UiInput :id="x.id" v-model="sc.notes" :placeholder="$t('خشبي منعش، بيثبت طول اليوم')" /></UiField>
        <UiSwitch v-model="sc.popular" :label="$t('من الأكثر طلبًا')" />
        <UiSwitch v-model="sc.online" :label="$t('يظهر في التطبيق')" />
        <UiButton v-if="sc.id" variant="ghost" icon="trash" @click="saveScent(true)">{{ $t('شيل الريحة') }}</UiButton>
      </div>
      <template #footer><UiButton variant="primary" icon="check" :disabled="(sc.name || '').trim().length < 2" :loading="busy === 'scent'" @click="saveScent(false)">{{ $t('حفظ') }}</UiButton></template>
    </UiModal>
  </div>
</template>
<script setup lang="ts">
import { computed, onMounted, reactive, ref, watch } from 'vue';
import { useRoute, useRouter } from 'vue-router';
import PageHeader from '../../shell/PageHeader.vue';
import { UiButton, UiField, UiIcon, UiInput, UiModal, UiSelect, UiSkeleton, UiSwitch, UiTable, UiTabs, confirm, fmtMoney, fmtNum, toast } from '../../ui';
import { api, errText } from '../../api';
import { can, me } from '../session';
import { t } from '../../i18n';
import '../bookings.css';

/** What a perfume shop decides once: its scents and their oils, its price grid, its strengths and rules. */
const route = useRoute(); const router = useRouter();
const cur = computed(() => me.value?.tenant.currency || 'EGP');
const GENDER = (): Record<string, string> => ({ men: t('رجالي'), women: t('حريمي'), unisex: t('للاتنين') });
const s = ref<any>(null); const busy = ref(''); const q = ref(''); const tab = ref(String(route.query.tab || 'scents'));
const tabs = computed(() => [{ key: 'scents', label: t('الروايح'), count: s.value?.scents.length }, { key: 'prices', label: t('الأسعار والتركيزات') }, { key: 'rules', label: t('الإعدادات') }]);
watch(tab, (v) => router.replace({ query: { tab: v } }));
const scentCols = computed(() => [{ key: 'name', label: t('الريحة') }, { key: 'family', label: t('العيلة') }, { key: 'premium_pct', label: t('زيادة'), num: true, width: '90px' },
  { key: 'oil_ml', label: t('الزيت عندك'), num: true, width: '120px' }, { key: 'oil_cost', label: t('تكلفة الملّي'), num: true, width: '120px' }]);
const shownScents = computed(() => (s.value?.scents || []).filter((x: any) => !q.value.trim() || `${x.name} ${x.inspired_by || ''}`.toLowerCase().includes(q.value.trim().toLowerCase())));
const grid = ref<any[]>([]); const levels = ref<any[]>([]); const r = reactive<any>({});
async function load() {
  try {
    s.value = await api.get('/api/v1/perfume/setup');
    grid.value = s.value.sizes.map((z: any) => ({ id: z.id, ml: z.ml, name: z.name, bottles: z.bottles, bottle_cost: '', prices: Object.fromEntries(s.value.levels.map((l: any) => [l.id, z.prices?.[l.id] ?? ''])) }));
    levels.value = s.value.levels.map((l: any) => ({ ...l, oil_pct: String(l.oil_pct) }));
    Object.assign(r, s.value.settings);
  } catch (e) { toast.error(errText(e)); }
}
function addSize() { grid.value.push({ id: '', key: Date.now(), ml: '', bottles: 0, bottle_cost: '', prices: Object.fromEntries(s.value.levels.map((l: any) => [l.id, ''])) }); }
async function saveGrid() {
  busy.value = 'grid';
  try {
    for (const z of grid.value) {
      if (!(Number(z.ml) > 0)) continue;
      const body = { ml: Number(z.ml), name: `${Number(z.ml)} مل`, prices: Object.fromEntries(Object.entries(z.prices).filter(([, v]) => v !== '' && v != null).map(([k, v]) => [k, Number(v)])), bottle_cost: z.bottle_cost === '' ? null : Number(z.bottle_cost) };
      if (z.id) await api.put(`/api/v1/perfume/sizes/${z.id}`, body); else await api.post('/api/v1/perfume/sizes', body);
    }
    toast.success(t('اتحفظ')); await load();
  } catch (e) { toast.error(errText(e)); } finally { busy.value = ''; }
}
async function saveLevels() {
  busy.value = 'levels';
  try { for (const [i, l] of levels.value.entries()) await api.put(`/api/v1/perfume/levels/${l.id}`, { name: l.name, oil_pct: Number(l.oil_pct), sort: i }); toast.success(t('اتحفظ')); await load(); }
  catch (e) { toast.error(errText(e)); } finally { busy.value = ''; }
}
async function saveRules() {
  busy.value = 'rules';
  try { await api.put('/api/v1/perfume/settings', { fixative_per_100: Number(r.fixative_per_100) || 0, refill_discount_pct: Number(r.refill_discount_pct) || 0, round_to: Number(r.round_to) || 0 }); toast.success(t('اتحفظ')); await load(); }
  catch (e) { toast.error(errText(e)); } finally { busy.value = ''; }
}
const scOpen = ref(false); const sc = reactive<any>({});
function openScent(x?: any) {
  Object.assign(sc, x ? { id: x.id, name: x.name, inspired_by: x.inspired_by || '', family: x.family || '', gender: x.gender, premium_pct: String(x.premium_pct), oil_cost_per_ml: String(x.oil_cost || ''), notes: x.notes || '', popular: x.popular, online: x.online }
    : { id: '', name: '', inspired_by: '', family: '', gender: 'unisex', premium_pct: '0', oil_cost_per_ml: '', notes: '', popular: false, online: true });
  scOpen.value = true;
}
async function saveScent(archive: boolean) {
  if (archive && !(await confirm({ title: t('تشيل {0}؟', [sc.name]), message: t('التركيبات القديمة بتفضل.'), danger: true }))) return;
  busy.value = 'scent';
  const body = { name: sc.name.trim(), inspired_by: sc.inspired_by.trim() || null, family: sc.family || null, gender: sc.gender, premium_pct: Number(sc.premium_pct) || 0, oil_cost_per_ml: sc.oil_cost_per_ml === '' ? null : Number(sc.oil_cost_per_ml),
    notes: sc.notes.trim() || null, popular: !!sc.popular, online: !!sc.online, status: archive ? 'archived' : 'active' };
  try { if (sc.id) await api.put(`/api/v1/perfume/scents/${sc.id}`, body); else await api.post('/api/v1/perfume/scents', body); scOpen.value = false; toast.success(t('اتحفظ')); await load(); }
  catch (e) { toast.error(errText(e)); } finally { busy.value = ''; }
}
onMounted(load);
</script>
<style>
.sa-wrap{overflow-x:auto}
.sa-table{width:100%;border-collapse:collapse;min-width:560px}
.sa-table th,.sa-table td{padding:6px 4px;border-bottom:1px solid var(--line);text-align:start}
.sa-table th{font-size:12px;color:var(--ink-3);font-weight:600}
.sa-in{width:72px;height:32px;border-radius:6px;border:1px solid var(--line-strong);background:var(--tile);color:var(--ink);text-align:center}
</style>
