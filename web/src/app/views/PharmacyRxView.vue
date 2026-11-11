<template>
  <div class="stack lg">
    <PageHeader :title="r ? r.patient_name : $t('الروشتة')" :description="r ? headLine : ''" :crumbs="[{ label: $t('الروشتات'), to: '/pharmacy/rx' }]">
      <template v-if="r" #actions>
        <a v-if="phone" :href="remindLink" target="_blank" rel="noopener" class="ui-btn outline" @click="reminded">{{ $t('فكّره على واتساب') }}</a>
        <UiButton v-if="can('pharmacy.dispense')" variant="ghost" icon="edit" :to="`/pharmacy/rx/${r.id}/edit`">{{ $t('عدّل') }}</UiButton>
      </template>
    </PageHeader>
    <UiSkeleton v-if="!r" :lines="8" />
    <div v-else class="vh-grid">
      <div class="stack">
        <UiAlert v-if="r.status === 'stopped'" tone="neutral">{{ $t('الصرف متوقف للروشتة دي.') }}</UiAlert>
        <section class="panel">
          <div class="panel-head"><h2>{{ $t('اصرف دلوقتي') }}</h2><span class="caption t-3">{{ $t('غيّر الكمية أو شيل اللي مش هيتصرف') }}</span></div>
          <div class="panel-body flush">
            <div v-for="l in give" :key="l.variant_id" class="tr-row rv-line" :class="{ off: !l.on }">
              <UiSwitch v-model="l.on" :label="''" :aria-label="$t('اصرف {0}', [l.name])" />
              <span class="tr-main">
                <strong class="sm">{{ l.name }}</strong>
                <span v-if="l.dose" class="caption t-2">{{ l.dose }}</span>
                <span class="caption" :class="l.available >= need(l) ? 't-ok' : 't-bad'">{{ l.available > 0 ? $t('متاح {0} {1}', [fmtNum(l.available, 3), l.unit_label || '']) : $t('خلصان') }}</span>
              </span>
              <UiSelect v-if="l.packs.length" v-model="l.pack" class="rv-pack" :options="[{ value: '', label: l.unit_label || $t('الوحدة') }, ...l.packs.map((k: any) => ({ value: k.id, label: k.name }))]" :aria-label="$t('بيتصرف بإيه')" />
              <UiInput v-model="l.qty" class="tr-input-num" inputmode="decimal" :aria-label="$t('الكمية من {0}', [l.name])" />
              <span class="tr-num rv-amt">{{ fmtMoney(lineTotal(l), cur) }}</span>
            </div>
          </div>
        </section>
        <section class="panel">
          <div class="panel-head"><h2>{{ $t('مرات الصرف') }}</h2></div>
          <div class="panel-body flush">
            <p v-if="!r.dispenses.length" class="nf-none">{{ $t('لسه متصرفتش ولا مرة.') }}</p>
            <div v-for="x in r.dispenses" :key="x.id" class="nf-row"><span class="grow sm">{{ dayText(x.dispensed_on) }}</span><span class="caption t-3">{{ x.sale_code }}، {{ x.by_label }}</span><span class="tr-num">{{ fmtMoney(x.total, cur) }}</span></div>
          </div>
        </section>
      </div>
      <aside class="stack">
        <section class="panel">
          <div class="panel-head"><h2>{{ $t('الحساب') }}</h2></div>
          <div class="panel-body stack">
            <div class="qe-total"><span>{{ $t('الإجمالي') }}</span><b>{{ fmtMoney(total, cur) }}</b></div>
            <UiField :label="$t('الدفع')"><UiSelect v-model="pay.method" :options="methods" /></UiField>
            <UiField v-if="registers.length > 1" :label="$t('الخزنة')"><UiSelect v-model="pay.register_id" :options="registers.map((x: any) => ({ value: x.id, label: x.name }))" /></UiField>
            <UiButton v-if="can('pharmacy.dispense') && can('pos.sell')" variant="primary" icon="check" block :loading="busy" :disabled="!ready" @click="dispense">{{ $t('اصرف واعمل الفاتورة') }}</UiButton>
            <p v-if="short" class="caption t-bad">{{ short }}</p>
          </div>
        </section>
        <section class="panel">
          <div class="panel-head"><h2>{{ $t('الروشتة') }}</h2></div>
          <div class="panel-body stack">
            <dl class="rv-dl">
              <div><dt>{{ $t('الرقم') }}</dt><dd>{{ r.code }}</dd></div>
              <div v-if="r.doctor"><dt>{{ $t('الدكتور') }}</dt><dd>{{ r.doctor }}</dd></div>
              <div v-if="r.issued_on"><dt>{{ $t('التاريخ') }}</dt><dd>{{ dayText(r.issued_on) }}</dd></div>
              <div v-if="phone"><dt>{{ $t('الموبايل') }}</dt><dd dir="ltr">{{ phone }}</dd></div>
              <div v-if="r.chronic"><dt>{{ $t('الصرف') }}</dt><dd>{{ $t('كل {0} يوم', [r.refill_days]) }}<template v-if="r.next_refill_on">، {{ $t('الجاي {0}', [dayText(r.next_refill_on)]) }}</template></dd></div>
            </dl>
            <a v-if="r.media_id" :href="`/api/v1/pharmacy/photos/${r.media_id}/md`" target="_blank" rel="noopener" class="rv-photo"><img :src="`/api/v1/pharmacy/photos/${r.media_id}/sm`" :alt="$t('صورة الروشتة')" /></a>
            <p v-if="r.notes" class="sm t-2" style="margin:0">{{ r.notes }}</p>
            <UiButton v-if="r.chronic && r.status !== 'stopped' && can('pharmacy.dispense')" variant="ghost" icon="pause" @click="stop">{{ $t('وقّف الصرف الشهري') }}</UiButton>
            <UiButton v-if="r.status === 'stopped' && can('pharmacy.dispense')" variant="ghost" icon="play" @click="resume">{{ $t('رجّع الصرف') }}</UiButton>
          </div>
        </section>
      </aside>
    </div>
  </div>
