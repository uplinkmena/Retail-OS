<template>
  <div class="stack lg">
    <PageHeader :title="$t('طلبات القوايم')" :description="$t('القوايم اللي أولياء الأمور طلبوها: تتجهز، وحاجتها تتحجز على الرف، وتتسلّم بالحساب.')" />
    <UiTabs v-model="tab" :tabs="[{ key: 'open', label: $t('شغالة') }, { key: 'done', label: $t('اتسلّمت') }, { key: 'cancelled', label: $t('اتلغت') }]" />
    <section class="panel">
      <UiSkeleton v-if="!d" :lines="5" style="padding:18px" />
      <UiEmpty v-else-if="!d.items.length" icon="file" :title="tab === 'open' ? $t('مفيش طلبات مستنية') : $t('مفيش طلبات هنا')" :text="tab === 'open' ? $t('الطلبات بتيجي من التطبيق، أو تسجّلها من صفحة القايمة.') : ''" />
      <ul v-else class="blx">
        <li v-for="o in d.items" :key="o.id">
          <button type="button" class="lo-row" @click="open(o)">
            <span class="lo-who"><strong>{{ o.customer_label }}</strong><span class="caption t-3">{{ o.code }}<template v-if="o.source === 'online'">، {{ $t('من التطبيق') }}</template>، {{ stamp(o.created_at) }}</span></span>
            <span class="lo-list"><span>{{ o.school }}</span><span class="caption t-3">{{ o.grade }}</span></span>
            <span class="num">{{ fmtMoney(o.total, cur) }}</span>
            <UiBadge :tone="ORDER_TONE[o.status]" dot>{{ ORDER_STATUS()[o.status] }}</UiBadge>
          </button>
        </li>
      </ul>
    </section>

    <UiDrawer :open="!!cur_o" :title="cur_o ? cur_o.order.customer_label : ''" :subtitle="cur_o ? `${cur_o.order.code} — ${cur_o.order.school}، ${cur_o.order.grade}` : ''" width="560px" @close="cur_o = null">
      <div v-if="cur_o" class="stack">
        <div class="row" style="gap:8px;flex-wrap:wrap">
          <UiBadge :tone="ORDER_TONE[cur_o.order.status]" dot>{{ ORDER_STATUS()[cur_o.order.status] }}</UiBadge>
          <a v-if="cur_o.order.phone" :href="`tel:${cur_o.order.phone}`" class="vv-ph">{{ cur_o.order.phone }}</a>
        </div>
        <p v-if="cur_o.order.notes" class="bl-notes" style="margin:0"><UiIcon name="message" :size="15" />{{ cur_o.order.notes }}</p>
        <p v-if="cur_o.order.status === 'request'" class="caption t-3" style="margin:0">{{ $t('شيل اللي مش موجود أو حط بداله، وبعدين «اتجهزت» — الحاجات هتتحجز على الرف ويوصله واتساب.') }}</p>
        <div class="lo-lines">
          <div v-for="(l, i) in lines" :key="i" class="lo-line" :class="{ short: cur_o.order.status === 'request' && l.free < l.qty }">
            <span class="grow stack" style="gap:0"><span class="sm">{{ l.name }}</span>
              <span v-if="cur_o.order.status === 'request'" class="caption" :class="l.free < l.qty ? 't-bad' : 't-3'">{{ l.free < l.qty ? $t('ناقص — موجود {0}', [fmtNum(Math.max(0, l.free))]) : $t('موجود') }}</span></span>
            <span class="num sm">× {{ fmtNum(l.qty) }}</span>
            <span class="num sm">{{ fmtMoney(l.unit_price * l.qty, cur) }}</span>
            <button v-if="cur_o.order.status === 'request'" type="button" class="vv-x" :aria-label="$t('شيل {0}', [l.name])" @click="lines.splice(i, 1)"><UiIcon name="close" :size="13" /></button>
          </div>
        </div>
        <BookItemSearch v-if="cur_o.order.status === 'request'" :placeholder="$t('ضيف صنف أو بديل')" @pick="addLine" />
        <div class="bk-sum big"><span>{{ $t('الحساب') }}</span><span class="num">{{ fmtMoney(total, cur) }}</span></div>
        <template v-if="cur_o.order.status === 'ready' && can('pos.sell')">
          <UiField :label="$t('طريقة الدفع')" v-slot="x"><UiSelect :id="x.id" v-model="pay.method" :options="METHODS()" /></UiField>
          <UiField v-if="registers.length > 1" :label="$t('الخزنة')" v-slot="x"><UiSelect :id="x.id" v-model="pay.register_id" :options="registers.map((r: any) => ({ value: r.id, label: r.name }))" /></UiField>
        </template>
      </div>
      <template #footer>
        <div v-if="cur_o" class="row" style="gap:8px;width:100%">
          <UiButton v-if="['request', 'ready'].includes(cur_o.order.status)" variant="ghost" @click="cancel">{{ $t('إلغاء الطلب') }}</UiButton>
          <span class="grow"></span>
          <UiButton v-if="cur_o.order.status === 'request'" variant="primary" icon="check" :disabled="!lines.length || lines.some((l: any) => l.free < l.qty)" :loading="busy" @click="ready">{{ $t('اتجهزت') }}</UiButton>
          <UiButton v-if="cur_o.order.status === 'ready' && can('pos.sell')" variant="primary" icon="cash" :disabled="!pay.register_id" :loading="busy" @click="pickup">{{ $t('سلّم وحصّل {0}', [fmtMoney(total, cur)]) }}</UiButton>
        </div>
      </template>
    </UiDrawer>
  </div>
