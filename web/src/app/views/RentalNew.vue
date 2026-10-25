<template>
  <div class="stack lg">
    <PageHeader :title="$t('حجز تأجير جديد')" :description="$t('اختار الأيام الأول، وبعدين القطع الفاضية فيها.')" :crumbs="[{ label: $t('حجوزات التأجير'), to: '/rentals' }]" />

    <div class="bk-grid">
      <div class="stack lg">
        <section class="panel">
          <div class="panel-head"><h2>{{ $t('1. الأيام') }}</h2></div>
          <div class="panel-body stack">
            <div class="form-grid">
              <UiField :label="$t('يوم الاستلام')" :hint="f.starts_on ? dayText(f.starts_on, true) : ''" v-slot="x"><UiInput :id="x.id" v-model="f.starts_on" type="date" dir="ltr" /></UiField>
              <UiField :label="$t('يوم الرجوع')" :hint="f.ends_on ? dayText(f.ends_on, true) : ''" v-slot="x"><UiInput :id="x.id" v-model="f.ends_on" type="date" dir="ltr" /></UiField>
              <UiField :label="$t('يوم البروفة (اختياري)')" :hint="f.fitting_on ? dayText(f.fitting_on, true) : $t('بيوصله تذكير قبلها بيوم')" v-slot="x"><UiInput :id="x.id" v-model="f.fitting_on" type="date" dir="ltr" /></UiField>
            </div>
            <UiAlert v-if="badDays" tone="warning">{{ badDays }}</UiAlert>
            <span v-else-if="days" class="caption t-2">{{ $t('{0} يوم', [days]) }}</span>
          </div>
        </section>

        <section class="panel">
          <div class="panel-head"><h2>{{ $t('2. القطع') }}</h2>
            <UiInput v-model="iq" icon="search" :placeholder="$t('دوّر على قطعة')" style="width:200px" :aria-label="$t('بحث')" /></div>
          <div class="panel-body stack">
            <UiSkeleton v-if="loadingFree" :lines="5" />
            <UiEmpty v-else-if="!groups.length" icon="shirt" :title="$t('مفيش قطع')" :text="can('rental.manage') ? $t('ضيف القطع ومقاساتها من «قطع التأجير».') : ''" />
            <article v-for="g in groups" :key="g.item_id" class="rn-item">
              <img v-if="g.photo_url" :src="g.photo_url" alt="" class="rn-photo" />
              <div v-else class="rn-photo rn-ph"><UiIcon name="shirt" :size="22" /></div>
              <div class="grow stack sm-gap" style="min-width:0">
                <div class="row between" style="gap:8px"><strong class="sm">{{ g.item }}</strong><span class="caption t-2 num">{{ g.pricing === 'per_day' ? $t('{0} لليوم', [fmtMoney(g.price, cur)]) : fmtMoney(g.price, cur) }}</span></div>
                <div class="rn-units">
                  <button v-for="u in g.units" :key="u.id" type="button" class="rn-unit" :class="{ on: picked.has(u.id), off: !u.free }" :disabled="!u.free" :aria-pressed="picked.has(u.id)"
                    :title="u.free ? u.code : u.status !== 'available' ? $t('صيانة') : $t('محجوزة')" @click="toggle(u.id)">
                    <strong>{{ u.size || '—' }}</strong><span v-if="u.color">{{ u.color }}</span>
                    <span class="caption">{{ u.free ? u.code : u.status !== 'available' ? $t('صيانة') : $t('محجوزة') }}</span>
                  </button>
                </div>
              </div>
            </article>
          </div>
        </section>

        <section class="panel">
          <div class="panel-head"><h2>{{ $t('3. العميل') }}</h2></div>
          <div class="panel-body stack">
            <div v-if="can('customer.view')" class="stack sm-gap">
              <UiInput v-model="cq" icon="search" :placeholder="$t('دوّر على عميل قديم بالاسم أو الموبايل')" :aria-label="$t('بحث عن عميل')" />
              <div v-if="hits.length" class="bk-hits"><button v-for="h in hits" :key="h.id" type="button" @click="pick(h)"><strong class="sm grow">{{ h.name }}</strong><span class="caption mono ltr t-3">{{ h.phone }}</span></button></div>
            </div>
            <div class="form-grid">
              <UiField :label="$t('الاسم')" v-slot="x"><UiInput :id="x.id" v-model="f.customer_label" /></UiField>
              <UiField :label="$t('الموبايل')" :hint="$t('عليه بتوصل رسايل الاستلام والرجوع')" v-slot="x"><UiInput :id="x.id" v-model="f.phone" dir="ltr" inputmode="tel" /></UiField>
              <UiField :label="$t('خصم')" v-slot="x"><UiInput :id="x.id" v-model="f.discount" type="number" dir="ltr" /></UiField>
            </div>
            <UiField :label="$t('ملاحظات')" :hint="$t('تعديلات مطلوبة، مقاسات، أي حاجة')" v-slot="x"><UiTextarea :id="x.id" v-model="f.notes" :rows="3" /></UiField>
          </div>
        </section>
      </div>

      <aside class="bk-side stack">
        <section class="panel">
          <div class="panel-head"><h2>{{ $t('الحساب') }}</h2><UiIcon v-if="quoting" name="spinner" :size="16" class="spin t-3" /></div>
          <div class="panel-body stack">
            <p v-if="!qt" class="sm t-3" style="margin:0">{{ $t('اختار الأيام والقطع عشان يظهر السعر.') }}</p>
            <template v-else>
              <div class="bk-lines">
                <div v-for="l in qt.lines" :key="l.unit_id" class="bk-line"><span class="grow">{{ l.name }}<span v-if="l.size" class="t-3"> ({{ l.size }})</span><span v-if="l.pricing === 'per_day'" class="t-3 num"> × {{ l.days }}</span></span><span class="num">{{ fmtMoney(l.amount, cur) }}</span></div>
              </div>
              <div v-if="qt.discount > 0" class="bk-sum sm"><span>{{ $t('خصم') }}</span><span class="num t-ok">− {{ fmtMoney(qt.discount, cur) }}</span></div>
              <div class="bk-sum big"><span>{{ $t('الإيجار') }}</span><span class="num">{{ fmtMoney(qt.total, cur) }}</span></div>
              <div class="bk-sum sm t-2"><span>{{ $t('العربون ({0}%)', [setup?.settings.deposit_pct ?? 0]) }}</span><span class="num">{{ fmtMoney(qt.deposit, cur) }}</span></div>
              <div class="bk-sum sm t-2"><span>{{ $t('تأمين وقت الاستلام') }}</span><span class="num">{{ fmtMoney(qt.security, cur) }}</span></div>
            </template>
            <UiButton variant="primary" icon="check" block :disabled="!ready" :loading="saving" @click="save">{{ $t('احجز') }}</UiButton>
            <p class="caption t-3" style="margin:0">{{ $t('القطع بتتحجز للأيام دي + أيام التنضيف بعدها.') }}</p>
          </div>
        </section>
      </aside>
    </div>
  </div>
