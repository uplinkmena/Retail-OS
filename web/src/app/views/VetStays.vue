<template>
  <div class="stack lg">
    <PageHeader :title="$t('الاستضافة')" :description="$t('الحيوانات اللي قاعدة عندنا، واللي جاية، واللي خرجت.')">
      <template #actions><UiButton v-if="can('vet.reception')" variant="primary" icon="plus" @click="openNew">{{ $t('استضافة جديدة') }}</UiButton></template>
    </PageHeader>
    <UiTabs v-model="tab" :tabs="[{ key: 'now', label: $t('موجودين') }, { key: 'coming', label: $t('جايين') }, { key: 'past', label: $t('خرجوا') }]" />
    <section class="panel">
      <UiSkeleton v-if="!d" :lines="5" style="padding:18px" />
      <UiEmpty v-else-if="!d.items.length" icon="home" :title="tab === 'now' ? $t('مفيش حد في الاستضافة دلوقتي') : tab === 'coming' ? $t('مفيش حجوزات جاية') : $t('مفيش استضافات قديمة')"
        :text="tab === 'past' ? '' : $t('احجز استضافة من هنا أو من ملف الحيوان.')" />
      <ul v-else class="vs-list">
        <li v-for="s in d.items" :key="s.id" class="vst-row">
          <RouterLink :to="`/pets/${s.pet_id}`" class="vq-pet">
            <PetAvatar :name="s.pet_name" :species="s.species" :src="petPhoto(s.photo_media_id)" size="md" :alert="!!s.alerts" />
            <span class="vq-who"><strong>{{ s.pet_name }}</strong><span class="vq-sub">{{ s.owner_name }}</span></span>
          </RouterLink>
          <span class="vst-dates">
            <span>{{ $t('من {0} لـ{1}', [dayText(s.from_on), dayText(s.to_on)]) }}</span>
            <span class="vq-sub">{{ s.status === 'in' ? $t('{0} ليلة لحد دلوقتي', [nightsSoFar(s)]) : s.status === 'out' ? $t('{0} ليلة', [s.nights]) : $t('{0} ليلة', [plannedNights(s)]) }}<template v-if="s.cage">، {{ $t('قفص {0}', [s.cage]) }}</template></span>
          </span>
          <span class="vst-care">
            <span v-if="s.food"><UiIcon name="utensils" :size="13" />{{ s.food }}</span>
            <span v-if="s.meds"><UiIcon name="pill" :size="13" />{{ s.meds }}</span>
            <span v-if="s.alerts" class="vq-alert"><UiIcon name="alert" :size="13" />{{ s.alerts }}</span>
          </span>
          <span class="vst-act">
            <template v-if="s.status === 'booked' && can('vet.reception')">
              <UiButton size="sm" variant="primary" :loading="busy === s.id" @click="checkIn(s)">{{ $t('دخل') }}</UiButton>
              <UiButton size="sm" variant="ghost" @click="cancel(s)">{{ $t('إلغاء') }}</UiButton>
            </template>
            <UiButton v-else-if="s.status === 'in' && can('pos.sell')" size="sm" variant="primary" icon="cash" @click="openOut(s)">{{ $t('خروج وحساب') }}</UiButton>
            <template v-else-if="s.status === 'out'"><span class="num sm">{{ fmtMoney(s.total, cur) }}</span></template>
            <UiBadge v-else :tone="STAY_TONE[s.status]" dot>{{ STAY_STATUS()[s.status] }}</UiBadge>
          </span>
        </li>
      </ul>
    </section>

    <UiModal :open="!!out" :title="out ? $t('خروج {0}', [out.pet_name]) : ''" @close="out = null">
      <div v-if="out" class="stack">
        <div class="bk-sum big"><span>{{ $t('{0} ليلة × {1}', [nightsSoFar(out), fmtMoney(out.rate, cur)]) }}</span><span class="num">{{ fmtMoney(nightsSoFar(out) * out.rate, cur) }}</span></div>
        <UiField :label="$t('طريقة الدفع')" v-slot="x"><UiSelect :id="x.id" v-model="pay.method" :options="METHODS()" /></UiField>
        <UiField v-if="registers.length > 1" :label="$t('الخزنة')" v-slot="x"><UiSelect :id="x.id" v-model="pay.register_id" :options="registers.map((r: any) => ({ value: r.id, label: r.name }))" /></UiField>
        <p class="caption t-3" style="margin:0">{{ $t('الليالي بتتحسب من يوم الدخول لحد النهارده، وأقل حاجة ليلة.') }}</p>
      </div>
      <template #footer><UiButton variant="primary" icon="check" :disabled="!pay.register_id" :loading="busy === 'out'" @click="checkOut">{{ $t('حصّل وخرّجه') }}</UiButton></template>
    </UiModal>

    <UiModal :open="nwOpen" :title="$t('استضافة جديدة')" @close="nwOpen = false">
      <div class="stack">
        <UiField :label="$t('الحيوان')" v-slot="x">
          <UiInput :id="x.id" v-model="pq" icon="search" :placeholder="$t('اسمه أو موبايل صاحبه')" autocomplete="off" />
        </UiField>
        <div v-if="!nw.pet && pets.length" class="bk-hits"><button v-for="p in pets" :key="p.id" type="button" @click="nw.pet = p"><strong class="grow sm">{{ p.name }}</strong><span class="caption t-3">{{ p.owner }}</span></button></div>
        <div v-if="nw.pet" class="row between"><strong>{{ nw.pet.name }} <span class="caption t-3">{{ nw.pet.owner }}</span></strong><UiButton size="sm" variant="ghost" icon="close" @click="nw.pet = null">{{ $t('غيّر') }}</UiButton></div>
        <div class="form-grid">
          <UiField :label="$t('من')" v-slot="x"><UiInput :id="x.id" v-model="nw.from_on" type="date" dir="ltr" /></UiField>
          <UiField :label="$t('لحد')" v-slot="x"><UiInput :id="x.id" v-model="nw.to_on" type="date" dir="ltr" /></UiField>
          <UiField :label="$t('سعر الليلة')" v-slot="x"><UiInput :id="x.id" v-model="nw.rate" type="number" dir="ltr" /></UiField>
          <UiField :label="$t('القفص / الأوضة')" v-slot="x"><UiInput :id="x.id" v-model="nw.cage" /></UiField>
        </div>
        <UiField :label="$t('الأكل')" v-slot="x"><UiInput :id="x.id" v-model="nw.food" /></UiField>
        <UiSwitch v-model="nw.check_in" :label="$t('دخل دلوقتي')" />
      </div>
      <template #footer><UiButton variant="primary" icon="check" :disabled="!nw.pet || !nw.from_on || !nw.to_on || nw.to_on < nw.from_on" :loading="busy === 'new'" @click="create">{{ $t('احجز') }}</UiButton></template>
    </UiModal>
  </div>
