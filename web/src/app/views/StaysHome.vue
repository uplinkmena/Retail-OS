<template>
  <div class="stack lg">
    <PageHeader :title="$t('الوحدات النهارده')" :description="d ? dayText(d.today, true) : ''">
      <template #actions>
        <UiButton variant="outline" icon="calendar" to="/stays/calendar">{{ $t('التقويم') }}</UiButton>
        <UiButton variant="outline" icon="file" to="/stays/register">{{ $t('سجل النزلاء') }}</UiButton>
      </template>
    </PageHeader>
    <UiEmpty v-if="d && !d.units.length" icon="bed" :title="$t('ضيف الوحدات')" :text="$t('الشقق أو الأوض بسعر الليلة والتأمين، وكل وحدة بكودها.')">
      <UiButton v-if="can('rental.manage')" variant="primary" icon="plus" to="/stays/setup">{{ $t('إعداد الوحدات') }}</UiButton>
    </UiEmpty>
    <dl class="vh-sum" :aria-busy="!d">
      <div><dt>{{ $t('الإشغال') }}</dt><dd>{{ d ? d.counts.occupancy_pct + '٪' : '–' }}<span class="bh-dd2">{{ d ? $t('{0} من {1} وحدة', [d.counts.occupied, d.counts.units]) : '' }}</span></dd></div>
      <div><dt>{{ $t('داخلين النهارده') }}</dt><dd :class="{ 't-warn': d?.counts.arriving }">{{ d ? d.counts.arriving : '–' }}</dd></div>
      <div><dt>{{ $t('خارجين النهارده') }}</dt><dd>{{ d ? d.counts.leaving : '–' }}</dd></div>
      <div><dt>{{ $t('متأخرين في الخروج') }}</dt><dd :class="{ 't-bad': d?.counts.late }">{{ d ? d.counts.late : '–' }}</dd></div>
      <div><dt>{{ $t('محتاجة تنضيف') }}</dt><dd :class="{ 't-warn': d?.counts.dirty }">{{ d ? d.counts.dirty : '–' }}</dd></div>
    </dl>
    <div class="sh-grid">
      <button v-for="u in d?.units || []" :key="u.id" type="button" class="sh-unit" :class="u.state" @click="open(u)">
        <span class="row" style="gap:6px;align-items:center;width:100%"><strong class="sh-code grow">{{ u.code }}</strong><span class="sh-clean" :class="u.clean_state">{{ CLEAN()[u.clean_state] }}</span></span>
        <span class="caption t-2">{{ u.item_name }}</span>
        <span class="sh-state">{{ STATE()[u.state] }}</span>
        <span v-if="u.stay" class="caption">{{ u.stay.guest }}، {{ $t('خروج {0}', [dayText(u.stay.to)]) }}</span>
        <span v-else-if="u.arriving" class="caption">{{ u.arriving.guest }}، {{ $t('{0} ليلة', [u.arriving.nights]) }}</span>
        <span v-else-if="u.tomorrow" class="caption t-3">{{ $t('بكرة: {0}', [u.tomorrow.guest]) }}</span>
      </button>
    </div>

    <UiDrawer :open="!!sel" :title="sel ? `${sel.code} — ${sel.item_name}` : ''" :subtitle="sel ? STATE()[sel.state] : ''" width="560px" @close="sel = null">
      <div v-if="sel" class="stack">
        <div class="row" style="gap:6px;flex-wrap:wrap">
          <span class="sm t-2 grow">{{ $t('التنضيف') }}</span>
          <button v-for="k in ['dirty', 'cleaning', 'clean']" :key="k" type="button" class="bk-chip" :class="{ on: sel.clean_state === k }" :disabled="!can('stay.clean')" @click="clean(k)">{{ CLEAN()[k] }}</button>
        </div>
        <template v-if="sel.stay">
          <div class="tr-card"><strong>{{ sel.stay.guest }}</strong><span class="caption t-2">{{ sel.stay.code }}، {{ $t('{0} ليلة من {1} لـ {2}', [sel.stay.nights, dayText(sel.stay.from), dayText(sel.stay.to)]) }}، {{ $t('{0} نزيل', [sel.stay.guests]) }}</span>
            <a v-if="sel.stay.phone" :href="`tel:${sel.stay.phone}`" class="caption" dir="ltr">{{ sel.stay.phone }}</a></div>
          <template v-if="can('stay.desk')">
            <UiField :label="$t('تلفيات (لو فيه)')"><UiInput v-model="out.damage" inputmode="decimal" placeholder="0" /></UiField>
            <UiField v-if="toNum(out.damage) > 0" :label="$t('إيه اللي باظ')"><UiInput v-model="out.note" /></UiField>
            <UiSwitch v-if="sel.state === 'late'" v-model="out.waive" :label="$t('سامحه في التأخير')" />
            <UiButton variant="primary" icon="logout" block :loading="busy" @click="checkout">{{ $t('تسجيل خروج') }}</UiButton>
          </template>
        </template>
        <template v-else-if="sel.arriving">
          <div class="tr-card"><strong>{{ sel.arriving.guest }}</strong><span class="caption t-2">{{ sel.arriving.code }}، {{ $t('{0} ليلة', [sel.arriving.nights]) }}، {{ $t('الحساب {0}، اتدفع {1}', [fmtMoney(sel.arriving.total, cur), fmtMoney(sel.arriving.paid, cur)]) }}</span></div>
          <template v-if="can('stay.desk')">
            <span class="sm t-2">{{ $t('النزلاء (البطاقة أو الباسبور)') }}</span>
            <div v-for="(g, i) in guests" :key="i" class="sh-guest">
              <UiInput v-model="g.name" :placeholder="$t('الاسم')" :aria-label="$t('اسم النزيل')" />
              <UiSelect v-model="g.id_kind" :options="[{ value: 'national', label: $t('بطاقة') }, { value: 'passport', label: $t('باسبور') }]" />
              <UiInput v-model="g.id_number" dir="ltr" inputmode="numeric" :placeholder="g.id_kind === 'national' ? '14 رقم' : 'A1234567'" :aria-label="$t('رقم الإثبات')" />
              <UiButton size="sm" variant="ghost" icon="close" :aria-label="$t('شيل النزيل')" :disabled="guests.length < 2" @click="guests.splice(i, 1)" />
            </div>
            <div><UiButton size="sm" variant="outline" icon="plus" @click="guests.push({ name: '', id_kind: 'national', id_number: '' })">{{ $t('نزيل تاني') }}</UiButton></div>
            <div class="tr-grid2">
              <UiField :label="$t('الباقي')"><UiInput :model-value="String(rest)" disabled /></UiField>
              <UiField :label="$t('التأمين')"><UiInput v-model="secu" inputmode="decimal" /></UiField>
            </div>
            <UiField v-if="registers.length > 1" :label="$t('الخزنة')"><UiSelect v-model="registerId" :options="registers.map((r: any) => ({ value: r.id, label: r.name }))" /></UiField>
            <UiButton variant="primary" icon="key" block :loading="busy" :disabled="!registerId || !guests.some((g) => g.name.trim() && g.id_number.trim())" @click="checkin">{{ $t('تسجيل دخول') }}</UiButton>
          </template>
        </template>
        <template v-else-if="can('rental.book') && sel.state === 'free'">
          <span class="sm t-2">{{ $t('حجز جديد للوحدة دي') }}</span>
          <div class="tr-grid2">
            <UiField :label="$t('الدخول')"><UiInput v-model="bk.from" type="date" :min="d.today" /></UiField>
            <UiField :label="$t('الخروج')"><UiInput v-model="bk.to" type="date" :min="bk.from" /></UiField>
            <UiField :label="$t('اسم الضيف')"><UiInput v-model="bk.name" /></UiField>
            <UiField :label="$t('الموبايل')"><UiInput v-model="bk.phone" inputmode="tel" dir="ltr" /></UiField>
          </div>
          <p class="caption t-2" style="margin:0">{{ nights > 0 ? $t('{0} ليلة × {1} = {2}', [nights, fmtNum(sel.price), fmtMoney(nights * sel.price, cur)]) : $t('اختار يوم خروج بعد الدخول') }}</p>
          <UiButton variant="primary" icon="check" block :loading="busy" :disabled="nights <= 0 || bk.name.trim().length < 2" @click="book">{{ $t('احجز') }}</UiButton>
        </template>
      </div>
    </UiDrawer>
  </div>
