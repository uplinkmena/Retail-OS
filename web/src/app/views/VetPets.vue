<template>
  <div class="stack lg">
    <PageHeader :title="$t('الحيوانات')" :description="d ? $t('{0} حيوان', [d.total]) : ''">
      <template #actions><UiButton v-if="can('vet.reception')" variant="primary" icon="plus" @click="openNew">{{ $t('ملف جديد') }}</UiButton></template>
    </PageHeader>
    <div class="vps-bar">
      <UiInput v-model="q" icon="search" :placeholder="$t('اسم الحيوان، صاحبه، موبايله أو رقم الملف')" :aria-label="$t('بحث')" class="vps-q" />
      <div class="vps-chips" role="group" :aria-label="$t('النوع')">
        <button type="button" class="bk-chip" :class="{ on: !species }" :aria-pressed="!species" @click="species = ''">{{ $t('الكل') }}</button>
        <button v-for="k in ['cat', 'dog', 'bird', 'rabbit', 'other']" :key="k" type="button" class="bk-chip" :class="{ on: species === k }" :aria-pressed="species === k" @click="species = species === k ? '' : k">{{ SPECIES()[k] }}</button>
      </div>
      <UiSwitch v-model="dueOnly" :label="$t('تطعيمه مستحق')" />
    </div>
    <section class="panel">
      <UiSkeleton v-if="!d" :lines="8" style="padding:18px" />
      <UiEmpty v-else-if="!d.items.length" icon="paw" :title="q || species || dueOnly ? $t('مفيش نتايج') : $t('لسه مفيش حيوانات')" :text="q || species || dueOnly ? $t('جرّب كلمة تانية أو شيل الفلتر.') : $t('أول ما تستقبل حالة، ملفها بيتعمل هنا لوحده.')">
        <UiButton v-if="!q && !species && !dueOnly && can('vet.reception')" variant="primary" icon="plus" @click="openNew">{{ $t('ملف جديد') }}</UiButton>
      </UiEmpty>
      <ul v-else class="vps-list">
        <li v-for="x in d.items" :key="x.id">
          <RouterLink :to="`/pets/${x.id}`" class="vps-row">
            <PetAvatar :name="x.name" :species="x.species" :src="petPhoto(x.photo_media_id)" size="md" :alert="!!x.alerts" />
            <span class="vps-who"><strong>{{ x.name }}</strong><span>{{ SPECIES()[x.species] }}<template v-if="x.breed">، {{ x.breed }}</template></span></span>
            <span class="vps-col"><span class="vps-l">{{ $t('صاحبه') }}</span><span>{{ x.owner_name }}</span><span class="vps-ph">{{ x.owner_phone }}</span></span>
            <span class="vps-col vps-hide"><span class="vps-l">{{ $t('العمر') }}</span><span>{{ ageText(x.birth_date, d.today) || '—' }}</span></span>
            <span class="vps-col vps-hide"><span class="vps-l">{{ $t('آخر زيارة') }}</span><span>{{ x.last_visit_at ? dayText(dayOf(x.last_visit_at)) : '—' }}</span></span>
            <span class="vps-col vps-due"><span class="vps-l">{{ $t('التطعيم الجاي') }}</span>
              <span v-if="x.next_due" :class="`t-${dueState(x.next_due, d.today).tone === 'ok' ? '2' : dueState(x.next_due, d.today).tone}`">{{ dueState(x.next_due, d.today).tone === 'ok' ? dayText(x.next_due) : dueState(x.next_due, d.today).text }}</span>
              <span v-else class="t-3">—</span></span>
          </RouterLink>
        </li>
      </ul>
      <div v-if="d && d.total > d.per" style="padding:12px 18px"><UiPagination :offset="(page - 1) * d.per" :limit="d.per" :count="d.items.length" :total="d.total" @change="(o: number) => (page = Math.floor(o / d.per) + 1)" /></div>
    </section>

    <UiModal :open="nwOpen" :title="$t('ملف جديد')" @close="nwOpen = false">
      <div class="stack">
        <div class="form-grid">
          <UiField :label="$t('اسم صاحب الحيوان')" v-slot="x"><UiInput :id="x.id" v-model="nw.owner" /></UiField>
          <UiField :label="$t('الموبايل')" :hint="$t('لو مسجّل قبل كده، الحيوان هيتضاف لنفس الشخص')" v-slot="x"><UiInput :id="x.id" v-model="nw.phone" type="tel" dir="ltr" inputmode="tel" /></UiField>
          <UiField :label="$t('اسم الحيوان')" v-slot="x"><UiInput :id="x.id" v-model="nw.name" /></UiField>
          <UiField :label="$t('النوع')" v-slot="x"><UiSelect :id="x.id" v-model="nw.species" :options="Object.entries(SPECIES()).map(([value, label]) => ({ value, label }))" /></UiField>
          <UiField :label="$t('السلالة')" v-slot="x"><UiInput :id="x.id" v-model="nw.breed" /></UiField>
          <UiField :label="$t('تاريخ الميلاد (تقريبي)')" v-slot="x"><UiInput :id="x.id" v-model="nw.birth_date" type="date" dir="ltr" /></UiField>
        </div>
      </div>
      <template #footer><UiButton variant="primary" icon="check" :disabled="nw.owner.trim().length < 2 || nw.phone.replace(/\D/g, '').length < 8 || !nw.name.trim()" :loading="busy" @click="create">{{ $t('اعمل الملف') }}</UiButton></template>
    </UiModal>
  </div>
