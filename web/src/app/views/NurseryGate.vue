<template>
  <div class="stack lg">
    <PageHeader :title="$t('البوابة')" :description="$t('امسح كارت الطفل للدخول، وتصريح الاستلام للخروج. الطفل مابيتسلّمش غير لحد في قائمته.')">
      <template #actions>
        <UiSelect v-if="rooms.length > 1" v-model="roomId" :options="[{ value: '', label: $t('كل الفصول') }, ...rooms.map((r: any) => ({ value: r.id, label: r.name }))]" :aria-label="$t('الفصل')" />
        <UiButton variant="ghost" icon="activity" @click="openLog">{{ $t('سجل البوابة') }}</UiButton>
      </template>
    </PageHeader>

    <form class="gt-scan" @submit.prevent="lookup">
      <UiInput ref="scanBox" v-model="q" icon="qr" :placeholder="$t('امسح الكارت أو التصريح، أو اكتب اسم الطفل أو موبايل ولي الأمر')" :aria-label="$t('بحث')" autocomplete="off" />
      <UiButton type="submit" variant="primary" :loading="busy === 'find'">{{ $t('دوّر') }}</UiButton>
    </form>

    <!-- a pickup pass was scanned: this person, and the children they may collect -->
    <section v-if="pass" class="panel gt-pass settle" :class="{ bad: !pass.person || pass.person.status !== 'active' }">
      <div class="panel-body">
        <div v-if="!pass.person" class="row"><UiIcon name="ban" :size="28" class="t-bad" /><div class="stack" style="gap:2px"><strong class="t-bad">{{ $t('التصريح ده مش من الحضانة') }}</strong><span class="caption t-3">{{ $t('ماتسلّمش أي طفل — كلّم الإدارة.') }}</span></div></div>
        <template v-else>
          <div class="row" style="gap:16px">
            <ChildAvatar :name="pass.person.name" :src="staffPhoto(pass.person.photo_media_id, 'md')" size="xl" />
            <div class="stack" style="gap:4px">
              <span class="caption t-3">{{ $t('تصريح استلام') }} · <span class="mono ltr">{{ pass.person.pass_code }}</span></span>
              <strong class="gt-who">{{ pass.person.name }}</strong>
              <span v-if="pass.person.id_hint" class="sm">{{ $t('آخر أرقام البطاقة: {0}', [pass.person.id_hint]) }}</span>
              <UiBadge v-if="pass.person.status !== 'active'" tone="danger" dot>{{ $t('موقوف من الاستلام') }}</UiBadge>
              <span v-else class="caption t-2">{{ $t('اتأكد إن الصورة هي نفس الشخص قبل ما تسلّم.') }}</span>
            </div>
            <UiButton variant="ghost" icon="close" :aria-label="$t('إغلاق')" style="margin-inline-start:auto" @click="pass = null" />
          </div>
          <div class="gt-pass-kids">
            <div v-for="k in pass.children" :key="k.id" class="gt-pk">
              <ChildAvatar :name="k.name" :src="staffPhoto(k.photo_media_id)" size="md" :alert="severe(k.allergies)" />
              <span class="grow stack" style="gap:2px"><strong>{{ k.nickname || k.name }}</strong>
                <span class="caption t-3">{{ relationText(k.relation) }} · {{ k.att === 'present' ? (k.out_at ? $t('اتسلّم {0}', [tm(k.out_at)]) : $t('جوه من {0}', [tm(k.in_at)])) : $t('مش جوه') }}</span></span>
              <UiBadge v-if="!k.can_pickup" tone="danger">{{ $t('مش مسموح يستلمه') }}</UiBadge>
              <UiButton v-else-if="k.att === 'present' && !k.out_at && pass.person.status === 'active'" variant="primary" icon="check" :loading="busy === 'out' + k.id" @click="releaseByPass(k)">{{ $t('سلّم') }}</UiButton>
            </div>
          </div>
        </template>
      </div>
    </section>

    <div v-if="results.length" class="gt-results">
      <button v-for="r in results" :key="r.id" type="button" class="gt-hit" @click="openChild(r.id); results = []">
        <ChildAvatar :name="r.name" :src="staffPhoto(r.photo_media_id)" size="sm" :alert="severe(r.allergies)" />
        <span class="stack" style="gap:0;text-align:start"><strong class="sm">{{ r.name }}</strong><span class="caption t-3">{{ r.room || '—' }} · <span class="mono ltr">{{ r.code }}</span></span></span>
      </button>
    </div>
    <UiAlert v-else-if="searched" tone="warning">{{ $t('مفيش طفل بالبيانات دي') }}</UiAlert>

    <!-- today, by state -->
    <div class="gt-tabs" role="tablist">
      <button v-for="f in FILTERS" :key="f.key" type="button" role="tab" class="gt-tab" :class="{ on: filter === f.key }" :aria-selected="filter === f.key" @click="filter = f.key">
        {{ f.label }} <span class="num gt-count">{{ counts[f.key] ?? 0 }}</span>
      </button>
    </div>
    <UiSkeleton v-if="!b" :lines="6" />
    <UiEmpty v-else-if="!shown.length" icon="baby" :title="EMPTY[filter]" />
    <div v-else class="gt-grid">
      <button v-for="k in shown" :key="k.id" type="button" class="gt-tile" :class="k.state" @click="openChild(k.id)">
        <ChildAvatar :name="k.name" :src="staffPhoto(k.photo_media_id)" :color="roomColor(k.room_id)" size="lg" :alert="k.severe" />
        <strong class="sm gt-name">{{ k.nickname || k.name }}</strong>
        <span class="caption t-3">{{ roomName(k.room_id) }}</span>
        <span class="row" style="gap:4px;justify-content:center">
          <UiBadge :tone="STATE_TONE[k.state]" dot>{{ k.state === 'in' && k.in_at ? tm(k.in_at) : STATE()[k.state] }}</UiBadge>
          <UiIcon v-if="k.meds" name="pill" :size="14" class="t-bad" :title="$t('عنده دوا النهارده')" />
        </span>
      </button>
    </div>

    <!-- one child: in, or out to a person on the list -->
    <UiDrawer :open="!!c" :title="c ? (c.child.nickname || c.child.name) : ''" :subtitle="c ? `${c.child.room || '—'} · ${c.child.code}` : ''" width="520px" @close="close">
      <div v-if="c" class="stack">
        <div class="row" style="gap:14px">
          <ChildAvatar :name="c.child.name" :src="staffPhoto(c.child.photo_media_id, 'md')" size="xl" :alert="severe(c.child.allergies)" />
          <div class="stack" style="gap:4px">
            <strong class="gt-who">{{ c.child.name }}</strong>
            <UiBadge :tone="STATE_TONE[cState]" dot>{{ STATE()[cState] }}</UiBadge>
            <span v-if="c.child.in_at" class="caption t-2">{{ c.child.dropped_by_label ? $t('وصل {0} مع {1}', [tm(c.child.in_at), c.child.dropped_by_label]) : $t('وصل {0}', [tm(c.child.in_at)]) }}</span>
            <span v-if="c.child.out_at" class="caption t-2">{{ $t('اتسلّم {0} لـ {1}', [tm(c.child.out_at), c.child.picked_by_label || '—']) }}</span>
          </div>
        </div>
        <UiAlert v-if="severe(c.child.allergies)" tone="danger" :title="$t('حساسية شديدة')">{{ allergyNames(severe(c.child.allergies)) }}</UiAlert>
        <UiAlert v-else-if="c.child.allergies?.length" tone="warning" :title="$t('حساسية')">{{ allergyNames(c.child.allergies) }}</UiAlert>
        <UiAlert v-if="c.child.medical_notes" tone="info">{{ c.child.medical_notes }}</UiAlert>

        <!-- coming in -->
        <template v-if="cState !== 'in' && cState !== 'out'">
          <div v-if="c.people.length" class="stack sm-gap">
            <span class="sm t-2">{{ $t('مين وصّله؟ (اختياري)') }}</span>
            <div class="gt-chips">
              <button v-for="p in c.people" :key="p.id" type="button" class="gt-chip" :class="{ on: dropBy === p.id }" @click="dropBy = dropBy === p.id ? '' : p.id">{{ p.name }} · {{ relationText(p.relation) }}</button>
            </div>
          </div>
          <UiButton variant="primary" icon="check" class="gt-big" :loading="busy === 'in'" @click="checkIn">{{ $t('دخول') }}</UiButton>
          <div class="row" style="gap:8px">
            <UiInput v-model="excuseText" :placeholder="$t('سبب الغياب (عنده برد…)')" style="flex:1" />
            <UiButton variant="secondary" :disabled="excuseText.trim().length < 2" :loading="busy === 'excuse'" @click="doExcuse">{{ $t('إذن غياب') }}</UiButton>
          </div>
        </template>

        <!-- going out -->
        <template v-else-if="cState === 'in'">
          <div v-if="refused" class="gt-refused" role="alert">
            <UiIcon name="ban" :size="28" />
            <div class="stack" style="gap:2px"><strong>{{ $t('ماتسلّمش الطفل') }}</strong><span class="sm">{{ refused.reason }}<template v-if="refused.person"> — {{ refused.person }}</template></span><span class="caption">{{ $t('اتسجّل في سجل البوابة واتبلّغت الإدارة.') }}</span></div>
          </div>
          <h3 class="gt-h">{{ $t('يتسلّم لـ') }}</h3>
          <UiEmpty v-if="!allowed.length" icon="users" :title="$t('مفيش حد مسموح له يستلم')" :text="$t('ضيف الأشخاص من ملف الطفل.')" />
          <div v-for="p in allowed" :key="p.id" class="gt-person">
            <ChildAvatar :name="p.name" :src="staffPhoto(p.photo_media_id, 'md')" size="lg" />
            <span class="grow stack" style="gap:2px">
              <strong>{{ p.name }}</strong>
              <span class="caption t-3">{{ relationText(p.relation) }}<template v-if="p.id_hint"> · {{ $t('البطاقة …{0}', [p.id_hint]) }}</template></span>
              <UiBadge v-if="p.status !== 'active'" tone="danger" dot>{{ $t('موقوف') }}</UiBadge>
            </span>
            <UiButton variant="primary" :disabled="p.status !== 'active'" :loading="busy === 'out' + p.id" @click="askRelease(p)">{{ $t('سلّم') }}</UiButton>
          </div>
          <form class="row" style="gap:8px" @submit.prevent="releaseByCode">
            <UiInput v-model="passCode" icon="qr" :placeholder="$t('أو امسح تصريح الاستلام')" style="flex:1" />
            <UiButton type="submit" variant="secondary" :disabled="!passCode.trim()" :loading="busy === 'outpass'">{{ $t('تحقق وسلّم') }}</UiButton>
          </form>
          <details v-if="notAllowed.length" class="gt-not">
            <summary class="sm t-3">{{ $t('في القائمة بس مش مسموح لهم يستلموا ({0})', [notAllowed.length]) }}</summary>
            <div v-for="p in notAllowed" :key="p.id" class="row caption t-3" style="padding:6px 0">{{ p.name }} · {{ relationText(p.relation) }}</div>
          </details>
          <div v-if="refused && can('nursery.manage')" class="panel"><div class="panel-body stack sm-gap">
            <strong class="sm">{{ $t('تسليم باستثناء (للمدير)') }}</strong>
            <UiTextarea v-model="overrideReason" :rows="2" :placeholder="$t('ليه؟ مثال: الأم اتصلت وأكدت إن عمه هييجي ياخده')" />
            <UiButton variant="danger" :disabled="overrideReason.trim().length < 5" :loading="busy === 'override'" @click="override">{{ $t('سلّم باستثناء وسجّل السبب') }}</UiButton>
          </div></div>
        </template>

        <div v-if="cState === 'in' || cState === 'out'" class="row between" style="margin-top:8px">
          <span class="caption t-3">{{ $t('دوست غلط؟ تقدر ترجع آخر حركة خلال نص ساعة.') }}</span>
          <UiButton size="sm" variant="ghost" icon="refresh" :loading="busy === 'undo'" @click="undo">{{ $t('رجّع آخر حركة') }}</UiButton>
        </div>
        <UiButton variant="ghost" icon="user" :to="`/children/${c.child.id}`">{{ $t('ملف الطفل') }}</UiButton>
      </div>
    </UiDrawer>

    <!-- confirm the face before the child goes -->
    <UiModal :open="!!releasing" :title="$t('تأكيد التسليم')" size="sm" @close="releasing = null">
      <div v-if="releasing" class="stack" style="align-items:center;text-align:center">
        <ChildAvatar :name="releasing.name" :src="staffPhoto(releasing.photo_media_id, 'md')" size="xl" />
        <strong class="gt-who">{{ releasing.name }}</strong>
        <span class="sm t-2">{{ relationText(releasing.relation) }}<template v-if="releasing.id_hint"> · {{ $t('آخر أرقام البطاقة: {0}', [releasing.id_hint]) }}</template></span>
        <p class="sm">{{ $t('هل الشخص اللي قدامك هو نفس اللي في الصورة؟') }}</p>
      </div>
      <template #footer>
        <UiButton variant="primary" icon="check" :loading="busy.startsWith('out')" @click="release(releasing)">{{ $t('أيوه، سلّم {0}', [c?.child.nickname || c?.child.name || '']) }}</UiButton>
        <UiButton variant="ghost" @click="releasing = null">{{ $t('لأ') }}</UiButton>
      </template>
    </UiModal>

    <UiModal :open="logOpen" :title="$t('سجل البوابة النهارده')" size="lg" @close="logOpen = false">
      <UiSkeleton v-if="!log" :lines="6" />
      <UiEmpty v-else-if="!log.length" icon="activity" :title="$t('لسه مفيش حركة النهارده')" />
      <ol v-else class="gt-log">
        <li v-for="x in log" :key="x.id" :class="x.kind">
          <span class="num caption t-3">{{ tm(x.at) }}</span>
          <UiBadge :tone="LOG_TONE[x.kind]">{{ LOG[x.kind] }}</UiBadge>
          <span class="grow sm"><strong>{{ x.child }}</strong><template v-if="x.person_label"> · {{ x.person_label }}</template><template v-if="x.reason"> — <span class="t-2">{{ x.reason }}</span></template></span>
          <span class="caption t-3">{{ x.by_label }}</span>
        </li>
      </ol>
    </UiModal>
  </div>
