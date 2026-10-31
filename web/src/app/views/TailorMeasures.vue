<template>
  <div class="stack lg">
    <PageHeader :title="$t('ملف المقاسات')" :description="$t('مقاسات كل عميل وأفراد أسرته. بتتسجل مرة وبتتستخدم في كل طلبية.')">
      <template #actions>
        <UiButton variant="outline" icon="layers" to="/tailor">{{ $t('طلبات التفصيل') }}</UiButton>
        <UiButton v-if="can('job.manage')" variant="primary" icon="plus" @click="openNew">{{ $t('شخص جديد') }}</UiButton>
      </template>
    </PageHeader>

    <div class="tm" :class="{ picked: !!id }">
      <!-- who: the people the shop has measured, the latest first -->
      <section class="panel tm-list">
        <div class="panel-head"><UiInput v-model="q" icon="search" :placeholder="$t('اسم العميل أو الشخص أو موبايله')" :aria-label="$t('بحث')" style="flex:1" /></div>
        <div class="panel-body flush">
          <UiSkeleton v-if="!people" :lines="6" style="padding:18px" />
          <p v-else-if="!people.length" class="nf-none">{{ q.trim() ? $t('مفيش حد بالاسم ده.') : $t('لسه ماسجلتش مقاسات حد. أول طلبية بتتسجل مقاساتها هنا لوحدها.') }}</p>
          <ul v-else class="blx tm-people">
            <li v-for="x in people" :key="x.id">
              <button type="button" class="tm-row" :class="{ on: x.id === id }" :aria-current="x.id === id ? 'true' : undefined" @click="pick(x.id)">
                <span class="tm-av" aria-hidden="true">{{ initial(x.person) }}</span>
                <span class="jb-main"><strong class="sm">{{ x.person }}</strong><span class="caption t-3">{{ x.customer_name }}<template v-if="x.customer_phone"> · <span class="ltr">{{ x.customer_phone }}</span></template></span></span>
                <span class="stack" style="gap:2px;align-items:flex-end"><span class="caption t-2">{{ x.last_at ? dayText(dayIn(x.last_at, tz)) : $t('من غير مقاس') }}</span><span v-if="x.times > 1" class="caption t-3">{{ $t('{0} مرات', [x.times]) }}</span></span>
              </button>
            </li>
          </ul>
        </div>
      </section>

      <!-- one person: the card on the mannequin, the numbers, what changed, the times before -->
      <section class="tm-detail" :aria-busy="busy === 'load'">
        <UiEmpty v-if="!id" icon="ruler" :title="$t('اختار حد من القايمة')" :text="$t('هتشوف مقاساته على المانيكان وتاريخها، وتقدر تعدّلها أو تبدأ له طلبية.')" />
        <UiSkeleton v-else-if="!p" :lines="8" />
        <template v-else>
          <div class="panel">
            <div class="panel-head tm-head">
              <button type="button" class="tm-back ui-btn ghost sm" @click="back"><UiIcon name="chevron" :size="14" class="tm-back-i" />{{ $t('الكل') }}</button>
              <div class="stack" style="gap:2px;min-width:0"><h2 class="truncate">{{ p.person }}</h2>
                <span class="caption t-2">{{ GENDER()[p.gender] }} · {{ p.customer_name }}<template v-if="p.customer_phone"> · <a :href="`tel:${p.customer_phone}`" class="ltr">{{ p.customer_phone }}</a></template></span></div>
              <span class="grow"></span>
              <UiButton v-if="can('job.manage')" variant="primary" icon="plus" :to="`/tailor/new?customer=${p.customer_id}`">{{ $t('طلبية جديدة له') }}</UiButton>
            </div>
            <div class="panel-body tm-body">
              <div class="tm-card"><MeasureCard :keys="KEYS" :values="draft" :diff="p.diff" :active="active" :editable="canEdit" size="lg" @pick="focus" /></div>
              <div class="stack">
                <div class="tl-sizes">
                  <label v-for="(m, i) in MEASURES()" :key="m.key" class="tl-size" :class="{ on: active === m.key }">
                    <span class="tl-n">{{ i + 1 }}</span><span class="tl-l">{{ m.ar }}</span>
                    <input :ref="(el) => reg(m.key, el)" v-model="draft[m.key]" type="number" inputmode="decimal" min="5" max="300" step="0.5" dir="ltr" :disabled="!canEdit" :aria-label="`${m.ar} ${$t('بالسنتي')}`" @focus="active = m.key" @blur="active === m.key && (active = null)" />
                  </label>
                </div>
                <div v-if="p.latest" class="caption t-3">{{ $t('آخر تسجيل {0} — {1}', [stampIn(p.latest.at, tz), p.latest.by_label]) }}<template v-if="hasDiff"> · <span class="t-warn">{{ $t('اتغيّر عن اللي قبله') }}</span></template></div>
                <p v-else class="caption t-3" style="margin:0">{{ $t('لسه مفيش مقاسات متسجلة له. اكتبها هنا أو في أول طلبية.') }}</p>
                <div v-if="canEdit" class="row"><span class="grow"></span><UiButton variant="primary" icon="check" :disabled="!dirty" :loading="busy === 'save'" @click="save">{{ $t('احفظ المقاسات') }}</UiButton></div>
              </div>
            </div>
          </div>

          <section class="panel">
            <div class="panel-head"><h2>{{ $t('تاريخ المقاسات') }}</h2><span class="caption t-3">{{ $t('كل مرة اتغيّر فيها مقاس بتتسجل — القديم مابيتمسحش') }}</span></div>
            <div class="panel-body flush">
              <p v-if="!history.length" class="nf-none">{{ $t('لسه مفيش تاريخ.') }}</p>
              <ol v-else class="tm-hist">
                <li v-for="(h, i) in history" :key="i">
                  <span class="tm-dot" :class="{ now: i === 0 }" aria-hidden="true"></span>
                  <div class="stack" style="gap:2px;min-width:0">
                    <span class="sm"><strong>{{ stampIn(h.at, tz) }}</strong> <span class="t-3">· {{ h.by_label }}<template v-if="h.job_code"> · <span class="mono ltr">{{ h.job_code }}</span></template></span><span v-if="i === 0" class="tm-now">{{ $t('المعتمد دلوقتي') }}</span></span>
                    <span class="caption t-2">{{ sizesText(h.sizes) }}</span>
                    <span v-if="changes(i).length" class="tm-chg"><span v-for="c in changes(i)" :key="c.key" :class="c.d > 0 ? 'up' : 'down'">{{ c.ar }} {{ c.d > 0 ? '+' : '' }}{{ c.d }}</span></span>
                  </div>
                </li>
              </ol>
            </div>
          </section>
        </template>
      </section>
    </div>

    <UiModal :open="nOpen" :title="$t('شخص جديد')" @close="nOpen = false">
      <div class="stack">
        <UiField :label="$t('العميل')" :hint="$t('ابحث بالاسم أو الموبايل — أو اكتب اسم عميل جديد')" v-slot="x">
          <div class="stack" style="gap:6px">
            <UiInput :id="x.id" v-model="n.customer_label" icon="user" autocomplete="off" @update:model-value="searchCustomers" />
            <ul v-if="hits.length" class="tm-hits" role="listbox" :aria-label="$t('عملاء')"><li v-for="h in hits" :key="h.id"><button type="button" role="option" :aria-selected="n.customer_id === h.id" @click="pickCustomer(h)"><strong class="sm">{{ h.name }}</strong><span v-if="h.phone" class="caption t-3 ltr">{{ h.phone }}</span></button></li></ul>
            <span v-if="n.customer_id" class="caption t-ok">{{ $t('عميل موجود — هيتضاف له الشخص ده') }}</span>
          </div>
        </UiField>
        <UiField v-if="!n.customer_id && n.customer_label.trim().length >= 2" :label="$t('موبايل العميل الجديد')" v-slot="x"><UiInput :id="x.id" v-model="n.phone" type="tel" dir="ltr" inputmode="tel" placeholder="01xxxxxxxxx" /></UiField>
        <div class="form-grid">
          <UiField :label="$t('اسم الشخص')" :hint="$t('لو هو العميل نفسه اكتب اسمه')" v-slot="x"><UiInput :id="x.id" v-model="n.person" :placeholder="$t('أحمد')" /></UiField>
          <UiField :label="$t('النوع')" v-slot="x"><UiSelect :id="x.id" v-model="n.gender" :options="Object.entries(GENDER()).map(([value, label]) => ({ value, label }))" /></UiField>
        </div>
      </div>
      <template #footer><UiButton variant="primary" icon="check" :disabled="!newOk" :loading="busy === 'new'" @click="createPerson">{{ $t('ضيفه') }}</UiButton></template>
    </UiModal>
  </div>
