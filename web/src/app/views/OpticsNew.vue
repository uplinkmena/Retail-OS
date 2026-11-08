<template>
  <div class="stack lg">
    <PageHeader :title="$t('نظارة جديدة')" :description="$t('العميل والشخص اللي هيلبسها، المقاس، الإطار من المحل، والعدسات. العربون بيبعت الطلب للمعمل.')" :crumbs="[{ label: $t('طلبات النظارات'), to: '/optics' }]" />
    <div class="vh-grid">
      <div class="stack">
        <section class="panel">
          <div class="panel-head"><h2>{{ $t('العميل') }}</h2></div>
          <div class="panel-body stack">
            <div v-if="cust" class="tr-sum" style="align-items:center"><strong>{{ cust.name }}</strong><span class="t-2" dir="ltr">{{ cust.phone }}</span>
              <UiButton size="sm" variant="ghost" icon="close" :aria-label="$t('غيّر العميل')" @click="cust = null; people = []; person = null" /></div>
            <template v-else>
              <UiInput v-model="q" icon="search" :placeholder="$t('دوّر بالموبايل أو الاسم')" @update:model-value="find" />
              <div v-if="found.length" class="tr-list qe-found"><button v-for="c in found" :key="c.id" type="button" class="tr-row link qe-pick" @click="pick(c)"><span class="grow sm">{{ c.name }}</span><span class="caption t-3" dir="ltr">{{ c.phone }}</span></button></div>
              <div class="tr-grid2">
                <UiField :label="$t('اسم العميل')" required><UiInput v-model="f.customer_label" /></UiField>
                <UiField :label="$t('الموبايل')" required><UiInput v-model="f.phone" inputmode="tel" dir="ltr" /></UiField>
              </div>
            </template>
          </div>
        </section>

        <section class="panel">
          <div class="panel-head"><h2>{{ $t('الشخص والمقاس') }}</h2></div>
          <div class="panel-body stack">
            <div v-if="people.length" class="vci-chips">
              <button v-for="p in people" :key="p.id" type="button" class="bk-chip" :class="{ on: person?.id === p.id }" @click="choosePerson(p)">{{ p.person }}</button>
              <button type="button" class="bk-chip" :class="{ on: person === null }" @click="choosePerson(null)">{{ $t('شخص جديد') }}</button>
            </div>
            <UiField v-if="!person" :label="$t('اسم اللي هيلبس النظارة')" required :hint="$t('العميل نفسه أو ابنه أو مراته')"><UiInput v-model="f.person" /></UiField>
            <div v-if="person?.latest && !newRx" class="tr-card">
              <span class="caption t-2">{{ $t('آخر مقاس، {0}', [fmtDate(person.latest.at)]) }}<template v-if="person.latest.doctor">، {{ person.latest.doctor }}</template></span>
              <strong class="ltr-num">{{ rxText(person.latest) }}</strong>
              <span v-if="diffText(person.diff)" class="caption t-warn">{{ $t('اتغيّر عن اللي قبله: {0}', [diffText(person.diff)]) }}</span>
              <div><UiButton size="sm" variant="outline" icon="plus" @click="newRx = true">{{ $t('مقاس جديد') }}</UiButton></div>
            </div>
            <template v-else>
              <RxForm :model="rx" />
              <div class="tr-grid2">
                <UiField :label="$t('المقاس من')"><UiSelect v-model="f.source" :options="[{ value: 'shop', label: $t('كشف في المحل') }, { value: 'doctor', label: $t('روشتة دكتور') }]" /></UiField>
                <UiField v-if="f.source === 'doctor'" :label="$t('اسم الدكتور')"><UiInput v-model="f.doctor" /></UiField>
              </div>
            </template>
          </div>
        </section>

        <section class="panel">
          <div class="panel-head"><h2>{{ $t('النظارة') }}</h2></div>
          <div class="panel-body stack">
            <UiField :label="$t('النوع')"><UiSelect v-model="f.item_id" :options="items.map((i: any) => ({ value: i.id, label: `${i.name} (${fmtNum(i.price)})` }))" /></UiField>
            <div v-for="o in item?.options || []" :key="o.key" class="stack" style="gap:6px">
              <span class="sm t-2">{{ o.label }}</span>
              <div class="vci-chips"><button v-for="ch in o.choices" :key="ch.label" type="button" class="bk-chip" :class="{ on: f.options[o.key] === ch.label }" @click="f.options[o.key] = ch.label">{{ ch.label }}<template v-if="ch.add"> +{{ fmtNum(ch.add) }}</template></button></div>
            </div>
            <div v-if="frame" class="tr-sum" style="align-items:center"><span class="grow">{{ $t('الإطار: {0}', [frame.name]) }}</span><UiButton size="sm" variant="ghost" icon="close" :aria-label="$t('شيل الإطار')" @click="frame = null" /></div>
            <ItemPicker v-else :placeholder="$t('الإطار من المحل: اسمه أو الباركود')" @pick="(i: any) => (frame = i)" />
            <p v-if="frame && frame.price" class="caption t-2" style="margin:0">{{ $t('سعر الإطار {0} بيتضاف كبند لوحده', [fmtNum(frame.price)]) }}</p>
          </div>
        </section>
      </div>
      <aside class="stack">
        <section class="panel">
          <div class="panel-head"><h2>{{ $t('الحساب') }}</h2></div>
          <div class="panel-body stack">
            <div class="row"><span class="grow t-2">{{ item?.name || '—' }}</span><span class="tr-num">{{ fmtNum(itemPrice) }}</span></div>
            <div v-if="frame?.price" class="row"><span class="grow t-2">{{ $t('الإطار') }}</span><span class="tr-num">{{ fmtNum(frame.price) }}</span></div>
            <div class="qe-total"><span>{{ $t('الإجمالي') }}</span><b>{{ fmtMoney(itemPrice + (frame?.price || 0), cur) }}</b></div>
            <UiField :label="$t('ميعاد الاستلام')"><UiInput v-model="f.due_on" type="date" /></UiField>
            <UiField :label="$t('ملاحظات')"><UiTextarea v-model="f.notes" :rows="2" /></UiField>
            <UiButton variant="primary" icon="check" block :loading="busy" :disabled="!ready" @click="save">{{ $t('سجّل الطلب') }}</UiButton>
          </div>
        </section>
      </aside>
    </div>
  </div>
