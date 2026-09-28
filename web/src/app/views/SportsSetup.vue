<template>
  <div class="stack lg">
    <PageHeader :title="$t('إعداد الصالة')" :description="$t('الألعاب ومستوياتها، باقات الاشتراك، الملاعب وأسعارها، جدول الحصص والأكاديميات، وأجور المدربين.')" />
    <UiTabs v-model="tab" :tabs="tabs" />
    <UiSkeleton v-if="!d" :lines="6" />

    <!-- sports -->
    <template v-else-if="tab === 'sports'">
      <div class="row"><div class="grow"></div><UiButton v-if="manage" variant="primary" icon="plus" @click="editSport(null)">{{ $t('لعبة جديدة') }}</UiButton></div>
      <UiEmpty v-if="!d.sports.length" icon="dumbbell" :title="$t('ضيف الألعاب اللي عندك')" :text="$t('مثلاً: جيم، كرة قدم، MMA، سباحة. لكل لعبة مستويات أو أحزمة لو ليها.')" />
      <div class="ss-cards">
        <button v-for="s in d.sports" :key="s.id" type="button" class="ss-card" :style="s.color ? { '--sc': s.color } : {}" @click="editSport(s)">
          <strong>{{ s.name }}</strong>
          <span class="caption t-3">{{ s.levels.length ? s.levels.map((l: any) => l.name).join(' ← ') : $t('من غير مستويات') }}</span>
        </button>
      </div>
    </template>

    <!-- plans -->
    <template v-else-if="tab === 'plans'">
      <div class="row"><div class="grow"></div><UiButton v-if="manage" variant="primary" icon="plus" @click="editPlan(null)">{{ $t('باقة جديدة') }}</UiButton></div>
      <UiEmpty v-if="!d.plans.length" icon="star" :title="$t('مفيش باقات')" :text="$t('باقة بالمدة (شهر جيم) أو بعدد الحصص (8 حصص MMA). ممكن تحدد ألعابها وعدد مرات الدخول في اليوم وأيام التجميد.')" />
      <div class="ss-cards">
        <button v-for="p in d.plans" :key="p.id" type="button" class="ss-card" :class="{ off: p.status !== 'active' }" @click="editPlan(p)">
          <span class="row between"><strong>{{ p.name }}</strong><strong class="num">{{ fmtMoney(p.price, currency) }}</strong></span>
          <span class="caption t-3">{{ planKind(p) }}</span>
          <span class="caption">{{ sportNames(p.sport_ids) }}<template v-if="p.visits_per_day"> · {{ $t('{0} دخول في اليوم', [p.visits_per_day]) }}</template><template v-if="p.max_freeze_days"> · {{ $t('تجميد {0} يوم', [p.max_freeze_days]) }}</template></span>
          <span v-if="p.trainer || p.online" class="caption t-3"><template v-if="p.trainer">{{ $t('برايفت مع {0}', [p.trainer]) }}</template><template v-if="p.online"> · {{ $t('ظاهرة في التطبيق') }}</template></span>
        </button>
      </div>
    </template>

    <!-- facilities -->
    <template v-else-if="tab === 'facilities'">
      <div class="row"><div class="grow"></div><UiButton v-if="manage" variant="primary" icon="plus" @click="editFacility(null)">{{ $t('ملعب جديد') }}</UiButton></div>
      <UiEmpty v-if="!d.facilities.length" icon="ball" :title="$t('مفيش ملاعب')" :text="$t('ملعب خماسي، كورت بادل، صالة… لكل واحد مواعيد فتح وسعر نهاري وليلي للساعة.')" />
      <div class="ss-cards">
        <button v-for="f in d.facilities" :key="f.id" type="button" class="ss-card" @click="editFacility(f)">
          <span class="row between"><strong>{{ f.name }}</strong><span class="caption t-3">{{ f.sport || '' }}</span></span>
          <span class="caption">{{ $t('من {0} لـ {1} · كل {2} دقيقة', [f.opens_at, f.closes_at, f.slot_minutes]) }}</span>
          <span class="caption t-3">{{ $t('نهاري {0} · ليلي {1} من {2}', [fmtMoney(f.price_day, currency), fmtMoney(f.price_night, currency), f.night_from]) }}<template v-if="f.deposit"> · {{ $t('عربون {0}', [fmtMoney(f.deposit, currency)]) }}</template></span>
        </button>
      </div>
    </template>

    <!-- classes -->
    <template v-else-if="tab === 'classes'">
      <div class="row"><div class="grow"></div><UiButton v-if="manage" variant="primary" icon="plus" @click="editClass(null)">{{ $t('حصة جديدة') }}</UiButton></div>
      <UiEmpty v-if="!d.classes.length" icon="calendar" :title="$t('مفيش حصص')" :text="$t('حصة بميعاد أسبوعي ومدرب وعدد أماكن (زي «كروس فيت الأحد والتلات 7 مساءً»)، أو أكاديمية بمجموعة ثابتة.')" />
      <div class="ss-cards">
        <button v-for="k in d.classes" :key="k.id" type="button" class="ss-card" @click="editClass(k)">
          <span class="row between"><strong>{{ k.name }}</strong><UiBadge :tone="k.kind === 'academy' ? 'info' : 'neutral'">{{ k.kind === 'academy' ? $t('أكاديمية') : $t('حصة') }}</UiBadge></span>
          <span class="caption t-3">{{ k.sport }}<template v-if="k.trainer"> · {{ k.trainer }}</template> · {{ k.kind === 'academy' ? $t('{0} لاعب', [k.roster]) : $t('{0} مكان', [k.capacity]) }}</span>
          <span class="caption">{{ scheduleText(k.schedule) || $t('من غير مواعيد') }}</span>
        </button>
      </div>
    </template>

    <!-- trainers -->
    <template v-else-if="tab === 'trainers'">
      <UiAlert tone="info">{{ $t('المدرب بياخد على كل حصة اتعملت (وفيها حد حضر)، وعلى كل عضو حضر، وعلى كل حصة برايفت من باقة باسمه. سيب اللي مابتستخدموش صفر.') }}</UiAlert>
      <section class="panel">
        <div class="panel-body flush">
          <div v-for="u in d.staff" :key="u.id" class="ss-row">
            <span class="grow sm"><strong>{{ u.name }}</strong><span v-if="u.bio" class="caption t-3"> · {{ u.bio }}</span></span>
            <template v-if="u.trainer"><span class="caption t-3">{{ $t('حصة {0} · عضو {1} · برايفت {2}', [fmtMoney(u.per_session, currency), fmtMoney(u.per_attendee, currency), fmtMoney(u.per_pt, currency)]) }}</span></template>
            <UiButton v-if="manage" size="sm" :variant="u.trainer ? 'secondary' : 'ghost'" @click="editTrainer(u)">{{ u.trainer ? $t('تعديل') : $t('مدرب؟') }}</UiButton>
          </div>
        </div>
      </section>
    </template>

    <!-- the trainers' month -->
    <template v-else-if="tab === 'report'">
      <div class="row"><UiInput v-model="month" type="month" dir="ltr" style="max-width:200px" :aria-label="$t('الشهر')" /><div class="grow"></div><strong class="sm">{{ $t('الإجمالي {0}', [fmtMoney(reportTotal, currency)]) }}</strong></div>
      <UiTable :columns="reportCols" :rows="report" row-key="id" :loading="reportLoading" :empty-title="$t('مفيش مدربين الشهر ده')">
        <template #cell-due="{ row }"><strong class="num">{{ fmtMoney(row.due, currency) }}</strong></template>
      </UiTable>
    </template>

    <!-- a sport -->
    <UiModal :open="sp.open" :title="sp.id ? $t('تعديل {0}', [sp.name]) : $t('لعبة جديدة')" size="sm" @close="sp.open = false">
      <div class="stack">
        <UiField :label="$t('الاسم')" v-slot="x"><UiInput :id="x.id" v-model="sp.name" :placeholder="$t('جيم، كرة قدم، MMA…')" /></UiField>
        <UiField :label="$t('اللون')" v-slot="x"><input :id="x.id" v-model="sp.color" type="color" class="ss-color" /></UiField>
        <UiField :label="$t('المستويات / الأحزمة بالترتيب')" :hint="$t('كل واحد في سطر — سيبها فاضية لو مفيش')" v-slot="x"><UiTextarea :id="x.id" v-model="sp.levels" :rows="5" :placeholder="$t('أبيض\nأصفر\nبرتقالي')" /></UiField>
      </div>
      <template #footer>
        <UiButton variant="primary" icon="check" :loading="busy" @click="saveSport">{{ $t('حفظ') }}</UiButton>
        <UiButton v-if="sp.id" variant="ghost" icon="trash" @click="archiveSport">{{ $t('أرشفة') }}</UiButton>
      </template>
    </UiModal>

    <!-- a plan -->
    <UiModal :open="pl.open" :title="pl.id ? $t('تعديل {0}', [pl.name]) : $t('باقة جديدة')" size="md" @close="pl.open = false">
      <div class="dk-form">
        <UiField :label="$t('الاسم')" class="span2" v-slot="x"><UiInput :id="x.id" v-model="pl.name" :placeholder="$t('جيم شهر، 12 حصة MMA…')" /></UiField>
        <UiField :label="$t('النوع')" v-slot="x"><UiSelect :id="x.id" v-model="pl.kind" :options="[{ value: 'period', label: $t('بالمدة') }, { value: 'sessions', label: $t('بعدد الحصص') }]" /></UiField>
        <UiField :label="$t('السعر')" v-slot="x"><UiInput :id="x.id" v-model="pl.price" dir="ltr" inputmode="decimal" /></UiField>
        <UiField v-if="pl.kind === 'sessions'" :label="$t('عدد الحصص')" v-slot="x"><UiInput :id="x.id" v-model="pl.sessions" dir="ltr" inputmode="numeric" /></UiField>
        <UiField :label="pl.kind === 'period' ? $t('المدة بالأيام') : $t('صالحة كام يوم')" :hint="pl.kind === 'period' ? $t('شهر = 30') : $t('سيبها فاضية لو مالهاش آخر')" v-slot="x"><UiInput :id="x.id" v-model="pl.validity_days" dir="ltr" inputmode="numeric" /></UiField>
        <UiField :label="$t('الألعاب اللي بتدخلها')" :hint="$t('من غير اختيار = كل الألعاب')" class="span2">
          <div class="dk-sports"><button v-for="s in d.sports" :key="s.id" type="button" class="dk-chip" :class="{ on: pl.sport_ids.includes(s.id) }" @click="toggle(pl.sport_ids, s.id)">{{ s.name }}</button></div>
        </UiField>
        <UiField :label="$t('مرات الدخول في اليوم')" :hint="$t('فاضي = من غير حد')" v-slot="x"><UiInput :id="x.id" v-model="pl.visits_per_day" dir="ltr" inputmode="numeric" /></UiField>
        <UiField :label="$t('أقصى أيام تجميد')" v-slot="x"><UiInput :id="x.id" v-model="pl.max_freeze_days" dir="ltr" inputmode="numeric" /></UiField>
        <UiField :label="$t('برايفت مع مدرب')" :hint="$t('الباقة بتتحسب للمدرب ده في تقريره')" class="span2" v-slot="x"><UiSelect :id="x.id" v-model="pl.trainer_id" :options="[{ value: '', label: $t('لأ') }, ...trainers.map((u: any) => ({ value: u.id, label: u.name }))]" /></UiField>
        <UiSwitch v-model="pl.online" :label="$t('تظهر في تطبيق العميل')" class="span2" />
        <UiSwitch :model-value="pl.status === 'active'" :label="$t('شغّالة للبيع')" class="span2" @update:model-value="(v: boolean) => (pl.status = v ? 'active' : 'paused')" />
      </div>
      <template #footer><UiButton variant="primary" icon="check" :loading="busy" @click="savePlan">{{ $t('حفظ') }}</UiButton></template>
    </UiModal>

    <!-- a facility -->
    <UiModal :open="fc.open" :title="fc.id ? $t('تعديل {0}', [fc.name]) : $t('ملعب جديد')" size="md" @close="fc.open = false">
      <div class="dk-form">
        <UiField :label="$t('الاسم')" v-slot="x"><UiInput :id="x.id" v-model="fc.name" :placeholder="$t('ملعب خماسي 1')" /></UiField>
        <UiField :label="$t('اللعبة')" v-slot="x"><UiSelect :id="x.id" v-model="fc.sport_id" :options="[{ value: '', label: '—' }, ...d.sports.map((s: any) => ({ value: s.id, label: s.name }))]" /></UiField>
        <UiField v-if="d.branches.length > 1 && !fc.id" :label="$t('الفرع')" class="span2" v-slot="x"><UiSelect :id="x.id" v-model="fc.branch_id" :options="d.branches.map((b: any) => ({ value: b.id, label: b.name }))" /></UiField>
        <UiField :label="$t('بيفتح')" v-slot="x"><UiInput :id="x.id" v-model="fc.opens_at" type="time" dir="ltr" /></UiField>
        <UiField :label="$t('بيقفل')" :hint="$t('00:00 = نص الليل، وممكن بعد نص الليل')" v-slot="x"><UiInput :id="x.id" v-model="fc.closes_at" type="time" dir="ltr" /></UiField>
        <UiField :label="$t('سعر الساعة نهاري')" v-slot="x"><UiInput :id="x.id" v-model="fc.price_day" dir="ltr" inputmode="decimal" /></UiField>
        <UiField :label="$t('سعر الساعة ليلي')" v-slot="x"><UiInput :id="x.id" v-model="fc.price_night" dir="ltr" inputmode="decimal" /></UiField>
        <UiField :label="$t('الليلي بيبدأ من')" v-slot="x"><UiInput :id="x.id" v-model="fc.night_from" type="time" dir="ltr" /></UiField>
        <UiField :label="$t('مدة الحجز')" v-slot="x"><UiSelect :id="x.id" v-model="fc.slot_minutes" :options="[30, 60, 90, 120].map((n) => ({ value: n, label: $t('{0} دقيقة', [n]) }))" /></UiField>
        <UiField :label="$t('العربون المعتاد')" :hint="$t('اختياري — بيتقترح وقت الحجز')" v-slot="x"><UiInput :id="x.id" v-model="fc.deposit" dir="ltr" inputmode="decimal" /></UiField>
        <UiSwitch v-model="fc.online" :label="$t('يتحجز من تطبيق العميل')" class="span2" />
      </div>
      <template #footer>
        <UiButton variant="primary" icon="check" :loading="busy" @click="saveFacility">{{ $t('حفظ') }}</UiButton>
        <UiButton v-if="fc.id" variant="ghost" icon="trash" @click="archiveFacility">{{ $t('أرشفة') }}</UiButton>
      </template>
    </UiModal>

    <!-- a class -->
    <UiModal :open="kl.open" :title="kl.id ? $t('تعديل {0}', [kl.name]) : $t('حصة جديدة')" size="md" @close="kl.open = false">
      <div class="dk-form">
        <UiField :label="$t('الاسم')" class="span2" v-slot="x"><UiInput :id="x.id" v-model="kl.name" :placeholder="$t('كروس فيت، MMA كبار، كرة تحت 12…')" /></UiField>
        <UiField :label="$t('النوع')" :hint="kl.kind === 'academy' ? $t('مجموعة ثابتة — الانضمام من الاستقبال') : $t('الأعضاء بيحجزوا بالاشتراك')" v-slot="x"><UiSelect :id="x.id" v-model="kl.kind" :options="[{ value: 'class', label: $t('حصة') }, { value: 'academy', label: $t('أكاديمية') }]" /></UiField>
        <UiField :label="$t('اللعبة')" v-slot="x"><UiSelect :id="x.id" v-model="kl.sport_id" :options="d.sports.map((s: any) => ({ value: s.id, label: s.name }))" /></UiField>
        <UiField :label="$t('المدرب')" v-slot="x"><UiSelect :id="x.id" v-model="kl.trainer_id" :options="[{ value: '', label: '—' }, ...trainers.map((u: any) => ({ value: u.id, label: u.name }))]" /></UiField>
        <UiField :label="$t('المكان')" v-slot="x"><UiSelect :id="x.id" v-model="kl.facility_id" :options="[{ value: '', label: '—' }, ...d.facilities.map((f: any) => ({ value: f.id, label: f.name }))]" /></UiField>
        <UiField :label="$t('عدد الأماكن')" v-slot="x"><UiInput :id="x.id" v-model="kl.capacity" dir="ltr" inputmode="numeric" /></UiField>
        <UiField :label="$t('المدة بالدقايق')" v-slot="x"><UiInput :id="x.id" v-model="kl.duration_minutes" dir="ltr" inputmode="numeric" /></UiField>
        <UiField v-if="d.branches.length > 1 && !kl.id" :label="$t('الفرع')" class="span2" v-slot="x"><UiSelect :id="x.id" v-model="kl.branch_id" :options="d.branches.map((b: any) => ({ value: b.id, label: b.name }))" /></UiField>
        <UiField :label="$t('المواعيد الأسبوعية')" class="span2">
          <div class="stack" style="gap:6px">
            <div v-for="(r, i) in kl.schedule" :key="i" class="ss-sched">
              <UiSelect v-model="r.dow" :options="WEEKDAYS.map((w, n) => ({ value: n, label: w }))" />
              <UiInput v-model="r.time" type="time" dir="ltr" :aria-label="$t('الساعة')" />
              <UiButton size="sm" variant="ghost" icon="close" :aria-label="$t('شيل')" @click="kl.schedule.splice(i, 1)" />
            </div>
            <UiButton size="sm" icon="plus" @click="kl.schedule.push({ dow: kl.schedule.length ? (kl.schedule[kl.schedule.length - 1].dow + 2) % 7 : 0, time: kl.schedule[kl.schedule.length - 1]?.time || '19:00' })">{{ $t('ميعاد') }}</UiButton>
          </div>
        </UiField>
        <UiField :label="$t('السن / المستوى')" class="span2" v-slot="x"><UiInput :id="x.id" v-model="kl.age_note" :placeholder="$t('8–12 سنة، مبتدئين…')" /></UiField>
        <UiSwitch v-if="kl.kind === 'class'" v-model="kl.online" :label="$t('تتحجز من تطبيق العميل')" class="span2" />
      </div>
      <template #footer>
        <UiButton variant="primary" icon="check" :loading="busy" :disabled="!kl.sport_id" @click="saveClass">{{ $t('حفظ') }}</UiButton>
        <UiButton v-if="kl.id" variant="ghost" icon="trash" @click="archiveClass">{{ $t('أرشفة') }}</UiButton>
      </template>
    </UiModal>

    <!-- a trainer -->
    <UiModal :open="tr.open" :title="tr.name" size="sm" @close="tr.open = false">
      <div class="stack">
        <UiSwitch v-model="tr.trainer" :label="$t('مدرب')" />
        <template v-if="tr.trainer">
          <UiField :label="$t('على الحصة')" v-slot="x"><UiInput :id="x.id" v-model="tr.per_session" dir="ltr" inputmode="decimal" /></UiField>
          <UiField :label="$t('على كل عضو حضر')" v-slot="x"><UiInput :id="x.id" v-model="tr.per_attendee" dir="ltr" inputmode="decimal" /></UiField>
          <UiField :label="$t('على الحصة البرايفت')" v-slot="x"><UiInput :id="x.id" v-model="tr.per_pt" dir="ltr" inputmode="decimal" /></UiField>
          <UiField :label="$t('نبذة')" v-slot="x"><UiInput :id="x.id" v-model="tr.bio" :placeholder="$t('كابتن MMA — حزام أسود')" /></UiField>
        </template>
      </div>
      <template #footer><UiButton variant="primary" icon="check" :loading="busy" @click="saveTrainer">{{ $t('حفظ') }}</UiButton></template>
    </UiModal>
  </div>
