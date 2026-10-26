<template>
  <div class="stack lg vv">
    <RouterLink to="/" class="vv-back"><UiIcon name="chevron-right" :size="16" />{{ $t('الدور') }}</RouterLink>
    <UiSkeleton v-if="!d" :lines="10" />
    <template v-else>
      <PageHeader :title="d.pet.name" :description="headerLine">
        <template #actions>
          <UiBadge :tone="VSTATUS_TONE[v.status]" dot>{{ VSTATUS()[v.status] }}</UiBadge>
          <UiButton variant="ghost" icon="printer" :to="`/visits/${v.id}/print`" target="_blank">{{ $t('اطبع الروشتة') }}</UiButton>
          <UiButton v-if="open && can('vet.reception')" variant="ghost" icon="close" @click="cancel">{{ $t('إلغاء الزيارة') }}</UiButton>
        </template>
      </PageHeader>
      <div v-if="d.pet.alerts" class="vv-alert" role="alert"><UiIcon name="alert" :size="18" /><span><strong>{{ $t('انتبه:') }}</strong> {{ d.pet.alerts }}</span></div>

      <div class="vv-grid">
        <div class="stack vv-main">
          <!-- vitals -->
          <section class="panel">
            <div class="panel-head"><h2><UiIcon name="stethoscope" :size="18" />{{ $t('العلامات الحيوية') }}</h2></div>
            <div class="panel-body vv-vitals">
              <UiField :label="$t('الوزن (كجم)')" :hint="lastWeight != null ? $t('آخر مرة {0} كجم', [kg(lastWeight)]) : ''" v-slot="x">
                <UiInput :id="x.id" v-model="f.weight_kg" type="number" step="0.01" dir="ltr" inputmode="decimal" :disabled="!editable" />
              </UiField>
              <UiField :label="$t('الحرارة (°م)')" v-slot="x">
                <UiInput :id="x.id" v-model="f.temp_c" type="number" step="0.1" dir="ltr" inputmode="decimal" :disabled="!editable" />
                <span v-if="temp" class="vv-temp" :class="`t-${temp.tone}`"><UiIcon :name="temp.tone === 'ok' ? 'check' : 'alert'" :size="13" />{{ temp.text }}</span>
              </UiField>
              <UiField :label="$t('النبض')" v-slot="x"><UiInput :id="x.id" v-model="f.heart_rate" type="number" dir="ltr" inputmode="numeric" :disabled="!editable" /></UiField>
              <UiField :label="$t('نوع الزيارة')" v-slot="x"><UiSelect :id="x.id" v-model="f.kind" :options="Object.entries(KINDS()).map(([value, label]) => ({ value, label }))" :disabled="!editable" /></UiField>
            </div>
          </section>

          <!-- the exam -->
          <section class="panel">
            <div class="panel-head"><h2>{{ $t('الكشف') }}</h2></div>
            <div class="panel-body stack">
              <UiField :label="$t('الشكوى')" v-slot="x"><UiTextarea :id="x.id" v-model="f.complaint" :rows="2" :disabled="!editable" :placeholder="$t('صاحبه بيقول إيه')" /></UiField>
              <UiField :label="$t('اللي لقيته')" v-slot="x"><UiTextarea :id="x.id" v-model="f.findings" :rows="3" :disabled="!editable" :placeholder="$t('الكشف الظاهري، العين، الودان، البطن…')" /></UiField>
              <UiField :label="$t('التشخيص')" v-slot="x"><UiInput :id="x.id" v-model="f.diagnosis" :disabled="!editable" :placeholder="$t('نزلة معوية')" /></UiField>
              <UiField v-if="can('vet.treat')" :label="$t('ملاحظات للعيادة بس')" :hint="$t('صاحب الحيوان مابيشوفهاش')" v-slot="x"><UiInput :id="x.id" v-model="f.notes" :disabled="!editable" /></UiField>
            </div>
          </section>

          <!-- the prescription -->
          <section class="panel">
            <div class="panel-head"><h2>{{ $t('الروشتة') }}</h2><UiButton v-if="editable" size="sm" icon="plus" @click="addRx">{{ $t('دوا') }}</UiButton></div>
            <div class="panel-body stack">
              <p v-if="!f.rx.length" class="caption t-3" style="margin:0">{{ $t('مفيش أدوية. ضيف دوا لو محتاج.') }}</p>
              <div v-if="f.rx.length" class="vv-rx vv-rx-h" aria-hidden="true"><span>{{ $t('الدوا') }}</span><span>{{ $t('الجرعة') }}</span><span>{{ $t('كام مرة') }}</span><span>{{ $t('أيام') }}</span><span></span></div>
              <datalist id="vv-meds"><option v-for="m in pastMeds" :key="m" :value="m" /></datalist>
              <div v-for="(r, i) in f.rx" :key="i" class="vv-rx">
                <UiInput v-model="r.name" list="vv-meds" :placeholder="$t('اسم الدوا')" :aria-label="$t('اسم الدوا')" :disabled="!editable" />
                <UiInput v-model="r.dose" :placeholder="$t('الجرعة')" :aria-label="$t('الجرعة')" :disabled="!editable" />
                <UiInput v-model="r.times" :placeholder="$t('كام مرة')" :aria-label="$t('كام مرة في اليوم')" :disabled="!editable" />
                <UiInput v-model="r.days" type="number" dir="ltr" :placeholder="$t('أيام')" :aria-label="$t('كام يوم')" :disabled="!editable" />
                <button v-if="editable" type="button" class="vv-x" :aria-label="$t('شيل {0}', [r.name || $t('الدوا')])" @click="f.rx.splice(i, 1)"><UiIcon name="close" :size="14" /></button>
              </div>
            </div>
          </section>

          <!-- vaccines -->
          <section class="panel">
            <div class="panel-head"><h2><UiIcon name="syringe" :size="18" />{{ $t('تطعيمات الزيارة دي') }}</h2></div>
            <div class="panel-body stack">
              <div v-if="givenHere.length" class="vv-given">
                <span v-for="x in givenHere" :key="x.id" class="vv-gv"><UiIcon name="check" :size="14" />{{ x.name }}<span class="caption t-3">{{ $t('الجاي {0}', [dayText(x.next_due_on)]) }}</span>
                  <button v-if="editable" type="button" class="vv-x" :aria-label="$t('شيل {0}', [x.name])" @click="unVax(x)"><UiIcon name="close" :size="12" /></button></span>
              </div>
              <div v-if="editable" class="vv-vax" role="group" :aria-label="$t('اختار التطعيم')">
                <button v-for="ty in d.types" :key="ty.id" type="button" class="vv-vt" :class="{ due: dueIds.has(ty.id), on: vaxPick?.id === ty.id }" :aria-pressed="vaxPick?.id === ty.id" @click="pickVax(ty)">
                  <strong>{{ ty.name }}</strong>
                  <span>{{ dueIds.has(ty.id) ? $t('مستحق') : $t('كل {0}', [everyText(ty.every_days)]) }}</span>
                </button>
              </div>
              <div v-if="vaxPick" class="vv-vform">
                <UiField :label="$t('الجرعة الجاية')" :hint="$t('من الجدول: بعد {0} يوم — غيّرها لو صغير', [vaxPick.every_days])" v-slot="x"><UiInput :id="x.id" v-model="vax.next" type="date" dir="ltr" /></UiField>
                <UiField :label="$t('رقم التشغيلة (اختياري)')" v-slot="x"><UiInput :id="x.id" v-model="vax.batch" dir="ltr" /></UiField>
                <UiButton variant="primary" icon="check" :loading="busy === 'vax'" @click="giveVax">{{ $t('اتدّى {0}', [vaxPick.name]) }}</UiButton>
              </div>
              <p v-if="!d.types.length" class="caption t-3" style="margin:0">{{ $t('مفيش تطعيمات للنوع ده في الإعداد.') }}</p>
            </div>
          </section>

          <!-- the bill -->
          <section class="panel">
            <div class="panel-head"><h2>{{ $t('اللي اتعمل والحساب') }}</h2></div>
            <div class="panel-body stack">
              <div v-if="editable && quick.length" class="vv-quick">
                <button v-for="s in quick" :key="s.variant_id" type="button" class="bk-chip" @click="addItem(s)">{{ s.name }} <span class="vv-qp">{{ fmtNum(s.price) }}</span></button>
              </div>
              <div v-if="editable" class="vv-find">
                <UiInput v-model="iq" icon="search" :placeholder="$t('دوا أو خدمة أو أي صنف')" :aria-label="$t('ضيف للحساب')" @enter="hits[0] && addItem(hits[0])" />
                <div v-if="hits.length" class="bk-hits vv-hits">
                  <button v-for="h in hits" :key="h.variant_id" type="button" @click="addItem(h)">
                    <span class="grow">{{ h.name }}</span>
                    <span v-if="h.track_inventory" class="caption" :class="h.on_hand > 0 ? 't-3' : 't-bad'">{{ h.on_hand > 0 ? $t('عندك {0}', [fmtNum(h.on_hand)]) : $t('خلصان') }}</span>
                    <span class="num sm">{{ fmtMoney(h.price, cur) }}</span>
                  </button>
                </div>
              </div>
              <table v-if="items.length" class="vv-bill">
                <thead><tr><th>{{ $t('البند') }}</th><th class="num">{{ $t('الكمية') }}</th><th class="num">{{ $t('السعر') }}</th><th class="num">{{ $t('الإجمالي') }}</th><th><span class="sr-only">{{ $t('شيل') }}</span></th></tr></thead>
                <tbody>
                  <tr v-for="(it, i) in items" :key="i">
                    <td>{{ it.name }}<span v-if="it.vaccination_id" class="caption t-3"> {{ $t('(تطعيم)') }}</span></td>
                    <td class="num"><input v-if="editable && !it.vaccination_id" v-model.number="it.qty" type="number" min="0.01" step="1" class="vv-n" dir="ltr" :aria-label="$t('كمية {0}', [it.name])" /><template v-else>{{ fmtNum(it.qty) }}</template></td>
                    <td class="num"><input v-if="editable && !it.vaccination_id && can('pos.price_override')" v-model.number="it.unit_price" type="number" min="0" class="vv-n" dir="ltr" :aria-label="$t('سعر {0}', [it.name])" /><template v-else>{{ fmtNum(it.unit_price) }}</template></td>
                    <td class="num">{{ fmtMoney(it.qty * it.unit_price, cur) }}</td>
                    <td><button v-if="editable && !it.vaccination_id" type="button" class="vv-x" :aria-label="$t('شيل {0}', [it.name])" @click="items.splice(i, 1)"><UiIcon name="close" :size="14" /></button></td>
                  </tr>
                </tbody>
                <tfoot><tr><td colspan="2">{{ $t('الإجمالي') }}</td><td class="vv-tf-gap"></td><td class="num"><strong>{{ fmtMoney(total, cur) }}</strong></td><td></td></tr></tfoot>
              </table>
              <p v-else class="caption t-3" style="margin:0">{{ $t('لسه مفيش حاجة على الحساب. اختار الكشف أو دوا.') }}</p>
            </div>
          </section>

          <!-- next visit -->
          <section class="panel">
            <div class="panel-head"><h2>{{ $t('الميعاد الجاي') }}</h2></div>
            <div class="panel-body stack">
              <div v-if="editable" class="vv-quick">
                <button v-for="n in [3, 7, 14, 30]" :key="n" type="button" class="bk-chip" :class="{ on: f.next_visit_on === addDays(d.today, n) }" @click="f.next_visit_on = addDays(d.today, n)">{{ n === 7 ? $t('أسبوع') : n === 14 ? $t('أسبوعين') : n === 30 ? $t('شهر') : $t('{0} أيام', [n]) }}</button>
                <button v-if="f.next_visit_on" type="button" class="bk-chip" @click="f.next_visit_on = ''">{{ $t('مفيش') }}</button>
              </div>
              <div class="form-grid">
                <UiField :label="$t('اليوم')" :hint="f.next_visit_on ? $t('هيتبعتله تذكير قبلها بيوم') : ''" v-slot="x"><UiInput :id="x.id" v-model="f.next_visit_on" type="date" dir="ltr" :disabled="!editable" /></UiField>
                <UiField :label="$t('علشان إيه')" v-slot="x"><UiInput :id="x.id" v-model="f.next_visit_note" :placeholder="$t('فك الغرز')" :disabled="!editable" /></UiField>
              </div>
            </div>
          </section>
        </div>

        <!-- the pet at a glance -->
        <aside class="stack vv-side">
          <section class="panel">
            <div class="panel-body stack">
              <div class="row" style="gap:14px">
                <PetAvatar :name="d.pet.name" :species="d.pet.species" :src="petPhoto(d.pet.photo_media_id, 'md')" size="lg" :alert="!!d.pet.alerts" />
                <div class="stack" style="gap:2px">
                  <RouterLink :to="`/pets/${d.pet.id}`" class="vv-pn">{{ d.pet.name }}</RouterLink>
                  <span class="sm t-2">{{ SPECIES()[d.pet.species] }}<template v-if="d.pet.breed">، {{ d.pet.breed }}</template></span>
                  <span class="caption t-3">{{ [ageText(d.pet.birth_date, d.today), SEX()[d.pet.sex], d.pet.neutered ? $t('متعقّم') : ''].filter(Boolean).join('، ') }}</span>
                </div>
              </div>
              <WeightSpark :items="weightsNow" />
              <div class="vv-owner">
                <span class="caption t-3">{{ $t('صاحبه') }}</span>
                <strong class="sm">{{ d.owner?.name }}</strong>
                <a v-if="d.owner?.phone" :href="`tel:${d.owner.phone}`" class="vv-ph">{{ d.owner.phone }}</a>
              </div>
            </div>
          </section>
          <section v-if="d.due.length" class="panel">
            <div class="panel-head"><h2>{{ $t('مستحق قريب') }}</h2></div>
            <div class="panel-body flush">
              <div v-for="x in d.due" :key="x.id" class="nf-row"><span class="grow sm">{{ x.name }}</span><span class="caption" :class="dueState(x.next_due_on, d.today).tone === 'bad' ? 't-bad' : 't-warn'">{{ dueState(x.next_due_on, d.today).text }}</span></div>
            </div>
          </section>
          <section class="panel">
            <div class="panel-head"><h2>{{ $t('الزيارات اللي فاتت') }}</h2></div>
            <div class="panel-body flush">
              <p v-if="!d.history.length" class="nf-none">{{ $t('دي أول زيارة.') }}</p>
              <details v-for="h in d.history" :key="h.id" class="vv-h">
                <summary><span class="vv-hd">{{ dayText(dayOf(h.arrived_at)) }}</span><span class="grow sm">{{ h.diagnosis || KINDS()[h.kind] }}</span></summary>
                <div class="vv-hb">
                  <p v-if="h.complaint" class="caption t-2">{{ h.complaint }}</p>
                  <ul v-if="h.rx?.length"><li v-for="(r, i) in h.rx" :key="i">{{ r.name }}<template v-if="r.dose"> — {{ r.dose }}</template><template v-if="r.times">، {{ r.times }}</template></li></ul>
                  <p v-if="h.weight_kg" class="caption t-3">{{ $t('الوزن {0} كجم', [kg(h.weight_kg)]) }}</p>
                </div>
              </details>
            </div>
          </section>
        </aside>
      </div>

      <!-- the bar that ends the visit -->
      <div class="vv-bar">
        <span class="vv-state" role="status">{{ saveText }}</span>
        <template v-if="open">
          <UiButton v-if="editable" variant="outline" icon="check" :loading="busy === 'save'" @click="save(true)">{{ $t('حفظ') }}</UiButton>
          <UiButton v-if="can('pos.sell')" variant="primary" icon="cash" @click="payOpen = true">{{ total > 0 ? $t('خلّص وحصّل {0}', [fmtMoney(total, cur)]) : $t('خلّص الزيارة') }}</UiButton>
        </template>
        <template v-else>
          <UiButton v-if="v.sale_id" variant="outline" icon="receipt" :to="`/receipt/${v.sale_id}`" target="_blank">{{ $t('الفاتورة') }}</UiButton>
          <UiButton v-if="v.status === 'done' && can('vet.reception')" variant="outline" icon="whatsapp" :loading="busy === 'ready'" @click="ready">{{ v.ready_sent_at ? $t('اتبعت إنه جاهز') : $t('ابعت إنه جاهز') }}</UiButton>
        </template>
      </div>
    </template>

    <UiModal :open="payOpen" :title="total > 0 ? $t('تحصيل {0}', [fmtMoney(total, cur)]) : $t('تخلّص الزيارة؟')" @close="payOpen = false">
      <div class="stack">
        <template v-if="total > 0">
          <UiField :label="$t('طريقة الدفع')" v-slot="x"><UiSelect :id="x.id" v-model="pay.method" :options="METHODS()" /></UiField>
          <UiField v-if="registers.length > 1" :label="$t('الخزنة')" v-slot="x"><UiSelect :id="x.id" v-model="pay.register_id" :options="registers.map((r: any) => ({ value: r.id, label: r.name }))" /></UiField>
          <UiAlert v-if="!registers.length" tone="warning">{{ $t('مفيش خزنة مفتوحة. افتح وردية من «الورديات والخزنة» الأول.') }}</UiAlert>
          <p class="caption t-3" style="margin:0">{{ $t('الأدوية والتطعيمات بتتخصم من المخزون، والفاتورة باسم {0}.', [d?.owner?.name || '']) }}</p>
        </template>
        <p v-else class="sm t-2" style="margin:0">{{ $t('مفيش حاجة على الحساب. الزيارة هتتقفل وتتسجل في ملف {0}.', [d?.pet.name]) }}</p>
      </div>
      <template #footer><UiButton variant="primary" icon="check" :disabled="total > 0 && !pay.register_id" :loading="busy === 'pay'" @click="finish">{{ total > 0 ? $t('حصّل {0}', [fmtMoney(total, cur)]) : $t('خلّص') }}</UiButton></template>
    </UiModal>
  </div>
