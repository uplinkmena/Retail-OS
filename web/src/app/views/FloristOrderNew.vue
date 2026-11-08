<template>
  <div class="stack lg">
    <PageHeader :title="$t('طلب ورد جديد')" :description="$t('مين بيبعت، لمين، إمتى وفين، والكارت. الطلب بيتدفع دلوقتي وبيظهر في لوحة التوصيلات في الفترة بتاعته.')" :crumbs="[{ label: $t('التوصيلات'), to: '/' }]" />
    <div class="vh-grid">
      <div class="stack">
        <section class="panel">
          <div class="panel-head"><h2>{{ $t('البوكيه والهدايا') }}</h2></div>
          <div class="panel-body stack">
            <ItemPicker :placeholder="$t('ابحث عن بوكيه أو هدية')" @pick="add" />
            <p v-if="!lines.length" class="nf-none">{{ $t('ضيف البوكيه. البوكيه اللي ليه مكونات بيخصم الورد والتغليف من المخزن لوحده.') }}</p>
            <ul class="tr-list">
              <li v-for="(l, i) in lines" :key="l.variant_id" class="tr-row">
                <span class="tr-main"><strong class="sm">{{ l.name }}</strong><span class="caption t-3">{{ fmtMoney(l.price, cur) }}</span></span>
                <UiInput v-model="l.qty" class="tr-input-num" inputmode="numeric" :aria-label="$t('عدد {0}', [l.name])" />
                <UiButton size="sm" variant="ghost" icon="close" :aria-label="$t('شيل {0}', [l.name])" @click="lines.splice(i, 1)" />
              </li>
            </ul>
          </div>
        </section>
        <section class="panel">
          <div class="panel-head"><h2>{{ $t('التوصيل') }}</h2></div>
          <div class="panel-body stack">
            <div class="tr-grid2">
              <UiField :label="$t('اسم اللي هيستلم')" required><UiInput v-model="f.recipient_name" /></UiField>
              <UiField :label="$t('موبايله')"><UiInput v-model="f.recipient_phone" inputmode="tel" dir="ltr" /></UiField>
            </div>
            <UiSwitch v-model="f.pickup" :label="$t('استلام من المحل')" />
            <template v-if="!f.pickup">
              <UiField :label="$t('العنوان')" required><UiInput v-model="f.address" /></UiField>
              <UiField :label="$t('رابط الخريطة')"><UiInput v-model="f.map_url" dir="ltr" /></UiField>
            </template>
            <UiField :label="$t('يوم التوصيل')" required><UiInput v-model="f.deliver_on" type="date" :min="today" /></UiField>
            <div class="stack" style="gap:6px"><span class="sm t-2">{{ $t('الفترة') }}</span>
              <div class="vci-chips"><button v-for="s in SLOTS" :key="s" type="button" class="bk-chip" :class="{ on: f.slot === s }" @click="f.slot = f.slot === s ? '' : s">{{ s }}</button></div></div>
          </div>
        </section>
        <section class="panel">
          <div class="panel-head"><h2>{{ $t('الكارت') }}</h2></div>
          <div class="panel-body stack">
            <UiField :label="$t('رسالة الكارت')" :hint="$t('{0} حرف', [String(f.card_message).length])"><UiTextarea v-model="f.card_message" :rows="3" :placeholder="$t('كل سنة وإنتي طيبة')" /></UiField>
            <UiSwitch v-model="f.anonymous" :label="$t('من غير اسم')" />
            <UiField v-if="!f.anonymous" :label="$t('التوقيع على الكارت')"><UiInput v-model="f.card_from" /></UiField>
          </div>
        </section>
      </div>
      <aside class="stack">
        <section class="panel">
          <div class="panel-head"><h2>{{ $t('اللي بيبعت') }}</h2></div>
          <div class="panel-body stack">
            <div v-if="cust" class="tr-sum" style="align-items:center"><strong>{{ cust.name }}</strong><UiButton size="sm" variant="ghost" icon="close" :aria-label="$t('غيّر')" @click="cust = null" /></div>
            <template v-else>
              <UiInput v-model="q" icon="search" :placeholder="$t('دوّر على عميل')" @update:model-value="find" />
              <div v-if="found.length" class="tr-list qe-found"><button v-for="c in found" :key="c.id" type="button" class="tr-row link qe-pick" @click="cust = c; found = []; q = ''"><span class="grow sm">{{ c.name }}</span><span class="caption t-3" dir="ltr">{{ c.phone }}</span></button></div>
              <UiField :label="$t('الاسم')" required><UiInput v-model="f.customer_label" /></UiField>
              <UiField :label="$t('الموبايل')"><UiInput v-model="f.phone" inputmode="tel" dir="ltr" /></UiField>
            </template>
          </div>
        </section>
        <section class="panel">
          <div class="panel-head"><h2>{{ $t('الحساب') }}</h2></div>
          <div class="panel-body stack">
            <UiField v-if="!f.pickup" :label="$t('مصاريف التوصيل')"><UiInput v-model="f.delivery_fee" inputmode="decimal" /></UiField>
            <div class="qe-total"><span>{{ $t('الإجمالي') }}</span><b>{{ fmtMoney(total, cur) }}</b></div>
            <UiField :label="$t('الدفع')"><UiSelect v-model="pay.method" :options="methods" /></UiField>
            <UiField v-if="registers.length > 1" :label="$t('الخزنة')"><UiSelect v-model="pay.register_id" :options="registers.map((r: any) => ({ value: r.id, label: r.name }))" /></UiField>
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
import { UiButton, UiField, UiInput, UiSelect, UiSwitch, UiTextarea, fmtMoney, toast } from '../../ui';
import { api, errText, qs } from '../../api';
import { can, me } from '../session';
import { t } from '../../i18n';
import { toNum } from '../contractors';
import '../bookings.css';
import '../nursery.css';
import '../day.css';
import '../trades.css';

