<template>
  <div class="stack lg">
    <PageHeader :title="id ? $t('تعديل الروشتة') : $t('روشتة جديدة')" :description="$t('صوّرها، واكتب أدويتها وجرعة كل دوا. لو علاج شهري خليها مزمن، وهتيجيلك قبل ميعادها.')" :crumbs="[{ label: $t('الروشتات'), to: '/pharmacy/rx' }]" />
    <UiSkeleton v-if="loading" :lines="6" />
    <div v-else class="vh-grid">
      <div class="stack">
        <section class="panel">
          <div class="panel-head"><h2>{{ $t('الأدوية') }}</h2></div>
          <div class="panel-body stack">
            <ItemPicker :placeholder="$t('دوّر على الدوا بالاسم أو الباركود')" :exclude="lines.map((l) => l.variant_id)" @pick="add" />
            <p v-if="!lines.length" class="nf-none">{{ $t('ضيف الأدوية اللي في الروشتة.') }}</p>
            <ul class="tr-list">
              <li v-for="(l, i) in lines" :key="l.variant_id" class="tr-row rx-line">
                <span class="tr-main"><strong class="sm">{{ l.name }}</strong>
                  <UiInput v-model="l.dose" :placeholder="$t('الجرعة: قرص بعد الأكل 3 مرات')" :aria-label="$t('جرعة {0}', [l.name])" /></span>
                <UiInput v-model="l.qty" class="tr-input-num" inputmode="decimal" :aria-label="$t('الكمية من {0}', [l.name])" />
                <UiButton size="sm" variant="ghost" icon="close" :aria-label="$t('شيل {0}', [l.name])" @click="lines.splice(i, 1)" />
              </li>
            </ul>
          </div>
        </section>
        <section class="panel">
          <div class="panel-head"><h2>{{ $t('صورة الروشتة') }}</h2></div>
          <div class="panel-body stack">
            <div v-if="photo" class="rx-photo"><img :src="photo" :alt="$t('صورة الروشتة')" /></div>
            <label class="ui-btn secondary" style="width:max-content"><UiIcon name="camera" :size="16" />{{ photo ? $t('غيّر الصورة') : $t('صوّر الروشتة') }}<input type="file" accept="image/*" capture="environment" class="sr-only" @change="pickPhoto" /></label>
            <p class="caption t-3">{{ $t('الصورة بتفضل جوه الصيدلية بس، ومش بتظهر لحد برّه.') }}</p>
          </div>
        </section>
      </div>
      <aside class="stack">
        <section class="panel">
          <div class="panel-head"><h2>{{ $t('المريض') }}</h2></div>
          <div class="panel-body stack">
            <div v-if="cust" class="tr-sum" style="align-items:center"><strong class="grow">{{ cust.name }}</strong><span class="caption" dir="ltr">{{ cust.phone }}</span><UiButton size="sm" variant="ghost" icon="close" :aria-label="$t('غيّر')" @click="cust = null" /></div>
            <template v-else>
              <UiInput v-model="cq" icon="search" :placeholder="$t('دوّر على عميل')" @update:model-value="find" />
              <div v-if="found.length" class="tr-list qe-found"><button v-for="c in found" :key="c.id" type="button" class="tr-row link qe-pick" @click="choose(c)"><span class="grow sm">{{ c.name }}</span><span class="caption t-3" dir="ltr">{{ c.phone }}</span></button></div>
            </template>
            <UiField :label="$t('اسم المريض')" required><UiInput v-model="f.patient_name" /></UiField>
            <UiField :label="$t('موبايل للتذكير')"><UiInput v-model="f.phone" inputmode="tel" dir="ltr" /></UiField>
            <UiField :label="$t('الدكتور')"><UiInput v-model="f.doctor" /></UiField>
            <UiField :label="$t('تاريخ الروشتة')"><UiInput v-model="f.issued_on" type="date" /></UiField>
          </div>
        </section>
        <section class="panel">
          <div class="panel-head"><h2>{{ $t('الصرف') }}</h2></div>
          <div class="panel-body stack">
            <UiSwitch v-model="f.chronic" :label="$t('علاج مزمن بيتصرف كل فترة')" />
            <div v-if="f.chronic" class="stack" style="gap:6px">
              <span class="sm t-2">{{ $t('كل كام يوم؟') }}</span>
              <div class="vci-chips"><button v-for="n in [28, 30, 60, 90]" :key="n" type="button" class="bk-chip" :class="{ on: Number(f.refill_days) === n }" @click="f.refill_days = n">{{ $t('{0} يوم', [n]) }}</button></div>
              <UiInput v-model="f.refill_days" class="tr-input-num" inputmode="numeric" :aria-label="$t('عدد الأيام')" />
            </div>
            <UiField :label="$t('ملاحظات')"><UiTextarea v-model="f.notes" :rows="2" /></UiField>
            <UiButton variant="primary" icon="check" block :loading="busy" :disabled="!ready" @click="save">{{ id ? $t('احفظ') : $t('سجّل الروشتة') }}</UiButton>
          </div>
        </section>
      </aside>
    </div>
  </div>
