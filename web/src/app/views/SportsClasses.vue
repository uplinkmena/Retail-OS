<template>
  <div class="stack lg">
    <PageHeader :title="$t('الحصص والأكاديميات')" :description="$t('جدول الأسبوع بالمدرب والأماكن الفاضية. افتح الحصة تسجّل الحضور — الحصة بتتخصم من باقة الحصص، والأكاديمية بمجموعتها الثابتة وولي الأمر.')">
      <template #actions>
        <UiSelect v-if="branches.length > 1" v-model="branchId" :options="branches.map((b: any) => ({ value: b.id, label: b.name }))" />
        <UiButton icon="refresh" :loading="loading" :aria-label="$t('تحديث')" @click="load" />
      </template>
    </PageHeader>

    <UiTabs v-model="tab" :tabs="[{ key: 'week', label: $t('جدول الأسبوع') }, { key: 'academies', label: $t('الأكاديميات'), count: academies.length }]" />

    <UiSkeleton v-if="loading && !d" :lines="6" />
    <UiError v-else-if="error" @retry="load" />
    <template v-else-if="d && tab === 'week'">
      <div class="co-range">
        <button type="button" class="dk-chip" :class="{ on: offset === 0 }" @click="offset = 0">{{ $t('الأسبوع ده') }}</button>
        <button type="button" class="dk-chip" :class="{ on: offset === 7 }" @click="offset = 7">{{ $t('الأسبوع الجاي') }}</button>
      </div>
      <UiEmpty v-if="!d.items.length" icon="calendar" :title="$t('مفيش حصص في الأسبوع ده')" :text="$t('ضيف الحصص ومواعيدها الأسبوعية من «إعداد الصالة».')">
        <UiButton v-if="can('sports.manage')" variant="primary" to="/sports-setup?tab=classes">{{ $t('إعداد الصالة') }}</UiButton>
      </UiEmpty>
      <div v-else class="cl-week">
        <section v-for="g in days" :key="g.day" class="cl-day" :class="{ today: g.day === todayStr }">
          <h3 class="cl-dayname">{{ g.label }}</h3>
          <span v-if="!g.items.length" class="caption t-3">—</span>
          <button v-for="s in g.items" :key="s.id" type="button" class="cl-session" :class="{ off: s.status === 'cancelled', academy: s.kind === 'academy' }" :style="s.color ? { '--sc': s.color } : {}" @click="openSession(s)">
            <span class="row between"><strong class="num">{{ fmtStore(s.starts_at, tz, false) }}</strong><span v-if="s.status === 'cancelled'" class="caption t-bad">{{ $t('اتلغت') }}</span></span>
            <span class="sm cl-name">{{ s.name }}</span>
            <span class="caption t-3">{{ s.sport }}<template v-if="s.trainer"> · {{ s.trainer }}</template></span>
            <span class="caption">
              <template v-if="s.kind === 'academy'">{{ $t('أكاديمية · {0} لاعب', [s.roster]) }}</template>
              <template v-else><span :class="{ 't-bad': s.left === 0 }">{{ $t('{0} من {1}', [s.booked, s.capacity]) }}</span></template>
            </span>
          </button>
        </section>
      </div>
    </template>

    <template v-else-if="d && tab === 'academies'">
      <UiEmpty v-if="!academies.length" icon="users" :title="$t('مفيش أكاديميات')" :text="$t('الأكاديمية حصة بمجموعة ثابتة (زي «كرة تحت 12»). اعملها من «إعداد الصالة» واختار نوعها أكاديمية.')" />
      <div v-else class="cl-acads">
        <button v-for="a in academies" :key="a.id" type="button" class="cl-acad" :class="{ on: acad?.id === a.id }" @click="openAcademy(a)">
          <strong class="sm">{{ a.name }}</strong>
          <span class="caption t-3">{{ a.sport }}<template v-if="a.trainer"> · {{ a.trainer }}</template><template v-if="a.age_note"> · {{ a.age_note }}</template></span>
          <span class="caption">{{ scheduleText(a.schedule) }}</span>
          <UiBadge tone="info">{{ $t('{0} لاعب', [a.roster]) }}</UiBadge>
        </button>
      </div>
      <section v-if="acad" class="panel">
        <div class="panel-head"><h2>{{ acad.name }}</h2><span class="caption t-3">{{ $t('الحضور آخر 30 يوم') }}</span></div>
        <div class="panel-body" v-if="can('class.manage') || can('sports.desk')">
          <MemberPick :label="$t('ضيف لاعب للمجموعة')" @pick="(p: any) => addToRoster(p)" />
        </div>
        <div class="panel-body flush">
          <UiEmpty v-if="!roster.length" :title="$t('المجموعة فاضية')" />
          <div v-for="p in roster" :key="p.customer_id" class="cl-person">
            <div class="grow stack" style="gap:2px;min-width:0">
              <span class="sm"><strong>{{ p.name }}</strong><template v-if="p.level"> · <UiBadge tone="accent">{{ p.level }}</UiBadge></template></span>
              <span class="caption t-3"><template v-if="p.birthdate">{{ $t('{0} سنة', [ageOf(p.birthdate)]) }} · </template><template v-if="p.guardian_phone">{{ $t('ولي الأمر') }} <a class="mono ltr" :href="`tel:${p.guardian_phone}`">{{ p.guardian_phone }}</a> · </template>{{ $t('من {0}', [fmtDate(p.joined_on)]) }}</span>
            </div>
            <UiBadge :tone="p.attended_30d >= 6 ? 'success' : p.attended_30d >= 2 ? 'warning' : 'danger'">{{ $t('{0} حضور', [p.attended_30d]) }}</UiBadge>
            <UiButton size="sm" variant="ghost" :to="`/desk?member=${p.customer_id}`">{{ $t('الملف') }}</UiButton>
            <UiButton v-if="can('class.manage')" size="sm" variant="ghost" icon="close" :aria-label="$t('شيل من المجموعة')" @click="removeFromRoster(p)" />
          </div>
        </div>
      </section>
    </template>

    <!-- one session -->
    <UiDrawer :open="!!s" :title="s ? s.session.name : ''" :subtitle="s ? `${fmtStore(s.session.starts_at, tz)} · ${s.session.sport}${s.session.trainer ? ' · ' + s.session.trainer : ''}` : ''" width="560px" @close="s = null">
      <div v-if="s" class="stack">
        <UiAlert v-if="s.session.status === 'cancelled'" tone="danger">{{ $t('الحصة اتلغت') }}<template v-if="s.session.note"> — {{ s.session.note }}</template></UiAlert>
        <div class="row between sm">
          <span>{{ s.session.kind === 'academy' ? $t('المجموعة: {0}', [s.people.length]) : $t('المحجوز {0} من {1}', [s.people.filter((p: any) => p.status !== 'cancelled').length, s.session.capacity]) }}</span>
          <span>{{ $t('حضر {0}', [s.people.filter((p: any) => p.status === 'attended').length]) }}</span>
        </div>
        <MemberPick v-if="s.session.status === 'scheduled' && (can('class.manage') || can('sports.desk'))" :label="s.session.kind === 'academy' ? $t('ضيف لاعب للمجموعة') : $t('احجز لعضو')" @pick="(p: any) => addToSession(p)">
          <UiSwitch v-if="s.session.kind !== 'academy'" v-model="trial" :label="$t('حصة تجريبية (من غير اشتراك)')" />
        </MemberPick>
        <UiEmpty v-if="!s.people.length" :title="$t('لسه محدش')" />
        <div v-for="p in s.people" :key="p.customer_id" class="cl-person" :class="p.status">
          <div class="grow stack" style="gap:2px;min-width:0">
            <span class="sm"><strong>{{ p.name }}</strong><template v-if="p.level"> · <UiBadge tone="accent">{{ p.level }}</UiBadge></template><template v-if="p.source === 'online'"> · <span class="caption t-3">{{ $t('من التطبيق') }}</span></template></span>
            <span v-if="p.medical_notes" class="caption t-bad">⚕ {{ p.medical_notes }}</span>
            <span v-if="p.guardian_phone" class="caption t-3">{{ $t('ولي الأمر') }} <a class="mono ltr" :href="`tel:${p.guardian_phone}`">{{ p.guardian_phone }}</a></span>
          </div>
          <template v-if="can('class.manage') && s.session.status === 'scheduled' && started">
            <button type="button" class="cl-mark in" :class="{ on: p.status === 'attended' }" :aria-pressed="p.status === 'attended'" @click="mark(p, true)">{{ $t('حاضر') }}</button>
            <button type="button" class="cl-mark out" :class="{ on: p.status === 'no_show' }" :aria-pressed="p.status === 'no_show'" @click="mark(p, false)">{{ $t('غايب') }}</button>
          </template>
          <UiButton v-else-if="p.status === 'booked' && p.source !== 'roster' && !started" size="sm" variant="ghost" icon="close" :aria-label="$t('شيل الحجز')" @click="unbook(p)" />
        </div>
        <p v-if="!started && s.session.status === 'scheduled'" class="caption t-3">{{ $t('الحضور بيتسجّل من قبل الحصة بساعة.') }}</p>
      </div>
      <template v-if="s && s.session.status === 'scheduled' && can('class.manage')" #footer>
        <UiButton variant="danger" icon="ban" @click="cancelSession">{{ $t('إلغاء الحصة') }}</UiButton>
      </template>
    </UiDrawer>
  </div>