</template>
<script setup lang="ts">
import { computed, onMounted, reactive, ref, watch } from 'vue';
import { useRouter } from 'vue-router';
import PageHeader from '../../shell/PageHeader.vue';
import { UiAlert, UiButton, UiEmpty, UiField, UiIcon, UiInput, UiSkeleton, UiTextarea, fmtMoney, storeDay, toast } from '../../ui';
import { api, errText, qs } from '../../api';
import { can, me } from '../session';
import { t } from '../../i18n';
import { addDays, dayText, daysBetween } from '../bookings';
import '../bookings.css';

/** A new rental: days first (so only free pieces can be picked), then the pieces by size, then the customer. */
const router = useRouter();
const cur = computed(() => me.value?.tenant.currency || 'EGP');
const tz = computed(() => me.value?.tenant.timezone || 'Africa/Cairo');
const today = computed(() => storeDay(tz.value));
const setup = ref<any>(null);
const f = reactive({ starts_on: addDays(today.value, 1), ends_on: addDays(today.value, 3), fitting_on: '', customer_id: '', customer_label: '', phone: '', discount: '', notes: '' });
const days = computed(() => (f.starts_on && f.ends_on ? Math.max(1, daysBetween(f.starts_on, f.ends_on)) : 0));
const badDays = computed(() => {
  if (!f.starts_on || !f.ends_on) return t('اختار يوم الاستلام ويوم الرجوع');
  if (f.starts_on < today.value) return t('يوم الاستلام عدّى');
  if (f.ends_on < f.starts_on) return t('يوم الرجوع قبل يوم الاستلام');
  if (f.fitting_on && f.fitting_on > f.starts_on) return t('البروفة لازم تكون قبل الاستلام');
  return '';
});

