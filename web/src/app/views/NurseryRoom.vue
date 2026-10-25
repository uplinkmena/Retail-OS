<template>
  <div class="stack lg rm-page">
    <PageHeader :title="room ? room.name : $t('الفصل')" :description="$t('اختار طفل أو أكتر، وسجّل اللي حصل بضغطة. التقرير بيتجمّع لوحده وبيوصل لولي الأمر آخر اليوم.')">
      <template #actions>
        <UiSelect v-if="rooms.length" v-model="roomId" :options="[{ value: '', label: $t('كل الفصول') }, ...rooms.map((r: any) => ({ value: r.id, label: r.name }))]" :aria-label="$t('الفصل')" />
        <UiButton v-if="!d?.clock || d.clock.out_at" variant="secondary" icon="clock" :loading="busy === 'clock'" @click="clock(false)">{{ $t('تسجيل حضوري') }}</UiButton>
        <UiButton v-else variant="ghost" icon="logout" :loading="busy === 'clock'" @click="clock(true)">{{ $t('انصراف ({0})', [tm(d.clock.in_at)]) }}</UiButton>
        <UiButton variant="primary" icon="send" :loading="busy === 'reports'" @click="sendAll">{{ $t('ابعت تقارير اليوم') }}</UiButton>
      </template>
    </PageHeader>

    <div class="rm-grid">
      <section class="stack">
        <div class="row between">
          <div class="row" style="gap:6px">
            <UiButton size="sm" variant="ghost" @click="selectAll">{{ $t('اختار الكل') }}</UiButton>
            <UiButton v-if="sel.size" size="sm" variant="ghost" @click="sel.clear()">{{ $t('إلغاء الاختيار ({0})', [sel.size]) }}</UiButton>
          </div>
          <span class="caption t-3">{{ $t('{0} جوه · {1} في الفصل', [here.length, d?.children.length || 0]) }}</span>
        </div>
        <UiSkeleton v-if="!d" :lines="6" />
        <UiEmpty v-else-if="!d.children.length" icon="baby" :title="$t('مفيش أطفال في الفصل ده')" />
        <div v-else class="rm-kids">
          <div v-for="k in d.children" :key="k.id" class="rm-kid" :class="{ on: sel.has(k.id), away: !k.here }">
            <button type="button" class="rm-pick" :aria-pressed="sel.has(k.id)" :disabled="!k.here" @click="toggle(k.id)">
              <ChildAvatar :name="k.name" :src="staffPhoto(k.photo_media_id)" size="lg" :alert="hasSevere(k)" />
              <strong class="sm rm-name">{{ k.nickname || k.name }}</strong>
              <span v-if="!k.here" class="caption t-3">{{ k.att === 'present' ? $t('مشي') : $t('مش جوه') }}</span>
              <span v-else class="rm-kinds" :aria-label="$t('اللي اتسجّل')">
                <UiIcon v-for="x in ENTRY_KINDS()" :key="x.key" :name="x.icon" :size="13" :class="(k.kinds || []).includes(x.key) ? 'done' : ''" />
              </span>
              <span v-if="sel.has(k.id)" class="rm-check" aria-hidden="true"><UiIcon name="check" :size="14" /></span>
            </button>
            <button type="button" class="rm-more" :aria-label="$t('يوم {0}', [k.name])" @click="openDay(k)"><UiIcon name="dots" :size="16" /></button>
            <span v-if="k.report_sent_at" class="rm-sent" :title="$t('التقرير اتبعت')"><UiIcon name="send" :size="11" /></span>
          </div>
        </div>
      </section>

      <aside class="stack">
        <section class="panel">
          <div class="panel-head"><h2>{{ $t('أدوية النهارده') }}</h2></div>
          <div class="panel-body flush">
            <p v-if="d && !d.doses.length" class="nf-none">{{ $t('مفيش أدوية النهارده') }}</p>
            <div v-for="x in d?.doses || []" :key="x.medication_id + x.slot" class="rm-dose" :class="x.state">
              <ChildAvatar :name="x.child" :src="staffPhoto(x.photo_media_id)" size="sm" />
              <span class="grow stack" style="gap:0"><strong class="sm">{{ x.child }} · <span class="num">{{ x.slot }}</span></strong><span class="caption t-3">{{ x.name }} — {{ x.dose }}<template v-if="x.instructions"> · {{ x.instructions }}</template></span>
                <span v-if="x.by" class="caption t-2">{{ x.state === 'given' ? $t('اتدّت بواسطة {0} {1}', [x.by, tm(x.at)]) : $t('ماتدّتش: {0}', [x.note || '']) }}</span></span>
              <template v-if="x.state !== 'given' && x.state !== 'skipped' && can('nursery.health')">
                <UiButton size="sm" variant="primary" :loading="busy === 'dose' + x.medication_id + x.slot" @click="dose(x, true)">{{ $t('اتدّت') }}</UiButton>
                <UiButton size="sm" variant="ghost" :aria-label="$t('ماتدّتش')" icon="close" @click="dose(x, false)" />
              </template>
              <UiBadge v-else :tone="x.state === 'given' ? 'success' : 'neutral'" dot>{{ x.state === 'given' ? $t('اتدّت') : $t('ماتدّتش') }}</UiBadge>
            </div>
          </div>
        </section>
        <UiAlert v-if="allergyKids.length" tone="danger" :title="$t('حساسية في الفصل')">
          <div v-for="k in allergyKids" :key="k.id" class="sm"><strong>{{ k.nickname || k.name }}:</strong> {{ allergyNames(k.allergies) }}<template v-if="k.diet"> · {{ k.diet }}</template></div>
        </UiAlert>
      </aside>
    </div>

    <!-- the action bar: one tap for the selected children -->
    <nav class="rm-bar" :class="{ live: sel.size }" :aria-label="$t('تسجيل')">
      <span class="sm rm-bar-n">{{ sel.size ? $t('{0} مختار', [sel.size]) : $t('اختار طفل الأول') }}</span>
      <button v-for="x in ENTRY_KINDS()" :key="x.key" type="button" class="rm-act" :disabled="!sel.size" @click="startEntry(x.key)">
        <UiIcon :name="x.icon" :size="22" /><span class="caption">{{ x.label }}</span>
      </button>
    </nav>

    <!-- the entry -->
    <UiModal :open="!!kind" :title="kindTitle" size="sm" @close="kind = ''">
      <div class="stack">
        <div class="row" style="gap:4px;flex-wrap:wrap">
          <ChildAvatar v-for="k in selected" :key="k.id" :name="k.name" :src="staffPhoto(k.photo_media_id)" size="sm" :title="k.name" />
        </div>
        <template v-if="kind === 'meal'">
          <div class="rm-opts"><button v-for="o in MEALS()" :key="o.value" type="button" class="rm-opt" :class="{ on: e.meal === o.value }" @click="e.meal = o.value">{{ o.label }}</button></div>
          <div class="rm-opts"><button v-for="o in AMOUNTS()" :key="o.value" type="button" class="rm-opt big" :class="{ on: e.amount === o.value }" @click="e.amount = o.value">{{ o.label }}</button></div>
        </template>
        <template v-else-if="kind === 'nap'">
          <div class="form-grid">
            <UiField :label="$t('نام من')" v-slot="x"><UiInput :id="x.id" v-model="e.from" type="time" dir="ltr" /></UiField>
            <UiField :label="$t('صحي')" :hint="$t('سيبه فاضي لو لسه نايم')" v-slot="x"><UiInput :id="x.id" v-model="e.to" type="time" dir="ltr" /></UiField>
          </div>
          <UiButton size="sm" variant="ghost" icon="clock" @click="e.from ? (e.to = nowHm()) : (e.from = nowHm())">{{ e.from ? $t('صحي دلوقتي') : $t('نام دلوقتي') }}</UiButton>
        </template>
        <div v-else-if="kind === 'toilet'" class="rm-opts"><button v-for="o in TOILET()" :key="o.value" type="button" class="rm-opt big" :class="{ on: e.what === o.value }" @click="e.what = o.value">{{ o.label }}</button></div>
        <div v-else-if="kind === 'mood'" class="rm-opts"><button v-for="o in MOODS()" :key="o.value" type="button" class="rm-opt big" :class="{ on: e.mood === o.value }" @click="e.mood = o.value"><span class="rm-emoji">{{ o.emoji }}</span>{{ o.label }}</button></div>
        <UiField v-else-if="kind === 'activity'" :label="$t('النشاط')" v-slot="x"><UiInput :id="x.id" v-model="e.title" :placeholder="$t('رسم بالألوان، قصة، لعب في الجنينة…')" /></UiField>
        <UiField v-else-if="kind === 'health'" :label="$t('الحرارة')" v-slot="x"><UiInput :id="x.id" v-model="e.temp" type="number" step="0.1" dir="ltr" placeholder="37.0" /></UiField>
        <template v-if="kind === 'photo' || kind === 'activity'">
          <label class="rm-upload" :class="{ busy: uploading }">
            <UiIcon name="camera" :size="22" /><span class="sm">{{ photos.length ? $t('{0} صورة — ضيف كمان', [photos.length]) : $t('صوّر أو ارفع صور') }}</span>
            <input type="file" accept="image/*" capture="environment" multiple class="sr-only" :disabled="uploading" @change="upload" />
          </label>
          <div v-if="photos.length" class="rm-thumbs"><img v-for="p in photos" :key="p" :src="staffPhoto(p)" alt="" /></div>
          <p v-if="selected.length > 1 && photos.length" class="caption t-3">{{ $t('الصورة هتظهر لأهل كل طفل من المختارين بس.') }}</p>
        </template>
        <UiField v-if="kind !== 'mood' && kind !== 'toilet'" :label="kind === 'note' ? $t('الملاحظة') : $t('تعليق (اختياري)')" v-slot="x"><UiTextarea :id="x.id" v-model="e.text" :rows="2" /></UiField>
        <UiSwitch v-model="e.for_parents" :label="$t('يظهر لولي الأمر')" :hint="e.for_parents ? '' : $t('ملاحظة داخلية للحضانة بس')" />
      </div>
      <template #footer>
        <UiButton variant="primary" icon="check" :disabled="!ready" :loading="busy === 'entry'" @click="save">{{ $t('سجّل') }}</UiButton>
        <UiButton variant="ghost" @click="kind = ''">{{ $t('إلغاء') }}</UiButton>
      </template>
    </UiModal>

    <!-- one child's day -->
    <UiDrawer :open="!!day" :title="day ? $t('يوم {0}', [day.name]) : ''" width="480px" @close="day = null">
      <div v-if="day" class="stack">
        <UiSkeleton v-if="!day.data" :lines="5" />
        <template v-else>
          <div class="rm-preview"><span class="caption t-3">{{ day.data.report?.sent_at ? $t('اتبعت {0}', [tm(day.data.report.sent_at)]) : $t('التقرير هيوصل كده') }}</span><pre>{{ day.data.report?.body || day.data.preview }}</pre></div>
          <UiButton v-if="!day.data.report?.sent_at" variant="primary" icon="send" :loading="busy === 'one'" @click="sendOne">{{ $t('ابعت التقرير دلوقتي') }}</UiButton>
          <p v-if="!day.data.entries.length" class="nf-none">{{ $t('لسه مفيش حاجة اتسجّلت') }}</p>
          <ol class="rm-tl">
            <li v-for="x in day.data.entries" :key="x.id">
              <span class="num caption t-3">{{ tm(x.at) }}</span>
              <UiIcon :name="ENTRY_KINDS().find((k) => k.key === x.kind)?.icon || 'note'" :size="16" />
              <span class="grow stack" style="gap:4px"><span class="sm">{{ entryText(x) }}</span><span v-if="x.text && x.kind !== 'note'" class="caption t-2">{{ x.text }}</span>
                <span v-if="x.media_ids?.length" class="rm-thumbs"><img v-for="m in x.media_ids" :key="m" :src="staffPhoto(m)" alt="" /></span>
                <span class="caption t-3">{{ x.by_label }}<template v-if="!x.for_parents"> · {{ $t('داخلي') }}</template></span></span>
              <UiButton size="sm" variant="ghost" icon="trash" :aria-label="$t('شيل')" @click="remove(x)" />
            </li>
          </ol>
        </template>
      </div>
    </UiDrawer>
  </div>
