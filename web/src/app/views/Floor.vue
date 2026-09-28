<template>
  <div class="stack lg">
    <PageHeader :title="$t('الصالة')" :description="$t('افتح ترابيزة، سجّل الطلب وابعته للمطبخ على دفعات، واقفل الحساب كامل أو قسّمه.')">
      <template #actions>
        <UiSelect v-if="d && d.branches.length > 1" v-model="branchId" :options="d.branches.map((b: any) => ({ value: b.id, label: b.name }))" />
        <UiButton icon="refresh" :loading="loading" :aria-label="$t('تحديث')" @click="load" />
        <UiButton variant="primary" icon="plus" @click="openTakeaway">{{ $t('تيك أواي') }}</UiButton>
      </template>
    </PageHeader>

    <UiSkeleton v-if="loading && !d" :lines="6" />
    <UiError v-else-if="error" @retry="load" />
    <template v-else-if="d">
      <UiEmpty v-if="!d.tables.length" icon="coffee" :title="$t('لسه مفيش ترابيزات')" :text="$t('ضيف الترابيزات من «إعداد المطعم».')">
        <UiButton v-if="can('restaurant.manage')" variant="primary" to="/restaurant">{{ $t('إعداد المطعم') }}</UiButton>
      </UiEmpty>
      <template v-else>
        <div class="fl-areas">
          <button type="button" class="fl-area" :class="{ on: area === '' }" @click="area = ''">{{ $t('الكل') }} <span class="num">{{ busyCount('') }}/{{ d.tables.length }}</span></button>
          <button v-for="a in d.areas" :key="a.id" type="button" class="fl-area" :class="{ on: area === a.id }" @click="area = a.id">{{ a.name }} <span class="num">{{ busyCount(a.id) }}/{{ d.tables.filter((x: any) => x.area_id === a.id).length }}</span></button>
        </div>
        <div class="fl-grid">
          <button v-for="tb in shown" :key="tb.id" type="button" class="fl-table" :class="{ busy: !!tb.check_id, unsent: tb.unsent > 0, ready: tb.ready > 0 }" @click="tapTable(tb)">
            <span class="fl-name">{{ tb.name }}</span>
            <template v-if="tb.check_id">
              <strong class="num">{{ fmtMoney(tb.due, currency) }}</strong>
              <span class="caption">{{ $t('{0} فرد · {1}', [tb.guests, minutesSince(tb.opened_at)]) }}</span>
              <span v-if="tb.ready" class="fl-flag ok">{{ $t('جاهز للتقديم') }}</span>
              <span v-else-if="tb.unsent" class="fl-flag warn">{{ $t('{0} لسه ماتبعتش', [tb.unsent]) }}</span>
            </template>
            <span v-else class="caption t-3">{{ $t('فاضية · {0} كرسي', [tb.seats]) }}</span>
          </button>
        </div>
      </template>
      <section v-if="d.takeaway.length" class="panel">
        <div class="panel-head"><h2>{{ $t('تيك أواي مفتوح') }}</h2></div>
        <div class="panel-body fl-grid">
          <button v-for="k in d.takeaway" :key="k.check_id" type="button" class="fl-table busy" @click="openCheck(k.check_id)">
            <span class="fl-name mono ltr">{{ k.code }}</span><strong class="num">{{ fmtMoney(k.due, currency) }}</strong><span class="caption">{{ minutesSince(k.opened_at) }}</span>
          </button>
        </div>
      </section>
    </template>

    <!-- how many at the table -->
    <UiModal :open="!!guestsFor" :title="$t('كام فرد على {0}؟', [guestsFor?.name || ''])" size="sm" @close="guestsFor = null">
      <div class="fl-guests">
        <button v-for="n in 8" :key="n" type="button" class="fl-guest" @click="startCheck(guestsFor, n)">{{ n }}</button>
      </div>
    </UiModal>

    <!-- the check -->
    <UiDrawer :open="!!k" :title="k ? (k.table ? k.table.name : $t('تيك أواي')) : ''" :subtitle="k ? `${k.check.code} · ${$t('{0} فرد', [k.check.guests])} · ${k.check.waiter_label || ''}` : ''" width="1080px" @close="closeCheck">
      <div v-if="k" class="fl-check" :class="`show-${pane}`">
        <!-- on a phone the menu and the bill take turns -->
        <div v-if="k.check.status === 'open'" class="fl-panes">
          <button type="button" :class="{ on: pane === 'menu' }" @click="pane = 'menu'">{{ $t('المنيو') }}</button>
          <button type="button" :class="{ on: pane === 'bill' }" @click="pane = 'bill'">{{ $t('الحساب · {0}', [fmtMoney(k.bill.total, currency)]) }}<span v-if="unsent" class="fl-dot">{{ unsent }}</span></button>
        </div>
        <!-- the menu -->
        <section class="fl-menu" v-if="k.check.status === 'open'">
          <UiInput v-model="q" icon="search" :placeholder="$t('دوّر في المنيو')" />
          <div class="fl-cats">
            <button type="button" class="fl-cat" :class="{ on: !cat }" @click="cat = ''">{{ $t('الكل') }}</button>
            <button v-for="c in menu.categories" :key="c.id" type="button" class="fl-cat" :class="{ on: cat === c.id }" @click="cat = c.id">{{ c.name }}</button>
          </div>
          <div class="fl-items">
            <button v-for="it in menuShown" :key="it.variant_id" type="button" class="fl-item" @click="pick(it)">
              <span class="sm">{{ it.name }}</span>
              <span class="row between"><strong class="num">{{ fmtMoney(it.price, currency) }}</strong><UiIcon v-if="it.has_choices" name="sliders" :size="14" /></span>
            </button>
          </div>
        </section>

        <!-- what is on the check -->
        <section class="fl-bill">
          <div v-if="!k.items.length" class="t-3 sm" style="padding:24px 0;text-align:center">{{ $t('اختار من المنيو') }}</div>
          <div v-for="i in k.items" :key="i.id" class="fl-line" :class="i.status">
            <span class="num fl-qty">{{ fmtNum(i.qty, 2) }}×</span>
            <span class="grow stack" style="gap:0">
              <span class="sm">{{ i.name }}</span>
              <span class="caption t-3"><template v-if="i.seat">{{ $t('كرسي {0}', [i.seat]) }} · </template>{{ STATUS[i.status] }}<template v-if="i.note"> · {{ i.note }}</template><template v-if="i.void_reason"> · {{ i.void_reason }}</template></span>
            </span>
            <span class="num sm">{{ fmtMoney(i.total, currency) }}</span>
            <UiButton v-if="k.check.status === 'open' && (i.status === 'new' || (i.status === 'sent' && can('table.void')))" size="sm" variant="ghost" icon="close" :aria-label="$t('شيل')" @click="removeItem(i)" />
          </div>
          <div class="fl-totals">
            <div class="row between sm"><span>{{ $t('الأصناف') }}</span><span class="num">{{ fmtMoney(k.bill.subtotal, currency) }}</span></div>
            <div v-if="k.bill.service" class="row between sm"><span>{{ $t('خدمة {0}%', [k.bill.service_pct]) }}</span><span class="num">{{ fmtMoney(k.bill.service, currency) }}</span></div>
            <div class="row between"><strong>{{ $t('المطلوب') }}</strong><strong class="num fl-due">{{ fmtMoney(k.bill.total, currency) }}</strong></div>
            <div v-if="k.payments.length" class="caption t-3">{{ $t('اتدفع قبل كده: {0}', [k.payments.map((p: any) => `${p.code} ${fmtMoney(p.total, currency)}`).join('، ')]) }}</div>
          </div>
        </section>
      </div>
      <template v-if="k && k.check.status === 'open'" #footer>
        <UiButton variant="primary" icon="send" :disabled="!unsent" :loading="busy === 'send'" @click="send">{{ unsent ? $t('ابعت للمطبخ ({0})', [unsent]) : $t('كله اتبعت') }}</UiButton>
        <UiButton v-if="can('pos.sell')" variant="accent" icon="cash" :disabled="!k.bill.total" @click="openPay">{{ $t('الحساب') }}</UiButton>
        <UiButton icon="printer" class="fl-print" :disabled="!k.items.length" :aria-label="$t('فاتورة مبدئية')" @click="printBill"><span class="fl-print-label">{{ $t('فاتورة مبدئية') }}</span></UiButton>
        <div class="grow"></div>
        <UiMenu :items="checkMenu"><template #trigger><UiButton variant="ghost" icon="dots" :aria-label="$t('إجراءات')" /></template></UiMenu>
      </template>
    </UiDrawer>

    <ModifierPicker :open="!!choice" :title="choice?.item.name || ''" :groups="choice?.groups || []" :base-price="Number(choice?.item.price || 0)" :currency="currency" with-qty with-note
                    @close="choice = null" @confirm="(v) => { add(choice.item, v.qty, v.ids, v.note); choice = null; }" />

    <!-- paying -->
    <UiModal :open="payOpen" :title="$t('الحساب')" size="md" @close="payOpen = false">
      <div v-if="k" class="stack">
        <UiField v-if="registers.length > 1" :label="$t('الكاشير')" v-slot="x"><UiSelect :id="x.id" v-model="registerId" :options="registers.map((r: any) => ({ value: r.id, label: r.name }))" /></UiField>
        <div class="row between"><strong class="sm">{{ $t('مين هيدفع إيه') }}</strong><UiButton size="sm" variant="ghost" @click="toggleAll">{{ allPicked ? $t('شيل الكل') : $t('اختار الكل') }}</UiButton></div>
        <label v-for="i in payable" :key="i.id" class="fl-payline">
          <input type="checkbox" :checked="payPick.has(i.id)" @change="togglePay(i.id)" />
          <span class="grow sm">{{ fmtNum(i.qty, 2) }}× {{ i.name }}<span v-if="i.seat" class="caption t-3"> · {{ $t('كرسي {0}', [i.seat]) }}</span></span>
          <span class="num sm">{{ fmtMoney(i.total, currency) }}</span>
        </label>
        <div class="row between"><strong>{{ $t('المطلوب تقريبًا') }}</strong><strong class="num">{{ fmtMoney(payEstimate, currency) }}</strong></div>
        <div class="fl-methods">
          <button v-for="m in METHODS" :key="m.key" type="button" class="fl-method" :class="{ on: method === m.key }" @click="method = m.key">{{ m.label }}</button>
        </div>
        <UiField :label="method === 'cash' ? $t('المبلغ اللي استلمته') : $t('المبلغ')" v-slot="x"><UiInput :id="x.id" v-model="amount" dir="ltr" inputmode="decimal" /></UiField>
      </div>
      <template #footer>
        <UiButton variant="primary" block :loading="busy === 'pay'" :disabled="!payPick.size || !registerId || !(Number(amount) > 0)" @click="pay">{{ $t('ادفع') }}</UiButton>
      </template>
    </UiModal>
  </div>