</template>
<script setup lang="ts">
import { computed, defineComponent, h, onMounted, ref, watch } from 'vue';
import { useRoute } from 'vue-router';
import PageHeader from '../../shell/PageHeader.vue';
import { UiAlert, UiBadge, UiButton, UiDrawer, UiEmpty, UiError, UiInput, UiSelect, UiSkeleton, UiSwitch, UiTabs, fmtDate, fmtStore, prompt, storeDay, toast } from '../../ui';
import { api, errText, qs } from '../../api';
import { can, me } from '../session';
import { t } from '../../i18n';
import { WEEKDAYS } from '../services';
import '../sports.css';

/** Search a member by phone, name or card and pick one — the little form the session and the academy share. */
const MemberPick = defineComponent({
  props: { label: { type: String, required: true } },
  emits: ['pick'],
  setup(props, { emit, slots }) {
    const q = ref(''); const hits = ref<any[]>([]);
    async function find() {
      if (!q.value.trim()) return;
      try { hits.value = (await api.get(`/api/v1/sports/find${qs({ q: q.value.trim() })}`)).items; if (!hits.value.length) toast.info(t('مفيش عضو بالبيانات دي — سجّله من الاستقبال')); }
      catch (e) { toast.error(errText(e)); }
    }
    return () => h('div', { class: 'stack cl-pick' }, [
      h('span', { class: 'sm' }, props.label),
      h('form', { class: 'row', style: 'gap:6px', onSubmit: (e: Event) => { e.preventDefault(); find(); } }, [
        h(UiInput, { modelValue: q.value, 'onUpdate:modelValue': (v: string) => { q.value = v; }, icon: 'search', placeholder: t('موبايل أو اسم أو رقم الكارت') }),
        h(UiButton, { type: 'submit', icon: 'search', ariaLabel: t('دوّر') }),
      ]),
      slots.default?.(),
      hits.value.length ? h('div', { class: 'dk-found' }, hits.value.map((x) => h('button', { type: 'button', class: 'dk-hit', onClick: () => { emit('pick', x); hits.value = []; q.value = ''; } }, [h('strong', { class: 'sm' }, x.name), h('span', { class: 'caption mono ltr' }, x.card || x.phone)]))) : null,
    ]);
  },
});