</template>
<script setup lang="ts">
import { computed, onBeforeUnmount, onMounted, reactive, ref, watch } from 'vue';
import PageHeader from '../../shell/PageHeader.vue';
import ChildAvatar from '../components/ChildAvatar.vue';
import { UiAlert, UiBadge, UiButton, UiDrawer, UiEmpty, UiField, UiIcon, UiInput, UiModal, UiSelect, UiSkeleton, UiSwitch, UiTextarea, confirm, prompt, toast } from '../../ui';
import { api, errText, qs } from '../../api';
import '../nursery.css';
import { can, me } from '../session';
import { t } from '../../i18n';
import { AMOUNTS, ENTRY_KINDS, MEALS, MOODS, TOILET, allergyNames, entryText, staffPhoto, timeIn } from '../nursery';

/** The classroom on a tablet: pick the children, tap what happened, and the day writes itself. */
const d = ref<any>(null); const rooms = ref<any[]>([]); const roomId = ref(''); const busy = ref('');
const sel = reactive(new Set<string>());
const room = computed(() => rooms.value.find((r) => r.id === roomId.value) || null);
const here = computed(() => (d.value?.children || []).filter((k: any) => k.here));
const selected = computed(() => (d.value?.children || []).filter((k: any) => sel.has(k.id)));
const allergyKids = computed(() => here.value.filter((k: any) => (k.allergies || []).length));
const hasSevere = (k: any) => (k.allergies || []).some((a: any) => a.severity === 'severe');
const tz = computed(() => me.value?.tenant.timezone || 'Africa/Cairo');
const tm = (s: any) => timeIn(s, tz.value);
const nowHm = () => new Date().toLocaleTimeString('en-GB', { timeZone: tz.value, hour: '2-digit', minute: '2-digit', hourCycle: 'h23' });

