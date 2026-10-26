<template>
  <div class="stack lg">
    <PageHeader :title="$t('الأطفال')" :description="$t('ملف كل طفل: أهله وقائمة الاستلام، الصحة، الحضور والمصروفات.')">
      <template #actions>
        <UiButton v-if="can('nursery.children')" variant="ghost" icon="phone" @click="openInvite">{{ $t('تطبيق أولياء الأمور') }}</UiButton>
        <UiButton v-if="can('nursery.children')" variant="ghost" icon="printer" :to="`/nursery-cards${roomId ? `?room_id=${roomId}` : ''}`">{{ $t('طباعة الكروت') }}</UiButton>
        <UiButton v-if="can('nursery.children')" variant="primary" icon="plus" @click="openNew">{{ $t('تسجيل طفل') }}</UiButton>
      </template>
    </PageHeader>

    <div class="row between wrap" style="gap:12px">
      <UiTabs v-model="status" :tabs="tabs" />
      <div class="row" style="gap:8px">
        <UiSelect v-if="setup?.rooms.length" v-model="roomId" :options="[{ value: '', label: $t('كل الفصول') }, ...setup.rooms.map((r: any) => ({ value: r.id, label: r.name }))]" :aria-label="$t('الفصل')" />
        <UiInput v-model="q" icon="search" :placeholder="$t('اسم أو كود')" :aria-label="$t('بحث')" style="width:220px" />
      </div>
    </div>

    <UiTable :columns="cols" :rows="rows" :loading="loading" clickable @row-click="(r: any) => router.push(`/children/${r.id}`)"
      :empty-title="status === 'enrolled' ? $t('لسه مفيش أطفال مسجّلين') : $t('مفيش أطفال هنا')" :empty-text="status === 'enrolled' ? $t('سجّل أول طفل وأهله، والحضانة تبدأ تشتغل.') : ''">
      <template #cell-name="{ row }">
        <span class="row" style="gap:10px;flex-wrap:nowrap">
          <ChildAvatar :name="row.name" :src="staffPhoto(row.photo_media_id)" :color="row.room_color" size="sm" :alert="(row.allergies || []).some((a: any) => a.severity === 'severe')" />
          <span class="stack" style="gap:0;min-width:0"><strong class="sm truncate">{{ row.name }}</strong><span class="caption t-3 mono ltr">{{ row.code }}</span></span>
        </span>
      </template>
      <template #cell-room="{ row }"><span v-if="row.room" class="ch-room" :style="row.room_color ? { '--rc': row.room_color } : {}">{{ row.room }}</span><span v-else class="t-3">—</span></template>
      <template #cell-guardian="{ row }"><span class="stack" style="gap:0"><span class="sm">{{ row.guardian || '—' }}</span><span v-if="row.guardian_phone" class="caption t-3 mono ltr">{{ row.guardian_phone }}</span></span></template>
      <template #cell-allergies="{ row }"><span v-if="row.allergies?.length" class="sm" :class="row.allergies.some((a: any) => a.severity === 'severe') ? 't-bad' : 't-2'">{{ allergyNames(row.allergies) }}</span><span v-else class="t-3">—</span></template>
      <template #cell-owes="{ row }"><span v-if="row.owes > 0" class="num t-bad">{{ fmtMoney(row.owes, currency) }}</span><span v-else class="t-3">—</span></template>
      <template #cell-status="{ row }"><UiBadge :tone="CHILD_TONE[row.status]" dot>{{ CHILD_STATUS()[row.status] }}</UiBadge></template>
    </UiTable>

    <!-- enrolment: the child, their health, the first guardian and the fees, in one go -->
    <UiModal :open="newOpen" :title="$t('تسجيل طفل جديد')" size="lg" @close="newOpen = false">
      <div class="stack lg">
        <section class="stack">
          <h3 class="nc-h">{{ $t('الطفل') }}</h3>
          <div class="form-grid">
            <UiField :label="$t('الاسم بالكامل')" required v-slot="x"><UiInput :id="x.id" v-model="f.name" /></UiField>
            <UiField :label="$t('اسم الدلع')" :hint="$t('اللي بيتنادى بيه في الفصل وفي الرسايل')" v-slot="x"><UiInput :id="x.id" v-model="f.nickname" /></UiField>
            <UiField :label="$t('تاريخ الميلاد')" v-slot="x"><UiInput :id="x.id" v-model="f.birthdate" type="date" dir="ltr" /></UiField>
            <UiField :label="$t('النوع')" v-slot="x"><UiSelect :id="x.id" v-model="f.gender" :options="[{ value: '', label: '—' }, { value: 'm', label: $t('ولد') }, { value: 'f', label: $t('بنت') }]" /></UiField>
            <UiField v-if="(setup?.branches || []).length > 1" :label="$t('الفرع')" v-slot="x"><UiSelect :id="x.id" v-model="f.branch_id" :options="setup.branches.map((b: any) => ({ value: b.id, label: b.name }))" /></UiField>
            <UiField :label="$t('الفصل')" :hint="suggestHint" v-slot="x"><UiSelect :id="x.id" v-model="f.room_id" :options="[{ value: '', label: $t('بعدين') }, ...roomOptions]" /></UiField>
            <UiField :label="$t('البرنامج')" v-slot="x"><UiSelect :id="x.id" v-model="f.program" :options="PROGRAMS()" /></UiField>
            <template v-if="more">
              <UiField :label="$t('يبدأ يوم')" v-slot="x"><UiInput :id="x.id" v-model="f.starts_on" type="date" dir="ltr" /></UiField>
              <UiField :label="$t('الحالة')" v-slot="x"><UiSelect :id="x.id" v-model="f.status" :options="[{ value: 'enrolled', label: $t('مسجّل') }, { value: 'waitlist', label: $t('قائمة انتظار') }]" /></UiField>
            </template>
          </div>
          <div class="stack sm-gap">
            <span class="sm t-2">{{ $t('أيام الحضور') }}</span>
            <div class="nc-days"><button v-for="(dname, i) in DAYS()" :key="i" type="button" class="nc-day" :class="{ on: f.days.includes(i) }" :aria-pressed="f.days.includes(i)" @click="toggleDay(i)">{{ dname }}</button></div>
          </div>
        </section>

        <section class="stack">
          <h3 class="nc-h">{{ $t('الصحة') }}</h3>
          <div class="stack sm-gap">
            <span class="sm t-2">{{ $t('الحساسية') }}</span>
            <div class="row" style="gap:6px">
              <span v-for="(a, i) in f.allergies" :key="i" class="nc-allergy" :class="a.severity">{{ a.name }} · {{ a.severity === 'severe' ? $t('شديدة') : $t('خفيفة') }}<button type="button" :aria-label="$t('شيل')" @click="f.allergies.splice(i, 1)"><UiIcon name="close" :size="12" /></button></span>
            </div>
            <div class="row" style="gap:6px">
              <UiInput v-model="allergy.name" :placeholder="$t('لبن، فول سوداني، بيض…')" style="flex:1" @enter="addAllergy" />
              <UiSelect v-model="allergy.severity" :options="[{ value: 'mild', label: $t('خفيفة') }, { value: 'severe', label: $t('شديدة') }]" />
              <UiButton variant="secondary" icon="plus" :disabled="!allergy.name.trim()" @click="addAllergy">{{ $t('ضيف') }}</UiButton>
            </div>
          </div>
          <div v-if="more" class="form-grid">
            <UiField :label="$t('ملاحظات صحية')" v-slot="x"><UiTextarea :id="x.id" v-model="f.medical_notes" :rows="2" :placeholder="$t('ربو، تشنجات حرارة…')" /></UiField>
            <UiField :label="$t('أكل خاص')" v-slot="x"><UiInput :id="x.id" v-model="f.diet" :placeholder="$t('من غير لبن، نباتي…')" /></UiField>
            <UiField :label="$t('دكتور الأطفال')" v-slot="x"><UiInput :id="x.id" v-model="f.doctor_name" /></UiField>
            <UiField :label="$t('تليفون الدكتور')" v-slot="x"><UiInput :id="x.id" v-model="f.doctor_phone" dir="ltr" inputmode="tel" /></UiField>
          </div>
        </section>

        <section class="stack">
          <h3 class="nc-h">{{ $t('ولي الأمر') }}</h3>
          <p class="caption t-3">{{ $t('اللي بيدفع ويستلم وتوصله الرسايل. باقي الأهل تضيفهم بعدين.') }}</p>
          <div class="form-grid">
            <UiField :label="$t('الاسم')" required v-slot="x"><UiInput :id="x.id" v-model="g.name" /></UiField>
            <UiField :label="$t('الموبايل (واتساب)')" required v-slot="x"><UiInput :id="x.id" v-model="g.phone" dir="ltr" inputmode="tel" /></UiField>
            <UiField :label="$t('صلة القرابة')" v-slot="x"><UiSelect :id="x.id" v-model="g.relation" :options="RELATIONS()" /></UiField>
            <UiField v-if="more" :label="$t('آخر 4 أرقام في البطاقة')" :hint="$t('بتتعرض على البوابة للتأكد')" v-slot="x"><UiInput :id="x.id" v-model="g.id_hint" dir="ltr" inputmode="numeric" maxlength="8" /></UiField>
          </div>
        </section>

        <section v-if="hasModule('nursery_fees') && (setup?.fees || []).length" class="stack">
          <h3 class="nc-h">{{ $t('المصروفات') }}</h3>
          <div class="nc-fees">
            <label v-for="fee in setup.fees" :key="fee.id" class="nc-fee" :class="{ on: f.fee_ids.includes(fee.id) }">
              <input type="checkbox" :checked="f.fee_ids.includes(fee.id)" @change="toggleFee(fee.id)" />
              <span class="grow stack" style="gap:0"><strong class="sm">{{ fee.name }}</strong><span class="caption t-3">{{ fee.period === 'monthly' ? $t('شهري') : $t('مرة واحدة') }}</span></span>
              <span class="num sm">{{ fmtMoney(fee.amount, currency) }}</span>
            </label>
          </div>
        </section>
        <UiButton v-if="!more" variant="ghost" icon="plus" @click="more = true">{{ $t('تفاصيل أكتر (اختياري)') }}</UiButton>
        <UiAlert v-if="err" tone="danger">{{ err }}</UiAlert>
      </div>
      <template #footer>
        <UiButton variant="primary" icon="check" :disabled="!canSave" :loading="saving" @click="save">{{ $t('سجّل الطفل') }}</UiButton>
        <UiButton variant="ghost" @click="newOpen = false">{{ $t('إلغاء') }}</UiButton>
      </template>
    </UiModal>

    <!-- the parent app: the link, and sending it to every parent on WhatsApp -->
    <UiModal :open="invOpen" :title="$t('تطبيق أولياء الأمور')" size="sm" @close="invOpen = false">
      <UiSkeleton v-if="!inv" :lines="3" />
      <div v-else class="stack">
        <p class="sm t-2" style="margin:0">{{ $t('ولي الأمر بيفتح اللينك ويدخل برقم موبايله، ويشوف أولاده: الحضور وتقرير اليوم بالصور والصحة والمصروفات.') }}</p>
        <div class="row" style="gap:8px"><code class="nc-link mono ltr grow">{{ inv.link }}</code><UiButton size="sm" icon="copy" @click="copyLink">{{ $t('انسخ') }}</UiButton></div>
        <div class="stack sm-gap">
          <label class="row" style="gap:8px"><input v-model="onlyNew" type="radio" :value="true" /> <span class="sm">{{ $t('اللي لسه مافتحوش التطبيق ({0})', [inv.never_opened]) }}</span></label>
          <label class="row" style="gap:8px"><input v-model="onlyNew" type="radio" :value="false" /> <span class="sm">{{ $t('كل أولياء الأمور ({0})', [inv.all]) }}</span></label>
        </div>
        <p class="caption t-3" style="margin:0">{{ $t('بيتبعت لولي الأمر اللي عليه «بيدفع» أو «بتوصله الرسايل» بس. السواق أو القرايب اللي بيستلموا بس مش بيوصلهم. ولولي أمر واحد: من ملف الطفل ← الأهل والاستلام.') }}</p>
      </div>
      <template #footer>
        <UiButton variant="primary" icon="whatsapp" :disabled="!inv || !(onlyNew ? inv.never_opened : inv.all)" :loading="invBusy" @click="sendAll">{{ $t('ابعت على واتساب ({0})', [inv ? (onlyNew ? inv.never_opened : inv.all) : 0]) }}</UiButton>
        <UiButton variant="ghost" @click="invOpen = false">{{ $t('إغلاق') }}</UiButton>
      </template>
    </UiModal>
  </div>