const route = useRoute();
const d = ref<any>(null); const setup = ref<any>(null); const loading = ref(true); const error = ref<any>(null);
const branches = computed(() => setup.value?.branches || []); const branchId = ref('');
const tab = ref(String(route.query.tab || 'week')); const offset = ref(0);
const tz = computed(() => me.value?.tenant.timezone || 'Africa/Cairo');
const todayStr = computed(() => storeDay(tz.value));
const academies = computed(() => (setup.value?.classes || []).filter((k: any) => k.kind === 'academy' && (!branchId.value || k.branch_id === branchId.value)));

const days = computed(() => {
  const out: { day: string; label: string; items: any[] }[] = [];
  for (let i = 0; i < 7; i++) {
    const day = storeDay(tz.value, offset.value + i);
    const dow = new Date(`${day}T12:00:00Z`).getUTCDay();
    out.push({ day, label: day === todayStr.value ? t('النهارده') : `${WEEKDAYS[dow]} ${Number(day.slice(8))}`, items: [] });
  }
  for (const s of d.value?.items || []) {
    const day = new Date(s.starts_at).toLocaleDateString('en-CA', { timeZone: tz.value });
    out.find((x) => x.day === day)?.items.push(s);
  }
  return out;
});
const scheduleText = (sch: any[]) => (sch || []).map((x) => `${WEEKDAYS[x.dow]} ${x.time}`).join('، ');
function ageOf(b: string) { const [y, m, dd] = b.split('-').map(Number); const [ty, tm, td] = todayStr.value.split('-').map(Number); return ty - y - (tm < m || (tm === m && td < dd) ? 1 : 0); }

async function load() {
  loading.value = true; error.value = null;
  try {
    setup.value = await api.get('/api/v1/sports/setup');
    if (!branchId.value) branchId.value = setup.value.branches[0]?.id || '';
    d.value = await api.get(`/api/v1/sports/timetable${qs({ from: storeDay(tz.value, offset.value), days: 7, branch_id: branchId.value || undefined })}`);
  } catch (e) { error.value = e; } finally { loading.value = false; }
}
watch([offset, branchId], load);