</template>
<script setup lang="ts">
import { computed, onMounted, reactive, ref, watch } from 'vue';
import { useRoute, useRouter } from 'vue-router';
import PageHeader from '../../shell/PageHeader.vue';
import { UiBadge, UiButton, UiDrawer, UiEmpty, UiField, UiIcon, UiSelect, UiSkeleton, UiTabs, confirm, fmtMoney, fmtNum, toast } from '../../ui';
import { api, errText } from '../../api';
import { can, me } from '../session';
import { t } from '../../i18n';
import { METHODS, stampIn } from '../bookings';
import { ORDER_STATUS, ORDER_TONE } from '../books';
import BookItemSearch from '../components/BookItemSearch.vue';
import '../bookings.css';
import '../vet.css';

/** Lists parents asked for: packed (and held on the shelf), told on WhatsApp, handed over with the bill. */
const route = useRoute(); const router = useRouter();
const cur = computed(() => me.value?.tenant.currency || 'EGP');
const tz = computed(() => me.value?.tenant.timezone || 'Africa/Cairo');
const stamp = (s: any) => stampIn(s, tz.value);
const tab = ref(['open', 'done', 'cancelled'].includes(String(route.query.tab)) ? String(route.query.tab) : 'open');
const d = ref<any>(null); const busy = ref(false);
async function load() { d.value = null; try { d.value = await api.get(`/api/v1/book/list-orders?tab=${tab.value}`); } catch (e) { toast.error(errText(e)); d.value = { items: [] }; } }
watch(tab, (v) => { router.replace({ query: v === 'open' ? {} : { tab: v } }); load(); });
const cur_o = ref<any>(null); const lines = ref<any[]>([]);
const total = computed(() => Math.round(lines.value.reduce((s, l) => s + l.unit_price * l.qty, 0) * 100) / 100);
async function open(o: any) {
  try { cur_o.value = await api.get(`/api/v1/book/list-orders/${o.id}`); lines.value = cur_o.value.lines.map((l: any) => ({ ...l })); } catch (e) { toast.error(errText(e)); }
}
function addLine(h: any) { lines.value.push({ variant_id: h.variant_id, name: h.name, qty: 1, unit_price: h.price, list_price: h.price, free: h.free ?? 1e9 }); }
async function ready() {
  busy.value = true;
  try { await api.post(`/api/v1/book/list-orders/${cur_o.value.order.id}/ready`, { lines: lines.value.map((l) => ({ variant_id: l.variant_id, qty: l.qty, item_id: l.item_id || null })) });
    toast.success(t('اتجهزت، وحاجتها اتحجزت على الرف')); cur_o.value = null; await load(); }
  catch (e) { toast.error(errText(e)); } finally { busy.value = false; }
}
const registers = ref<any[]>([]); const pay = reactive({ method: 'cash', register_id: '' });
async function pickup() {
  busy.value = true;
  try { const r = await api.post(`/api/v1/book/list-orders/${cur_o.value.order.id}/pickup`, { register_id: pay.register_id, payments: [{ method: pay.method, amount: total.value }] });
    toast.success(t('اتسلّمت — فاتورة {0}', [r.sale.code])); cur_o.value = null; await load(); }
  catch (e) { toast.error(errText(e)); } finally { busy.value = false; }
}
async function cancel() {
  if (!(await confirm({ title: t('تلغي طلب {0}؟', [cur_o.value.order.customer_label]), message: t('لو كان متجهز، حاجته هترجع للرف.'), danger: true, confirmLabel: t('ألغي الطلب'), cancelLabel: t('سيبه') }))) return;
  try { await api.post(`/api/v1/book/list-orders/${cur_o.value.order.id}/cancel`, {}); cur_o.value = null; await load(); } catch (e) { toast.error(errText(e)); }
}
onMounted(async () => {
  await load();
  try { registers.value = (await api.get('/api/v1/pos/boot')).registers || []; pay.register_id = registers.value.find((r: any) => r.open_shifts > 0)?.id || registers.value[0]?.id || ''; } catch { /* no till */ }
  if (route.query.open && d.value) { const o = d.value.items.find((x: any) => x.id === route.query.open); if (o) open(o); }
});
import '../books.css';
</script>
<style>
.lo-row{display:grid;grid-template-columns:minmax(160px,1.3fr) minmax(140px,1fr) 110px auto;gap:16px;align-items:center;width:100%;padding:12px 18px;border:0;background:transparent;color:inherit;text-align:start;cursor:pointer}
.lo-row:hover{background:var(--tile-2)}
.lo-who,.lo-list{display:flex;flex-direction:column;min-width:0}
.lo-row .num{font-variant-numeric:tabular-nums}
.lo-lines{display:flex;flex-direction:column;border:1px solid var(--line);border-radius:var(--r-2)}
.lo-line{display:flex;align-items:center;gap:10px;padding:8px 12px;border-top:1px solid var(--line)}
.lo-line:first-child{border-top:0}
.lo-line.short{background:color-mix(in srgb,var(--bad) 6%,transparent)}
.lo-line .num{font-variant-numeric:tabular-nums;white-space:nowrap}
@media (max-width:720px){.lo-row{grid-template-columns:minmax(0,1fr) auto;row-gap:6px}.lo-list{grid-column:1}}
</style>