</template>
<script setup lang="ts">
import { computed, nextTick, onBeforeUnmount, onMounted, ref } from 'vue';
import PageHeader from '../../shell/PageHeader.vue';
import ChildAvatar from '../components/ChildAvatar.vue';
import { UiAlert, UiBadge, UiButton, UiDrawer, UiEmpty, UiIcon, UiInput, UiModal, UiSelect, UiSkeleton, UiTextarea, toast } from '../../ui';
import { api, errText, qs } from '../../api';
import { can, me } from '../session';
import { t } from '../../i18n';
import { STATE, STATE_TONE, allergyNames, relationText, severeAllergies, staffPhoto, timeIn } from '../nursery';

/**
 * The gate, on a tablet by the door. Coming in is one tap. Going out is the one act that must never go wrong:
 * the officer sees the faces of the people on the child's list and confirms the face in front of them; anyone
 * else is refused by the server, logged, and the director is told — the screen only reports what it decided.
 */
const b = ref<any>(null); const roomId = ref(''); const filter = ref('expected');
const q = ref(''); const results = ref<any[]>([]); const searched = ref(false); const pass = ref<any>(null);
const c = ref<any>(null); const busy = ref(''); const dropBy = ref(''); const excuseText = ref('');
const refused = ref<any>(null); const overrideReason = ref(''); const passCode = ref(''); const releasing = ref<any>(null);
const logOpen = ref(false); const log = ref<any[] | null>(null);
// what was last tried, so a manager's override names the same person
const lastTry = ref<{ person_id?: string | null; pass?: string | null }>({});
const scanBox = ref<any>(null);
const tz = computed(() => me.value?.tenant.timezone || 'Africa/Cairo');
const tm = (s: any) => timeIn(s, tz.value);