/** A flower order: the bouquets, who receives them where and when, the card, who sends, paid now. */
const router = useRouter();
const cur = computed(() => me.value?.tenant.currency || 'EGP');
const tz = computed(() => me.value?.tenant.timezone || 'Africa/Cairo');
const today = computed(() => new Date().toLocaleDateString('en-CA', { timeZone: tz.value }));
const SLOTS = ['9 – 12', '12 – 3', '3 – 6', '6 – 9'];
const lines = ref<any[]>([]); const busy = ref(false); const q = ref(''); const found = ref<any[]>([]); const cust = ref<any>(null);
const f = reactive<any>({ recipient_name: '', recipient_phone: '', pickup: false, address: '', map_url: '', deliver_on: '', slot: '', card_message: '', card_from: '', anonymous: false, customer_label: '', phone: '', delivery_fee: '' });
function add(i: any) { const had = lines.value.find((l) => l.variant_id === i.variant_id); if (had) had.qty = String(toNum(had.qty) + 1); else lines.value.push({ variant_id: i.variant_id, name: i.name, price: Number(i.price) || 0, qty: '1' }); }
let ft: any = null;
function find() { clearTimeout(ft); ft = setTimeout(async () => { if (q.value.trim().length < 2) { found.value = []; return; } try { found.value = (await api.get('/api/v1/customers' + qs({ q: q.value.trim(), limit: 8 }))).items; } catch { found.value = []; } }, 250); }
const total = computed(() => lines.value.reduce((s, l) => s + l.price * toNum(l.qty), 0) + (f.pickup ? 0 : toNum(f.delivery_fee)));
const registers = ref<any[]>([]); const pay = reactive({ method: 'cash', register_id: '' });
const methods = computed(() => [{ value: 'cash', label: t('كاش') }, { value: 'transfer', label: t('تحويل / إنستاباي') }, { value: 'wallet', label: t('محفظة') }, { value: 'card', label: t('فيزا') }, ...(cust.value && can('customer.credit') ? [{ value: 'credit', label: t('آجل') }] : [])]);
const ready = computed(() => lines.value.some((l) => toNum(l.qty) > 0) && f.recipient_name.trim().length >= 2 && (f.pickup || f.address.trim().length >= 3) && !!f.deliver_on && (cust.value || f.customer_label.trim().length >= 2) && !!pay.register_id);
async function save() {
  busy.value = true;
  try {
    const r = await api.post('/api/v1/florist/orders', { register_id: pay.register_id, customer_id: cust.value?.id || null, customer_label: cust.value?.name || f.customer_label.trim(), phone: cust.value?.phone || f.phone.trim() || null,
      recipient_name: f.recipient_name.trim(), recipient_phone: f.recipient_phone.trim() || null, pickup: f.pickup, address: f.pickup ? null : f.address.trim(), map_url: f.map_url.trim() || null, deliver_on: f.deliver_on, slot: f.slot || null,
      card_message: f.card_message.trim() || null, card_from: f.anonymous ? null : f.card_from.trim() || null, anonymous: f.anonymous, delivery_fee: f.pickup ? 0 : toNum(f.delivery_fee),
      items: lines.value.filter((l) => toNum(l.qty) > 0).map((l) => ({ variant_id: l.variant_id, qty: toNum(l.qty) })), payments: [{ method: pay.method, amount: Math.round(total.value * 100) / 100 }] });
    toast.success(t('الطلب {0} اتسجل، والفاتورة {1}', [r.order.code, r.sale.code]));
    router.push(r.order.card_message ? `/florist/${r.order.id}/card` : '/');
  } catch (e) { toast.error(errText(e)); } finally { busy.value = false; }
}
onMounted(async () => {
  f.deliver_on = today.value;
  try { registers.value = (await api.get('/api/v1/pos/boot')).registers || []; pay.register_id = registers.value.find((r: any) => r.open_shifts > 0)?.id || registers.value[0]?.id || ''; } catch { registers.value = []; }
});
</script>
<style>
.vci-chips{display:flex;flex-wrap:wrap;gap:8px}
.qe-found{border:1px solid var(--line);border-radius:var(--r-2);max-height:240px;overflow:auto}
.qe-pick{width:100%;background:none;border:0;font:inherit;text-align:start}
.qe-total{display:flex;justify-content:space-between;align-items:baseline;padding:12px 14px;border-radius:var(--r-2);background:var(--tile-2);font-size:var(--fs-h3)}
.qe-total b{font-variant-numeric:tabular-nums}
</style>
