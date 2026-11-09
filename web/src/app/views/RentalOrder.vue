<template>
  <div class="stack lg">
    <UiSkeleton v-if="!d" :lines="10" />
    <template v-else>
      <PageHeader :title="o.customer_label" :description="$t('من {0} لـ {1}', [dayText(o.starts_on, true), dayText(o.ends_on, true)])" :crumbs="[{ label: stay ? $t('حجوزات الوحدات') : $t('حجوزات التأجير'), to: '/rentals' }, { label: o.code }]">
        <template #status><UiBadge :tone="late ? 'danger' : RENTAL_TONE[o.status]" dot>{{ late ? $t('متأخر {0} يوم', [lateDays]) : RENTAL_STATUS()[o.status] }}</UiBadge></template>
        <template #actions><UiButton icon="printer" :to="`/rentals/${o.id}/contract`">{{ $t('الإيصال') }}</UiButton></template>
      </PageHeader>

      <UiAlert v-if="o.status === 'request'" tone="info">{{ $t('ده طلب من التطبيق — اختار القطعة اللي هتطلع واحجزها، أو كلّم العميل لو مفيش.') }}</UiAlert>
      <UiAlert v-else-if="o.status === 'reserved' && o.starts_on <= today" tone="success">{{ stay ? $t('ميعاد الدخول جه. سجّل الدخول من شاشة «الوحدات النهارده» وبطايق النزلاء معاك.') : $t('ميعاد الاستلام جه — اضغط «تسليم» لما العميل ييجي.') }}</UiAlert>
      <UiAlert v-else-if="late" tone="danger">{{ stay ? $t('كان المفروض يخرج {0}. كل ليلة زيادة بتتحسب عند الخروج.', [dayText(o.ends_on, true)]) : $t('كان المفروض يرجع {0}. كل يوم تأخير بيتحسب عند الرجوع.', [dayText(o.ends_on, true)]) }}</UiAlert>
      <UiAlert v-else-if="o.status === 'cancelled'" tone="neutral">{{ $t('اتلغى: {0}', [o.cancelled_reason || '—']) }}</UiAlert>

      <div class="bk-grid">
        <div class="stack lg">
          <section class="panel">
            <div class="panel-head"><h2>{{ stay ? $t('وحدات الحجز') : $t('قطع الحجز') }}</h2><span class="caption t-3">{{ $t(stay ? '{0} ليلة' : '{0} يوم', [o.lines[0]?.days || 1]) }}</span></div>
            <div class="panel-body flush">
              <div v-for="l in o.lines" :key="l.unit_id" class="nf-row">
                <span class="grow stack" style="gap:0"><strong class="sm">{{ l.name }}<span v-if="l.size" class="t-2"> — {{ $t('مقاس {0}', [l.size]) }}</span><span v-if="l.color" class="t-3"> · {{ l.color }}</span></strong>
                  <span class="caption t-3"><span class="mono ltr">{{ l.code }}</span><template v-if="l.late_fee"> · {{ $t('غرامة التأخير {0} لليوم', [fmtMoney(l.late_fee, cur)]) }}</template></span></span>
                <span class="num">{{ fmtMoney(l.amount, cur) }}</span>
              </div>
              <div v-if="o.discount > 0" class="nf-row"><span class="grow sm">{{ $t('خصم') }}</span><span class="num t-ok">− {{ fmtMoney(o.discount, cur) }}</span></div>
              <div class="nf-row"><strong class="grow">{{ $t('الإيجار') }}</strong><strong class="num">{{ fmtMoney(o.total, cur) }}</strong></div>
            </div>
          </section>

          <section class="panel">
            <div class="panel-head"><h2>{{ $t('التفاصيل') }}</h2></div>
            <div class="panel-body">
              <dl class="kv">
                <dt>{{ $t('رقم الحجز') }}</dt><dd class="mono ltr">{{ o.code }}</dd>
                <dt>{{ $t('العميل') }}</dt><dd>{{ o.customer_label }}<template v-if="o.phone"> · <a :href="`tel:${o.phone}`" class="mono ltr">{{ o.phone }}</a></template></dd>
                <dt>{{ $t('الاستلام') }}</dt><dd>{{ dayText(o.starts_on, true) }}<template v-if="o.handed_at"> — {{ $t('اتسلّم {0} ({1})', [stamp(o.handed_at), o.handed_by]) }}</template></dd>
                <dt>{{ $t('الرجوع') }}</dt><dd>{{ dayText(o.ends_on, true) }}<template v-if="o.returned_at"> — {{ $t('رجع {0} ({1})', [stamp(o.returned_at), o.returned_by]) }}</template></dd>
                <dt v-if="o.fitting_on">{{ $t('البروفة') }}</dt><dd v-if="o.fitting_on">{{ dayText(o.fitting_on, true) }}</dd>
                <dt v-if="o.late_days">{{ $t('أيام التأخير') }}</dt><dd v-if="o.late_days" class="num">{{ o.late_days }}</dd>
                <dt v-if="o.damage">{{ $t('تلف') }}</dt><dd v-if="o.damage">{{ fmtMoney(o.damage, cur) }}<template v-if="o.damage_note"> — {{ o.damage_note }}</template></dd>
                <dt v-if="o.notes">{{ $t('ملاحظات') }}</dt><dd v-if="o.notes" style="white-space:pre-wrap">{{ o.notes }}</dd>
              </dl>
            </div>
          </section>
        </div>

        <aside class="bk-side stack">
          <section class="panel">
            <div class="panel-head"><h2>{{ $t('الفلوس') }}</h2></div>
            <div class="panel-body stack">
              <div class="bk-sum"><span class="sm t-2">{{ $t('الإيجار') }}</span><strong class="num">{{ fmtMoney(o.total, cur) }}</strong></div>
              <div class="bk-sum"><span class="sm t-2">{{ o.sale_id ? $t('اتدفع') : $t('عربون') }}</span><strong class="num t-ok">{{ fmtMoney(o.sale_id ? o.total : o.paid, cur) }}</strong></div>
              <div v-if="!o.sale_id && o.status !== 'cancelled'" class="bk-sum big"><span>{{ $t('الباقي') }}</span><span class="num" :class="o.left > 0 ? 't-bad' : 't-ok'">{{ fmtMoney(o.left, cur) }}</span></div>
              <div v-if="o.security_held > 0 || o.security_required > 0" class="rt-sec">
                <div class="bk-sum sm"><span>{{ $t('التأمين') }}</span><span class="num">{{ o.security_held > 0 ? fmtMoney(o.security_held, cur) : $t('{0} وقت الاستلام', [fmtMoney(o.security_required, cur)]) }}</span></div>
                <div v-if="o.security_kept > 0" class="bk-sum sm"><span>{{ $t('اتخصم منه') }}</span><span class="num t-bad">{{ fmtMoney(o.security_kept, cur) }}</span></div>
                <div v-if="o.security_returned > 0" class="bk-sum sm"><span>{{ $t('رجع للعميل') }}</span><span class="num">{{ fmtMoney(o.security_returned, cur) }}</span></div>
              </div>
              <div v-if="o.sale_id" class="row" style="gap:8px"><UiIcon name="receipt" :size="16" class="t-3" /><router-link :to="`/receipt/${o.sale_id}`" target="_blank" class="sm">{{ $t('فاتورة {0}', [o.sale_code]) }}</router-link></div>
              <div v-if="o.charges_sale_id" class="row" style="gap:8px"><UiIcon name="receipt" :size="16" class="t-3" /><router-link :to="`/receipt/${o.charges_sale_id}`" target="_blank" class="sm">{{ $t('فاتورة الغرامة {0}', [o.charges_code]) }}</router-link></div>

              <div class="stack sm-gap">
                <UiButton v-if="o.status === 'request' && can('rental.book')" variant="primary" icon="check" block @click="openReserve">{{ $t('اختار القطعة واحجز') }}</UiButton>
                <UiButton v-if="stay && (o.status === 'reserved' || o.status === 'out')" variant="primary" icon="bed" block to="/stays/today">{{ o.status === 'out' ? $t('الخروج من شاشة الوحدات') : $t('الدخول من شاشة الوحدات') }}</UiButton>
                <UiButton v-if="!stay && o.status === 'reserved' && can('rental.handover') && can('pos.sell')" :variant="o.starts_on <= today ? 'primary' : 'secondary'" icon="shirt" block :disabled="o.starts_on > today" @click="openHand">{{ o.starts_on > today ? $t('التسليم يوم {0}', [dayText(o.starts_on)]) : $t('تسليم للعميل') }}</UiButton>
                <UiButton v-if="!stay && o.status === 'out' && can('rental.handover')" variant="primary" icon="refresh" block @click="openBack">{{ $t('استلام القطع راجعة') }}</UiButton>
                <UiButton v-if="(o.status === 'reserved' || o.status === 'request') && o.left > 0 && can('rental.book')" icon="cash" block @click="openDep">{{ $t('خد عربون') }}</UiButton>
                <UiButton v-if="(o.status === 'reserved' || o.status === 'request') && can('rental.manage')" variant="ghost" icon="ban" block @click="openCancel">{{ $t('إلغاء الحجز') }}</UiButton>
              </div>
            </div>
          </section>

          <section v-if="d.payments.length" class="panel">
            <div class="panel-head"><h2>{{ $t('حركة الفلوس') }}</h2></div>
            <div class="panel-body flush">
              <div v-for="(p, i) in d.payments" :key="i" class="nf-row">
                <span class="grow stack" style="gap:0"><span class="sm">{{ PAY_KIND()[p.kind] }} · {{ methodText(p.method) }}</span><span class="caption t-3">{{ stamp(p.at) }} · {{ p.by_label }}</span></span>
                <strong class="num" :class="p.kind === 'refund' || p.kind === 'security_back' ? 't-bad' : 't-ok'">{{ p.kind === 'refund' || p.kind === 'security_back' ? '−' : '+' }} {{ fmtMoney(p.amount, cur) }}</strong>
              </div>
            </div>
          </section>
        </aside>
      </div>
    </template>

    <!-- pick the pieces for a request -->
    <UiModal :open="resOpen" :title="$t('اختار القطع')" @close="resOpen = false">
      <div class="stack">
        <span class="sm t-2">{{ $t('القطع الفاضية من {0} لـ {1}:', [dayText(o?.starts_on), dayText(o?.ends_on)]) }}</span>
        <UiSkeleton v-if="!freeUnits" :lines="4" />
        <div v-else class="stack sm-gap">
          <div v-for="g in freeGroups" :key="g.item_id" class="stack sm-gap">
            <strong class="sm">{{ g.item }}</strong>
            <div class="rn-units">
              <button v-for="u in g.units" :key="u.id" type="button" class="rn-unit" :class="{ on: resPick.has(u.id), off: !u.free }" :disabled="!u.free" @click="resPick.has(u.id) ? resPick.delete(u.id) : resPick.add(u.id)">
                <strong>{{ u.size || '—' }}</strong><span v-if="u.color">{{ u.color }}</span><span class="caption">{{ u.code }}</span>
              </button>
            </div>
          </div>
        </div>
      </div>
      <template #footer>
        <UiButton variant="primary" icon="check" :disabled="!resPick.size" :loading="busy === 'res'" @click="doReserve">{{ $t('احجز {0} قطعة', [resPick.size]) }}</UiButton>
        <UiButton variant="ghost" @click="resOpen = false">{{ $t('إلغاء') }}</UiButton>
      </template>
    </UiModal>

    <!-- deposit -->
    <UiModal :open="depOpen" :title="$t('عربون من {0}', [o?.customer_label || ''])" size="sm" @close="depOpen = false">
      <div class="stack">
        <UiField :label="$t('المبلغ')" :hint="$t('الباقي {0}', [fmtMoney(o?.left || 0, cur)])" v-slot="x"><UiInput :id="x.id" v-model="dep.amount" type="number" dir="ltr" /></UiField>
        <UiField :label="$t('طريقة الدفع')" v-slot="x"><UiSelect :id="x.id" v-model="dep.method" :options="METHODS()" /></UiField>
        <UiField v-if="dep.method !== 'cash'" :label="$t('رقم العملية (اختياري)')" v-slot="x"><UiInput :id="x.id" v-model="dep.reference" dir="ltr" /></UiField>
      </div>
      <template #footer>
        <UiButton variant="primary" icon="check" :disabled="!(Number(dep.amount) > 0) || Number(dep.amount) > (o?.left || 0) + 0.001" :loading="busy === 'dep'" @click="doDep">{{ $t('خد {0}', [fmtMoney(Number(dep.amount) || 0, cur)]) }}</UiButton>
        <UiButton variant="ghost" @click="depOpen = false">{{ $t('إلغاء') }}</UiButton>
      </template>
    </UiModal>

    <!-- handover -->
    <UiModal :open="handOpen" :title="$t('تسليم {0}', [o?.code || ''])" size="sm" @close="handOpen = false">
      <div v-if="o" class="stack">
        <dl class="kv">
          <dt>{{ $t('الإيجار') }}</dt><dd class="num">{{ fmtMoney(o.total, cur) }}</dd>
          <dt>{{ $t('العربون') }}</dt><dd class="num">{{ fmtMoney(o.paid, cur) }}</dd>
          <dt>{{ $t('الباقي دلوقتي') }}</dt><dd class="num"><strong>{{ fmtMoney(o.left, cur) }}</strong></dd>
        </dl>
        <UiField v-if="registers.length > 1" :label="$t('الخزنة')" v-slot="x"><UiSelect :id="x.id" v-model="hand.register_id" :options="registers.map((r: any) => ({ value: r.id, label: r.name }))" /></UiField>
        <UiAlert v-if="!registers.length" tone="warning">{{ $t('مفيش خزنة — ضيف نقطة بيع من الفروع والمخازن.') }}</UiAlert>
        <UiField v-if="o.left > 0" :label="$t('الباقي هيتدفع')" v-slot="x"><UiSelect :id="x.id" v-model="hand.method" :options="METHODS()" /></UiField>
        <UiField :label="$t('التأمين')" :hint="$t('بيرجع للعميل لما القطع ترجع سليمة')" v-slot="x"><UiInput :id="x.id" v-model="hand.security" type="number" dir="ltr" /></UiField>
        <UiField v-if="Number(hand.security) > 0" :label="$t('التأمين اتدفع')" v-slot="x"><UiSelect :id="x.id" v-model="hand.security_method" :options="METHODS()" /></UiField>
      </div>
      <template #footer>
        <UiButton variant="primary" icon="check" :disabled="!hand.register_id || Number(hand.security) < 0" :loading="busy === 'hand'" @click="doHand">{{ $t('حصّل {0} وسلّم', [fmtMoney((o?.left || 0) + (Number(hand.security) || 0), cur)]) }}</UiButton>
        <UiButton variant="ghost" @click="handOpen = false">{{ $t('رجوع') }}</UiButton>
      </template>
    </UiModal>

    <!-- return -->
    <UiModal :open="backOpen" :title="$t('رجوع {0}', [o?.code || ''])" @close="backOpen = false">
      <div v-if="o" class="stack">
        <div v-for="l in o.lines" :key="l.unit_id" class="stack sm-gap">
          <span class="sm"><strong>{{ l.name }}</strong><span v-if="l.size" class="t-2"> — {{ l.size }}</span> <span class="caption mono ltr t-3">{{ l.code }}</span></span>
          <UiInput v-model="back.conditions[l.unit_id]" :placeholder="$t('حالتها (اختياري): سليمة، محتاجة تنضيف، فيها بقعة…')" :aria-label="$t('حالة القطعة')" />
        </div>
        <div v-if="lateDays > 0" class="rt-late">
          <div class="row between"><span class="sm">{{ $t('متأخر {0} يوم', [lateDays]) }}</span><strong class="num" :class="back.waive_late ? 't-3' : 't-bad'">{{ fmtMoney(lateFee, cur) }}</strong></div>
          <UiSwitch v-model="back.waive_late" :label="$t('سامحه في التأخير')" />
        </div>
        <div class="form-grid">
          <UiField :label="$t('خصم تلف (لو فيه)')" v-slot="x"><UiInput :id="x.id" v-model="back.damage" type="number" dir="ltr" /></UiField>
          <UiField v-if="Number(back.damage) > 0" :label="$t('إيه التلف؟')" v-slot="x"><UiInput :id="x.id" v-model="back.damage_note" /></UiField>
        </div>
        <dl class="kv">
          <dt>{{ $t('التأمين اللي معاك') }}</dt><dd class="num">{{ fmtMoney(o.security_held, cur) }}</dd>
          <dt>{{ $t('الغرامة') }}</dt><dd class="num">{{ fmtMoney(charges, cur) }}</dd>
          <dt>{{ $t('يرجع للعميل') }}</dt><dd class="num"><strong>{{ fmtMoney(backAmount, cur) }}</strong></dd>
          <dt v-if="excess > 0">{{ $t('العميل يدفع زيادة') }}</dt><dd v-if="excess > 0" class="num"><strong class="t-bad">{{ fmtMoney(excess, cur) }}</strong></dd>
        </dl>
        <UiField v-if="charges > 0 && registers.length > 1" :label="$t('الخزنة (لفاتورة الغرامة)')" v-slot="x"><UiSelect :id="x.id" v-model="back.register_id" :options="registers.map((r: any) => ({ value: r.id, label: r.name }))" /></UiField>
        <UiField v-if="excess > 0" :label="$t('الزيادة هتتدفع')" v-slot="x"><UiSelect :id="x.id" v-model="back.method" :options="METHODS()" /></UiField>
      </div>
      <template #footer>
        <UiButton variant="primary" icon="check" :disabled="(charges > 0 && !back.register_id) || Number(back.damage) < 0" :loading="busy === 'back'" @click="doBack">{{ backAmount > 0 ? $t('رجّع {0} واقفل', [fmtMoney(backAmount, cur)]) : $t('اقفل') }}</UiButton>
        <UiButton variant="ghost" @click="backOpen = false">{{ $t('رجوع') }}</UiButton>
      </template>
    </UiModal>

    <!-- cancel -->
    <UiModal :open="cancelOpen" :title="$t('إلغاء الحجز {0}', [o?.code || ''])" size="sm" @close="cancelOpen = false">
      <div v-if="o" class="stack">
        <UiField :label="$t('السبب')" v-slot="x"><UiInput :id="x.id" v-model="cn.reason" :placeholder="$t('العميل اعتذر')" /></UiField>
        <template v-if="o.paid > 0">
          <UiField :label="$t('هترجّع للعميل كام؟')" :hint="$t('اتدفع {0} — اللي مش هيرجع بيتسجل إيراد بفاتورة', [fmtMoney(o.paid, cur)])" v-slot="x"><UiInput :id="x.id" v-model="cn.refund" type="number" dir="ltr" /></UiField>
          <UiField v-if="Number(cn.refund) > 0" :label="$t('هيرجع إزاي')" v-slot="x"><UiSelect :id="x.id" v-model="cn.method" :options="METHODS()" /></UiField>
          <UiField v-if="kept > 0 && registers.length > 1" :label="$t('الخزنة')" v-slot="x"><UiSelect :id="x.id" v-model="cn.register_id" :options="registers.map((r: any) => ({ value: r.id, label: r.name }))" /></UiField>
          <div class="row between sm"><span class="t-2">{{ $t('هتحتفظ بـ') }}</span><strong class="num">{{ fmtMoney(kept, cur) }}</strong></div>
        </template>
      </div>
      <template #footer>
        <UiButton variant="danger" icon="ban" :disabled="cn.reason.trim().length < 2 || Number(cn.refund) < 0 || Number(cn.refund) > (o?.paid || 0) + 0.001 || (kept > 0 && !cn.register_id)" :loading="busy === 'cancel'" @click="doCancel">{{ $t('إلغاء الحجز') }}</UiButton>
        <UiButton variant="ghost" @click="cancelOpen = false">{{ $t('رجوع') }}</UiButton>
      </template>
    </UiModal>
  </div>