</template>
<script setup lang="ts">
import { computed, nextTick, onBeforeUnmount, onMounted, reactive, ref, watch } from 'vue';
import { useRoute, useRouter } from 'vue-router';
import PageHeader from '../../shell/PageHeader.vue';
import { UiAlert, UiBadge, UiButton, UiField, UiIcon, UiInput, UiModal, UiSelect, UiSkeleton, UiTextarea, confirm, fmtMoney, fmtNum, toast } from '../../ui';
import { api, errText } from '../../api';
import { can, me } from '../session';
import { t } from '../../i18n';
import { METHODS, addDays, dayText, timeIn } from '../bookings';
import { KINDS, SEX, SPECIES, VSTATUS, VSTATUS_TONE, ageText, dueState, everyText, kg, petPhoto, tempNote } from '../vet';
import PetAvatar from '../components/PetAvatar.vue';
import WeightSpark from '../components/WeightSpark.vue';
import '../nursery.css';
import '../bookings.css';

/** The doctor's screen: the exam in the order it is done, the pet's history beside it, and one bar that ends the visit. */
const route = useRoute(); const router = useRouter();
const id = computed(() => String(route.params.id));
const d = ref<any>(null); const busy = ref('');
const cur = computed(() => me.value?.tenant.currency || 'EGP');
const tz = computed(() => me.value?.tenant.timezone || 'Africa/Cairo');
const v = computed(() => d.value?.visit || {});
const open = computed(() => ['waiting', 'in_room'].includes(v.value.status));
const editable = computed(() => open.value && can('vet.treat'));
const dayOf = (s: string) => new Date(s).toLocaleDateString('en-CA', { timeZone: tz.value });
const headerLine = computed(() => d.value ? t('زيارة {0}، رقم {1} في الدور، وصل {2}', [v.value.code, v.value.queue_no, timeIn(v.value.arrived_at, tz.value)]) : '');

