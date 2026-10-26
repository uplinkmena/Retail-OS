<template>
  <div class="stack lg">
    <PageHeader :title="$t('الكتب الخارجية')" :description="$t('أولياء الأمور بيحجزوا قبل ما الكتاب ينزل، ولما يوصل بيتوزع عليهم بالترتيب.')">
      <template #actions><UiButton v-if="can('book.manage')" variant="primary" icon="plus" @click="openTitle()">{{ $t('كتاب جديد') }}</UiButton></template>
    </PageHeader>
    <div class="vps-bar">
      <UiInput v-model="q" icon="search" :placeholder="$t('اسم الكتاب أو المادة أو الناشر')" :aria-label="$t('بحث')" style="flex:1 1 260px;max-width:420px" />
      <div v-if="d?.grades.length" class="vci-chips" role="group" :aria-label="$t('الصف')">
        <button type="button" class="bk-chip" :class="{ on: !grade }" :aria-pressed="!grade" @click="grade = ''">{{ $t('كل الصفوف') }}</button>
        <button v-for="g in d.grades" :key="g" type="button" class="bk-chip" :class="{ on: grade === g }" :aria-pressed="grade === g" @click="grade = grade === g ? '' : g">{{ g }}</button>
      </div>
    </div>
    <section class="panel">
      <UiSkeleton v-if="!d" :lines="6" style="padding:18px" />
      <UiEmpty v-else-if="!d.items.length" icon="book" :title="$t('لسه مفيش كتب خارجية')" :text="$t('ضيف الكتاب بصفه ومادته والناشر، وأولياء الأمور يقدروا يحجزوه من التطبيق أو من هنا.')">
        <UiButton v-if="can('book.manage')" variant="primary" icon="plus" @click="openTitle()">{{ $t('كتاب جديد') }}</UiButton>
      </UiEmpty>
      <ul v-else class="blx">
        <li v-for="x in d.items" :key="x.id">
          <button type="button" class="bh-row" @click="openQueue(x)">
            <span class="bh-t"><strong>{{ x.name }}</strong><span class="caption t-3">{{ [x.grade, x.subject, x.term ? TERM()[x.term] : '', x.publisher].filter(Boolean).join('، ') }}</span></span>
            <span class="blx-c"><span class="blx-l">{{ $t('متاح للبيع') }}</span><span class="num" :class="x.free > 0 ? '' : 't-3'">{{ x.free > 0 ? fmtNum(x.free) : $t('لسه') }}</span></span>
            <span class="blx-c"><span class="blx-l">{{ $t('مستنيين') }}</span><span class="num" :class="x.waiting ? 't-warn' : 't-3'">{{ x.waiting }}</span></span>
            <span class="blx-c"><span class="blx-l">{{ $t('محجوز لهم') }}</span><span class="num">{{ x.held }}</span></span>
            <span class="blx-c"><span class="blx-l">{{ x.expected_on && x.free <= 0 ? $t('متوقع') : $t('السعر') }}</span><span class="num">{{ x.expected_on && x.free <= 0 ? dayText(x.expected_on) : fmtMoney(x.price, cur) }}</span></span>
          </button>
        </li>
      </ul>
    </section>

    <UiDrawer :open="!!qt" :title="qt?.name || ''" :subtitle="qt ? [qt.grade, qt.subject, qt.publisher].filter(Boolean).join('، ') : ''" width="520px" @close="qt = null">
      <div v-if="qt" class="stack">
        <div class="bl-facts bh-facts">
          <div><span>{{ $t('متاح للبيع') }}</span><strong class="num">{{ fmtNum(qt.free) }}</strong></div>
          <div><span>{{ $t('مستنيين') }}</span><strong class="num">{{ queue.filter((h) => h.status === 'waiting').length }}</strong></div>
          <div><span>{{ $t('محجوز لهم') }}</span><strong class="num">{{ queue.filter((h) => h.status === 'held').length }}</strong></div>
        </div>
        <UiAlert v-if="queue.some((h) => h.status === 'waiting')" tone="info">{{ $t('أول ما الشحنة تتسجل في المخزون اضغط «وصل»: النسخ بتتحجز للي حاجزين بالترتيب ويوصلهم واتساب.') }}</UiAlert>
        <ol class="bh-q">
          <li v-for="(h, i) in queue" :key="h.id" :class="h.status">
            <span class="bh-n">{{ i + 1 }}</span>
            <span class="grow stack" style="gap:0"><strong class="sm">{{ h.customer_label }}</strong>
              <span class="caption t-3">{{ h.code }}<template v-if="h.phone">، <span dir="ltr">{{ h.phone }}</span></template><template v-if="h.source === 'online'">، {{ $t('من التطبيق') }}</template></span>
              <span v-if="h.status === 'held'" class="caption t-2">{{ $t('محجوز لحد {0}', [stamp(h.held_until)]) }}</span></span>
            <UiBadge :tone="HOLD_TONE[h.status]" dot>{{ HOLD_STATUS()[h.status] }}</UiBadge>
            <UiButton v-if="h.status === 'held' && can('pos.sell')" size="sm" variant="primary" :disabled="!pay.register_id" :loading="busy === h.id" @click="pickup(h)">{{ $t('سلّم') }}</UiButton>
            <UiButton size="sm" variant="ghost" icon="close" :aria-label="$t('إلغاء حجز {0}', [h.customer_label])" @click="cancel(h)" />
          </li>
        </ol>
        <p v-if="!queue.length" class="caption t-3" style="margin:0">{{ $t('مفيش حد حاجز لسه.') }}</p>
        <div class="pc-later stack">
          <strong class="sm">{{ $t('حجز جديد') }}</strong>
          <div class="form-grid">
            <UiField :label="$t('الاسم')" v-slot="x"><UiInput :id="x.id" v-model="nh.name" /></UiField>
            <UiField :label="$t('الموبايل')" v-slot="x"><UiInput :id="x.id" v-model="nh.phone" type="tel" dir="ltr" inputmode="tel" /></UiField>
          </div>
          <UiButton icon="plus" :disabled="nh.name.trim().length < 2" :loading="busy === 'hold'" @click="addHold">{{ $t('احجز') }}</UiButton>
        </div>
      </div>
      <template #footer>
        <div v-if="qt" class="row" style="gap:8px;width:100%">
          <UiButton v-if="can('book.manage')" variant="ghost" icon="edit" @click="openTitle(qt)">{{ $t('بيانات الكتاب') }}</UiButton>
          <span class="grow"></span>
          <UiButton variant="primary" icon="truck" :loading="busy === 'arr'" @click="arrived">{{ $t('وصل — وزّع على الحاجزين') }}</UiButton>
        </div>
      </template>
    </UiDrawer>

    <UiModal :open="tOpen" :title="tf.id ? $t('بيانات الكتاب') : $t('كتاب جديد')" @close="tOpen = false">
      <div class="stack">
        <UiField v-if="!tf.id" :label="$t('اسم الكتاب')" v-slot="x"><UiInput :id="x.id" v-model="tf.name" :placeholder="$t('الأضواء رياضيات تالتة إعدادي')" /></UiField>
        <div class="form-grid">
          <UiField :label="$t('الصف')" v-slot="x"><UiInput :id="x.id" v-model="tf.grade" list="bh-grades" :placeholder="$t('تالتة إعدادي')" /></UiField>
          <UiField :label="$t('المادة')" v-slot="x"><UiInput :id="x.id" v-model="tf.subject" :placeholder="$t('رياضيات')" /></UiField>
          <UiField :label="$t('الترم')" v-slot="x"><UiSelect :id="x.id" v-model="tf.term" :options="[{ value: '', label: '—' }, ...Object.entries(TERM()).map(([value, label]) => ({ value, label }))]" /></UiField>
          <UiField :label="$t('الناشر')" v-slot="x"><UiInput :id="x.id" v-model="tf.publisher" :placeholder="$t('الأضواء')" /></UiField>
          <UiField :label="$t('السعر')" v-slot="x"><UiInput :id="x.id" v-model="tf.price" type="number" dir="ltr" /></UiField>
          <UiField :label="$t('متوقع ينزل')" v-slot="x"><UiInput :id="x.id" v-model="tf.expected_on" type="date" dir="ltr" /></UiField>
        </div>
        <datalist id="bh-grades"><option v-for="g in d?.grades || []" :key="g" :value="g" /></datalist>
        <UiSwitch v-model="tf.holdable" :label="$t('ينفع يتحجز')" />
      </div>
      <template #footer><UiButton variant="primary" icon="check" :disabled="!tf.id && tf.name.trim().length < 2" :loading="busy === 'title'" @click="saveTitle">{{ $t('حفظ') }}</UiButton></template>
    </UiModal>
  </div>