</template>
<script setup lang="ts">
import { computed, onMounted, reactive, ref } from 'vue';
import { useRoute } from 'vue-router';
import PageHeader from '../../shell/PageHeader.vue';
import { UiAlert, UiBadge, UiButton, UiField, UiIcon, UiInput, UiModal, UiSelect, UiSkeleton, UiSwitch, fmtMoney, storeDay, toast } from '../../ui';
import { api, errText, qs } from '../../api';
import { can, hasModule, me } from '../session';
import { t } from '../../i18n';
import { METHODS, RENTAL_STATUS, RENTAL_TONE, dayText, daysBetween, methodText, stampIn } from '../bookings';
import '../nursery.css';
import '../bookings.css';

/** a furnished-stays business: guests go in and out from the units board, where their IDs are written down */
const stay = hasModule('stays');

/** One rental from request to return: the pieces, the rent, the security — and the step that is due now. */
const route = useRoute(); const id = String(route.params.id);
const cur = computed(() => me.value?.tenant.currency || 'EGP');
const tz = computed(() => me.value?.tenant.timezone || 'Africa/Cairo');
const today = computed(() => storeDay(tz.value));
const stamp = (s: any) => stampIn(s, tz.value);
const r2 = (n: number) => Math.round(n * 100) / 100;
const PAY_KIND = (): Record<string, string> => ({ deposit: t('عربون'), security: t('تأمين'), security_back: t('رجوع التأمين'), refund: t('رجوع العربون') });
const d = ref<any>(null); const busy = ref('');
const o = computed(() => d.value?.order);
const lateDays = computed(() => (o.value?.status === 'out' ? Math.max(0, daysBetween(o.value.ends_on, today.value)) : 0));
const late = computed(() => lateDays.value > 0);
async function load() { try { d.value = await api.get(`/api/v1/rental/orders/${id}`); } catch (e) { toast.error(errText(e)); } }
const registers = ref<any[]>([]);
async function loadRegisters() { if (!registers.value.length) { try { registers.value = (await api.get('/api/v1/pos/boot')).registers; } catch { registers.value = []; } } }
const firstRegister = () => registers.value.find((r: any) => r.open_shifts > 0)?.id || registers.value[0]?.id || '';