</template>
<script setup lang="ts">
import { computed, onBeforeUnmount, onMounted, ref, watch } from 'vue';
import { useRoute, useRouter } from 'vue-router';
import PageHeader from '../../shell/PageHeader.vue';
import ModifierPicker from '../components/ModifierPicker.vue';
import { UiButton, UiDrawer, UiEmpty, UiError, UiField, UiIcon, UiInput, UiMenu, UiModal, UiSelect, UiSkeleton, fmtMoney, fmtNum, prompt, toast } from '../../ui';
import { api, errText, qs } from '../../api';
import { can, me } from '../session';
import { t } from '../../i18n';

/**
 * The floor, as a waiter holds it on a phone or a captain on a tablet: every table with what it owes, how
 * long it has been sitting and whether the kitchen has plates ready for it; a tap opens the check.
 */
const route = useRoute(); const router = useRouter();
const d = ref<any>(null); const loading = ref(true); const error = ref<any>(null);
const branchId = ref(''); const area = ref('');
const k = ref<any>(null); const menu = ref<any>({ categories: [], items: [] }); const q = ref(''); const cat = ref('');
const guestsFor = ref<any>(null); const choice = ref<any>(null); const busy = ref(''); const pane = ref<'menu' | 'bill'>('bill');
const registers = ref<any[]>([]); const registerId = ref(readReg());
const payOpen = ref(false); const payPick = ref(new Set<string>()); const method = ref('cash'); const amount = ref('');
const currency = computed(() => me.value?.tenant.currency || 'EGP');
const STATUS: Record<string, string> = { new: t('لسه ماتبعتش'), sent: t('في المطبخ'), paid: t('اتدفع'), void: t('اتلغى') };
const METHODS = [{ key: 'cash', label: t('كاش') }, { key: 'card', label: t('كارت') }, { key: 'wallet', label: t('محفظة') }];