</template>
<script setup lang="ts">
import { computed, onMounted, reactive, ref, watch } from 'vue';
import { useRoute, useRouter } from 'vue-router';
import PageHeader from '../../shell/PageHeader.vue';
import { UiButton, UiEmpty, UiField, UiIcon, UiInput, UiModal, UiSelect, UiSkeleton, toast } from '../../ui';
import { api, errText } from '../../api';
import { can, me } from '../session';
import { t } from '../../i18n';
import { dayText, stampIn } from '../bookings';
import { GENDER, MEASURES, dayIn, sizesText } from '../jobs';
import MeasureCard from '../components/MeasureCard.vue';
import '../books.css';
import '../jobs.css';

/** The measurement file: every person the tailor has measured, their newest sizes on the mannequin, and every time the numbers changed. */
const route = useRoute(); const router = useRouter();
const tz = computed(() => me.value?.tenant.timezone || 'Africa/Cairo');
const KEYS = MEASURES().map((m) => m.key);
const id = computed(() => String(route.params.id || ''));
const q = ref(''); const people = ref<any[] | null>(null); const p = ref<any>(null); const history = ref<any[]>([]); const busy = ref('');
const draft = reactive<Record<string, any>>({}); const active = ref<string | null>(null);
const canEdit = computed(() => can('job.manage'));
const initial = (s: string) => (s || '').trim().charAt(0);
const hasDiff = computed(() => Object.keys(p.value?.diff || {}).length > 0);