const f = reactive<any>({ weight_kg: '', temp_c: '', heart_rate: '', kind: 'consult', complaint: '', findings: '', diagnosis: '', notes: '', rx: [], next_visit_on: '', next_visit_note: '' });
const items = ref<any[]>([]);
const total = computed(() => Math.round(items.value.reduce((s, i) => s + Number(i.qty || 0) * Number(i.unit_price || 0), 0) * 100) / 100);
const temp = computed(() => tempNote(d.value?.pet.species, f.temp_c === '' ? null : Number(f.temp_c)));
/** The curve with today's weight on it as soon as it is typed — the change since last time is what the doctor wants. */
const weightsNow = computed(() => { const w = [...(d.value?.weights || [])]; const x = num(f.weight_kg); if (open.value && x != null && x > 0) w.push({ at: new Date().toISOString(), kg: x }); return w; });
const lastWeight = computed(() => d.value?.weights.length ? d.value.weights[d.value.weights.length - 1].kg : null);
const pastMeds = computed(() => [...new Set((d.value?.history || []).flatMap((h: any) => (h.rx || []).map((r: any) => r.name)))]);
const givenHere = computed(() => (d.value?.vaccinations || []).filter((x: any) => x.visit_id === v.value.id));
const dueIds = computed(() => new Set((d.value?.due || []).map((x: any) => x.type_id)));