const rooms = computed(() => b.value?.rooms || []);
const roomName = (id: string) => rooms.value.find((r: any) => r.id === id)?.name || '—';
const roomColor = (id: string) => rooms.value.find((r: any) => r.id === id)?.color || null;
const severe = (a: any[]) => { const s = severeAllergies(a); return s.length ? s : null; };
const FILTERS = computed(() => [
  { key: 'expected', label: t('لسه ماوصلوش') }, { key: 'in', label: t('جوه') }, { key: 'out', label: t('مشيوا') }, { key: 'away', label: t('غياب وإذن') }, { key: 'all', label: t('الكل') },
]);
const EMPTY: Record<string, string> = { expected: t('كل المنتظرين وصلوا 👏'), in: t('مفيش حد جوه لسه'), out: t('محدش مشي لسه'), away: t('مفيش غياب النهارده'), all: t('مفيش أطفال مسجّلين') };
const inRoom = computed(() => (b.value?.children || []).filter((k: any) => !roomId.value || k.room_id === roomId.value));
const counts = computed(() => {
  const l = inRoom.value;
  return { expected: l.filter((k: any) => k.state === 'expected').length, in: l.filter((k: any) => k.state === 'in').length, out: l.filter((k: any) => k.state === 'out').length,
    away: l.filter((k: any) => k.state === 'absent' || k.state === 'excused').length, all: l.length } as Record<string, number>;
});
const shown = computed(() => inRoom.value.filter((k: any) => filter.value === 'all' || (filter.value === 'away' ? ['absent', 'excused'].includes(k.state) : k.state === filter.value)));
const cState = computed(() => {
  const k = c.value?.child; if (!k) return 'none';
  return k.att === 'present' ? (k.out_at ? 'out' : 'in') : k.att === 'excused' ? 'excused' : k.att === 'absent' ? 'absent' : 'expected';
});
const allowed = computed(() => (c.value?.people || []).filter((p: any) => p.can_pickup));
const notAllowed = computed(() => (c.value?.people || []).filter((p: any) => !p.can_pickup));

