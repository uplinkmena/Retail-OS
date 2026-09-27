<template>
  <div class="stack lg">
    <div class="row between">
      <h1 class="sh-h1">{{ $t('احجز ميعاد') }}</h1>
      <UiButton v-if="mine.length" size="sm" variant="ghost" icon="calendar" @click="tab = tab === 'mine' ? 'new' : 'mine'">
        {{ tab === 'mine' ? $t('حجز جديد') : $t('حجوزاتي') }}
      </UiButton>
    </div>

    <template v-if="tab === 'mine'">
      <UiEmpty v-if="!mine.length" icon="calendar" :title="$t('مفيش حجوزات')" :text="$t('اختار الخدمة والميعاد اللي يناسبك.')" />
      <div v-for="a in mine" :key="a.id" class="sh-card stack">
        <div class="row">
          <strong class="mono ltr">{{ a.code }}</strong>
          <UiBadge :tone="APPT_TONE[a.status]" dot>{{ APPT_STATUS[a.status] }}</UiBadge>
        </div>
        <span class="sm">{{ a.services }}</span>
        <span class="caption t-3">
          {{ fmtDate(a.starts_at, true) }} · {{ $t('{0} دقيقة', [a.duration_minutes]) }}
          <template v-if="a.staff_name"> · {{ a.staff_name }}</template>
          <template v-if="a.branch_name"> · {{ a.branch_name }}</template>
        </span>
        <div class="row between">
          <strong class="num">{{ fmtMoney(a.total, currency) }}</strong>
          <span v-if="Number(a.deposit_paid) > 0" class="caption t-ok">{{ $t('عربون مدفوع {0}', [fmtMoney(a.deposit_paid, currency)]) }}</span>
          <RouterLink v-else-if="shop?.payments && Number(a.deposit_required) > Number(a.deposit_paid)" :to="`/s/${slug}/pay`" class="caption">{{ $t('ادفع العربون {0}', [fmtMoney(Number(a.deposit_required) - Number(a.deposit_paid), currency)]) }}</RouterLink>
        </div>
        <UiButton v-if="a.status === 'booked' || a.status === 'confirmed'" size="sm" variant="danger" icon="ban" :loading="busy === a.id" @click="cancel(a)">
          {{ $t('إلغاء الحجز') }}
        </UiButton>
      </div>
    </template>

    <template v-else>
      <UiSkeleton v-if="loading" :lines="6" />
      <UiEmpty v-else-if="!services.length" icon="calendar" :title="$t('الحجز مقفول دلوقتي')" :text="$t('كلّم المحل وهما هيحجزوا لك.')" />
      <template v-else>
        <section class="sh-card stack">
          <span class="label">{{ $t('اختار الخدمة') }}</span>
          <button v-for="s in services" :key="s.product_id" type="button" class="sb-svc" :class="{ on: picked.includes(s.product_id) }" @click="toggle(s.product_id)">
            <span class="grow stack" style="gap:0;min-width:0">
              <strong class="sm truncate">{{ s.name }}</strong>
              <span class="caption t-3">{{ $t('{0} دقيقة', [s.duration_minutes]) }}</span>
            </span>
            <strong class="num">{{ fmtMoney(s.price, currency) }}</strong>
          </button>
        </section>

        <section v-if="picked.length" class="sh-card stack">
          <div class="form-grid">
            <UiField v-if="branches.length > 1" :label="$t('الفرع')" v-slot="x"><UiSelect :id="x.id" v-model="branchId" :options="branchOptions" /></UiField>
            <UiField :label="$t('اليوم')" v-slot="x"><UiInput :id="x.id" v-model="date" type="date" :min="minDate" :max="maxDate" /></UiField>
          </div>
          <UiField v-if="staff.length > 1" :label="$t('مع مين')" v-slot="x">
            <UiSelect :id="x.id" v-model="staffId" :options="[{ value: '', label: $t('أي حد فاضي') }, ...staff.map((s) => ({ value: s.id, label: s.name }))]" />
          </UiField>
          <span class="label">{{ $t('الأوقات المتاحة') }}</span>
          <UiSkeleton v-if="slotsBusy" :lines="2" />
          <p v-else-if="!slots.length" class="caption t-3">{{ $t('مفيش أوقات فاضية في اليوم ده. جرّب يوم تاني.') }}</p>
          <div v-else class="row wrap">
            <button v-for="s in slots" :key="s.at" type="button" class="chip mono ltr" :class="{ on: at === s.at }" @click="at = s.at">{{ fmtTime(s.at) }}</button>
          </div>
          <UiField :label="$t('ملاحظة للمحل')" v-slot="x"><UiInput :id="x.id" v-model="note" /></UiField>
          <div class="row between">
            <span class="stack" style="gap:0">
              <strong class="num">{{ fmtMoney(pickedTotal, currency) }}</strong>
              <span class="caption t-3">{{ $t('{0} دقيقة', [duration]) }}</span>
            </span>
            <UiButton variant="primary" icon="check" :loading="busy === 'book'" :disabled="!at" @click="book">{{ $t('أكّد الحجز') }}</UiButton>
          </div>
        </section>
      </template>
    </template>
  </div>