</template>
<script setup lang="ts">
import { computed, onMounted, reactive, ref } from 'vue';
import { useRoute } from 'vue-router';
import PageHeader from '../../shell/PageHeader.vue';
import { UiAlert, UiButton, UiField, UiInput, UiSelect, UiSkeleton, UiSwitch, confirm, fmtMoney, fmtNum, toast } from '../../ui';
import { api, errText } from '../../api';
import { can, me } from '../session';
import { t } from '../../i18n';
import { dayText } from '../bookings';
import { toNum, waLink } from '../contractors';
import '../nursery.css';
import '../day.css';
import '../trades.css';

/** One prescription: what to give now (packs or strips), paid as one invoice; when it was given before; its photo and refill day. */
const route = useRoute();
const cur = computed(() => me.value?.tenant.currency || 'EGP');
const r = ref<any>(null); const give = ref<any[]>([]); const busy = ref(false);
const phone = computed(() => r.value?.phone || r.value?.customer_phone || '');
const headLine = computed(() => [r.value.code, r.value.chronic ? t('مزمن') : null, r.value.last_dispensed_on ? t('آخر صرف {0}', [dayText(r.value.last_dispensed_on)]) : t('لسه متصرفتش')].filter(Boolean).join('، '));
const remindLink = computed(() => waLink(phone.value, t('أهلًا {0}، علاجك ({1}) جاهز للصرف. تحب نجهّزهولك؟ — صيدلية {2}', [r.value.patient_name, r.value.items.map((i: any) => i.name).join('، '), me.value?.tenant.name || ''])));
const packOf = (l: any) => l.packs.find((k: any) => k.id === l.pack) || null;
const need = (l: any) => toNum(l.qty) * (packOf(l)?.factor || 1);
const lineTotal = (l: any) => { if (!l.on) return 0; const k = packOf(l); return Math.round(toNum(l.qty) * (k ? (k.price ?? (l.price || 0) * k.factor) : l.price || 0) * 100) / 100; };
const total = computed(() => give.value.reduce((s, l) => s + lineTotal(l), 0));
const short = computed(() => { const s = give.value.find((l) => l.on && toNum(l.qty) > 0 && l.available < need(l)); return s ? t('«{0}» المتاح منه أقل من المطلوب. شوف بديله من الصفحة الرئيسية.', [s.name]) : ''; });
const registers = ref<any[]>([]); const pay = reactive({ method: 'cash', register_id: '' });
const methods = computed(() => [{ value: 'cash', label: t('كاش') }, { value: 'wallet', label: t('محفظة') }, { value: 'transfer', label: t('إنستاباي / تحويل') }, { value: 'card', label: t('فيزا') }, ...(r.value?.customer_id && can('customer.credit') ? [{ value: 'credit', label: t('آجل') }] : [])]);
const ready = computed(() => r.value?.status !== 'stopped' && give.value.some((l) => l.on && toNum(l.qty) > 0) && !short.value && !!pay.register_id && total.value > 0);
async function load() {
  try {
    r.value = await api.get(`/api/v1/pharmacy/prescriptions/${route.params.id}`);
    give.value = r.value.items.map((i: any) => ({ ...i, on: true, qty: String(i.qty), pack: '' }));
  } catch (e) { toast.error(errText(e)); }
}
async function dispense() {
  busy.value = true;
  try {
    const x = await api.post(`/api/v1/pharmacy/prescriptions/${r.value.id}/dispense`, { register_id: pay.register_id, lines: give.value.filter((l) => l.on && toNum(l.qty) > 0).map((l) => ({ variant_id: l.variant_id, qty: need(l), pack_id: l.pack || null })), payments: [{ method: pay.method, amount: Math.round(total.value * 100) / 100 }] });
    toast.success(x.prescription.next_refill_on ? t('اتصرفت بفاتورة {0}. الصرف الجاي {1}.', [x.sale.code, dayText(x.prescription.next_refill_on)]) : t('اتصرفت بفاتورة {0}.', [x.sale.code]));
    await load();
  } catch (e) { toast.error(errText(e)); } finally { busy.value = false; }
}
async function setStatus(status: 'open' | 'stopped') {
  await api.put(`/api/v1/pharmacy/prescriptions/${r.value.id}`, { customer_id: r.value.customer_id, patient_name: r.value.patient_name, phone: r.value.phone, doctor: r.value.doctor, issued_on: r.value.issued_on, items: r.value.items.map((i: any) => ({ variant_id: i.variant_id, qty: i.qty, dose: i.dose })), chronic: r.value.chronic, refill_days: r.value.refill_days, notes: r.value.notes, status });
  await load();
}
async function stop() { if (!(await confirm({ title: t('توقّف الصرف الشهري؟'), message: t('مش هتيجي في «عليه الدور» تاني لحد ما ترجّعها.'), confirmLabel: t('وقّف'), danger: true }))) return; try { await setStatus('stopped'); } catch (e) { toast.error(errText(e)); } }
async function resume() { try { await setStatus('open'); } catch (e) { toast.error(errText(e)); } }
function reminded() { api.post(`/api/v1/pharmacy/prescriptions/${r.value.id}/reminded`).catch(() => undefined); }
onMounted(async () => {
  await load();
  try { registers.value = (await api.get('/api/v1/pos/boot')).registers || []; pay.register_id = registers.value.find((x: any) => x.open_shifts > 0)?.id || registers.value[0]?.id || ''; } catch { registers.value = []; }
});
</script>
<style>
.rv-line{gap:10px}
.rv-line.off .tr-main{opacity:.5}
.rv-pack{max-width:140px}
.rv-amt{min-width:90px;text-align:end}
.rv-dl{margin:0;display:grid;gap:8px}
.rv-dl>div{display:flex;justify-content:space-between;gap:12px}
.rv-dl dt{color:var(--ink-2);font-size:var(--fs-sm)}
.rv-dl dd{margin:0;font-weight:600;text-align:end}
.rv-photo{display:block;border:1px solid var(--line);border-radius:var(--r-2);overflow:hidden;background:var(--tile-2)}
.rv-photo img{display:block;width:100%;max-height:260px;object-fit:cover}
.qe-total{display:flex;justify-content:space-between;align-items:baseline;padding:12px 14px;border-radius:var(--r-2);background:var(--tile-2);font-size:var(--fs-h3)}
.qe-total b{font-variant-numeric:tabular-nums}
@media (max-width:640px){.rv-line{flex-wrap:wrap}.rv-amt{min-width:0}}
</style>