const LOG: Record<string, string> = { in: t('دخول'), out: t('تسليم'), refused: t('رفض'), override: t('استثناء'), excused: t('إذن'), undo: t('رجوع') };
const LOG_TONE: Record<string, any> = { in: 'success', out: 'info', refused: 'danger', override: 'warning', excused: 'neutral', undo: 'neutral' };

async function loadBoard() { try { b.value = await api.get('/api/v1/nursery/board'); } catch (e) { if (!b.value) toast.error(errText(e)); } }
async function lookup() {
  const s = q.value.trim(); if (!s) return;
  busy.value = 'find'; searched.value = false; pass.value = null; results.value = [];
  try {
    const r = await api.get(`/api/v1/nursery/gate/lookup${qs({ q: s })}`);
    if (r.kind === 'pass') { pass.value = r; q.value = ''; }
    else if (r.items.length === 1) { await openChild(r.items[0].id); q.value = ''; }
    else { results.value = r.items; searched.value = !r.items.length; }
  } catch (e) { toast.error(errText(e)); } finally { busy.value = ''; }
}
async function openChild(id: string) {
  refused.value = null; overrideReason.value = ''; passCode.value = ''; dropBy.value = ''; excuseText.value = '';
  try { c.value = await api.get(`/api/v1/nursery/gate/child/${id}`); } catch (e) { toast.error(errText(e)); }
}
async function refreshChild() { if (c.value) c.value = await api.get(`/api/v1/nursery/gate/child/${c.value.child.id}`); }
function close() { c.value = null; nextTick(() => scanBox.value?.$el?.querySelector('input')?.focus()); }