</template>
<script setup lang="ts">
import { computed, onMounted, reactive, ref, watch } from 'vue';
import { useRoute } from 'vue-router';
import PageHeader from '../../shell/PageHeader.vue';
import { UiAlert, UiBadge, UiButton, UiEmpty, UiField, UiInput, UiModal, UiSelect, UiSkeleton, UiSwitch, UiTable, UiTabs, UiTextarea, confirm, fmtMoney, storeDay, toast } from '../../ui';
import { api, errText, qs } from '../../api';
import { can, me } from '../session';
import { t } from '../../i18n';
import { WEEKDAYS } from '../services';
import { planKind } from '../sports';
import '../sports.css';

/** Everything a sports complex is set up with, one tab each. */
const route = useRoute();
const d = ref<any>(null); const busy = ref(false);
const tab = ref(String(route.query.tab || 'sports'));
const manage = computed(() => can('sports.manage'));
const currency = computed(() => me.value?.tenant.currency || 'EGP');
const tabs = computed(() => [
  { key: 'sports', label: t('الألعاب') }, { key: 'plans', label: t('الباقات') }, { key: 'facilities', label: t('الملاعب') },
  { key: 'classes', label: t('الحصص') }, { key: 'trainers', label: t('المدربين') }, { key: 'report', label: t('حساب المدربين') },
]);
const trainers = computed(() => (d.value?.staff || []).filter((u: any) => u.trainer));
const sportNames = (ids: string[]) => (ids?.length ? ids.map((id) => d.value.sports.find((s: any) => s.id === id)?.name).filter(Boolean).join('، ') : t('كل الألعاب'));
const scheduleText = (sch: any[]) => (sch || []).map((x) => `${WEEKDAYS[x.dow]} ${x.time}`).join('، ');
const numOrNull = (v: any) => (v === '' || v === null || v === undefined ? null : Number(v));
function toggle(list: string[], id: string) { const i = list.indexOf(id); if (i >= 0) list.splice(i, 1); else list.push(id); }