</template>
<script setup lang="ts">
import { computed, onMounted, reactive, ref, watch } from 'vue';
import { useRoute, useRouter } from 'vue-router';
import PageHeader from '../../shell/PageHeader.vue';
import ChildAvatar from '../components/ChildAvatar.vue';
import { UiAlert, UiBadge, UiButton, UiField, UiIcon, UiInput, UiModal, UiSelect, UiSkeleton, UiTable, UiTabs, UiTextarea, fmtMoney, storeDay, toast } from '../../ui';
import { api, errText, qs } from '../../api';
import '../nursery.css';
import { can, hasModule, me } from '../session';
import { t } from '../../i18n';
import { CHILD_STATUS, CHILD_TONE, DAYS, PROGRAMS, RELATIONS, allergyNames, ageText, staffPhoto } from '../nursery';

/** Every child of the nursery, and the one form that enrols a new one with their family and fees. */
const route = useRoute(); const router = useRouter();
const setup = ref<any>(null); const rows = ref<any[]>([]); const loading = ref(true);
const status = ref('enrolled'); const roomId = ref(''); const q = ref('');
const currency = computed(() => me.value?.tenant.currency || 'EGP');
const tz = computed(() => me.value?.tenant.timezone || 'Africa/Cairo');
const tabs = computed(() => [
  { key: 'enrolled', label: t('مسجّلين') }, { key: 'waitlist', label: t('قائمة الانتظار') }, { key: 'withdrawn', label: t('انسحبوا') }, { key: 'graduated', label: t('اتخرّجوا') },
]);
const cols = computed(() => [
  { key: 'name', label: t('الطفل') }, { key: 'age', label: t('السن'), width: '120px' }, { key: 'room', label: t('الفصل'), width: '130px' },
  { key: 'guardian', label: t('ولي الأمر') }, { key: 'allergies', label: t('حساسية') },
  ...(hasModule('nursery_fees') ? [{ key: 'owes', label: t('عليه'), width: '120px', num: true }] : []),
  ...(status.value !== 'enrolled' ? [{ key: 'status', label: t('الحالة'), width: '120px' }] : []),
]);