function readReg() { try { return localStorage.getItem('ros.floor.register') || ''; } catch { return ''; } }
watch(registerId, (v) => { try { localStorage.setItem('ros.floor.register', v); } catch { /* per visit then */ } });

const shown = computed(() => (d.value?.tables || []).filter((x: any) => !area.value || x.area_id === area.value));
const busyCount = (a: string) => (d.value?.tables || []).filter((x: any) => x.check_id && (!a || x.area_id === a)).length;
const menuShown = computed(() => {
  const s = q.value.trim();
  return menu.value.items.filter((i: any) => (!cat.value || i.category_id === cat.value) && (!s || i.name.includes(s))).slice(0, 120);
});
const unsent = computed(() => (k.value?.items || []).filter((i: any) => i.status === 'new').length);
const payable = computed(() => (k.value?.items || []).filter((i: any) => i.status === 'new' || i.status === 'sent'));
const allPicked = computed(() => payable.value.length > 0 && payable.value.every((i: any) => payPick.value.has(i.id)));
const payEstimate = computed(() => {
  const goods = payable.value.filter((i: any) => payPick.value.has(i.id)).reduce((n: number, i: any) => n + i.total, 0);
  return Math.round(goods * (1 + (k.value?.bill.service_pct || 0) / 100) * 100) / 100;
});
const checkMenu = computed(() => [
  { label: t('نقل لترابيزة تانية'), icon: 'refresh', action: moveCheck },
  { label: t('إلغاء الحساب'), icon: 'ban', danger: true, action: voidCheck },
]);