async function load() { try { d.value = await api.get('/api/v1/sports/setup'); } catch (e) { toast.error(errText(e)); } }
async function run(fn: () => Promise<any>, close: () => void) {
  busy.value = true;
  try { await fn(); close(); await load(); toast.success(t('اتحفظ')); } catch (e) { toast.error(errText(e)); } finally { busy.value = false; }
}

// sports
const sp = reactive<any>({ open: false, id: '', name: '', color: '#2563eb', levels: '' });
function editSport(s: any) { Object.assign(sp, { open: true, id: s?.id || '', name: s?.name || '', color: s?.color || '#2563eb', levels: (s?.levels || []).map((l: any) => l.name).join('\n') }); }
const sportBody = (status = 'active') => ({ name: sp.name, color: sp.color, levels: sp.levels.split('\n').map((x: string) => x.trim()).filter(Boolean), status });
const saveSport = () => run(() => (sp.id ? api.put(`/api/v1/sports/sports/${sp.id}`, sportBody()) : api.post('/api/v1/sports/sports', sportBody())), () => (sp.open = false));
async function archiveSport() { if (await confirm({ title: t('أرشفة {0}؟', [sp.name]), danger: true })) run(() => api.put(`/api/v1/sports/sports/${sp.id}`, sportBody('archived')), () => (sp.open = false)); }