// a session
const s = ref<any>(null); const trial = ref(false);
const started = computed(() => !!s.value && new Date(s.value.session.starts_at).getTime() - Date.now() <= 60 * 60000);
async function openSession(x: any) { try { s.value = await api.get(`/api/v1/sports/sessions/${x.id}`); trial.value = false; } catch (e) { toast.error(errText(e)); } }
async function refreshSession() { if (s.value) s.value = await api.get(`/api/v1/sports/sessions/${s.value.session.id}`); }
async function mark(p: any, present: boolean) {
  try { await api.post(`/api/v1/sports/sessions/${s.value.session.id}/attendance`, { customer_id: p.customer_id, present }); await refreshSession(); }
  catch (e) { toast.error(errText(e)); }
}
async function addToSession(p: any) {
  try {
    if (s.value.session.kind === 'academy') await api.post(`/api/v1/sports/classes/${s.value.session.class_id}/roster`, { customer_id: p.id, active: true });
    else await api.post(`/api/v1/sports/sessions/${s.value.session.id}/book`, { customer_id: p.id, trial: trial.value });
    await refreshSession(); load();
  } catch (e) { toast.error(errText(e)); }
}
async function unbook(p: any) {
  try { await api.post(`/api/v1/sports/sessions/${s.value.session.id}/unbook`, { customer_id: p.customer_id }); await refreshSession(); load(); } catch (e) { toast.error(errText(e)); }
}
async function cancelSession() {
  const reason = await prompt({ title: t('إلغاء الحصة؟'), label: t('السبب — بيظهر للأعضاء'), danger: true });
  if (!reason) return;
  try { await api.post(`/api/v1/sports/sessions/${s.value.session.id}/cancel`, { reason }); s.value = null; await load(); } catch (e) { toast.error(errText(e)); }
}

// an academy
const acad = ref<any>(null); const roster = ref<any[]>([]);
async function openAcademy(a: any) { acad.value = a; try { roster.value = (await api.get(`/api/v1/sports/classes/${a.id}/roster`)).items; } catch (e) { toast.error(errText(e)); } }
async function addToRoster(p: any) {
  try { await api.post(`/api/v1/sports/classes/${acad.value.id}/roster`, { customer_id: p.id, active: true }); await openAcademy(acad.value); await load(); } catch (e) { toast.error(errText(e)); }
}
async function removeFromRoster(p: any) {
  try { await api.post(`/api/v1/sports/classes/${acad.value.id}/roster`, { customer_id: p.customer_id, active: false }); await openAcademy(acad.value); await load(); } catch (e) { toast.error(errText(e)); }
}

onMounted(load);
</script>
<style>
.co-range{display:flex;gap:8px;align-items:center;flex-wrap:wrap}
.cl-week{display:grid;grid-template-columns:repeat(7,minmax(0,1fr));gap:10px}
.cl-day{display:flex;flex-direction:column;gap:8px;min-width:0}
.cl-day.today .cl-dayname{color:var(--brand-text)}
.cl-dayname{margin:0;font-size:var(--fs-sm);font-weight:600;padding-bottom:6px;border-bottom:2px solid var(--line)}
.cl-day.today .cl-dayname{border-color:var(--brand)}
.cl-session{display:flex;flex-direction:column;gap:3px;align-items:stretch;padding:10px;border-radius:var(--r-2);border:1px solid var(--line);border-inline-start:4px solid var(--sc, var(--brand));background:var(--tile);text-align:start;color:inherit}
.cl-session:hover{border-color:var(--sc, var(--brand))}
.cl-session.academy{background:var(--tile-2)}
.cl-session.off{opacity:.5;text-decoration:line-through}
.cl-name{font-weight:600;overflow:hidden;text-overflow:ellipsis;white-space:nowrap}
.cl-person{display:flex;gap:8px;align-items:center;padding:10px 0;border-bottom:1px solid var(--line)}
.panel-body.flush .cl-person{padding:10px 16px}
.cl-person.cancelled{opacity:.5}
.cl-mark{height:34px;padding:0 12px;border-radius:var(--r-pill);border:1px solid var(--line);background:var(--tile);font-size:var(--fs-sm);color:var(--ink-2)}
.cl-mark.in.on{background:var(--ok);border-color:var(--ok);color:#fff}
.cl-mark.out.on{background:var(--bad);border-color:var(--bad);color:#fff}
.cl-acads{display:grid;grid-template-columns:repeat(auto-fill,minmax(220px,1fr));gap:10px}
.cl-acad{display:flex;flex-direction:column;gap:4px;align-items:flex-start;padding:14px;border-radius:var(--r-3);border:1px solid var(--line);background:var(--tile);text-align:start;color:inherit}
.cl-acad.on{border-color:var(--brand);box-shadow:0 0 0 2px var(--brand-soft)}
.cl-pick .ui-input-wrap{flex:1}
@media (max-width:1100px){.cl-week{grid-template-columns:repeat(4,minmax(0,1fr))}}
@media (max-width:700px){.cl-week{grid-template-columns:1fr}}
</style>
