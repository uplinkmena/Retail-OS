<template>
  <div class="stack lg">
    <RouterLink to="/pets" class="vv-back"><UiIcon name="chevron-right" :size="16" />{{ $t('الحيوانات') }}</RouterLink>
    <UiSkeleton v-if="!d" :lines="10" />
    <template v-else>
      <!-- the card: who this animal is, at a glance -->
      <section class="vp-card" :style="{ '--pa': SPECIES_HUE[p.species] }">
        <div class="vp-photo">
          <PetAvatar :name="p.name" :species="p.species" :src="petPhoto(p.photo_media_id, 'md')" size="xl" :alert="!!p.alerts" />
          <label v-if="can('vet.reception')" class="vp-up">
            <input type="file" accept="image/jpeg,image/png,image/webp" class="sr-only" @change="upload" />
            <UiIcon :name="busy === 'photo' ? 'spinner' : 'image'" :size="14" />{{ p.photo_media_id ? $t('غيّر الصورة') : $t('ضيف صورة') }}
          </label>
        </div>
        <div class="vp-id">
          <div class="vp-title">
            <h1>{{ p.name }}</h1>
            <UiBadge v-if="p.status !== 'active'" tone="neutral">{{ p.status === 'deceased' ? $t('متوفي') : $t('مؤرشف') }}</UiBadge>
          </div>
          <dl class="vp-facts">
            <div><dt>{{ $t('النوع') }}</dt><dd>{{ SPECIES()[p.species] }}<template v-if="p.breed">، {{ p.breed }}</template></dd></div>
            <div><dt>{{ $t('العمر') }}</dt><dd>{{ ageText(p.birth_date, d.today) || '—' }}</dd></div>
            <div><dt>{{ $t('الجنس') }}</dt><dd>{{ SEX()[p.sex] }}<template v-if="p.neutered">، {{ $t('متعقّم') }}</template></dd></div>
            <div><dt>{{ $t('الوزن') }}</dt><dd>{{ p.weight_kg != null ? `${kg(p.weight_kg)} ${$t('كجم')}` : '—' }}</dd></div>
            <div v-if="p.color"><dt>{{ $t('اللون') }}</dt><dd>{{ p.color }}</dd></div>
            <div v-if="p.microchip"><dt>{{ $t('الشريحة') }}</dt><dd dir="ltr">{{ p.microchip }}</dd></div>
            <div><dt>{{ $t('رقم الملف') }}</dt><dd dir="ltr">{{ p.code }}</dd></div>
          </dl>
        </div>
        <div class="vp-owner">
          <span class="caption t-3">{{ $t('صاحبه') }}</span>
          <strong>{{ d.owner?.name }}</strong>
          <a v-if="d.owner?.phone" :href="`tel:${d.owner.phone}`" class="vv-ph">{{ d.owner.phone }}</a>
          <div v-if="d.siblings.length" class="vp-sib">
            <span class="caption t-3">{{ $t('عنده كمان') }}</span>
            <RouterLink v-for="s in d.siblings" :key="s.id" :to="`/pets/${s.id}`" class="vp-sibl"><PetAvatar :name="s.name" :species="s.species" :src="petPhoto(s.photo_media_id)" size="xs" />{{ s.name }}</RouterLink>
          </div>
        </div>
      </section>

      <div v-if="p.alerts" class="vv-alert" role="alert"><UiIcon name="alert" :size="18" /><span><strong>{{ $t('انتبه:') }}</strong> {{ p.alerts }}</span></div>

      <div class="vp-actions">
        <UiButton v-if="d.open" variant="primary" icon="stethoscope" :to="`/visits/${d.open.id}`">{{ d.open.status === 'in_room' ? $t('افتح الكشف') : $t('في الدور — افتح الزيارة') }}</UiButton>
        <UiButton v-else-if="can('vet.reception') && p.status === 'active'" variant="primary" icon="plus" @click="ciOpen = true">{{ $t('دخّله الدور') }}</UiButton>
        <UiButton v-if="can('vet.treat')" variant="outline" icon="syringe" @click="openVax">{{ $t('سجّل تطعيم') }}</UiButton>
        <UiButton v-if="can('vet.reception') && p.status === 'active'" variant="outline" icon="home" @click="openStay">{{ $t('احجز استضافة') }}</UiButton>
        <UiButton variant="ghost" icon="printer" :to="`/pets/${p.id}/card`" target="_blank">{{ $t('اطبع الكارنيه') }}</UiButton>
        <UiButton v-if="can('vet.reception')" variant="ghost" icon="edit" @click="openEdit">{{ $t('عدّل البيانات') }}</UiButton>
      </div>

      <section class="panel">
        <div class="panel-head"><h2>{{ $t('الكارنيه') }}</h2><span class="caption t-3">{{ $t('آخر جرعة من كل تطعيم') }}</span></div>
        <div class="panel-body"><VaccineStamps :items="d.vaccinations.filter((x: any) => x.status === 'given')" :today="d.today" :empty="$t('لسه مفيش تطعيمات. سجّل أول تطعيم من الزرار اللي فوق.')" /></div>
      </section>

      <div class="vp-grid">
        <section class="panel">
          <UiTabs v-model="tab" :tabs="tabs" style="padding:0 18px" />
          <!-- visits -->
          <div v-if="tab === 'visits'" class="panel-body flush">
            <p v-if="!d.visits.length" class="nf-none">{{ $t('لسه مفيش زيارات.') }}</p>
            <ol class="vp-tl">
              <li v-for="x in d.visits" :key="x.id">
                <RouterLink :to="`/visits/${x.id}`" class="vp-tli">
                  <span class="vp-tld">{{ dayText(dayOf(x.arrived_at)) }}</span>
                  <span class="grow stack" style="gap:2px">
                    <strong class="sm">{{ x.diagnosis || KINDS()[x.kind] }}</strong>
                    <span v-if="x.complaint" class="caption t-2">{{ x.complaint }}</span>
                    <span v-if="x.rx?.length" class="caption t-3">{{ $t('الروشتة: {0}', [x.rx.map((r: any) => r.name).join('، ')]) }}</span>
                  </span>
                  <span class="stack" style="gap:2px;align-items:flex-end">
                    <UiBadge v-if="x.status !== 'done'" :tone="VSTATUS_TONE[x.status]" dot>{{ VSTATUS()[x.status] }}</UiBadge>
                    <span v-else class="num sm">{{ fmtMoney(x.total, cur) }}</span>
                    <span v-if="x.vet_label" class="caption t-3">{{ x.vet_label }}</span>
                  </span>
                </RouterLink>
              </li>
            </ol>
          </div>
          <!-- every dose, struck through when written by mistake -->
          <div v-else-if="tab === 'vaccines'" class="panel-body flush">
            <p v-if="!d.vaccinations.length" class="nf-none">{{ $t('لسه مفيش تطعيمات.') }}</p>
            <div v-for="x in d.vaccinations" :key="x.id" class="nf-row" :class="{ 'vp-void': x.status === 'void' }">
              <span class="vp-tld">{{ dayText(x.given_on) }}</span>
              <span class="grow stack" style="gap:0"><strong class="sm">{{ x.name }}</strong>
                <span class="caption t-3">{{ x.elsewhere ? $t('في عيادة تانية') : x.given_by || '' }}<template v-if="x.batch_no">، {{ $t('تشغيلة {0}', [x.batch_no]) }}</template><template v-if="x.status === 'void'">، {{ $t('اتشال') }}</template></span></span>
              <span class="caption t-2">{{ x.next_due_on ? $t('الجاي {0}', [dayText(x.next_due_on)]) : '' }}</span>
              <UiButton v-if="can('vet.treat') && x.status === 'given'" size="sm" variant="ghost" icon="trash" :aria-label="$t('شيل {0}', [x.name])" @click="unVax(x)" />
            </div>
          </div>
          <!-- boarding -->
          <div v-else-if="tab === 'stays'" class="panel-body flush">
            <p v-if="!d.stays.length" class="nf-none">{{ $t('ماقعدش عندنا قبل كده.') }}</p>
            <div v-for="s in d.stays" :key="s.id" class="nf-row">
              <span class="grow stack" style="gap:0"><strong class="sm">{{ $t('من {0} لـ{1}', [dayText(s.from_on), dayText(s.to_on)]) }}</strong><span class="caption t-3">{{ s.code }}<template v-if="s.cage">، {{ $t('قفص {0}', [s.cage]) }}</template></span></span>
              <UiBadge :tone="STAY_TONE[s.status]" dot>{{ STAY_STATUS()[s.status] }}</UiBadge>
              <span v-if="s.total != null" class="num sm">{{ fmtMoney(s.total, cur) }}</span>
            </div>
          </div>
          <div v-else class="panel-body">
            <p class="sm" style="margin:0;white-space:pre-wrap">{{ p.notes || $t('مفيش ملاحظات.') }}</p>
          </div>
        </section>
        <aside class="stack">
          <section class="panel"><div class="panel-head"><h2>{{ $t('الوزن') }}</h2></div><div class="panel-body"><WeightSpark :items="d.weights" /></div></section>
          <section v-if="d.due.length" class="panel">
            <div class="panel-head"><h2>{{ $t('الجاي') }}</h2></div>
            <div class="panel-body flush">
              <div v-for="x in d.due.slice(0, 6)" :key="x.id" class="nf-row"><span class="grow sm">{{ x.name }}</span><span class="caption" :class="`t-${dueState(x.next_due_on, d.today).tone === 'ok' ? '3' : dueState(x.next_due_on, d.today).tone}`">{{ dueState(x.next_due_on, d.today).text }}</span></div>
            </div>
          </section>
        </aside>
      </div>
    </template>

    <!-- edit -->
    <UiModal :open="edOpen" :title="$t('بيانات {0}', [p?.name])" @close="edOpen = false">
      <div class="form-grid">
        <UiField :label="$t('الاسم')" v-slot="x"><UiInput :id="x.id" v-model="ed.name" /></UiField>
        <UiField :label="$t('النوع')" v-slot="x"><UiSelect :id="x.id" v-model="ed.species" :options="Object.entries(SPECIES()).map(([value, label]) => ({ value, label }))" /></UiField>
        <UiField :label="$t('السلالة')" v-slot="x"><UiInput :id="x.id" v-model="ed.breed" /></UiField>
        <UiField :label="$t('الجنس')" v-slot="x"><UiSelect :id="x.id" v-model="ed.sex" :options="Object.entries(SEX()).map(([value, label]) => ({ value, label }))" /></UiField>
        <UiField :label="$t('تاريخ الميلاد')" :hint="$t('لو مش متأكد، حط تاريخ تقريبي')" v-slot="x"><UiInput :id="x.id" v-model="ed.birth_date" type="date" dir="ltr" /></UiField>
        <UiField :label="$t('اللون')" v-slot="x"><UiInput :id="x.id" v-model="ed.color" /></UiField>
        <UiField :label="$t('رقم الشريحة')" v-slot="x"><UiInput :id="x.id" v-model="ed.microchip" dir="ltr" /></UiField>
        <UiField :label="$t('الحالة')" v-slot="x"><UiSelect :id="x.id" v-model="ed.status" :options="[{ value: 'active', label: $t('نشط') }, { value: 'deceased', label: $t('متوفي') }, { value: 'archived', label: $t('مؤرشف') }]" /></UiField>
      </div>
      <div class="stack" style="margin-top:14px">
        <UiSwitch v-model="ed.neutered" :label="$t('متعقّم')" />
        <UiField :label="$t('تنبيه للدكتور')" :hint="$t('بيظهر بالأحمر في كل مكان: «بيعض»، «حساسية من البنسلين»')" v-slot="x"><UiInput :id="x.id" v-model="ed.alerts" /></UiField>
        <UiField :label="$t('ملاحظات')" v-slot="x"><UiTextarea :id="x.id" v-model="ed.notes" :rows="3" /></UiField>
      </div>
      <template #footer><UiButton variant="primary" icon="check" :disabled="!ed.name?.trim()" :loading="busy === 'edit'" @click="saveEdit">{{ $t('حفظ') }}</UiButton></template>
    </UiModal>

    <!-- a vaccine written down -->
    <UiModal :open="vxOpen" :title="$t('سجّل تطعيم لـ{0}', [p?.name])" @close="vxOpen = false">
      <div class="stack">
        <UiField :label="$t('التطعيم')" v-slot="x"><UiSelect :id="x.id" v-model="vx.type_id" :options="types.map((ty: any) => ({ value: ty.id, label: ty.name }))" :placeholder="$t('اختار')" /></UiField>
        <div class="form-grid">
          <UiField :label="$t('اتاخد يوم')" v-slot="x"><UiInput :id="x.id" v-model="vx.given_on" type="date" dir="ltr" /></UiField>
          <UiField :label="$t('الجرعة الجاية')" v-slot="x"><UiInput :id="x.id" v-model="vx.next_due_on" type="date" dir="ltr" /></UiField>
        </div>
        <UiSwitch v-model="vx.elsewhere" :label="$t('اتاخد في عيادة تانية (مش هيتحسب)')" />
        <p v-if="!vx.elsewhere" class="caption t-3" style="margin:0">{{ $t('لو اتدّى هنا، الأحسن تسجّله من الزيارة عشان يتحسب ويتخصم من المخزون.') }}</p>
      </div>
      <template #footer><UiButton variant="primary" icon="check" :disabled="!vx.type_id || !vx.given_on" :loading="busy === 'vax'" @click="saveVax">{{ $t('سجّل') }}</UiButton></template>
    </UiModal>

    <!-- boarding -->
    <UiModal :open="stOpen" :title="$t('استضافة {0}', [p?.name])" @close="stOpen = false">
      <div class="stack">
        <div class="form-grid">
          <UiField :label="$t('من')" v-slot="x"><UiInput :id="x.id" v-model="st.from_on" type="date" dir="ltr" /></UiField>
          <UiField :label="$t('لحد')" v-slot="x"><UiInput :id="x.id" v-model="st.to_on" type="date" dir="ltr" /></UiField>
          <UiField :label="$t('سعر الليلة')" v-slot="x"><UiInput :id="x.id" v-model="st.rate" type="number" dir="ltr" /></UiField>
          <UiField :label="$t('القفص / الأوضة')" v-slot="x"><UiInput :id="x.id" v-model="st.cage" /></UiField>
        </div>
        <UiField :label="$t('الأكل')" v-slot="x"><UiInput :id="x.id" v-model="st.food" :placeholder="$t('دراي فود مرتين في اليوم')" /></UiField>
        <UiField :label="$t('أدوية أثناء الاستضافة')" v-slot="x"><UiInput :id="x.id" v-model="st.meds" /></UiField>
        <p v-if="nights > 0" class="sm t-2" style="margin:0">{{ $t('{0} ليلة، حوالي {1}', [nights, fmtMoney(nights * Number(st.rate || 0), cur)]) }}</p>
        <UiSwitch v-model="st.check_in" :label="$t('دخل دلوقتي')" />
      </div>
      <template #footer><UiButton variant="primary" icon="check" :disabled="!st.from_on || !st.to_on || st.to_on < st.from_on" :loading="busy === 'stay'" @click="saveStay">{{ $t('احجز') }}</UiButton></template>
    </UiModal>

    <VetCheckIn :open="ciOpen" :preset-pet="d ? { ...p, owner_name: d.owner?.name, owner_phone: d.owner?.phone } : null" @close="ciOpen = false" @done="(v: any) => { ciOpen = false; load(); }" />
  </div>