</template>
<script setup lang="ts">
import { computed, onMounted, reactive, ref, watch } from 'vue';
import { useRoute, useRouter } from 'vue-router';
import PageHeader from '../../shell/PageHeader.vue';
import { UiBadge, UiButton, UiEmpty, UiField, UiIcon, UiInput, UiModal, UiSelect, UiSkeleton, UiSwitch, UiTabs, confirm, fmtMoney, toast } from '../../ui';
import { api, errText } from '../../api';
import { can, me } from '../session';
import { t } from '../../i18n';
import { METHODS, addDays, dayText, daysBetween } from '../bookings';
import { STAY_STATUS, STAY_TONE, petPhoto } from '../vet';
import PetAvatar from '../components/PetAvatar.vue';
import '../bookings.css';

/** Boarding: who sleeps here tonight, what they eat and take, who comes next — and the nights billed when they leave. */
const route = useRoute(); const router = useRouter();
const cur = computed(() => me.value?.tenant.currency || 'EGP');
const tz = computed(() => me.value?.tenant.timezone || 'Africa/Cairo');
const tab = ref(['now', 'coming', 'past'].includes(String(route.query.tab)) ? String(route.query.tab) : 'now');
const d = ref<any>(null); const busy = ref('');
const dayOf = (s: string) => new Date(s).toLocaleDateString('en-CA', { timeZone: tz.value });
const nightsSoFar = (s: any) => Math.max(1, daysBetween(s.checked_in_at ? dayOf(s.checked_in_at) : s.from_on, d.value?.today || s.to_on));
const plannedNights = (s: any) => Math.max(1, daysBetween(s.from_on, s.to_on));
async function load() { d.value = null; try { d.value = await api.get(`/api/v1/vet/stays?tab=${tab.value}`); } catch (e) { toast.error(errText(e)); d.value = { items: [] }; } }
watch(tab, (v) => { router.replace({ query: v === 'now' ? {} : { tab: v } }); load(); });
async function checkIn(s: any) { busy.value = s.id; try { await api.post(`/api/v1/vet/stays/${s.id}/in`, {}); toast.success(t('{0} دخل الاستضافة', [s.pet_name])); await load(); } catch (e) { toast.error(errText(e)); } finally { busy.value = ''; } }
async function cancel(s: any) {
  if (!(await confirm({ title: t('تلغي حجز {0}؟', [s.pet_name]), danger: true, confirmLabel: t('ألغي الحجز'), cancelLabel: t('سيبه') }))) return;
  try { await api.post(`/api/v1/vet/stays/${s.id}/cancel`, {}); await load(); } catch (e) { toast.error(errText(e)); }
}
const out = ref<any>(null); const registers = ref<any[]>([]); const pay = reactive({ method: 'cash', register_id: '' });
function openOut(s: any) { out.value = s; }
async function checkOut() {
  busy.value = 'out';
  try { const r = await api.post(`/api/v1/vet/stays/${out.value.id}/out`, { register_id: pay.register_id, payments: [{ method: pay.method, amount: nightsSoFar(out.value) * out.value.rate }] });
    toast.success(t('{0} خرج — فاتورة {1}', [out.value.pet_name, r.sale.code])); out.value = null; await load(); }
  catch (e) { toast.error(errText(e)); } finally { busy.value = ''; }
}
const nwOpen = ref(false); const pq = ref(''); const pets = ref<any[]>([]);
const nw = reactive<any>({ pet: null, from_on: '', to_on: '', rate: '', cage: '', food: '', check_in: true });
let timer: any = null;
watch(pq, (v) => { clearTimeout(timer); if (v.trim().length < 2) { pets.value = []; return; }
  timer = setTimeout(async () => { try { pets.value = (await api.get(`/api/v1/vet/owners?q=${encodeURIComponent(v.trim())}`)).items.flatMap((o: any) => o.pets.map((p: any) => ({ ...p, owner: o.name }))); } catch { pets.value = []; } }, 250); });