</template>
<script setup lang="ts">
import { computed, ref, watch } from 'vue';
import { UiBadge, UiButton, UiEmpty, UiField, UiInput, UiSelect, UiSkeleton, fmtDate, fmtMoney, fmtTime, toast } from '../../ui';
import { api, errText, qs as query } from '../../api';
import { shop, slug } from '../store';
import { t } from '../../i18n';

const APPT_STATUS: Record<string, string> = {
  booked: t('محجوز'), confirmed: t('مؤكد'), arrived: t('وصل'), in_progress: t('بيتعمل'),
  done: t('خلص'), no_show: t('ماجاش'), cancelled: t('اتلغى'),
};
const APPT_TONE: Record<string, any> = {
  booked: 'info', confirmed: 'info', arrived: 'warning', in_progress: 'warning',
  done: 'success', no_show: 'danger', cancelled: 'neutral',
};

const tab = ref('new');
const loading = ref(true); const slotsBusy = ref(false); const busy = ref('');
const services = ref<any[]>([]); const settings = ref<any>({ lead_minutes: 0, horizon_days: 30 });
const staff = ref<any[]>([]); const slots = ref<any[]>([]); const mine = ref<any[]>([]);
const picked = ref<string[]>([]); const branchId = ref(''); const staffId = ref(''); const at = ref(''); const note = ref('');
const date = ref(new Date().toISOString().slice(0, 10));

const currency = computed(() => shop.value?.currency || 'EGP');
const branches = computed(() => shop.value?.branches || []);
const branchOptions = computed(() => branches.value.map((b: any) => ({ value: b.id, label: b.name })));
const chosen = computed(() => services.value.filter((s) => picked.value.includes(s.product_id)));
const duration = computed(() => chosen.value.reduce((n, s) => n + Number(s.duration_minutes), 0));
const pickedTotal = computed(() => chosen.value.reduce((n, s) => n + Number(s.price), 0));
const minDate = computed(() => new Date(Date.now() + Number(settings.value.lead_minutes || 0) * 60000).toISOString().slice(0, 10));
const maxDate = computed(() => new Date(Date.now() + Number(settings.value.horizon_days || 30) * 86400000).toISOString().slice(0, 10));

function toggle(id: string) {
  const i = picked.value.indexOf(id);
  if (i >= 0) picked.value.splice(i, 1); else picked.value.push(id);
  at.value = '';
}
async function loadSlots() {
  at.value = '';
  if (!picked.value.length || !branchId.value || !date.value) { slots.value = []; return; }
  slotsBusy.value = true;
  try {
    const r = await api.get(`/api/v1/shop/${slug.value}/slots` + query({ branch_id: branchId.value, date: date.value, product_ids: picked.value.join(','), staff_id: staffId.value || undefined }));
    slots.value = r.slots; staff.value = r.staff;
  } catch (e) { slots.value = []; toast.error(errText(e)); } finally { slotsBusy.value = false; }
}
async function loadMine() {
  try { mine.value = (await api.get(`/api/v1/shop/${slug.value}/appointments`)).items; } catch { mine.value = []; }
}
async function book() {
  busy.value = 'book';
  try {
    const r = await api.post(`/api/v1/shop/${slug.value}/appointments`, {
      branch_id: branchId.value, starts_at: at.value, product_ids: picked.value,
      staff_id: staffId.value || null, note: note.value.trim() || null,
    });
    toast.success(t('تم الحجز — رقمه {0}', [r.appointment.code]));
    picked.value = []; at.value = ''; note.value = '';
    await loadMine(); tab.value = 'mine';
  } catch (e) { toast.error(errText(e)); } finally { busy.value = ''; }
}
async function cancel(a: any) {
  busy.value = a.id;
  try { await api.post(`/api/v1/shop/${slug.value}/appointments/${a.id}/cancel`, {}); toast.success(t('الحجز اتلغى')); await loadMine(); }
  catch (e) { toast.error(errText(e)); } finally { busy.value = ''; }
}
async function boot() {
  branchId.value = branches.value[0]?.id || '';
  try {
    const r = await api.get(`/api/v1/shop/${slug.value}/services`);
    services.value = r.services; settings.value = r.settings;
    if (date.value < minDate.value) date.value = minDate.value;
  } catch { services.value = []; } finally { loading.value = false; }
  await loadMine();
  if (mine.value.some((a: any) => a.status === 'booked' || a.status === 'confirmed')) tab.value = 'mine';
}
watch([picked, branchId, date, staffId], loadSlots, { deep: true });
boot();
</script>
<style>
.sb-svc{display:flex;align-items:center;gap:10px;width:100%;padding:10px 12px;background:var(--tile-2);border:1px solid var(--line);border-radius:var(--r-2);color:var(--ink);text-align:start}
.sb-svc.on{border-color:var(--brand);background:color-mix(in srgb, var(--brand) 12%, transparent)}
</style>