function fill(data: any) {
  loading = true; nextTick(() => { loading = false; });
  const x = data.visit;
  Object.assign(f, { weight_kg: x.weight_kg ?? '', temp_c: x.temp_c ?? '', heart_rate: x.heart_rate ?? '', kind: x.kind, complaint: x.complaint || '', findings: x.findings || '', diagnosis: x.diagnosis || '',
    notes: x.notes || '', rx: (x.rx || []).map((r: any) => ({ ...r, days: r.days ?? '' })), next_visit_on: x.next_visit_on || '', next_visit_note: x.next_visit_note || '' });
  items.value = (x.items || []).map((i: any) => ({ ...i, qty: Number(i.qty), unit_price: Number(i.unit_price) }));
}
async function load() {
  try { d.value = await api.get(`/api/v1/vet/visits/${id.value}`); fill(d.value); dirty.value = false; savedAt.value = null; }
  catch (e) { toast.error(errText(e)); }
}

/* ---- saving: quietly while the doctor writes, and at once before anything that depends on it */
const dirty = ref(false); const savedAt = ref<number | null>(null); let timer: any = null; let loading = true;
const saveText = computed(() => !open.value ? (v.value.status === 'done' ? t('الزيارة خلصت {0}', [timeIn(v.value.finished_at, tz.value)]) : t('الزيارة اتلغت'))
  : busy.value === 'save' ? t('بنحفظ…') : dirty.value ? t('فيه تعديلات لسه ماتحفظتش') : savedAt.value ? t('اتحفظ {0}', [new Date(savedAt.value).toLocaleTimeString('ar-EG', { hour: 'numeric', minute: '2-digit', timeZone: tz.value })]) : t('كل حاجة متحفظة'));