</template>
<script setup lang="ts">
import { computed, onMounted, reactive, ref, watch } from 'vue';
import PageHeader from '../../shell/PageHeader.vue';
import { UiAlert, UiBadge, UiButton, UiDrawer, UiEmpty, UiField, UiInput, UiModal, UiSelect, UiSkeleton, UiSwitch, confirm, fmtMoney, fmtNum, toast } from '../../ui';
import { api, errText } from '../../api';
import { can, me } from '../session';
import { t } from '../../i18n';
import { dayText, stampIn } from '../bookings';
import { HOLD_STATUS, HOLD_TONE, TERM } from '../books';
import '../bookings.css';
import '../books.css';

/** Outside books and the parents queued for each: in order, held when the copies come, handed over with the bill. */
const cur = computed(() => me.value?.tenant.currency || 'EGP');
const tz = computed(() => me.value?.tenant.timezone || 'Africa/Cairo');
const stamp = (s: any) => stampIn(s, tz.value);
const d = ref<any>(null); const q = ref(''); const grade = ref(''); const busy = ref('');
let timer: any = null;
async function load() { try { d.value = await api.get(`/api/v1/book/titles?q=${encodeURIComponent(q.value.trim())}${grade.value ? `&grade=${encodeURIComponent(grade.value)}` : ''}`); } catch (e) { toast.error(errText(e)); } }
watch([q, grade], () => { clearTimeout(timer); timer = setTimeout(load, 250); });