</template>
<script setup lang="ts">
import { computed, onMounted, reactive, ref, watch } from 'vue';
import { useRoute } from 'vue-router';
import { UiBadge, UiButton, UiField, UiIcon, UiInput, UiModal, UiSelect, UiSkeleton, UiSwitch, UiTabs, UiTextarea, confirm, fmtMoney, toast } from '../../ui';
import { api, errText } from '../../api';
import { can, me } from '../session';
import { t } from '../../i18n';
import { addDays, dayText, daysBetween } from '../bookings';
import { KINDS, SEX, SPECIES, SPECIES_HUE, STAY_STATUS, STAY_TONE, VSTATUS, VSTATUS_TONE, ageText, dueState, kg, petPhoto } from '../vet';
import PetAvatar from '../components/PetAvatar.vue';
import VaccineStamps from '../components/VaccineStamps.vue';
import WeightSpark from '../components/WeightSpark.vue';
import VetCheckIn from '../components/VetCheckIn.vue';
import '../nursery.css';

/** A pet's file: who it is, its vaccine card, its visits and stays — and the next thing to do for it. */
const route = useRoute();
const d = ref<any>(null); const busy = ref(''); const types = ref<any[]>([]);
const p = computed(() => d.value?.pet || {});
const cur = computed(() => me.value?.tenant.currency || 'EGP');
const tz = computed(() => me.value?.tenant.timezone || 'Africa/Cairo');
const dayOf = (s: string) => new Date(s).toLocaleDateString('en-CA', { timeZone: tz.value });
const tab = ref('visits');
const tabs = computed(() => [{ key: 'visits', label: t('الزيارات'), count: d.value?.visits.length }, { key: 'vaccines', label: t('كل التطعيمات'), count: d.value?.vaccinations.length },
  { key: 'stays', label: t('الاستضافة'), count: d.value?.stays.length }, { key: 'notes', label: t('ملاحظات') }]);