const num = (x: any) => (x === '' || x == null ? null : Number(x));
const body = () => ({ weight_kg: num(f.weight_kg), temp_c: num(f.temp_c), heart_rate: num(f.heart_rate), kind: f.kind, complaint: f.complaint.trim() || null, findings: f.findings.trim() || null,
  diagnosis: f.diagnosis.trim() || null, notes: f.notes.trim() || null, rx: f.rx.filter((r: any) => r.name?.trim()).map((r: any) => ({ name: r.name.trim(), dose: r.dose?.trim() || null, times: r.times?.trim() || null, days: num(r.days), notes: r.notes?.trim() || null })),
  items: items.value.filter((i) => Number(i.qty) > 0).map((i) => ({ variant_id: i.variant_id, qty: Number(i.qty), unit_price: Number(i.unit_price), vaccination_id: i.vaccination_id || null })),
  next_visit_on: f.next_visit_on || null, next_visit_note: f.next_visit_note.trim() || null });
async function save(loud = false) {
  if (!editable.value) return true;
  clearTimeout(timer); busy.value = 'save';
  try { const x = await api.put(`/api/v1/vet/visits/${id.value}`, body()); d.value.visit = x; loading = true; nextTick(() => { loading = false; }); items.value = (x.items || []).map((i: any) => ({ ...i, qty: Number(i.qty), unit_price: Number(i.unit_price) }));
    dirty.value = false; savedAt.value = Date.now(); if (loud) toast.success(t('اتحفظ')); return true; }
  catch (e) { toast.error(errText(e)); return false; } finally { if (busy.value === 'save') busy.value = ''; }
}
watch([f, items], () => { if (loading || !editable.value) return; dirty.value = true; clearTimeout(timer); timer = setTimeout(() => save(false), 1800); }, { deep: true });