function minutesSince(at: string) {
  const m = Math.max(0, Math.round((Date.now() - new Date(at).getTime()) / 60000));
  return m < 60 ? t('{0} د', [m]) : t('{0} س {1} د', [Math.floor(m / 60), m % 60]);
}

async function load() {
  loading.value = true; error.value = null;
  try {
    d.value = await api.get(`/api/v1/floor${qs({ branch_id: branchId.value || undefined })}`);
    if (!branchId.value) branchId.value = d.value.branch_id;
  } catch (e) { error.value = e; } finally { loading.value = false; }
}
watch(branchId, (v, old) => { if (old) load(); });

async function ensureMenu() { if (!menu.value.items.length) menu.value = await api.get('/api/v1/floor/menu'); }
function tapTable(tb: any) { if (tb.check_id) openCheck(tb.check_id); else guestsFor.value = tb; }
async function startCheck(tb: any, guests: number) {
  guestsFor.value = null;
  try { const c = await api.post('/api/v1/checks', { branch_id: branchId.value, table_id: tb.id, guests }); await openCheck(c.id); load(); }
  catch (e) { toast.error(errText(e)); }
}
async function openTakeaway() {
  try { const c = await api.post('/api/v1/checks', { branch_id: branchId.value, table_id: null, guests: 1 }); await openCheck(c.id); load(); }
  catch (e) { toast.error(errText(e)); }
}
async function openCheck(id: string) {
  try {
    await ensureMenu();
    k.value = await api.get(`/api/v1/checks/${id}`);
    // an empty check starts at the menu; one with food on it starts at the bill
    pane.value = k.value.items.length ? 'bill' : 'menu';
    if (route.query.check !== id) router.replace({ query: { ...route.query, check: id } });
  } catch (e) { toast.error(errText(e)); }
}
function closeCheck() { k.value = null; const { check: _c, ...rest } = route.query; router.replace({ query: rest }); load(); }