async function checkIn() {
  busy.value = 'in';
  try {
    const r = await api.post('/api/v1/nursery/gate/in', { child_id: c.value.child.id, person_id: dropBy.value || null });
    toast.success(r.child.allergy_line ? t('دخل {0} — حساسية: {1}', [r.child.name, r.child.allergy_line]) : t('دخل {0}', [r.child.name]));
    if (r.medicine_today?.length) toast.info(t('عنده دوا النهارده: {0}', [r.medicine_today.map((m: any) => m.name).join('، ')]));
    await Promise.all([loadBoard(), refreshChild()]); close();
  } catch (e) { toast.error(errText(e)); } finally { busy.value = ''; }
}
async function doExcuse() {
  busy.value = 'excuse';
  try { await api.post('/api/v1/nursery/gate/excuse', { child_id: c.value.child.id, reason: excuseText.value.trim() }); toast.success(t('اتسجّل إذن الغياب')); await loadBoard(); close(); }
  catch (e) { toast.error(errText(e)); } finally { busy.value = ''; }
}
function askRelease(p: any) { refused.value = null; releasing.value = p; }
async function outcome(r: any) {
  if (r.ok) {
    toast.success(r.late_fee ? t('اتسلّم لـ {0} — متأخر {1} دقيقة (غرامة {2})', [r.person, r.late_minutes, r.late_fee]) : t('اتسلّم لـ {0}', [r.person]));
    releasing.value = null; await loadBoard(); close(); return true;
  }
  refused.value = r; releasing.value = null; await loadBoard(); return false;
}
async function release(p: any) {
  busy.value = 'out' + p.id; lastTry.value = { person_id: p.id };
  try { await outcome(await api.post('/api/v1/nursery/gate/out', { child_id: c.value.child.id, person_id: p.id })); }
  catch (e) { toast.error(errText(e)); } finally { busy.value = ''; }
}
async function releaseByCode() {
  busy.value = 'outpass'; lastTry.value = { pass: passCode.value.trim() };
  try { await outcome(await api.post('/api/v1/nursery/gate/out', { child_id: c.value.child.id, pass: passCode.value.trim() })); passCode.value = ''; }
  catch (e) { toast.error(errText(e)); } finally { busy.value = ''; }
}
async function releaseByPass(k: any) {
  busy.value = 'out' + k.id;
  try {
    const r = await api.post('/api/v1/nursery/gate/out', { child_id: k.id, pass: pass.value.person.pass_code });
    if (r.ok) { toast.success(t('اتسلّم {0} لـ {1}', [k.nickname || k.name, r.person])); k.out_at = new Date().toISOString(); await loadBoard(); }
    else toast.error(t('اترفض: {0}', [r.reason]));
  } catch (e) { toast.error(errText(e)); } finally { busy.value = ''; }
}
async function override() {
  busy.value = 'override';
  try { await outcome(await api.post('/api/v1/nursery/gate/out', { child_id: c.value.child.id, pass: lastTry.value.pass || null, person_id: lastTry.value.person_id || null, override_reason: overrideReason.value.trim() })); }
  catch (e) { toast.error(errText(e)); } finally { busy.value = ''; }
}
async function undo() {
  busy.value = 'undo';
  try { const r = await api.post('/api/v1/nursery/gate/undo', { child_id: c.value.child.id }); toast.success(r.undone === 'out' ? t('رجع جوه') : t('اتلغى الدخول')); await Promise.all([loadBoard(), refreshChild()]); }
  catch (e) { toast.error(errText(e)); } finally { busy.value = ''; }
}
async function openLog() {
  logOpen.value = true; log.value = null;
  try { log.value = (await api.get('/api/v1/nursery/gate/log')).items; } catch (e) { toast.error(errText(e)); log.value = []; }
}