const qt = ref<any>(null); const queue = ref<any[]>([]);
async function openQueue(x: any) { qt.value = x; await loadQueue(); }
async function loadQueue() { try { queue.value = (await api.get(`/api/v1/book/titles/${qt.value.id}/holds`)).items; } catch (e) { toast.error(errText(e)); } }
async function refresh() { await load(); const x = d.value?.items.find((i: any) => i.id === qt.value?.id); if (x) qt.value = x; await loadQueue(); }
async function arrived() {
  busy.value = 'arr';
  try { const r = await api.post(`/api/v1/book/titles/${qt.value.id}/arrived`, {});
    toast.success(r.held ? t('اتحجز {0} نسخة واتبعت لأصحابها{1}', [r.held, r.waiting ? t('، و{0} لسه مستنيين', [r.waiting]) : '']) : r.waiting ? t('مفيش نسخ كفاية على الرف — سجّل الشحنة في المخزون الأول') : t('مفيش حد مستني'));
    await refresh(); }
  catch (e) { toast.error(errText(e)); } finally { busy.value = ''; }
}
const nh = reactive({ name: '', phone: '' });
async function addHold() {
  busy.value = 'hold';
  try { const h = await api.post('/api/v1/book/holds', { title_id: qt.value.id, customer_label: nh.name.trim(), phone: nh.phone.trim() || null });
    toast.success(h.status === 'held' ? t('موجود — اتحجز على الرف ({0})', [h.code]) : t('اتحجز في الدور ({0})', [h.code])); nh.name = ''; nh.phone = ''; await refresh(); }
  catch (e) { toast.error(errText(e)); } finally { busy.value = ''; }
}
const registers = ref<any[]>([]); const pay = reactive({ method: 'cash', register_id: '' });
async function pickup(h: any) {
  busy.value = h.id;
  try { const r = await api.post(`/api/v1/book/holds/${h.id}/pickup`, { register_id: pay.register_id, payments: [{ method: pay.method, amount: qt.value.price * h.qty }] }); toast.success(t('اتسلّم — فاتورة {0}', [r.sale.code])); await refresh(); }
  catch (e) { toast.error(errText(e)); } finally { busy.value = ''; }
}
async function cancel(h: any) {
  if (!(await confirm({ title: t('تلغي حجز {0}؟', [h.customer_label]), message: h.status === 'held' ? t('نسختها هتروح للي بعده في الدور.') : undefined, danger: true, confirmLabel: t('ألغي الحجز'), cancelLabel: t('سيبه') }))) return;
  try { await api.post(`/api/v1/book/holds/${h.id}/cancel`, {}); await refresh(); } catch (e) { toast.error(errText(e)); }
}
const tOpen = ref(false); const tf = reactive<any>({});
function openTitle(x?: any) {
  Object.assign(tf, x ? { id: x.id, name: x.name, grade: x.grade || '', subject: x.subject || '', term: x.term || '', publisher: x.publisher || '', price: String(x.price ?? ''), expected_on: x.expected_on || '', holdable: x.holdable }
    : { id: '', name: '', grade: grade.value || '', subject: '', term: '', publisher: '', price: '', expected_on: '', holdable: true });
  tOpen.value = true;
}
async function saveTitle() {
  busy.value = 'title';
  const nz = (s: string) => (s || '').trim() || null;
  const body = { name: nz(tf.name) || undefined, grade: nz(tf.grade), subject: nz(tf.subject), term: tf.term || null, publisher: nz(tf.publisher), price: tf.price === '' ? undefined : Number(tf.price), expected_on: tf.expected_on || null, holdable: !!tf.holdable };
  try { if (tf.id) await api.put(`/api/v1/book/titles/${tf.id}`, body); else await api.post('/api/v1/book/titles', body); tOpen.value = false; toast.success(t('اتحفظ')); await (qt.value ? refresh() : load()); }
  catch (e) { toast.error(errText(e)); } finally { busy.value = ''; }
}
onMounted(async () => {
  await load();
  try { registers.value = (await api.get('/api/v1/pos/boot')).registers || []; pay.register_id = registers.value.find((r: any) => r.open_shifts > 0)?.id || registers.value[0]?.id || ''; } catch { /* no till */ }
});
</script>
<style>
.vps-bar{display:flex;flex-wrap:wrap;gap:12px;align-items:center}
.vci-chips{display:flex;flex-wrap:wrap;gap:8px}
.bh-row{display:grid;grid-template-columns:minmax(200px,1.6fr) 90px 90px 90px 120px;gap:16px;align-items:center;width:100%;padding:12px 18px;border:0;background:transparent;color:inherit;text-align:start;cursor:pointer}
.bh-row:hover{background:var(--tile-2)}
.bh-t{display:flex;flex-direction:column;min-width:0}
.blx-c{display:flex;flex-direction:column;font-size:var(--fs-sm)}
.blx-l{font-size:11px;color:var(--ink-3)}
.blx-c .num{font-size:var(--fs-body);font-variant-numeric:tabular-nums}
.bl-facts{display:flex;flex-direction:column;gap:10px}
.bh-facts{flex-direction:row;justify-content:space-between;padding:12px 14px;border-radius:var(--r-2);background:var(--tile-2)}
.bh-facts > div{display:flex;flex-direction:column;gap:2px;font-size:12px;color:var(--ink-3)}
.bh-facts strong{font-size:var(--fs-h3);color:var(--ink)}
.bh-q{list-style:none;margin:0;padding:0;border:1px solid var(--line);border-radius:var(--r-2)}
.bh-q li{display:flex;align-items:center;gap:10px;padding:10px 12px;border-top:1px solid var(--line)}
.bh-q li:first-child{border-top:0}
.bh-q li.held{background:color-mix(in srgb,var(--brand) 5%,transparent)}
.bh-n{width:24px;text-align:center;color:var(--ink-3);font-variant-numeric:tabular-nums}
.pc-later{padding:14px;border:1px dashed var(--line-strong);border-radius:var(--r-2)}
@media (max-width:820px){.bh-row{grid-template-columns:minmax(0,1fr) 70px 70px}.bh-row > :nth-child(4),.bh-row > :nth-child(5){display:none}}
</style>