async function pick(it: any) {
  if (!it.has_choices) return add(it, 1, [], null);
  try { const r = await api.get(`/api/v1/products/${it.product_id}/modifiers`); choice.value = { item: it, groups: r.groups }; }
  catch (e) { toast.error(errText(e)); }
}
async function add(it: any, qty: number, modifiers: string[], note: string | null) {
  try { k.value = await api.post(`/api/v1/checks/${k.value.check.id}/items`, { items: [{ variant_id: it.variant_id, qty, modifiers, note }] }); }
  catch (e) { toast.error(errText(e)); }
}
async function removeItem(i: any) {
  let reason: string | null = null;
  if (i.status === 'sent') { reason = await prompt({ title: t('إلغاء «{0}»', [i.name]), label: t('السبب — المطبخ هيعرف'), danger: true }); if (!reason) return; }
  try { await api.post(`/api/v1/check-items/${i.id}/void`, { reason }); k.value = await api.get(`/api/v1/checks/${k.value.check.id}`); }
  catch (e) { toast.error(errText(e)); }
}
async function send() {
  busy.value = 'send';
  try { const r = await api.post(`/api/v1/checks/${k.value.check.id}/send`, {}); k.value = r.check; toast.success(t('اتبعت للمطبخ ({0} تذكرة)', [r.tickets])); }
  catch (e) { toast.error(errText(e)); } finally { busy.value = ''; }
}
async function moveCheck() {
  const free = d.value.tables.filter((x: any) => !x.check_id);
  const name = await prompt({ title: t('نقل لترابيزة'), label: t('اسم الترابيزة الفاضية'), placeholder: free.slice(0, 4).map((x: any) => x.name).join('، ') });
  if (!name) return;
  const target = free.find((x: any) => x.name.trim() === name.trim());
  if (!target) return toast.error(t('مفيش ترابيزة فاضية بالاسم ده'));
  try { await api.post(`/api/v1/checks/${k.value.check.id}/move`, { table_id: target.id }); await openCheck(k.value.check.id); load(); }
  catch (e) { toast.error(errText(e)); }
}
async function voidCheck() {
  const reason = await prompt({ title: t('إلغاء الحساب {0}', [k.value.check.code]), label: t('السبب'), danger: true });
  if (!reason) return;
  try { await api.post(`/api/v1/checks/${k.value.check.id}/void`, { reason }); closeCheck(); }
  catch (e) { toast.error(errText(e)); }
}

async function openPay() {
  try {
    if (!registers.value.length) registers.value = (await api.get('/api/v1/pos/boot')).registers.filter((r: any) => r.branch_id === branchId.value);
    if (!registers.value.some((r: any) => r.id === registerId.value)) registerId.value = registers.value[0]?.id || '';
    if (!registerId.value) return toast.error(t('مفيش كاشير في الفرع ده — ضيف نقطة بيع الأول'));
    payPick.value = new Set(payable.value.map((i: any) => i.id)); method.value = 'cash';
    amount.value = String(payEstimate.value); payOpen.value = true;
  } catch (e) { toast.error(errText(e)); }
}
function togglePay(id: string) { const s = new Set(payPick.value); if (s.has(id)) s.delete(id); else s.add(id); payPick.value = s; amount.value = String(payEstimate.value); }
function toggleAll() { payPick.value = allPicked.value ? new Set() : new Set(payable.value.map((i: any) => i.id)); amount.value = String(payEstimate.value); }
async function pay() {
  busy.value = 'pay';
  try {
    const ids = [...payPick.value];
    const r = await api.post(`/api/v1/checks/${k.value.check.id}/pay`, {
      register_id: registerId.value, item_ids: allPicked.value ? null : ids, payments: [{ method: method.value, amount: Number(amount.value) }],
    });
    payOpen.value = false;
    toast.success(r.sale.change_given > 0 ? t('اتدفع {0} — الباقي {1}', [r.sale.code, fmtMoney(r.sale.change_given, currency.value)]) : t('اتدفع {0}', [r.sale.code]));
    if (r.closed) closeCheck(); else k.value = await api.get(`/api/v1/checks/${k.value.check.id}`);
  } catch (e) { toast.error(errText(e)); } finally { busy.value = ''; }
}
function printBill() { window.open(`/checks/${k.value.check.id}/print`, '_blank', 'noopener,width=420,height=640'); }