</template>
<script setup lang="ts">
import { computed, onMounted, reactive, ref } from 'vue';
import { useRoute, useRouter } from 'vue-router';
import PageHeader from '../../shell/PageHeader.vue';
import ItemPicker from '../components/ItemPicker.vue';
import { UiButton, UiField, UiIcon, UiInput, UiSkeleton, UiSwitch, UiTextarea, toast } from '../../ui';
import { api, errText, qs } from '../../api';
import { t } from '../../i18n';
import { toNum } from '../contractors';
import { prepareImage } from '../../lib/image';
import '../bookings.css';
import '../nursery.css';
import '../day.css';
import '../trades.css';

/** A prescription: its medicines with doses, its photo, who it is for, and whether it comes back every month. */
const route = useRoute(); const router = useRouter();
const id = computed(() => (route.params.id && route.params.id !== 'new' ? String(route.params.id) : null));
const loading = ref(!!id.value); const busy = ref(false);
const lines = ref<any[]>([]); const cust = ref<any>(null); const cq = ref(''); const found = ref<any[]>([]);
const f = reactive<any>({ patient_name: '', phone: '', doctor: '', issued_on: '', chronic: false, refill_days: 30, notes: '' });
const mediaId = ref<string | null>(null); const photo = ref<string | null>(null);
function add(i: any) { lines.value.push({ variant_id: i.variant_id, name: i.name, qty: '1', dose: '' }); }
let ft: any = null;
function find() { clearTimeout(ft); ft = setTimeout(async () => { if (cq.value.trim().length < 2) { found.value = []; return; } try { found.value = (await api.get('/api/v1/customers' + qs({ q: cq.value.trim(), limit: 8 }))).items; } catch { found.value = []; } }, 250); }
function choose(c: any) { cust.value = c; found.value = []; cq.value = ''; if (!f.patient_name) f.patient_name = c.name; if (!f.phone) f.phone = c.phone || ''; }
async function pickPhoto(e: Event) {
  const file = (e.target as HTMLInputElement).files?.[0]; if (!file) return;
  busy.value = true;
  try { const blob = await prepareImage(file, 2400); const r = await api.upload('/api/v1/pharmacy/prescriptions/photo', blob, file.name); mediaId.value = r.media_id; photo.value = URL.createObjectURL(blob); toast.success(t('الصورة اتحفظت')); }
  catch (err) { toast.error(errText(err)); } finally { busy.value = false; (e.target as HTMLInputElement).value = ''; }
}
const ready = computed(() => lines.value.some((l) => toNum(l.qty) > 0) && f.patient_name.trim().length >= 2 && (!f.chronic || toNum(f.refill_days) >= 5) && !busy.value);
async function save() {
  busy.value = true;
  const body = { customer_id: cust.value?.id || null, patient_name: f.patient_name.trim(), phone: f.phone.trim() || null, doctor: f.doctor.trim() || null, issued_on: f.issued_on || null,
    items: lines.value.filter((l) => toNum(l.qty) > 0).map((l) => ({ variant_id: l.variant_id, qty: toNum(l.qty), dose: l.dose.trim() || null })), media_id: mediaId.value, chronic: f.chronic, refill_days: f.chronic ? Math.round(toNum(f.refill_days)) : null, notes: f.notes.trim() || null };
  try {
    const r = id.value ? await api.put(`/api/v1/pharmacy/prescriptions/${id.value}`, body) : await api.post('/api/v1/pharmacy/prescriptions', body);
    toast.success(id.value ? t('الروشتة اتحفظت') : t('الروشتة {0} اتسجلت', [r.code]));
    router.push(`/pharmacy/rx/${r.id}`);
  } catch (e) { toast.error(errText(e)); } finally { busy.value = false; }
}
onMounted(async () => {
  if (!id.value) return;
  try {
    const r = await api.get(`/api/v1/pharmacy/prescriptions/${id.value}`);
    Object.assign(f, { patient_name: r.patient_name, phone: r.phone || '', doctor: r.doctor || '', issued_on: r.issued_on || '', chronic: r.chronic, refill_days: r.refill_days || 30, notes: r.notes || '' });
    if (r.customer_id) cust.value = { id: r.customer_id, name: r.customer_name, phone: r.customer_phone };
    lines.value = r.items.map((i: any) => ({ variant_id: i.variant_id, name: i.name, qty: String(i.qty), dose: i.dose || '' }));
    if (r.media_id) photo.value = `/api/v1/pharmacy/photos/${r.media_id}/md`;
  } catch (e) { toast.error(errText(e)); } finally { loading.value = false; }
});
</script>
<style>
.vci-chips{display:flex;flex-wrap:wrap;gap:8px}
.qe-found{border:1px solid var(--line);border-radius:var(--r-2);max-height:240px;overflow:auto}
.qe-pick{width:100%;background:none;border:0;font:inherit;text-align:start}
.rx-line .tr-main{gap:6px}
.rx-photo{border:1px solid var(--line);border-radius:var(--r-2);overflow:hidden;background:var(--tile-2);max-height:420px;display:flex;justify-content:center}
.rx-photo img{max-width:100%;max-height:420px;object-fit:contain;display:block}
</style>