// a request: pick the pieces
const resOpen = ref(false); const freeUnits = ref<any[] | null>(null); const resPick = reactive(new Set<string>());
const freeGroups = computed(() => {
  const m = new Map<string, any>(); const wanted = new Set((o.value?.lines || []).map((l: any) => l.item_id));
  for (const u of freeUnits.value || []) { if (wanted.size && !wanted.has(u.item_id)) continue; if (!m.has(u.item_id)) m.set(u.item_id, { item_id: u.item_id, item: u.item, units: [] }); m.get(u.item_id).units.push(u); }
  return [...m.values()];
});
async function openReserve() {
  resOpen.value = true; freeUnits.value = null; resPick.clear();
  try { freeUnits.value = (await api.get(`/api/v1/rental/free${qs({ from: o.value.starts_on, to: o.value.ends_on, order_id: id })}`)).items; for (const l of o.value.lines) if (freeUnits.value!.find((u) => u.id === l.unit_id && u.free)) resPick.add(l.unit_id); }
  catch (e) { toast.error(errText(e)); resOpen.value = false; }
}
async function doReserve() {
  busy.value = 'res';
  try { await api.post(`/api/v1/rental/orders/${id}/reserve`, { unit_ids: [...resPick] }); toast.success(t('اتحجز')); resOpen.value = false; await load(); } catch (e) { toast.error(errText(e)); } finally { busy.value = ''; }
}