async function load() { try { d.value = await api.get(`/api/v1/vet/pets/${route.params.id}`); } catch (e) { toast.error(errText(e)); } }
watch(() => route.params.id, () => { d.value = null; load(); });

async function upload(e: Event) {
  const file = (e.target as HTMLInputElement).files?.[0]; if (!file) return;
  busy.value = 'photo';
  try { await api.upload(`/api/v1/vet/pets/${p.value.id}/photo`, file, file.name); toast.success(t('الصورة اتحفظت')); await load(); }
  catch (err) { toast.error(errText(err)); } finally { busy.value = ''; (e.target as HTMLInputElement).value = ''; }
}

const edOpen = ref(false); const ed = reactive<any>({});
function openEdit() { Object.assign(ed, { ...p.value, breed: p.value.breed || '', birth_date: p.value.birth_date || '', color: p.value.color || '', microchip: p.value.microchip || '', alerts: p.value.alerts || '', notes: p.value.notes || '' }); edOpen.value = true; }
async function saveEdit() {
  busy.value = 'edit';
  const nz = (s: string) => (s || '').trim() || null;
  try { await api.put(`/api/v1/vet/pets/${p.value.id}`, { name: ed.name.trim(), species: ed.species, breed: nz(ed.breed), sex: ed.sex, birth_date: ed.birth_date || null, color: nz(ed.color), neutered: !!ed.neutered,
      microchip: nz(ed.microchip), alerts: nz(ed.alerts), notes: nz(ed.notes), status: ed.status });
    edOpen.value = false; toast.success(t('اتحفظ')); await load(); }
  catch (e) { toast.error(errText(e)); } finally { busy.value = ''; }
}

