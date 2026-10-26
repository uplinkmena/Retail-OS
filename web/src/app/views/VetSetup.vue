<template>
  <div class="stack lg">
    <PageHeader :title="$t('إعداد العيادة')" :description="$t('أسعار الخدمات، جدول التطعيمات، الاستضافة والتذكير.')" />
    <UiTabs v-model="tab" :tabs="tabs" />
    <UiSkeleton v-if="!s" :lines="8" />

    <section v-else-if="tab === 'services'" class="panel">
      <div class="panel-head"><h2>{{ $t('خدمات العيادة') }}</h2><span class="caption t-3">{{ $t('بتظهر كأزرار سريعة في الكشف') }}</span></div>
      <div class="panel-body flush">
        <div v-for="x in services" :key="x.variant_id" class="vsu-row">
          <span class="grow sm">{{ x.name }}</span>
          <label class="vsu-price"><span class="sr-only">{{ $t('سعر {0}', [x.name]) }}</span><input v-model="x.price" type="number" min="0" dir="ltr" :disabled="!can('vet.manage')" /><span class="caption t-3">{{ cur }}</span></label>
          <UiButton v-if="can('vet.manage')" size="sm" variant="ghost" icon="trash" :aria-label="$t('شيل {0}', [x.name])" @click="archive(x)" />
        </div>
        <div v-if="can('vet.manage')" class="vsu-row vsu-new">
          <UiInput v-model="ns.name" :placeholder="$t('خدمة جديدة: تعقيم، تركيب كانيولا…')" :aria-label="$t('اسم الخدمة')" class="grow" />
          <label class="vsu-price"><span class="sr-only">{{ $t('السعر') }}</span><input v-model="ns.price" type="number" min="0" dir="ltr" :placeholder="$t('السعر')" /></label>
          <UiButton size="sm" icon="plus" :disabled="ns.name.trim().length < 2 || ns.price === ''" @click="addService">{{ $t('ضيف') }}</UiButton>
        </div>
      </div>
      <div v-if="can('vet.manage')" class="panel-body" style="border-top:1px solid var(--line)"><UiButton variant="primary" icon="check" :loading="busy === 'prices'" :disabled="!changed.length" @click="savePrices">{{ changed.length ? $t('حفظ {0} سعر', [changed.length]) : $t('الأسعار متحفظة') }}</UiButton></div>
    </section>

    <section v-else-if="tab === 'vaccines'" class="panel">
      <div class="panel-head"><h2>{{ $t('جدول التطعيمات') }}</h2><UiButton v-if="can('vet.manage')" size="sm" icon="plus" @click="openVax()">{{ $t('تطعيم جديد') }}</UiButton></div>
      <div class="panel-body flush">
        <button v-for="x in s.vaccines" :key="x.id" type="button" class="vsu-vx" :disabled="!can('vet.manage')" @click="openVax(x)">
          <span class="grow stack" style="gap:2px"><strong class="sm">{{ x.name }}</strong>
            <span class="caption t-3">{{ VAX_KIND()[x.kind] }}، {{ x.species.length ? x.species.map((k: string) => SPECIES()[k]).join(' و') : $t('كل الأنواع') }}</span></span>
          <span class="vsu-c"><span class="caption t-3">{{ $t('بيتكرر كل') }}</span><span class="sm">{{ everyText(x.every_days) }}</span></span>
          <span class="vsu-c"><span class="caption t-3">{{ $t('السعر') }}</span><span class="sm num">{{ x.price != null ? fmtMoney(x.price, cur) : '—' }}</span></span>
          <span class="vsu-c"><span class="caption t-3">{{ $t('في المخزون') }}</span><span class="sm num" :class="x.on_hand <= 2 ? 't-bad' : ''">{{ fmtNum(x.on_hand) }}</span></span>
        </button>
        <p class="caption t-3" style="margin:0;padding:12px 18px">{{ $t('كل تطعيم صنف في المخزون («تطعيمات وأدوية»)؛ رصيده بيزيد من المشتريات، وبيتخصم لما يتدّى في زيارة.') }}</p>
      </div>
    </section>

    <section v-else class="panel"><div class="panel-body stack">
      <div class="form-grid">
        <UiField :label="$t('سعر ليلة الاستضافة')" v-slot="x"><UiInput :id="x.id" v-model="r.boarding_rate" type="number" dir="ltr" :disabled="!can('vet.manage')" /></UiField>
        <UiField :label="$t('فكّر قبل التطعيم بكام يوم')" :hint="$t('0 = يوم الميعاد نفسه')" v-slot="x"><UiInput :id="x.id" v-model="r.remind_days" type="number" dir="ltr" :disabled="!can('vet.manage')" /></UiField>
      </div>
      <UiSwitch v-model="r.reminders" :label="$t('ابعت تذكير التطعيم على واتساب لوحده')" :disabled="!can('vet.manage')" />
      <UiSwitch v-model="r.followups" :label="$t('ابعت تذكير المتابعة قبلها بيوم')" :disabled="!can('vet.manage')" />
      <div><UiButton v-if="can('vet.manage')" variant="primary" icon="check" :loading="busy === 'rules'" @click="saveRules">{{ $t('حفظ') }}</UiButton></div>
    </div></section>

    <UiModal :open="vxOpen" :title="vx.id ? $t('تعديل {0}', [vx.name]) : $t('تطعيم جديد')" @close="vxOpen = false">
      <div class="stack">
        <div class="form-grid">
          <UiField :label="$t('الاسم')" v-slot="x"><UiInput :id="x.id" v-model="vx.name" :placeholder="$t('الخماسي (كلاب)')" /></UiField>
          <UiField :label="$t('النوع')" v-slot="x"><UiSelect :id="x.id" v-model="vx.kind" :options="Object.entries(VAX_KIND()).map(([value, label]) => ({ value, label }))" /></UiField>
          <UiField :label="$t('بيتكرر كل كام يوم')" :hint="$t('365 = سنة، 90 = 3 شهور')" v-slot="x"><UiInput :id="x.id" v-model="vx.every_days" type="number" dir="ltr" /></UiField>
          <UiField :label="$t('السعر')" v-slot="x"><UiInput :id="x.id" v-model="vx.price" type="number" dir="ltr" /></UiField>
          <UiField :label="$t('التكلفة')" v-slot="x"><UiInput :id="x.id" v-model="vx.cost" type="number" dir="ltr" /></UiField>
        </div>
        <fieldset class="vci-set">
          <legend>{{ $t('لأي حيوانات؟') }} <span class="caption t-3">{{ $t('(ولا حاجة = الكل)') }}</span></legend>
          <div class="vci-chips"><button v-for="(l, k) in SPECIES()" :key="k" type="button" class="bk-chip" :class="{ on: vx.species.includes(k) }" :aria-pressed="vx.species.includes(k)" @click="toggle(k)">{{ l }}</button></div>
        </fieldset>
        <UiButton v-if="vx.id" variant="ghost" icon="trash" @click="saveVax(true)">{{ $t('شيل التطعيم ده من الجدول') }}</UiButton>
      </div>
      <template #footer><UiButton variant="primary" icon="check" :disabled="vx.name.trim().length < 2 || !(Number(vx.every_days) > 0)" :loading="busy === 'vax'" @click="saveVax(false)">{{ $t('حفظ') }}</UiButton></template>
    </UiModal>
  </div>