// deposit
const depOpen = ref(false); const dep = reactive({ amount: '', method: 'cash', reference: '' });
async function openDep() {
  let pctNow = 30; try { pctNow = (await api.get('/api/v1/rental/setup')).settings.deposit_pct; } catch { /* keep 30 */ }
  Object.assign(dep, { amount: String(Math.min(o.value.left, Math.max(0, Math.ceil((o.value.total * pctNow) / 100) - o.value.paid)) || o.value.left), method: 'cash', reference: '' }); depOpen.value = true;
}
async function doDep() {
  busy.value = 'dep';
  try { await api.post(`/api/v1/rental/orders/${id}/deposit`, { amount: Number(dep.amount), method: dep.method, reference: dep.reference || null }); toast.success(t('العربون اتسجل')); depOpen.value = false; await load(); }
  catch (e) { toast.error(errText(e)); } finally { busy.value = ''; }
}

// handover
const handOpen = ref(false); const hand = reactive({ register_id: '', method: 'cash', security: '', security_method: 'cash' });
async function openHand() { await loadRegisters(); Object.assign(hand, { register_id: firstRegister(), method: 'cash', security: String(o.value.security_required), security_method: 'cash' }); handOpen.value = true; }
async function doHand() {
  busy.value = 'hand';
  try {
    const r = await api.post(`/api/v1/rental/orders/${id}/handover`, { register_id: hand.register_id, rest: o.value.left > 0 ? [{ method: hand.method, amount: o.value.left }] : [], security: Number(hand.security) || 0, security_method: hand.security_method });
    toast.success(t('اتسلّم — فاتورة {0}', [r.sale.code])); handOpen.value = false; await load();
  } catch (e) { toast.error(errText(e)); } finally { busy.value = ''; }
}