function addRx() { f.rx.push({ name: '', dose: '', times: '', days: '' }); }

/* ---- the bill */
const quick = ref<any[]>([]); const iq = ref(''); const hits = ref<any[]>([]); let it: any = null;
watch(iq, (q) => { clearTimeout(it); if (q.trim().length < 2) { hits.value = []; return; } it = setTimeout(async () => { try { hits.value = (await api.get(`/api/v1/vet/catalog?q=${encodeURIComponent(q.trim())}`)).items.slice(0, 8); } catch { hits.value = []; } }, 250); });
function addItem(h: any) {
  const had = items.value.find((i) => i.variant_id === h.variant_id && !i.vaccination_id);
  if (had) had.qty = Number(had.qty) + 1; else items.value.push({ variant_id: h.variant_id, name: h.name, qty: 1, unit_price: Number(h.price), list_price: Number(h.price) });
  iq.value = ''; hits.value = [];
}

/* ---- vaccines */
const vaxPick = ref<any>(null); const vax = reactive({ next: '', batch: '' });
function pickVax(ty: any) { vaxPick.value = vaxPick.value?.id === ty.id ? null : ty; vax.next = addDays(d.value.today, ty.every_days); vax.batch = ''; }
async function giveVax() {
  busy.value = 'vax';
  try {
    if (dirty.value && !(await save())) return;
    await api.post(`/api/v1/vet/visits/${id.value}/vaccines`, { type_id: vaxPick.value.id, next_due_on: vax.next || null, batch_no: vax.batch.trim() || null });
    toast.success(t('اتسجّل {0}', [vaxPick.value.name])); vaxPick.value = null; await load();
  } catch (e) { toast.error(errText(e)); } finally { busy.value = ''; }
}
async function unVax(x: any) {
  if (!(await confirm({ title: t('تشيل {0}؟', [x.name]), message: t('هيتشال من الكارنيه ومن الحساب.'), danger: true, confirmLabel: t('شيله') }))) return;
  try { if (dirty.value) await save(); await api.del(`/api/v1/vet/vaccinations/${x.id}`); await load(); } catch (e) { toast.error(errText(e)); }
}