const vxOpen = ref(false); const vx = reactive<any>({ type_id: '', given_on: '', next_due_on: '', elsewhere: true });
async function openVax() {
  if (!types.value.length) { try { types.value = (await api.get('/api/v1/vet/setup')).vaccines.filter((ty: any) => !ty.species.length || ty.species.includes(p.value.species)); } catch (e) { toast.error(errText(e)); return; } }
  Object.assign(vx, { type_id: '', given_on: d.value.today, next_due_on: '', elsewhere: true }); vxOpen.value = true;
}
watch(() => [vx.type_id, vx.given_on], () => { const ty = types.value.find((x) => x.id === vx.type_id); if (ty && vx.given_on) vx.next_due_on = addDays(vx.given_on, ty.every_days); });
async function saveVax() {
  busy.value = 'vax';
  try { await api.post(`/api/v1/vet/pets/${p.value.id}/vaccines`, { type_id: vx.type_id, given_on: vx.given_on, next_due_on: vx.next_due_on || null, elsewhere: !!vx.elsewhere }); vxOpen.value = false; toast.success(t('اتسجّل')); await load(); }
  catch (e) { toast.error(errText(e)); } finally { busy.value = ''; }
}
async function unVax(x: any) {
  if (!(await confirm({ title: t('تشيل {0}؟', [x.name]), message: t('هيفضل في السجل متشطّب، ومش هيتحسب في المواعيد.'), danger: true, confirmLabel: t('شيله') }))) return;
  try { await api.del(`/api/v1/vet/vaccinations/${x.id}`); await load(); } catch (e) { toast.error(errText(e)); }
}