</template>
<script setup lang="ts">
import { computed, onBeforeUnmount, onMounted, reactive, ref } from 'vue';
import PageHeader from '../../shell/PageHeader.vue';
import { UiButton, UiDrawer, UiEmpty, UiField, UiInput, UiSelect, UiSwitch, fmtMoney, fmtNum, toast } from '../../ui';
import { api, errText } from '../../api';
import { can, me } from '../session';
import { t } from '../../i18n';
import { addDays, dayText } from '../bookings';
import { toNum } from '../contractors';
import '../bookings.css';
import '../nursery.css';
import '../day.css';
import '../trades.css';

/** Today in every unit: occupied, arriving, leaving, late, free — and clean or not; a tap books, checks in with the guests' IDs, or checks out. */
const cur = computed(() => me.value?.tenant.currency || 'EGP');
const STATE = () => ({ occupied: t('مشغولة'), leaving: t('خارج النهارده'), late: t('متأخر في الخروج'), arriving: t('داخل النهارده'), free: t('فاضية'), maintenance: t('صيانة') } as Record<string, string>);
const CLEAN = () => ({ clean: t('نضيفة'), dirty: t('محتاجة تنضيف'), cleaning: t('بتتنضف') } as Record<string, string>);
const d = ref<any>(null); const sel = ref<any>(null); const busy = ref(false);
async function load() { try { d.value = await api.get('/api/v1/stays/board'); if (sel.value) sel.value = d.value.units.find((u: any) => u.id === sel.value.id) || null; } catch (e) { if (!d.value) toast.error(errText(e)); } }
const guests = ref<any[]>([]); const secu = ref(''); const out = reactive({ damage: '', note: '', waive: false }); const bk = reactive({ from: '', to: '', name: '', phone: '' });
const registers = ref<any[]>([]); const registerId = ref('');
const rest = computed(() => (sel.value?.arriving ? Math.max(0, sel.value.arriving.total - sel.value.arriving.paid) : 0));
const nights = computed(() => (bk.from && bk.to ? Math.round((Date.parse(bk.to) - Date.parse(bk.from)) / 86400000) : 0));
function open(u: any) {
  sel.value = u; guests.value = [{ name: u.arriving?.guest || '', id_kind: 'national', id_number: '' }]; secu.value = '';
  Object.assign(out, { damage: '', note: '', waive: false }); Object.assign(bk, { from: d.value.today, to: addDays(d.value.today, 1), name: '', phone: '' });
}
async function act(fn: () => Promise<any>, ok: string) { busy.value = true; try { await fn(); toast.success(ok); await load(); } catch (e) { toast.error(errText(e)); } finally { busy.value = false; } }
const clean = (k: string) => act(() => api.post(`/api/v1/stays/units/${sel.value.id}/clean`, { state: k }), t('اتحفظ'));
const checkin = () => act(() => api.post(`/api/v1/stays/${sel.value.arriving.id}/check-in`, { register_id: registerId.value, guests: guests.value.filter((g) => g.name.trim() && g.id_number.trim()).map((g) => ({ name: g.name.trim(), id_kind: g.id_kind, id_number: g.id_number.trim() })),
  rest: rest.value > 0 ? [{ method: 'cash', amount: rest.value }] : [], security: toNum(secu.value), security_method: 'cash' }), t('اتسجل الدخول'));