/* ---- ending */
const payOpen = ref(false); const registers = ref<any[]>([]); const pay = reactive({ method: 'cash', register_id: '' });
async function finish() {
  busy.value = 'pay';
  try {
    if (dirty.value && !(await save())) return;
    const r = await api.post(`/api/v1/vet/visits/${id.value}/checkout`, { register_id: total.value > 0 ? pay.register_id : null, payments: total.value > 0 ? [{ method: pay.method, amount: total.value }] : [] });
    payOpen.value = false; toast.success(r.sale ? t('اتحصّل — فاتورة {0}', [r.sale.code]) : t('الزيارة خلصت'));
    await load();
  } catch (e) { toast.error(errText(e)); } finally { busy.value = ''; }
}
async function cancel() {
  if (!(await confirm({ title: t('تلغي زيارة {0}؟', [d.value.pet.name]), message: t('هيخرج من الدور، والتطعيمات اللي اتكتبت فيها هتتشال.'), danger: true, confirmLabel: t('ألغي الزيارة'), cancelLabel: t('سيبها') }))) return;
  try { await api.post(`/api/v1/vet/visits/${id.value}/cancel`, {}); toast.success(t('الزيارة اتلغت')); router.push('/'); } catch (e) { toast.error(errText(e)); }
}
async function ready() {
  busy.value = 'ready';
  try { const r = await api.post(`/api/v1/vet/visits/${id.value}/ready`, {}); if (r.sent) { toast.success(t('اتبعتله إن {0} جاهز', [d.value.pet.name])); d.value.visit.ready_sent_at = new Date().toISOString(); } else toast.error(t('ماتبعتش — اتأكد إن واتساب العيادة متوصل')); }
  catch (e) { toast.error(errText(e)); } finally { busy.value = ''; }
}
function beforeLeave(e: BeforeUnloadEvent) { if (dirty.value) { e.preventDefault(); e.returnValue = ''; } }
onMounted(async () => {
  await load();
  window.addEventListener('beforeunload', beforeLeave);
  try { quick.value = (await api.get('/api/v1/vet/catalog?q=')).items.filter((x: any) => x.category === 'خدمات العيادة').slice(0, 8); } catch { /* quick buttons are a convenience */ }
  try { registers.value = (await api.get('/api/v1/pos/boot')).registers || []; pay.register_id = registers.value.find((r: any) => r.open_shifts > 0)?.id || registers.value[0]?.id || ''; } catch { registers.value = []; }
});
onBeforeUnmount(() => { window.removeEventListener('beforeunload', beforeLeave); if (dirty.value) save(); clearTimeout(timer); });
import '../vet.css';
</script>
<style>
.vv{padding-bottom:84px}
.vv-grid{display:grid;grid-template-columns:minmax(0,1fr) 340px;gap:20px;align-items:start}
.vv-main .panel-head h2,.vv-side .panel-head h2{display:flex;align-items:center;gap:8px;font-size:var(--fs-h3)}
.vv-side{position:sticky;top:calc(var(--head-h, 60px) + 16px)}
.vv-vitals{display:grid;grid-template-columns:repeat(auto-fit,minmax(150px,1fr));gap:14px}
.vv-vitals input{font-variant-numeric:tabular-nums}
.vv-temp{display:inline-flex;align-items:center;gap:4px;margin-top:6px;font-size:12px;font-weight:600}
.vv-temp.t-ok{color:var(--ok)}.vv-temp.t-bad{color:var(--bad)}.vv-temp.t-warn{color:var(--warn)}
.vv-rx{display:grid;grid-template-columns:minmax(0,2fr) minmax(0,1fr) minmax(0,1fr) 84px 32px;gap:8px;align-items:center}
.vv-rx-h{font-size:12px;color:var(--ink-3);margin-bottom:-4px}
.vv-x{width:32px;height:32px;border:0;border-radius:50%;background:transparent;color:var(--ink-3);display:inline-grid;place-items:center;cursor:pointer}
.vv-x:hover{background:var(--tile-2);color:var(--bad)}
.vv-given{display:flex;flex-wrap:wrap;gap:8px}
.vv-gv{display:inline-flex;align-items:center;gap:6px;padding:4px 4px 4px 12px;border-radius:var(--r-pill);background:var(--ok-soft);color:var(--ok);font-size:var(--fs-sm);font-weight:600}
.vv-gv .caption{font-weight:400}
.vv-vax{display:grid;grid-template-columns:repeat(auto-fill,minmax(150px,1fr));gap:8px}
.vv-vt{display:flex;flex-direction:column;gap:2px;min-height:56px;padding:8px 12px;border:1px solid var(--line);border-radius:var(--r-2);background:var(--tile);color:var(--ink);text-align:start;cursor:pointer}
.vv-vt span{font-size:12px;color:var(--ink-3)}
.vv-vt.due{border-color:color-mix(in srgb,var(--warn) 60%,var(--line));background:var(--warn-soft)}
.vv-vt.due span{color:var(--warn);font-weight:600}
.vv-vt.on{border-color:var(--brand);box-shadow:0 0 0 1px var(--brand) inset}
.vv-vform{display:grid;grid-template-columns:1fr 1fr auto;gap:10px;align-items:end;padding:12px;border-radius:var(--r-2);background:var(--tile-2)}
.vv-quick{display:flex;flex-wrap:wrap;gap:8px}
.vv-qp{font-variant-numeric:tabular-nums;color:var(--ink-3);margin-inline-start:4px}
.bk-chip.on .vv-qp{color:inherit}
.vv-find{position:relative}
.vv-hits{position:absolute;inset-inline:0;top:calc(100% + 4px);z-index:5;box-shadow:var(--shadow-pop)}
.vv-hits button{display:flex;gap:10px;align-items:center}
.vv-bill{width:100%;border-collapse:collapse;font-size:var(--fs-sm)}
.vv-bill th{font-weight:600;color:var(--ink-3);font-size:12px;text-align:start;padding:6px 4px;border-bottom:1px solid var(--line)}
.vv-bill td{padding:8px 4px;border-bottom:1px solid var(--line)}
.vv-bill .num{text-align:end;font-variant-numeric:tabular-nums}
.vv-bill tfoot td{border-bottom:0;padding-top:10px;font-size:var(--fs-body)}
.vv-n{width:76px;height:32px;border-radius:6px;border:1px solid var(--line-strong);background:var(--tile);color:var(--ink);text-align:center;font-variant-numeric:tabular-nums}
.vv-pn{font-size:var(--fs-h3);font-weight:700;color:var(--ink);text-decoration:none}
.vv-pn:hover{text-decoration:underline}
.vv-owner{display:flex;flex-direction:column;gap:2px;padding-top:12px;border-top:1px solid var(--line)}
.vv-h{border-top:1px solid var(--line)}
.vv-h:first-of-type{border-top:0}
.vv-h summary{display:flex;gap:10px;align-items:center;padding:10px 18px;cursor:pointer;list-style:none}
.vv-h summary::-webkit-details-marker{display:none}
.vv-hd{width:84px;flex:none;font-size:12px;color:var(--ink-3);font-variant-numeric:tabular-nums}
.vv-hb{padding:0 18px 12px 18px}
.vv-hb p{margin:0 0 6px}
.vv-hb ul{margin:0 0 6px;padding-inline-start:18px;font-size:var(--fs-sm)}
.vv-bar{position:fixed;inset-inline:0;bottom:0;z-index:var(--z-sticky, 20);display:flex;align-items:center;justify-content:flex-end;gap:10px;padding:12px max(16px, var(--gutter, 24px));
  background:color-mix(in srgb,var(--tile) 94%,transparent);border-top:1px solid var(--line);backdrop-filter:saturate(1.2)}
@media (min-width:1025px){.vv-bar{inset-inline-start:var(--side-w, 0)}}
.vv-state{margin-inline-end:auto;font-size:var(--fs-sm);color:var(--ink-2)}
@media (max-width:1100px){.vv-grid{grid-template-columns:1fr}.vv-side{position:static;order:-1}}
@media (max-width:640px){
  .vv-rx{grid-template-columns:1fr 1fr 64px 32px}
  .vv-rx > :nth-child(1){grid-column:1 / -1}
  .vv-rx-h{display:none}
  .vv-bill thead th:nth-child(3),.vv-bill tbody td:nth-child(3),.vv-bill .vv-tf-gap{display:none}
  .vv-bill td{white-space:nowrap}
  .vv-bill td:first-child{white-space:normal}
  .vv-vform{grid-template-columns:1fr}
  .vv-bar{flex-wrap:wrap}.vv-bar .ui-btn{flex:1}
}
</style>