let seq = 0;
async function load() {
  const my = ++seq; loading.value = true;
  try { const r = await api.get(`/api/v1/nursery/children${qs({ status: status.value, room_id: roomId.value || undefined, q: q.value.trim() || undefined })}`); if (my === seq) rows.value = r.items; }
  catch (e) { toast.error(errText(e)); } finally { if (my === seq) loading.value = false; }
}
let timer: any = null;
watch([status, roomId], load);
watch(q, () => { clearTimeout(timer); timer = setTimeout(load, 250); });

// enrolment
const newOpen = ref(false); const saving = ref(false); const err = ref(''); const more = ref(false);
const blank = () => ({ name: '', nickname: '', birthdate: '', gender: '', branch_id: setup.value?.branches[0]?.id || '', room_id: '', program: 'full', starts_on: storeDay(tz.value), status: 'enrolled', days: [0, 1, 2, 3, 4], allergies: [] as any[], medical_notes: '', diet: '', doctor_name: '', doctor_phone: '', fee_ids: [] as string[] });
const f = reactive<any>(blank());
const g = reactive({ name: '', phone: '', relation: 'mother', id_hint: '' });
const allergy = reactive({ name: '', severity: 'mild' });
const ageMonths = computed(() => {
  if (!f.birthdate) return null;
  const [by, bm, bd] = f.birthdate.split('-').map(Number); const [y, m, d] = storeDay(tz.value).split('-').map(Number);
  return Math.max(0, (y - by) * 12 + (m - bm) - (d < bd ? 1 : 0));
});
const roomOptions = computed(() => (setup.value?.rooms || []).filter((r: any) => !f.branch_id || r.branch_id === f.branch_id).map((r: any) => ({ value: r.id, label: `${r.name} (${r.enrolled}/${r.capacity})`, disabled: f.status === 'enrolled' && r.enrolled >= r.capacity })));
const suggested = computed(() => ageMonths.value === null ? null : (setup.value?.rooms || []).find((r: any) => ageMonths.value! >= r.age_from_months && ageMonths.value! <= r.age_to_months && r.enrolled < r.capacity));
const suggestHint = computed(() => (ageMonths.value !== null ? t('السن {0}{1}', [ageText(ageMonths.value), suggested.value ? t(' — الأنسب: {0}', [suggested.value.name]) : '']) : ''));
watch(suggested, (r) => { if (r && !f.room_id) f.room_id = r.id; });
function openNew() { more.value = false; Object.assign(f, blank()); Object.assign(g, { name: '', phone: '', relation: 'mother', id_hint: '' }); err.value = ''; newOpen.value = true; }
function toggleDay(i: number) { const k = f.days.indexOf(i); k >= 0 ? f.days.splice(k, 1) : f.days.push(i); f.days.sort(); }
function toggleFee(id: string) { const k = f.fee_ids.indexOf(id); k >= 0 ? f.fee_ids.splice(k, 1) : f.fee_ids.push(id); }
function addAllergy() { if (!allergy.name.trim()) return; f.allergies.push({ name: allergy.name.trim(), severity: allergy.severity }); allergy.name = ''; allergy.severity = 'mild'; }
watch(() => f.program, (p) => {
  // the tuition that matches the program is ticked for you
  const tuition = (setup.value?.fees || []).filter((x: any) => x.kind === 'tuition');
  f.fee_ids = f.fee_ids.filter((id: string) => !tuition.some((x: any) => x.id === id));
  const match = tuition.find((x: any) => x.program === p); if (match) f.fee_ids.push(match.id);
});
const canSave = computed(() => f.name.trim().length >= 2 && f.days.length > 0 && g.name.trim().length >= 2 && g.phone.replace(/\D/g, '').length >= 8);
async function save() {
  saving.value = true; err.value = '';
  try {
    const k = await api.post('/api/v1/nursery/children', {
      name: f.name.trim(), nickname: f.nickname || null, birthdate: f.birthdate || null, gender: f.gender || null, branch_id: f.branch_id, room_id: f.room_id || null,
      program: f.program, starts_on: f.starts_on || null, status: f.status, days: f.days, allergies: f.allergies, medical_notes: f.medical_notes || null, diet: f.diet || null,
      doctor_name: f.doctor_name || null, doctor_phone: f.doctor_phone || null, fee_ids: f.fee_ids,
      people: [{ name: g.name.trim(), phone: g.phone, relation: g.relation, id_hint: g.id_hint || null, is_payer: true, can_pickup: true, receives_updates: true }],
    });
    newOpen.value = false; toast.success(t('اتسجّل {0} — كود {1}', [k.name, k.code]));
    router.push(`/children/${k.id}`);
  } catch (e) { err.value = errText(e); } finally { saving.value = false; }
}