// plans
const pl = reactive<any>({ open: false });
function editPlan(p: any) {
  Object.assign(pl, { open: true, id: p?.id || '', name: p?.name || '', kind: p?.kind || 'period', price: p ? String(p.price) : '', sessions: p?.sessions ? String(p.sessions) : '',
    validity_days: p?.validity_days ? String(p.validity_days) : '30', sport_ids: [...(p?.sport_ids || [])], visits_per_day: p?.visits_per_day ? String(p.visits_per_day) : '',
    max_freeze_days: String(p?.max_freeze_days ?? 0), trainer_id: p?.trainer_id || '', online: !!p?.online, status: p?.status || 'active' });
}
function savePlan() {
  const body = { name: pl.name, kind: pl.kind, price: Number(pl.price || 0), sessions: pl.kind === 'sessions' ? numOrNull(pl.sessions) : null, validity_days: numOrNull(pl.validity_days),
    sport_ids: pl.sport_ids, visits_per_day: numOrNull(pl.visits_per_day), max_freeze_days: Number(pl.max_freeze_days || 0), trainer_id: pl.trainer_id || null, online: pl.online, status: pl.status };
  return run(() => (pl.id ? api.put(`/api/v1/sports/plans/${pl.id}`, body) : api.post('/api/v1/sports/plans', body)), () => (pl.open = false));
}