// return
const backOpen = ref(false); const back = reactive<any>({ conditions: {}, waive_late: false, damage: '', damage_note: '', register_id: '', method: 'cash' });
const lateFee = computed(() => r2((o.value?.lines || []).reduce((n: number, l: any) => n + (Number(l.late_fee) || 0) * lateDays.value, 0)));
const charges = computed(() => r2((back.waive_late ? 0 : lateFee.value) + Math.max(0, Number(back.damage) || 0)));
const backAmount = computed(() => Math.max(0, r2((o.value?.security_held || 0) - charges.value)));
const excess = computed(() => Math.max(0, r2(charges.value - (o.value?.security_held || 0))));
async function openBack() { await loadRegisters(); Object.assign(back, { conditions: {}, waive_late: false, damage: '', damage_note: '', register_id: firstRegister(), method: 'cash' }); backOpen.value = true; }
async function doBack() {
  busy.value = 'back';
  try {
    const conditions = Object.fromEntries(Object.entries(back.conditions).filter(([, v]) => String(v || '').trim()));
    const r = await api.post(`/api/v1/rental/orders/${id}/return`, { register_id: charges.value > 0 ? back.register_id : null, damage: Number(back.damage) || 0, damage_note: back.damage_note || null, waive_late: back.waive_late,
      rest: excess.value > 0 ? [{ method: back.method, amount: excess.value }] : [], conditions });
    toast.success(r.back > 0 ? t('رجع — ورجّعت تأمين {0}', [fmtMoney(r.back, cur.value)]) : t('رجع')); backOpen.value = false; await load();
  } catch (e) { toast.error(errText(e)); } finally { busy.value = ''; }
}