async function openNew() {
  let rate = 150; try { rate = (await api.get('/api/v1/vet/setup')).settings.boarding_rate; } catch { /* the default */ }
  const today = d.value?.today || new Date().toLocaleDateString('en-CA', { timeZone: tz.value });
  Object.assign(nw, { pet: null, from_on: today, to_on: addDays(today, 3), rate: String(rate), cage: '', food: '', check_in: true }); pq.value = ''; nwOpen.value = true;
}
async function create() {
  busy.value = 'new';
  try { await api.post('/api/v1/vet/stays', { pet_id: nw.pet.id, from_on: nw.from_on, to_on: nw.to_on, rate: Number(nw.rate) || 0, cage: nw.cage.trim() || null, food: nw.food.trim() || null, check_in: !!nw.check_in });
    nwOpen.value = false; toast.success(t('اتحجز')); tab.value = nw.check_in ? 'now' : 'coming'; await load(); }
  catch (e) { toast.error(errText(e)); } finally { busy.value = ''; }
}
onMounted(async () => {
  await load();
  try { registers.value = (await api.get('/api/v1/pos/boot')).registers || []; pay.register_id = registers.value.find((r: any) => r.open_shifts > 0)?.id || registers.value[0]?.id || ''; } catch { /* no till */ }
});
import '../vet.css';
</script>
<style>
.vs-list{list-style:none;margin:0;padding:0}
.vst-row{display:grid;grid-template-columns:minmax(180px,1.2fr) minmax(160px,1fr) minmax(160px,1.2fr) auto;gap:16px;align-items:center;padding:12px 18px;border-top:1px solid var(--line)}
.vst-row:first-child{border-top:0}
.vst-dates{display:flex;flex-direction:column;font-size:var(--fs-sm);font-variant-numeric:tabular-nums}
.vst-care{display:flex;flex-direction:column;gap:2px;font-size:12px;color:var(--ink-2)}
.vst-care span{display:inline-flex;align-items:center;gap:6px}
.vst-act{display:flex;gap:6px;justify-content:flex-end;align-items:center}
@media (max-width:860px){.vst-row{grid-template-columns:1fr auto;row-gap:6px}.vst-dates,.vst-care{grid-column:1 / -1}.vst-act{grid-row:1;grid-column:2}}
</style>