let timer: any = null;
onMounted(() => { loadBoard(); timer = setInterval(() => { if (!document.hidden && !c.value) loadBoard(); }, 20000); });
onBeforeUnmount(() => clearInterval(timer));
</script>
<style>
.gt-scan{display:flex;gap:8px}
.gt-scan .ui-input-wrap{flex:1}
.gt-scan input{height:52px;font-size:17px}
.gt-pass.bad{border-color:var(--bad)}
.gt-who{font-size:20px;line-height:28px}
.gt-pass-kids{display:grid;gap:8px;margin-top:16px}
.gt-pk{display:flex;gap:12px;align-items:center;padding:10px 12px;border:1px solid var(--line);border-radius:var(--r-3)}
.gt-results{display:flex;flex-wrap:wrap;gap:8px}
.gt-hit{display:flex;gap:10px;align-items:center;padding:8px 12px;border:1px solid var(--line);border-radius:var(--r-3);background:var(--tile);color:var(--ink)}
.gt-hit:hover{border-color:var(--brand)}
.gt-tabs{display:flex;gap:6px;flex-wrap:wrap;border-bottom:1px solid var(--line);padding-bottom:8px}
.gt-tab{display:inline-flex;gap:8px;align-items:center;padding:8px 14px;border-radius:99px;border:1px solid var(--line);background:var(--tile);color:var(--ink-2);font-size:var(--fs-sm)}
.gt-tab.on{background:var(--brand);border-color:var(--brand);color:var(--brand-ink)}
.gt-count{min-width:22px;padding:0 6px;border-radius:99px;background:color-mix(in srgb,currentColor 14%,transparent);font-size:12px}
.gt-grid{display:grid;grid-template-columns:repeat(auto-fill,minmax(140px,1fr));gap:12px}
.gt-tile{display:flex;flex-direction:column;align-items:center;gap:6px;padding:16px 10px;border:1px solid var(--line);border-radius:var(--r-3);background:var(--tile);color:var(--ink);text-align:center;transition:border-color .15s,transform .15s}
.gt-tile:hover{border-color:var(--brand);transform:translateY(-1px)}
.gt-tile.out,.gt-tile.excused,.gt-tile.absent{opacity:.7}
.gt-name{max-width:100%;overflow:hidden;text-overflow:ellipsis;white-space:nowrap}
.gt-chips{display:flex;flex-wrap:wrap;gap:6px}
.gt-chip{padding:6px 12px;border-radius:99px;border:1px solid var(--line);background:var(--tile);color:var(--ink-2);font-size:var(--fs-sm)}
.gt-chip.on{border-color:var(--brand);background:color-mix(in srgb,var(--brand) 14%,transparent);color:var(--ink)}
.gt-big{height:56px;font-size:18px;width:100%}
.gt-h{font-size:15px;margin:4px 0 0}
.gt-person{display:flex;gap:12px;align-items:center;padding:10px;border:1px solid var(--line);border-radius:var(--r-3)}
.gt-refused{display:flex;gap:12px;align-items:center;padding:14px;border-radius:var(--r-3);background:var(--bad-soft);color:var(--bad)}
.gt-not summary{cursor:pointer}
.gt-log{list-style:none;margin:0;padding:0}
.gt-log li{display:flex;gap:10px;align-items:center;padding:8px 0;border-bottom:1px solid var(--line)}
.gt-log li.refused,.gt-log li.override{background:color-mix(in srgb,var(--bad) 6%,transparent)}
@media (max-width:640px){.gt-grid{grid-template-columns:repeat(auto-fill,minmax(110px,1fr))}}
</style>