/* ---- the list */
let timer: any = null;
async function loadPeople() { try { people.value = (await api.get(`/api/v1/tailor/people?q=${encodeURIComponent(q.value.trim())}`)).items; } catch (e) { toast.error(errText(e)); people.value = []; } }
watch(q, () => { clearTimeout(timer); timer = setTimeout(loadPeople, 250); });
const pick = (pid: string) => router.push(`/tailor/measures/${pid}`);
const back = () => router.push('/tailor/measures');

/* ---- one person */
function fill(sizes: Record<string, any> | null | undefined) { for (const k of KEYS) draft[k] = sizes?.[k] != null ? String(sizes[k]) : ''; }
async function loadOne() {
  p.value = null; history.value = [];
  if (!id.value) return;
  busy.value = 'load';
  try { const r = await api.get(`/api/v1/tailor/profiles/${id.value}`); p.value = r.profile; history.value = r.history; fill(r.profile.latest?.sizes); }
  catch (e) { toast.error(errText(e)); router.replace('/tailor/measures'); } finally { busy.value = ''; }
}
watch(id, loadOne);
const numeric = (v: any) => { const n = Number(v); return v !== '' && v != null && Number.isFinite(n) && n > 0 ? n : null; };
const dirty = computed(() => KEYS.some((k) => numeric(draft[k]) !== (numeric(p.value?.latest?.sizes?.[k]))));
const refs = new Map<string, HTMLInputElement>();
function reg(k: string, el: any) { if (el) refs.set(k, el as HTMLInputElement); }
function focus(k: string) { active.value = k; refs.get(k)?.focus(); }
async function save() {
  const sizes: Record<string, number> = {}; for (const k of KEYS) { const n = numeric(draft[k]); if (n != null) sizes[k] = n; }
  busy.value = 'save';
  try { const r = await api.post(`/api/v1/tailor/profiles/${id.value}/sizes`, { sizes }); toast.success(r.saved ? t('اتسجلت المقاسات') : t('ماتغيّرش حاجة')); await loadOne(); await loadPeople(); }
  catch (e) { toast.error(errText(e)); } finally { busy.value = ''; }
}
/** What moved since the time before, point by point — «الصدر +2». */
function changes(i: number): { key: string; ar: string; d: number }[] {
  const now = history.value[i]?.sizes; const before = history.value[i + 1]?.sizes; if (!now || !before) return [];
  return MEASURES().filter((m) => now[m.key] != null && before[m.key] != null && now[m.key] !== before[m.key]).map((m) => ({ key: m.key, ar: m.ar, d: Math.round((now[m.key] - before[m.key]) * 10) / 10 }));
}