// facilities
const fc = reactive<any>({ open: false });
function editFacility(f: any) {
  Object.assign(fc, { open: true, id: f?.id || '', branch_id: f?.branch_id || d.value.branches[0]?.id, sport_id: f?.sport_id || '', name: f?.name || '', slot_minutes: f?.slot_minutes || 60,
    opens_at: f?.opens_at || '08:00', closes_at: f?.closes_at === '24:00' ? '00:00' : f?.closes_at || '00:00', price_day: f ? String(f.price_day) : '', price_night: f ? String(f.price_night) : '',
    night_from: f?.night_from || '18:00', deposit: f ? String(f.deposit || '') : '', online: f ? f.online : true });
}
const facilityBody = (status = 'active') => ({ branch_id: fc.branch_id, sport_id: fc.sport_id || null, name: fc.name, slot_minutes: Number(fc.slot_minutes), opens_at: fc.opens_at,
  closes_at: fc.closes_at === '00:00' ? '24:00' : fc.closes_at, price_day: Number(fc.price_day || 0), price_night: Number(fc.price_night || fc.price_day || 0), night_from: fc.night_from, deposit: Number(fc.deposit || 0), online: fc.online, status });
const saveFacility = () => run(() => (fc.id ? api.put(`/api/v1/sports/facilities/${fc.id}`, facilityBody()) : api.post('/api/v1/sports/facilities', facilityBody())), () => (fc.open = false));
async function archiveFacility() { if (await confirm({ title: t('أرشفة {0}؟', [fc.name]), message: t('الحجوزات القديمة بتفضل في السجل.'), danger: true })) run(() => api.put(`/api/v1/sports/facilities/${fc.id}`, facilityBody('archived')), () => (fc.open = false)); }