// a floor changes under everyone's feet: refresh it while nobody is inside a check
let timer: any = null;
onMounted(async () => { await load(); if (route.query.check) openCheck(String(route.query.check)); timer = setInterval(() => { if (!k.value && !document.hidden) load(); }, 15000); });
onBeforeUnmount(() => clearInterval(timer));
</script>
<style>
.fl-areas{display:flex;gap:8px;overflow-x:auto;scrollbar-width:none}
.fl-area{flex:none;height:36px;padding:0 14px;border-radius:var(--r-pill);border:1px solid var(--line);background:var(--tile);color:var(--ink-2);font-size:var(--fs-sm);display:flex;gap:8px;align-items:center}
.fl-area.on{background:var(--brand);border-color:var(--brand);color:var(--brand-ink)}
.fl-grid{display:grid;grid-template-columns:repeat(auto-fill,minmax(150px,1fr));gap:12px}
.fl-table{display:flex;flex-direction:column;align-items:flex-start;gap:4px;min-height:110px;padding:14px;border-radius:var(--r-3);border:1.5px dashed var(--line-strong, var(--line));background:var(--tile);color:var(--ink);text-align:start;cursor:pointer}
.fl-table.busy{border-style:solid;border-color:var(--brand);background:var(--brand-soft)}
.fl-table.unsent{border-color:var(--warn)}
.fl-table.ready{border-color:var(--ok);box-shadow:0 0 0 3px var(--ok-soft)}
.fl-name{font-family:var(--display);font-size:20px;font-weight:700}
.fl-flag{font-size:var(--fs-caption);padding:2px 8px;border-radius:var(--r-pill);font-weight:600}
.fl-flag.ok{background:var(--ok-soft);color:var(--ok)}
.fl-flag.warn{background:var(--warn-soft);color:var(--warn)}
.fl-guests{display:grid;grid-template-columns:repeat(4,1fr);gap:10px}
.fl-guest{height:64px;border-radius:var(--r-3);border:1px solid var(--line);background:var(--tile);color:var(--ink);font-size:24px;font-weight:700}
.fl-check{display:grid;grid-template-columns:minmax(0,1.3fr) minmax(0,1fr);gap:18px;align-items:start}
.fl-menu{display:flex;flex-direction:column;gap:10px;min-width:0}
.fl-cats{display:flex;gap:6px;overflow-x:auto;scrollbar-width:none}
.fl-cat{flex:none;height:32px;padding:0 12px;border-radius:var(--r-pill);border:1px solid var(--line);background:var(--tile);color:var(--ink-2);font-size:var(--fs-caption)}
.fl-cat.on{background:var(--ink);color:var(--ground);border-color:var(--ink)}
.fl-items{display:grid;grid-template-columns:repeat(auto-fill,minmax(130px,1fr));gap:8px;max-height:62vh;overflow:auto}
.fl-item{display:flex;flex-direction:column;justify-content:space-between;gap:8px;min-height:78px;padding:10px;border-radius:var(--r-2);border:1px solid var(--line);background:var(--tile);color:var(--ink);text-align:start;cursor:pointer}
.fl-item:active{transform:scale(.98)}
.fl-bill{display:flex;flex-direction:column;gap:2px;position:sticky;top:0}
.fl-line{display:flex;align-items:center;gap:10px;padding:8px 0;border-bottom:1px solid var(--line)}
.fl-line.new{background:linear-gradient(90deg, transparent, var(--warn-soft))}
.fl-line.void{opacity:.5;text-decoration:line-through}
.fl-line.paid{opacity:.6}
.fl-qty{min-width:34px;font-weight:700}
.fl-totals{display:flex;flex-direction:column;gap:6px;padding-top:12px}
.fl-due{font-size:22px}
.fl-payline{display:flex;align-items:center;gap:10px;padding:8px 0;border-bottom:1px solid var(--line);cursor:pointer}
.fl-payline input{width:18px;height:18px;accent-color:var(--brand)}
.fl-methods{display:grid;grid-template-columns:repeat(3,1fr);gap:8px}
.fl-method{height:44px;border-radius:var(--r-2);border:1px solid var(--line);background:var(--tile);color:var(--ink);font-weight:600}
.fl-method.on{background:var(--brand);border-color:var(--brand);color:var(--brand-ink)}
.fl-panes{display:none}
.fl-dot{margin-inline-start:6px;min-width:18px;height:18px;padding:0 5px;border-radius:9px;background:var(--warn);color:#111;font-size:11px;display:inline-grid;place-items:center}
@media (max-width:820px){
  .fl-check{grid-template-columns:1fr}.fl-bill{position:static}.fl-items{max-height:none}
  .fl-panes{display:grid;grid-template-columns:1fr 1fr;gap:6px;position:sticky;top:0;z-index:2;background:var(--ground);padding-bottom:6px}
  .fl-panes button{height:40px;border-radius:var(--r-2);border:1px solid var(--line);background:var(--tile);color:var(--ink-2);font-weight:600}
  .fl-panes button.on{background:var(--brand);border-color:var(--brand);color:var(--brand-ink)}
  .fl-check.show-menu .fl-bill,.fl-check.show-bill .fl-menu{display:none}
  .fl-print-label{display:none}
}
</style>