/* ---- a new person */
const nOpen = ref(false); const hits = ref<any[]>([]);
const n = reactive<any>({ customer_id: '', customer_label: '', phone: '', person: '', gender: 'male' });
let ct: any = null;
function openNew() { Object.assign(n, { customer_id: '', customer_label: '', phone: '', person: '', gender: 'male' }); hits.value = []; nOpen.value = true; }
function searchCustomers() {
  clearTimeout(ct); n.customer_id = ''; const s = n.customer_label.trim(); if (s.length < 2) { hits.value = []; return; }
  ct = setTimeout(async () => { try { hits.value = ((await api.get(`/api/v1/customers?q=${encodeURIComponent(s)}&limit=6`)).items || []).slice(0, 6); } catch { hits.value = []; } }, 250);
}
function pickCustomer(h: any) { n.customer_id = h.id; n.customer_label = h.name; hits.value = []; if (!n.person.trim()) n.person = h.name; }
const newOk = computed(() => n.person.trim().length >= 2 && (n.customer_id || (n.customer_label.trim().length >= 2 && can('customer.manage'))));
async function createPerson() {
  busy.value = 'new';
  try {
    let cid = n.customer_id;
    if (!cid) { const c = await api.post('/api/v1/customers', { name: n.customer_label.trim(), phone: n.phone.trim() || null }); cid = c.customer?.id || c.id; }
    const r = await api.post('/api/v1/tailor/profiles', { customer_id: cid, person: n.person.trim(), gender: n.gender });
    nOpen.value = false; await loadPeople(); pick(r.id);
  } catch (e) { toast.error(errText(e)); } finally { busy.value = ''; }
}
onMounted(() => { loadPeople(); loadOne(); });
</script>
<style>
.tm{display:grid;grid-template-columns:minmax(280px,360px) minmax(0,1fr);gap:20px;align-items:start}
.tm-detail{display:flex;flex-direction:column;gap:16px;min-width:0}
.tm-people{margin:0}
.tm-row{display:grid;grid-template-columns:36px minmax(0,1fr) auto;gap:12px;align-items:center;width:100%;min-height:56px;padding:10px 16px;border:0;border-inline-start:3px solid transparent;background:transparent;color:inherit;text-align:start;cursor:pointer}
.tm-row:hover{background:var(--tile-2)}
.tm-row.on{background:var(--brand-soft);border-inline-start-color:var(--brand)}
.tm-row:focus-visible{outline:2px solid var(--brand-text);outline-offset:-2px}
.tm-av{width:36px;height:36px;border-radius:50%;display:grid;place-items:center;background:var(--tile-3);color:var(--ink-2);font-weight:700}
.tm-row.on .tm-av{background:var(--brand);color:var(--brand-ink)}
.tm-head{gap:12px}
.tm-head h2{margin:0}
.tm-back{display:none}
.tm-back-i{transform:rotate(180deg)}
[dir="ltr"] .tm-back-i{transform:none}
.tm-body{display:grid;grid-template-columns:minmax(240px,340px) minmax(0,1fr);gap:24px;align-items:center}
.tm-card{padding:8px;border-radius:var(--r-3);background:var(--tile-2)}
.tm-hist{list-style:none;margin:0;padding:6px 18px 14px;position:relative}
.tm-hist li{position:relative;display:flex;gap:14px;padding:12px 0;border-bottom:1px solid var(--line)}
.tm-hist li:last-child{border-bottom:0}
.tm-dot{flex:none;width:10px;height:10px;margin-top:6px;border-radius:50%;background:var(--tile-3);border:2px solid var(--line-strong)}
.tm-dot.now{background:var(--brand);border-color:var(--brand)}
.tm-hist .mono{white-space:nowrap}
.tm-now{margin-inline-start:8px;padding:1px 8px;border-radius:999px;background:var(--brand-soft);color:var(--brand-text);font-size:11px;font-weight:600}
.tm-chg{display:flex;flex-wrap:wrap;gap:6px}
.tm-chg span{padding:1px 8px;border-radius:999px;font-size:12px;font-variant-numeric:tabular-nums;background:var(--tile-2);color:var(--ink-2)}
.tm-chg .up{color:var(--warn)}.tm-chg .down{color:var(--info, var(--ink-2))}
.tm-hits{list-style:none;margin:0;padding:4px;border:1px solid var(--line);border-radius:var(--r-2);background:var(--tile);max-height:220px;overflow:auto}
.tm-hits button{display:flex;justify-content:space-between;gap:10px;width:100%;min-height:44px;padding:8px 10px;border:0;border-radius:var(--r-1);background:transparent;color:inherit;text-align:start;cursor:pointer;align-items:center}
.tm-hits button:hover{background:var(--tile-2)}
@media (max-width:960px){
  .tm{grid-template-columns:1fr}
  .tm.picked .tm-list{display:none}
  .tm:not(.picked) .tm-detail{display:none}
  .tm-back{display:inline-flex}
  .tm-body{grid-template-columns:1fr}
  .tm-card{max-width:340px;margin-inline:auto}
}
</style>