async function load() {
  try {
    const r = await api.get(`/api/v1/nursery/room${qs({ room_id: roomId.value || undefined })}`);
    d.value = r;
    if (!roomId.value && r.room_id) roomId.value = r.room_id;
    for (const id of [...sel]) if (!r.children.some((k: any) => k.id === id && k.here)) sel.delete(id);
  } catch (e) { toast.error(errText(e)); }
}
async function loadRooms() { try { rooms.value = (await api.get('/api/v1/nursery/setup')).rooms; } catch { /* the picker can wait */ } }
function toggle(id: string) { sel.has(id) ? sel.delete(id) : sel.add(id); }
function selectAll() { for (const k of here.value) sel.add(k.id); }

// an entry
const kind = ref(''); const uploading = ref(false); const photos = ref<string[]>([]);
const e = reactive<any>({ meal: 'breakfast', amount: '', from: '', to: '', what: '', mood: '', title: '', temp: '', text: '', for_parents: true });
const kindTitle = computed(() => ENTRY_KINDS().find((k) => k.key === kind.value)?.label || '');
function startEntry(k: string) {
  Object.assign(e, { meal: guessMeal(), amount: '', from: '', to: '', what: '', mood: '', title: '', temp: '', text: '', for_parents: true });
  photos.value = []; kind.value = k;
}
function guessMeal() { const h = Number(nowHm().slice(0, 2)); return h < 10 ? 'breakfast' : h < 12 ? 'snack' : 'lunch'; }
const ready = computed(() => {
  switch (kind.value) {
    case 'meal': return !!e.meal && !!e.amount;
    case 'nap': return !!e.from;
    case 'toilet': return !!e.what;
    case 'mood': return !!e.mood;
    case 'activity': return !!e.title.trim() || photos.value.length > 0;
    case 'photo': return photos.value.length > 0;
    case 'health': return !!e.temp || !!e.text.trim();
    case 'note': return !!e.text.trim();
    default: return false;
  }
});
async function upload(ev: Event) {
  const input = ev.target as HTMLInputElement; const files = [...(input.files || [])]; input.value = '';
  uploading.value = true;
  try { for (const f of files.slice(0, 10)) photos.value.push((await api.upload('/api/v1/nursery/photos', f, f.name)).id); }
  catch (err) { toast.error(errText(err)); } finally { uploading.value = false; }
}
async function save() {
  busy.value = 'entry';
  const payload: any = {};
  if (kind.value === 'meal') Object.assign(payload, { meal: e.meal, amount: e.amount });
  if (kind.value === 'nap') Object.assign(payload, { from: e.from, ...(e.to ? { to: e.to } : {}) });
  if (kind.value === 'toilet') payload.what = e.what;
  if (kind.value === 'mood') payload.mood = e.mood;
  if (kind.value === 'activity' && e.title.trim()) payload.title = e.title.trim();
  if (kind.value === 'health' && e.temp) payload.temp = Number(e.temp);
  try {
    await api.post('/api/v1/nursery/entries', { child_ids: [...sel], kind: kind.value, payload, text: e.text.trim() || null, media_ids: photos.value, for_parents: e.for_parents });
    toast.success(t('اتسجّل لـ {0}', [sel.size === 1 ? selected.value[0]?.nickname || selected.value[0]?.name : t('{0} أطفال', [sel.size])]));
    kind.value = ''; await load();
  } catch (err) { toast.error(errText(err)); } finally { busy.value = ''; }
}