// classes
const kl = reactive<any>({ open: false, schedule: [] });
function editClass(k: any) {
  Object.assign(kl, { open: true, id: k?.id || '', branch_id: k?.branch_id || d.value.branches[0]?.id, sport_id: k?.sport_id || d.value.sports[0]?.id || '', kind: k?.kind || 'class', name: k?.name || '',
    trainer_id: k?.trainer_id || '', facility_id: k?.facility_id || '', capacity: String(k?.capacity ?? 20), duration_minutes: String(k?.duration_minutes ?? 60),
    schedule: (k?.schedule || []).map((x: any) => ({ ...x })), age_note: k?.age_note || '', online: k ? k.online : true });
}
const classBody = (status = 'active') => ({ branch_id: kl.branch_id, sport_id: kl.sport_id, kind: kl.kind, name: kl.name, trainer_id: kl.trainer_id || null, facility_id: kl.facility_id || null,
  capacity: Number(kl.capacity || 20), duration_minutes: Number(kl.duration_minutes || 60), schedule: kl.schedule.map((x: any) => ({ dow: Number(x.dow), time: String(x.time).slice(0, 5) })),
  age_note: kl.age_note || null, online: kl.kind === 'class' && kl.online, status });
const saveClass = () => run(() => (kl.id ? api.put(`/api/v1/sports/classes/${kl.id}`, classBody()) : api.post('/api/v1/sports/classes', classBody())), () => (kl.open = false));
async function archiveClass() { if (await confirm({ title: t('أرشفة {0}؟', [kl.name]), message: t('الحصص الجاية اللي محدش حاجزها بتتشال.'), danger: true })) run(() => api.put(`/api/v1/sports/classes/${kl.id}`, classBody('archived')), () => (kl.open = false)); }