onMounted(async () => {
  try { setup.value = await api.get('/api/v1/nursery/setup'); } catch (e) { toast.error(errText(e)); }
  await load();
  if (route.query.new && can('nursery.children')) openNew();
});
// the parent app link, to every parent at once
const invOpen = ref(false); const inv = ref<any>(null); const onlyNew = ref(true); const invBusy = ref(false);
async function openInvite() { invOpen.value = true; inv.value = null; try { inv.value = await api.get('/api/v1/nursery/app-invite'); onlyNew.value = inv.value.never_opened > 0; } catch (e) { toast.error(errText(e)); invOpen.value = false; } }
async function copyLink() { try { await navigator.clipboard.writeText(inv.value.link); toast.success(t('اتنسخ')); } catch { /* the link is on screen */ } }
async function sendAll() {
  invBusy.value = true;
  try {
    const r = await api.post('/api/v1/nursery/app-invite', { only_new: onlyNew.value });
    if (r.sent) toast.success(t('اتبعت لـ {0} ولي أمر على واتساب', [r.sent])); else toast.info(t('ماتبعتش حاجة — اتأكد إن الواتساب متوصّل، أو إنهم أخدوه النهارده'));
    invOpen.value = false;
  } catch (e) { toast.error(errText(e)); } finally { invBusy.value = false; }
}
</script>
<style>
.nc-link{padding:8px 10px;border-radius:var(--r-2);background:var(--tile-2);font-size:13px;word-break:break-all}
.nc-fees{display:grid;grid-template-columns:repeat(auto-fill,minmax(240px,1fr));gap:8px}
.nc-fee{display:flex;gap:10px;align-items:center;padding:10px 12px;border:1px solid var(--line);border-radius:var(--r-3);cursor:pointer}
.nc-fee.on{border-color:var(--brand);background:color-mix(in srgb,var(--brand) 8%,transparent)}
</style>