</template>
<script setup lang="ts">
import { computed, onMounted, reactive, ref, watch } from 'vue';
import { useRoute, useRouter } from 'vue-router';
import PageHeader from '../../shell/PageHeader.vue';
import { UiButton, UiEmpty, UiField, UiInput, UiModal, UiPagination, UiSelect, UiSkeleton, UiSwitch, toast } from '../../ui';
import { api, errText, qs } from '../../api';
import { can, me } from '../session';
import { t } from '../../i18n';
import { dayText } from '../bookings';
import { SPECIES, ageText, dueState, petPhoto } from '../vet';
import PetAvatar from '../components/PetAvatar.vue';
import '../bookings.css';

/** Every pet of the clinic: found by its name, its owner or the owner's phone; the ones whose vaccine is due on top of mind. */
const route = useRoute(); const router = useRouter();
const tz = computed(() => me.value?.tenant.timezone || 'Africa/Cairo');
const dayOf = (s: string) => new Date(s).toLocaleDateString('en-CA', { timeZone: tz.value });
const q = ref(String(route.query.q || '')); const species = ref(String(route.query.species || '')); const dueOnly = ref(route.query.due === '1'); const page = ref(Number(route.query.page) || 1);
const d = ref<any>(null);
let timer: any = null;
async function load() {
  try { d.value = await api.get('/api/v1/vet/pets' + qs({ q: q.value.trim(), species: species.value || undefined, due: dueOnly.value ? '1' : undefined, page: page.value })); }
  catch (e) { toast.error(errText(e)); }
}
watch([q, species, dueOnly], () => { page.value = 1; clearTimeout(timer); timer = setTimeout(sync, 250); });
watch(page, sync);
function sync() { router.replace({ query: { ...(q.value.trim() ? { q: q.value.trim() } : {}), ...(species.value ? { species: species.value } : {}), ...(dueOnly.value ? { due: '1' } : {}), ...(page.value > 1 ? { page: String(page.value) } : {}) } }); load(); }
const nwOpen = ref(false); const busy = ref(false); const nw = reactive({ owner: '', phone: '', name: '', species: 'cat', breed: '', birth_date: '' });
function openNew() { Object.assign(nw, { owner: '', phone: '', name: '', species: 'cat', breed: '', birth_date: '' }); nwOpen.value = true; }
async function create() {
  busy.value = true;
  try { const r = await api.post('/api/v1/vet/owners', { name: nw.owner.trim(), phone: nw.phone.trim(), pet: { name: nw.name.trim(), species: nw.species, breed: nw.breed.trim() || null, birth_date: nw.birth_date || null } });
    nwOpen.value = false; toast.success(t('الملف اتعمل')); router.push(`/pets/${r.pet.id}`); }
  catch (e) { toast.error(errText(e)); } finally { busy.value = false; }
}
onMounted(load);
import '../vet.css';
</script>
<style>
.vps-bar{display:flex;flex-wrap:wrap;gap:12px;align-items:center}
.vps-q{flex:1 1 280px;max-width:420px}
.vps-chips{display:flex;gap:6px;flex-wrap:wrap}
.vps-list{list-style:none;margin:0;padding:0}
.vps-list li{border-top:1px solid var(--line)}
.vps-list li:first-child{border-top:0}
.vps-row{display:grid;grid-template-columns:48px minmax(140px,1.2fr) minmax(150px,1.2fr) 110px 110px 140px;gap:16px;align-items:center;padding:12px 18px;color:inherit;text-decoration:none}
.vps-row:hover{background:var(--tile-2)}
.vps-row:focus-visible{outline:2px solid var(--focus, var(--brand));outline-offset:-2px}
.vps-who{display:flex;flex-direction:column;min-width:0}
.vps-who span{font-size:12px;color:var(--ink-3)}
.vps-col{display:flex;flex-direction:column;font-size:var(--fs-sm);min-width:0}
.vps-l{font-size:11px;color:var(--ink-3)}
.vps-ph{direction:ltr;text-align:end;align-self:flex-start;font-size:12px;color:var(--ink-3);font-variant-numeric:tabular-nums}
.vps-due span:last-child{font-weight:600}
@media (max-width:900px){.vps-row{grid-template-columns:48px minmax(0,1fr) minmax(0,1fr) 110px}.vps-hide{display:none}}
@media (max-width:560px){.vps-row{grid-template-columns:44px minmax(0,1fr) auto;gap:10px}.vps-row > .vps-col:nth-of-type(1){display:none}}
</style>