// trainers
const tr = reactive<any>({ open: false });
function editTrainer(u: any) { Object.assign(tr, { open: true, id: u.id, name: u.name, trainer: true, per_session: String(u.per_session ?? 0), per_attendee: String(u.per_attendee ?? 0), per_pt: String(u.per_pt ?? 0), bio: u.bio || '' }); }
const saveTrainer = () => run(() => api.put(`/api/v1/sports/trainers/${tr.id}`, { trainer: tr.trainer, per_session: Number(tr.per_session || 0), per_attendee: Number(tr.per_attendee || 0), per_pt: Number(tr.per_pt || 0), bio: tr.bio || null }), () => (tr.open = false));

// the trainers' month
const month = ref(storeDay(me.value?.tenant.timezone || 'Africa/Cairo').slice(0, 7));
const report = ref<any[]>([]); const reportLoading = ref(false);
const reportTotal = computed(() => report.value.reduce((n, x) => n + x.due, 0));
const reportCols = computed(() => [
  { key: 'name', label: t('المدرب') }, { key: 'sessions', label: t('حصص'), num: true }, { key: 'attendees', label: t('حضور'), num: true },
  { key: 'pt', label: t('برايفت'), num: true }, { key: 'due', label: t('المستحق'), num: true },
]);
async function loadReport() {
  reportLoading.value = true;
  try { report.value = (await api.get(`/api/v1/sports/trainers/report${qs({ month: month.value })}`)).items; } catch (e) { toast.error(errText(e)); } finally { reportLoading.value = false; }
}
watch([tab, month], () => { if (tab.value === 'report') loadReport(); });

onMounted(async () => { await load(); if (tab.value === 'report') loadReport(); });
</script>
<style>
.ss-cards{display:grid;grid-template-columns:repeat(auto-fill,minmax(260px,1fr));gap:10px}
.ss-card{display:flex;flex-direction:column;gap:4px;align-items:stretch;padding:14px;border-radius:var(--r-3);border:1px solid var(--line);border-inline-start:4px solid var(--sc, var(--line));background:var(--tile);text-align:start;color:inherit}
.ss-card:hover{border-color:var(--brand)}
.ss-card.off{opacity:.55}
.ss-row{display:flex;gap:12px;align-items:center;padding:10px 16px;border-bottom:1px solid var(--line);flex-wrap:wrap}
.ss-sched{display:grid;grid-template-columns:minmax(0,1fr) 150px auto;gap:6px;align-items:center}
.ss-color{width:64px;height:36px;border:1px solid var(--line);border-radius:var(--r-2);background:none;padding:2px}
</style>