// cancel
const cancelOpen = ref(false); const cn = reactive({ reason: '', refund: '0', method: 'cash', register_id: '' });
const kept = computed(() => (o.value ? Math.max(0, r2(o.value.paid - (Number(cn.refund) || 0))) : 0));
async function openCancel() { await loadRegisters(); Object.assign(cn, { reason: '', refund: String(o.value.paid), method: 'cash', register_id: firstRegister() }); cancelOpen.value = true; }
async function doCancel() {
  busy.value = 'cancel';
  try {
    const r = await api.post(`/api/v1/rental/orders/${id}/cancel`, { reason: cn.reason.trim(), refund: Number(cn.refund) || 0, method: cn.method, register_id: kept.value > 0 ? cn.register_id : null });
    toast.success(r.refund > 0 ? t('الحجز اتلغى ورجع {0}', [fmtMoney(r.refund, cur.value)]) : t('الحجز اتلغى')); cancelOpen.value = false; await load();
  } catch (e) { toast.error(errText(e)); } finally { busy.value = ''; }
}
onMounted(load);
</script>
<style>
.rt-sec{padding:8px 12px;border-radius:var(--r-2);background:var(--tile-2)}
.rt-late{display:flex;flex-direction:column;gap:8px;padding:10px 12px;border-radius:var(--r-2);background:var(--bad-soft)}
</style>