const stOpen = ref(false); const st = reactive<any>({});
const nights = computed(() => (st.from_on && st.to_on && st.to_on >= st.from_on ? Math.max(1, daysBetween(st.from_on, st.to_on)) : 0));
async function openStay() {
  let rate = 150; try { rate = (await api.get('/api/v1/vet/setup')).settings.boarding_rate; } catch { /* the default */ }
  Object.assign(st, { from_on: d.value.today, to_on: addDays(d.value.today, 3), rate: String(rate), cage: '', food: '', meds: '', check_in: true }); stOpen.value = true;
}
async function saveStay() {
  busy.value = 'stay';
  try { await api.post('/api/v1/vet/stays', { pet_id: p.value.id, from_on: st.from_on, to_on: st.to_on, rate: Number(st.rate) || 0, cage: st.cage.trim() || null, food: st.food.trim() || null, meds: st.meds.trim() || null, check_in: !!st.check_in });
    stOpen.value = false; toast.success(st.check_in ? t('دخل الاستضافة') : t('اتحجز')); tab.value = 'stays'; await load(); }
  catch (e) { toast.error(errText(e)); } finally { busy.value = ''; }
}
const ciOpen = ref(false);
onMounted(load);
import '../vet.css';
</script>
<style>
.vp-card{--pa:#6B665E;display:grid;grid-template-columns:auto minmax(0,1fr) minmax(200px,260px);gap:24px;align-items:start;padding:24px;border-radius:var(--r-3);border:1px solid var(--line);
  background:var(--tile);box-shadow:inset 0 4px 0 color-mix(in srgb,var(--pa) 70%,var(--tile))}