// medicine
async function dose(x: any, given: boolean) {
  let note: string | null = null;
  if (!given) { note = await prompt({ title: t('الجرعة ماتدّتش'), label: t('ليه؟'), placeholder: t('كانت نايمة، رفضت…'), confirmLabel: t('سجّل') }); if (!note?.trim()) return; }
  busy.value = 'dose' + x.medication_id + x.slot;
  try { await api.post('/api/v1/nursery/doses', { medication_id: x.medication_id, slot: x.slot, given, note }); toast.success(given ? t('اتسجّلت الجرعة') : t('اتسجّل إنها ماتدّتش')); await load(); }
  catch (err) { toast.error(errText(err)); } finally { busy.value = ''; }
}

// clock, reports
async function clock(out: boolean) {
  busy.value = 'clock';
  try { await api.post('/api/v1/nursery/staff/clock', { room_id: roomId.value || null, out }); toast.success(out ? t('اتسجّل انصرافك') : t('اتسجّل حضورك')); await load(); }
  catch (err) { toast.error(errText(err)); } finally { busy.value = ''; }
}
async function sendAll() {
  if (!(await confirm({ title: t('ابعت تقارير اليوم؟'), message: t('كل طفل دخل النهارده وتقريره ماتبعتش هيوصل لأهله دلوقتي. التقرير بيتبعت مرة واحدة بس.') }))) return;
  busy.value = 'reports';
  try { const r = await api.post('/api/v1/nursery/reports/room', { room_id: roomId.value || null }); toast.success(t('اتبعت {0} تقرير{1}', [r.sent, r.already ? t(' · {0} كانوا اتبعتوا', [r.already]) : ''])); await load(); }
  catch (err) { toast.error(errText(err)); } finally { busy.value = ''; }
}