</template>
<script setup lang="ts">
import { computed, onMounted, reactive, ref } from 'vue';
import { useRouter } from 'vue-router';
import PageHeader from '../../shell/PageHeader.vue';
import ItemPicker from '../components/ItemPicker.vue';
import RxForm from '../components/RxForm.vue';
import { UiButton, UiField, UiInput, UiSelect, UiTextarea, fmtDate, fmtMoney, fmtNum, toast } from '../../ui';
import { api, errText, qs } from '../../api';
import { me } from '../session';
import { t } from '../../i18n';
import { diffText, emptyRx, rxBody, rxText } from '../opticsRx';
import '../bookings.css';
import '../nursery.css';
import '../day.css';
import '../trades.css';

/** A new pair of glasses: who, whose eyes and the prescription (or a new test), the frame from the shelf, the lenses; then the job engine takes over. */
const router = useRouter();
const cur = computed(() => me.value?.tenant.currency || 'EGP');
const busy = ref(false); const q = ref(''); const found = ref<any[]>([]); const cust = ref<any>(null); const people = ref<any[]>([]); const person = ref<any>(null); const newRx = ref(false);
const rx = reactive<any>(emptyRx()); const frame = ref<any>(null); const items = ref<any[]>([]);
const f = reactive<any>({ customer_label: '', phone: '', person: '', source: 'shop', doctor: '', item_id: null, options: {} as Record<string, string>, due_on: '', notes: '' });
const item = computed(() => items.value.find((i) => i.id === f.item_id) || null);
const itemPrice = computed(() => { const it = item.value; if (!it) return 0; let p = Number(it.price) || 0; for (const o of it.options || []) { const ch = o.choices.find((c: any) => c.label === f.options[o.key]); if (ch) p += p * (Number(ch.pct) || 0) / 100 + (Number(ch.add) || 0); } return Math.round(p * 100) / 100; });
let ft: any = null;
function find() { clearTimeout(ft); ft = setTimeout(async () => { if (q.value.trim().length < 2) { found.value = []; return; } try { found.value = (await api.get('/api/v1/customers' + qs({ q: q.value.trim(), limit: 8 }))).items; } catch { found.value = []; } }, 250); }
async function pick(c: any) {
  cust.value = c; found.value = []; q.value = '';
  try { people.value = (await api.get(`/api/v1/optics/customers/${c.id}/people`)).items; } catch { people.value = []; }
  choosePerson(people.value[0] || null);
}
function choosePerson(p: any) { person.value = p; newRx.value = !p?.latest; Object.assign(rx, emptyRx()); }
const hasRx = computed(() => Object.values(rx).some((v) => String(v ?? '').trim() !== ''));
const ready = computed(() => !!item.value && (cust.value || (f.customer_label.trim().length >= 2 && f.phone.trim().length >= 8)) && (person.value || f.person.trim().length >= 2) && (person.value?.latest || hasRx.value));
async function save() {
  busy.value = true;
  try {
    let customerId = cust.value?.id || null; let profileId = person.value?.id || null; let rxId = person.value?.latest?.id || null;
    const extra = { source: f.source, doctor: f.source === 'doctor' ? f.doctor || null : null };
    if (!profileId) {
      const r = await api.post('/api/v1/optics/people', { customer_id: customerId, customer_label: f.customer_label.trim() || null, phone: f.phone.trim() || null, person: f.person.trim(), rx: hasRx.value ? rxBody(rx) : null, ...extra });
      customerId = r.customer_id; profileId = r.profile_id; rxId = r.exam?.id ?? null;
    } else if (newRx.value && hasRx.value) {
      rxId = (await api.post(`/api/v1/optics/people/${profileId}/exams`, { ...rxBody(rx), ...extra })).id;
    }
    const who = person.value?.person || f.person.trim();
    const lines: any[] = [{ item_type_id: item.value.id, qty: 1, options: f.options, spec: { person: who, profile_id: profileId, rx_id: rxId, frame: frame.value ? { variant_id: frame.value.variant_id, name: frame.value.name } : undefined } }];
    if (frame.value?.price) lines.push({ name: t('الإطار: {0}', [frame.value.name]), pricing: 'piece', unit_price: Number(frame.value.price), qty: 1, options: {}, spec: { price_typed: true } });
    const j = await api.post('/api/v1/jobs', { customer_id: customerId, customer_label: cust.value?.name || f.customer_label.trim(), phone: cust.value?.phone || f.phone.trim() || null, trade: 'optics',
      title: t('نظارة {0}', [who]), due_on: f.due_on || null, notes: f.notes || null, lines });
    toast.success(t('الطلب {0} اتسجل', [j.job.code])); router.push(`/optics/${j.job.id}`);
  } catch (e) { toast.error(errText(e)); } finally { busy.value = false; }
}
onMounted(async () => {
  try { const s = await api.get('/api/v1/jobs/setup'); items.value = (s.items || []).filter((i: any) => i.trade === 'optics' && i.status === 'active'); f.item_id = items.value[0]?.id ?? null; for (const o of items.value[0]?.options || []) f.options[o.key] = o.choices[0]?.label; }
  catch (e) { toast.error(errText(e)); }
});
</script>
<style>
.vci-chips{display:flex;flex-wrap:wrap;gap:8px}
.qe-found{border:1px solid var(--line);border-radius:var(--r-2);max-height:240px;overflow:auto}
.qe-pick{width:100%;background:none;border:0;font:inherit;text-align:start}
.qe-total{display:flex;justify-content:space-between;align-items:baseline;padding:12px 14px;border-radius:var(--r-2);background:var(--tile-2);font-size:var(--fs-h3)}
.qe-total b{font-variant-numeric:tabular-nums}
.ltr-num{direction:ltr;unicode-bidi:plaintext;font-variant-numeric:tabular-nums}
</style>