</template>
<script setup lang="ts">
import { computed, onMounted, reactive, ref, watch } from 'vue';
import { useRoute, useRouter } from 'vue-router';
import PageHeader from '../../shell/PageHeader.vue';
import { UiButton, UiField, UiInput, UiModal, UiSelect, UiSkeleton, UiSwitch, UiTabs, confirm, fmtMoney, fmtNum, toast } from '../../ui';
import { api, errText } from '../../api';
import { can, me } from '../session';
import { t } from '../../i18n';
import { SPECIES, VAX_KIND, everyText } from '../vet';
import '../bookings.css';

/** What a clinic decides once: what its services cost, which vaccines it gives and how often, and how it reminds. */
const route = useRoute(); const router = useRouter();
const cur = computed(() => me.value?.tenant.currency || 'EGP');
const s = ref<any>(null); const busy = ref('');
const tab = ref(['services', 'vaccines', 'rules'].includes(String(route.query.tab)) ? String(route.query.tab) : 'services');
const tabs = computed(() => [{ key: 'services', label: t('الخدمات والأسعار'), count: s.value?.services.length }, { key: 'vaccines', label: t('التطعيمات'), count: s.value?.vaccines.length }, { key: 'rules', label: t('الاستضافة والتذكير') }]);
watch(tab, (v) => router.replace({ query: v === 'services' ? {} : { tab: v } }));
const services = ref<any[]>([]); const orig = new Map<string, number>(); const r = reactive<any>({});
const changed = computed(() => services.value.filter((x) => x.price !== '' && Number(x.price) !== orig.get(x.variant_id)));
async function load() {
  try {
    s.value = await api.get('/api/v1/vet/setup');
    services.value = s.value.services.map((x: any) => ({ ...x, price: x.price })); orig.clear(); for (const x of s.value.services) orig.set(x.variant_id, Number(x.price));
    Object.assign(r, s.value.settings);
  } catch (e) { toast.error(errText(e)); }
}
async function savePrices() {
  busy.value = 'prices';
  try { for (const x of changed.value) await api.put(`/api/v1/vet/services/${x.variant_id}`, { price: Number(x.price) }); toast.success(t('الأسعار اتحفظت')); await load(); }
  catch (e) { toast.error(errText(e)); } finally { busy.value = ''; }
}
const ns = reactive({ name: '', price: '' as any });
async function addService() { try { await api.post('/api/v1/vet/services', { name: ns.name.trim(), price: Number(ns.price) }); ns.name = ''; ns.price = ''; await load(); } catch (e) { toast.error(errText(e)); } }
async function archive(x: any) {
  if (!(await confirm({ title: t('تشيل «{0}»؟', [x.name]), message: t('مش هتظهر في الكشف تاني. الزيارات القديمة بتفضل زي ما هي.'), danger: true, confirmLabel: t('شيلها') }))) return;
  try { await api.put(`/api/v1/vet/services/${x.variant_id}`, { price: Number(x.price) || 0, archive: true }); await load(); } catch (e) { toast.error(errText(e)); }
}
const vxOpen = ref(false); const vx = reactive<any>({ species: [] });
function openVax(x?: any) {
  Object.assign(vx, x ? { id: x.id, name: x.name, kind: x.kind, every_days: String(x.every_days), price: x.price ?? '', cost: x.cost ?? '', species: [...x.species] }
    : { id: '', name: '', kind: 'vaccine', every_days: '365', price: '', cost: '', species: [] });
  vxOpen.value = true;
}
function toggle(k: string) { const i = vx.species.indexOf(k); if (i >= 0) vx.species.splice(i, 1); else vx.species.push(k); }
async function saveVax(archive: boolean) {
  if (archive && !(await confirm({ title: t('تشيل {0} من الجدول؟', [vx.name]), message: t('الكارنيهات القديمة بتفضل، بس مش هيظهر في الكشف.'), danger: true, confirmLabel: t('شيله') }))) return;
  busy.value = 'vax';
  const body = { name: vx.name.trim(), kind: vx.kind, species: vx.species, every_days: Number(vx.every_days), price: vx.price === '' ? null : Number(vx.price), cost: vx.cost === '' ? null : Number(vx.cost), status: archive ? 'archived' : 'active' };
  try { if (vx.id) await api.put(`/api/v1/vet/vaccines/${vx.id}`, body); else await api.post('/api/v1/vet/vaccines', body); vxOpen.value = false; toast.success(t('اتحفظ')); await load(); }
  catch (e) { toast.error(errText(e)); } finally { busy.value = ''; }
}
async function saveRules() {
  busy.value = 'rules';
  try { await api.put('/api/v1/vet/settings', { boarding_rate: Number(r.boarding_rate) || 0, remind_days: Number(r.remind_days) || 0, reminders: !!r.reminders, followups: !!r.followups }); toast.success(t('اتحفظ')); await load(); }
  catch (e) { toast.error(errText(e)); } finally { busy.value = ''; }
}
onMounted(load);
</script>
<style>
.vsu-row{display:flex;align-items:center;gap:12px;padding:10px 18px;border-bottom:1px solid var(--line)}
.vsu-new{background:var(--tile-2)}
.vsu-price{display:inline-flex;align-items:center;gap:6px}
.vsu-price input{width:96px;height:36px;border-radius:var(--r-1);border:1px solid var(--line-strong);background:var(--tile);color:var(--ink);text-align:center;font-variant-numeric:tabular-nums}
.vsu-vx{display:flex;align-items:center;gap:18px;width:100%;padding:12px 18px;border:0;border-bottom:1px solid var(--line);background:transparent;color:inherit;text-align:start;cursor:pointer}
.vsu-vx:hover:not(:disabled){background:var(--tile-2)}
.vsu-vx:disabled{cursor:default}
.vsu-c{display:flex;flex-direction:column;min-width:96px}
.vci-set{border:0;margin:0;padding:0}
.vci-set legend{padding:0;margin-bottom:8px;font-size:var(--fs-sm);font-weight:600}
.vci-chips{display:flex;flex-wrap:wrap;gap:8px}
@media (max-width:640px){.vsu-vx{flex-wrap:wrap;gap:8px 18px}.vsu-vx > .grow{flex-basis:100%}}
</style>