// a child's day
const day = ref<any>(null);
async function openDay(k: any) {
  day.value = { id: k.id, name: k.nickname || k.name, data: null };
  try { day.value.data = await api.get(`/api/v1/nursery/children/${k.id}/day`); } catch (err) { toast.error(errText(err)); }
}
async function sendOne() {
  busy.value = 'one';
  try { const r = await api.post(`/api/v1/nursery/children/${day.value.id}/report`, {}); toast.success(r.already ? t('التقرير كان اتبعت قبل كده') : t('التقرير اتبعت')); await openDay({ id: day.value.id, name: day.value.name }); await load(); }
  catch (err) { toast.error(errText(err)); } finally { busy.value = ''; }
}
async function remove(x: any) {
  if (!(await confirm({ title: t('تشيل التسجيل ده؟'), danger: true }))) return;
  try { await api.del(`/api/v1/nursery/entries/${x.id}`); await openDay({ id: day.value.id, name: day.value.name }); await load(); } catch (err) { toast.error(errText(err)); }
}

watch(roomId, (v, old) => { if (old !== undefined && v !== old) { sel.clear(); load(); } });
let timer: any = null;
onMounted(async () => { await loadRooms(); await load(); timer = setInterval(() => { if (!document.hidden && !kind.value) load(); }, 30000); });
onBeforeUnmount(() => clearInterval(timer));
</script>
<style>
.rm-page{padding-bottom:96px}
.rm-grid{display:grid;grid-template-columns:minmax(0,1fr) 340px;gap:20px;align-items:start}
.rm-kids{display:grid;grid-template-columns:repeat(auto-fill,minmax(130px,1fr));gap:12px}
.rm-kid{position:relative}
.rm-pick{width:100%;display:flex;flex-direction:column;align-items:center;gap:6px;padding:16px 8px 12px;border:2px solid var(--line);border-radius:var(--r-3);background:var(--tile);color:var(--ink)}
.rm-kid.on .rm-pick{border-color:var(--brand);background:color-mix(in srgb,var(--brand) 10%,var(--tile))}
.rm-kid.away .rm-pick{opacity:.5}
.rm-name{max-width:100%;overflow:hidden;text-overflow:ellipsis;white-space:nowrap}
.rm-kinds{display:flex;gap:3px;color:var(--ink-3)}
.rm-kinds .done{color:var(--ok)}
.rm-check{position:absolute;inset-block-start:8px;inset-inline-start:8px;width:22px;height:22px;border-radius:50%;background:var(--brand);color:var(--brand-ink);display:grid;place-items:center}
.rm-more{position:absolute;inset-block-start:6px;inset-inline-end:6px;width:30px;height:30px;border-radius:50%;border:0;background:transparent;color:var(--ink-3);display:grid;place-items:center}
.rm-more:hover{background:var(--tile-2);color:var(--ink)}
.rm-sent{position:absolute;inset-block-end:8px;inset-inline-end:10px;color:var(--ok)}
.rm-bar{position:fixed;inset-inline:0;inset-block-end:0;z-index:var(--z-sticky);display:flex;gap:4px;align-items:center;justify-content:center;padding:10px var(--gutter) calc(10px + env(safe-area-inset-bottom));background:var(--tile);border-top:1px solid var(--line);box-shadow:0 -8px 24px rgba(0,0,0,.12)}
.rm-bar-n{margin-inline-end:12px;color:var(--ink-3)}
.rm-bar.live .rm-bar-n{color:var(--ink);font-weight:600}
.rm-act{display:flex;flex-direction:column;align-items:center;gap:2px;min-width:64px;padding:8px 6px;border:0;border-radius:var(--r-2);background:transparent;color:var(--ink)}
.rm-act:hover:not(:disabled){background:var(--tile-2)}
.rm-act:disabled{opacity:.35}
@media (min-width:901px){.rm-bar{inset-inline-start:var(--side-w, 248px)}}
.rm-opts{display:flex;flex-wrap:wrap;gap:6px}
.rm-opt{padding:8px 14px;border-radius:99px;border:1px solid var(--line);background:var(--tile);color:var(--ink-2)}
.rm-opt.big{padding:12px 16px;font-size:15px}
.rm-opt.on{border-color:var(--brand);background:var(--brand);color:var(--brand-ink)}
.rm-emoji{font-size:20px;margin-inline-end:6px}
.rm-upload{display:flex;gap:10px;align-items:center;justify-content:center;padding:18px;border:2px dashed var(--line-strong);border-radius:var(--r-3);cursor:pointer;color:var(--ink-2)}
.rm-upload.busy{opacity:.6;pointer-events:none}
.rm-dose{display:flex;gap:8px;align-items:center;padding:10px 14px;border-bottom:1px solid var(--line)}
.rm-dose.late{background:color-mix(in srgb,var(--bad) 7%,transparent)}
.rm-dose:last-child{border-bottom:0}
@media (max-width:1080px){.rm-grid{grid-template-columns:1fr}}
@media (max-width:640px){.rm-act{min-width:44px}.rm-act .caption{display:none}.rm-bar-n{display:none}}
</style>