/* what is free those days */
const free = ref<any[]>([]); const loadingFree = ref(false); const picked = reactive(new Set<string>()); const iq = ref('');
let fseq = 0;
async function loadFree() {
  if (!f.starts_on || !f.ends_on || f.ends_on < f.starts_on) { free.value = []; return; }
  const my = ++fseq; loadingFree.value = true;
  try { const r = await api.get(`/api/v1/rental/free${qs({ from: f.starts_on, to: f.ends_on })}`); if (my === fseq) { free.value = r.items; for (const id of [...picked]) if (!r.items.find((u: any) => u.id === id && u.free)) picked.delete(id); } }
  catch (e) { toast.error(errText(e)); } finally { if (my === fseq) loadingFree.value = false; }
}
const groups = computed(() => {
  const m = new Map<string, any>(); const needle = iq.value.trim().toLowerCase();
  for (const u of free.value) {
    if (needle && !`${u.item} ${u.category || ''} ${u.code} ${u.size || ''} ${u.color || ''}`.toLowerCase().includes(needle)) continue;
    if (!m.has(u.item_id)) m.set(u.item_id, { item_id: u.item_id, item: u.item, price: u.price, pricing: u.pricing, photo_url: u.photo_url, units: [] });
    m.get(u.item_id).units.push(u);
  }
  return [...m.values()];
});
function toggle(id: string) { if (picked.has(id)) picked.delete(id); else picked.add(id); }
watch(() => [f.starts_on, f.ends_on], loadFree);

/* the price */
const qt = ref<any>(null); const quoting = ref(false); let qseq = 0; let qtimer: any = null;
async function requote() {
  if (!picked.size || badDays.value) { qt.value = null; return; }
  const my = ++qseq; quoting.value = true;
  try { const r = await api.post('/api/v1/rental/quote', { unit_ids: [...picked], starts_on: f.starts_on, ends_on: f.ends_on, discount: Number(f.discount) || 0 }); if (my === qseq) qt.value = r; }
  catch (e) { if (my === qseq) { qt.value = null; toast.error(errText(e)); } } finally { if (my === qseq) quoting.value = false; }
}
watch(() => [picked.size, [...picked].join(), f.starts_on, f.ends_on, f.discount], () => { clearTimeout(qtimer); qtimer = setTimeout(requote, 250); });

/* the customer */
const cq = ref(''); const hits = ref<any[]>([]); let ctimer: any = null;
watch(cq, (v) => {
  clearTimeout(ctimer);
  if (v.trim().length < 2) { hits.value = []; return; }
  ctimer = setTimeout(async () => { try { hits.value = (await api.get(`/api/v1/customers/search${qs({ q: v.trim() })}`)).items; } catch { hits.value = []; } }, 250);
});
function pick(h: any) { f.customer_id = h.id; f.customer_label = h.name; f.phone = h.phone || ''; hits.value = []; cq.value = ''; }

const ready = computed(() => !!qt.value && !badDays.value && f.customer_label.trim().length >= 2 && !quoting.value);
const saving = ref(false);
async function save() {
  saving.value = true;
  try {
    const r = await api.post('/api/v1/rental/orders', { unit_ids: [...picked], starts_on: f.starts_on, ends_on: f.ends_on, fitting_on: f.fitting_on || null, discount: Number(f.discount) || 0,
      customer_id: f.customer_id || null, customer_label: f.customer_label.trim(), phone: f.phone.trim() || null, notes: f.notes.trim() || null });
    toast.success(t('اتحجز — رقم الحجز {0}', [r.code])); router.push(`/rentals/${r.id}`);
  } catch (e) { toast.error(errText(e)); await loadFree(); } finally { saving.value = false; }
}
onMounted(async () => { try { setup.value = await api.get('/api/v1/rental/setup'); } catch { /* the deposit % can wait */ } loadFree(); });
</script>
<style>
.rn-item{display:flex;gap:14px;padding:12px;border:1px solid var(--line);border-radius:var(--r-3)}
.rn-photo{width:72px;height:96px;border-radius:var(--r-2);object-fit:cover;flex:none}
.rn-ph{display:grid;place-items:center;background:var(--tile-2);color:var(--ink-3)}
</style>