const checkout = () => act(() => api.post(`/api/v1/stays/${sel.value.stay.id}/check-out`, { register_id: registerId.value || null, damage: toNum(out.damage), damage_note: out.note || null, waive_late: out.waive }), t('اتسجل الخروج، والوحدة محتاجة تنضيف'));
const book = () => act(() => api.post('/api/v1/rental/orders', { unit_ids: [sel.value.id], starts_on: bk.from, ends_on: bk.to, customer_label: bk.name.trim(), phone: bk.phone.trim() || null }), t('اتحجزت'));
let poll: any = null;
onMounted(async () => {
  load(); poll = setInterval(load, 60000);
  try { registers.value = (await api.get('/api/v1/pos/boot')).registers || []; registerId.value = registers.value.find((r: any) => r.open_shifts > 0)?.id || registers.value[0]?.id || ''; } catch { registers.value = []; }
});
onBeforeUnmount(() => clearInterval(poll));
</script>
<style>
.bh-dd2{display:block;font-size:var(--fs-sm);font-weight:400;color:var(--ink-2)}
.sh-grid{display:grid;grid-template-columns:repeat(auto-fill,minmax(190px,1fr));gap:12px}
.sh-unit{display:flex;flex-direction:column;gap:4px;align-items:flex-start;text-align:start;padding:14px;border-radius:var(--r-3);border:1px solid var(--line);background:var(--tile);color:var(--ink);font:inherit;cursor:pointer;min-height:120px;border-inline-start:5px solid var(--line-strong)}
.sh-unit:focus-visible{outline:3px solid var(--brand);outline-offset:2px}
.sh-unit.occupied{border-inline-start-color:var(--brand)}
.sh-unit.arriving{border-inline-start-color:var(--warn)}
.sh-unit.leaving{border-inline-start-color:#0E7490}
.sh-unit.late{border-inline-start-color:var(--bad);background:color-mix(in srgb,var(--bad) 6%,var(--tile))}
.sh-unit.free{border-inline-start-color:var(--ok)}
.sh-code{font-family:var(--display);font-size:var(--fs-h3)}
.sh-state{font-weight:700;font-size:var(--fs-sm)}
.sh-clean{font-size:var(--fs-caption);padding:2px 8px;border-radius:var(--r-pill);background:color-mix(in srgb,var(--ok) 14%,transparent);color:var(--ok)}
.sh-clean.dirty{background:color-mix(in srgb,var(--warn) 16%,transparent);color:var(--warn)}
.sh-clean.cleaning{background:var(--tile-2);color:var(--ink-2)}
.sh-guest{display:grid;grid-template-columns:1.4fr .8fr 1.2fr auto;gap:6px;align-items:center}
@media (max-width:640px){.sh-guest{grid-template-columns:1fr 1fr}.sh-guest>*:first-child{grid-column:1 / -1}}
</style>