.vp-photo{display:flex;flex-direction:column;align-items:center;gap:8px}
.vp-up{display:inline-flex;align-items:center;gap:6px;min-height:32px;padding:0 10px;border-radius:var(--r-pill);font-size:12px;color:var(--ink-2);cursor:pointer}
.vp-up:hover{background:var(--tile-2);color:var(--ink)}
.vp-up:focus-within{outline:2px solid var(--focus, var(--brand));outline-offset:2px}
.vp-title{display:flex;align-items:center;gap:10px;flex-wrap:wrap}
.vp-title h1{margin:0;font-family:var(--display);font-size:clamp(28px,3.2vw,38px);line-height:1.15;letter-spacing:-.01em}
.vp-facts{display:grid;grid-template-columns:repeat(auto-fill,minmax(130px,1fr));gap:12px 20px;margin:16px 0 0}
.vp-facts dt{font-size:12px;color:var(--ink-3)}
.vp-facts dd{margin:2px 0 0;font-size:var(--fs-body);font-weight:600;font-variant-numeric:tabular-nums}
.vp-owner{display:flex;flex-direction:column;gap:2px;padding-inline-start:20px;border-inline-start:1px solid var(--line)}
.vp-sib{display:flex;flex-direction:column;gap:6px;margin-top:12px}
.vp-sibl{display:inline-flex;align-items:center;gap:8px;font-size:var(--fs-sm);color:var(--ink);text-decoration:none}
.vp-sibl:hover{text-decoration:underline}
.vp-actions{display:flex;flex-wrap:wrap;gap:8px}
.vp-grid{display:grid;grid-template-columns:minmax(0,1fr) 320px;gap:20px;align-items:start}
.vp-tl{list-style:none;margin:0;padding:0}
.vp-tl li{border-top:1px solid var(--line)}
.vp-tl li:first-child{border-top:0}
.vp-tli{display:flex;gap:14px;align-items:flex-start;padding:12px 18px;color:inherit;text-decoration:none}
.vp-tli:hover{background:var(--tile-2)}
.vp-tld{width:92px;flex:none;font-size:12px;color:var(--ink-3);font-variant-numeric:tabular-nums;padding-top:2px}
.vp-void strong{text-decoration:line-through;color:var(--ink-3)}
@media (max-width:1100px){.vp-grid{grid-template-columns:1fr}}
@media (max-width:820px){
  .vp-card{grid-template-columns:auto minmax(0,1fr);padding:18px;gap:16px}
  .vp-owner{grid-column:1 / -1;padding-inline-start:0;border-inline-start:0;padding-top:14px;border-top:1px solid var(--line)}
}
@media (max-width:520px){
  .vp-card{grid-template-columns:1fr}
  .vp-photo{flex-direction:row}
}
</style>
