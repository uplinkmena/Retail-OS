<template>
  <div class="stack lg">
    <PageHeader :title="$t('طلبات الشات')" :description="$t('العميل بيكتب طلبه على واتساب. لو كل الأصناف واضحة بيرجعله السلة ولينك يأكد منه لوحده؛ لو فيه حاجة مش واضحة بتستناك هنا تظبطها وتبعتها.')">
      <template #actions><UiButton icon="refresh" :loading="loading" @click="load">{{ $t('تحديث') }}</UiButton></template>
    </PageHeader>

    <UiTabs v-model="tab" :tabs="tabs" />
    <UiError v-if="error" @retry="load" />
    <UiSkeleton v-else-if="loading && !items.length" :lines="5" />
    <UiEmpty v-else-if="!items.length" icon="whatsapp" :title="tab === 'review' ? $t('مفيش حاجة مستنياك') : $t('مفيش طلبات هنا')"
             :text="tab === 'review' ? $t('أي رسالة فيها صنف مش واضح هتظهر هنا.') : ''" />

    <div v-else class="co-list">
      <button v-for="k in items" :key="k.id" type="button" class="co-card" :class="{ review: k.status === 'review' }" @click="openCart(k.id)">
        <header class="row between">
          <span class="row" style="gap:8px"><strong class="mono ltr">{{ k.code }}</strong><UiBadge :tone="TONE[k.status]" dot>{{ STATUS[k.status] }}</UiBadge><UiBadge v-if="k.parser === 'ai'" tone="accent">{{ $t('بمساعدة الذكاء') }}</UiBadge></span>
          <span class="caption t-3">{{ fmtRel(k.created_at) }}</span>
        </header>
        <div class="row between">
          <span class="sm"><strong>{{ k.customer_label || $t('عميل جديد') }}</strong> · <span class="mono ltr">{{ k.phone }}</span></span>
          <strong class="num">{{ fmtMoney(k.total, currency) }}</strong>
        </div>
        <p class="co-said">{{ k.raw_text }}</p>
        <span class="caption t-3">
          {{ $t('{0} صنف', [k.lines.length]) }}<template v-if="k.unresolved.length"> · <span class="t-bad">{{ $t('{0} مش واضح', [k.unresolved.length]) }}</span></template>
          <template v-if="k.order_code"> · {{ $t('بقى طلب {0}', [k.order_code]) }}</template>
        </span>
      </button>
    </div>

    <UiDrawer :open="!!d" :title="d ? d.cart.code : ''" :subtitle="d ? `${d.cart.customer_label || $t('عميل جديد')} · ${d.cart.phone}` : ''" width="620px" @close="close">
      <div v-if="d" class="stack">
        <UiAlert v-if="d.cart.status === 'ordered'" tone="success" :title="$t('بقى طلب')">{{ $t('العميل أكّد من اللينك: {0}', [d.cart.order_code || '—']) }}</UiAlert>
        <UiAlert v-else-if="d.cart.status === 'dismissed'" tone="neutral" :title="$t('اتلغى')">{{ d.cart.dismissed_reason || '—' }}</UiAlert>
        <UiAlert v-else-if="d.cart.status !== 'review'" tone="info">{{ d.cart.status === 'opened' ? $t('العميل فتح اللينك ولسه ماأكّدش.') : $t('السلة اتبعتت للعميل. لو عدّلت وبعتّ تاني، اللينك القديم بيبطل.') }}</UiAlert>

        <section class="co-block">
          <h3 class="sm">{{ $t('العميل كتب') }}</h3>
          <p class="co-said big">{{ d.cart.raw_text }}</p>
          <details v-if="d.messages.length > 1" class="caption t-3">
            <summary>{{ $t('رسايله الأخيرة ({0})', [d.messages.length]) }}</summary>
            <p v-for="m in d.messages" :key="m.id" class="co-msg">{{ m.text }} <span class="t-3">· {{ fmtRel(m.at) }}</span></p>
          </details>
        </section>

        <section v-for="(u, i) in doubts" :key="i" class="co-block co-doubt">
          <h3 class="sm">{{ $t('مش واضح: «{0}»', [u.said]) }}</h3>
          <div v-if="u.candidates.length" class="row wrap">
            <UiButton v-for="c in u.candidates" :key="c.variant_id" size="sm" variant="outline" :disabled="!editable" @click="pickCandidate(i, c)">{{ c.name }} · {{ fmtMoney(c.price, currency) }}</UiButton>
          </div>
          <p v-else class="caption t-3">{{ $t('مالقيناش حاجة شبهه — دوّر عليه تحت، أو سيبه لو المحل مابيبيعهوش.') }}</p>
          <UiButton size="sm" variant="ghost" :disabled="!editable" @click="doubts.splice(i, 1)">{{ $t('تجاهل') }}</UiButton>
        </section>

        <section class="co-block">
          <h3 class="sm">{{ $t('السلة') }}</h3>
          <UiEmpty v-if="!lines.length" :title="$t('السلة فاضية')" />
          <div v-for="(l, i) in lines" :key="l.variant_id" class="co-line">
            <span class="grow stack" style="gap:0"><strong class="sm">{{ l.name }}</strong><span v-if="l.said" class="caption t-3">«{{ l.said }}»</span></span>
            <UiInput v-model="l.qty" class="co-qty" dir="ltr" inputmode="decimal" :disabled="!editable" :aria-label="$t('الكمية')" />
            <span class="num sm co-amt">{{ fmtMoney(Number(l.qty) * l.price, currency) }}</span>
            <UiButton v-if="editable" size="sm" variant="ghost" icon="trash" :aria-label="$t('شيل')" @click="lines.splice(i, 1)" />
          </div>
          <div class="row between"><strong>{{ $t('الإجمالي') }}</strong><strong class="num">{{ fmtMoney(total, currency) }}</strong></div>
          <div v-if="editable" class="co-find">
            <UiInput v-model="q" icon="search" :placeholder="$t('ضيف صنف — اكتب اسمه')" @update:model-value="find" />
            <div v-if="found.length" class="co-found">
              <button v-for="f in found" :key="f.variant_id" type="button" class="co-found-item" @click="addLine(f, 1)">
                <span class="grow">{{ f.name }}</span><span class="num t-3">{{ fmtMoney(f.price, currency) }}</span>
              </button>
            </div>
          </div>
        </section>
      </div>
      <template v-if="d && editable" #footer>
        <UiButton variant="primary" icon="send" :loading="busy === 'send'" :disabled="!lines.length || !validQty" @click="saveAndSend">{{ d.cart.status === 'review' ? $t('ابعت السلة للعميل') : $t('ابعت تاني') }}</UiButton>
        <UiButton :loading="busy === 'save'" :disabled="!validQty" @click="save()">{{ $t('حفظ') }}</UiButton>
        <div class="grow"></div>
        <UiButton variant="ghost" :loading="busy === 'dismiss'" @click="dismiss">{{ $t('إلغاء الطلب') }}</UiButton>
      </template>
    </UiDrawer>
  </div>
</template>
<script setup lang="ts">
import { computed, onMounted, ref, watch } from 'vue';
import { useRoute, useRouter } from 'vue-router';
import PageHeader from '../../shell/PageHeader.vue';
import { UiAlert, UiBadge, UiButton, UiDrawer, UiEmpty, UiError, UiInput, UiSkeleton, UiTabs, fmtMoney, fmtRel, prompt, toast } from '../../ui';
import { api, errText, qs } from '../../api';
import { can, me } from '../session';
import { t } from '../../i18n';

const route = useRoute(); const router = useRouter();
const tab = ref(String(route.query.tab || 'review'));
const items = ref<any[]>([]); const counts = ref<Record<string, number>>({}); const loading = ref(true); const error = ref<any>(null);
const d = ref<any>(null); const lines = ref<any[]>([]); const doubts = ref<any[]>([]); const busy = ref('');
const q = ref(''); const found = ref<any[]>([]);
const currency = computed(() => me.value?.tenant.currency || 'EGP');
const STATUS: Record<string, string> = { review: t('محتاج مراجعة'), sent: t('اتبعتت للعميل'), opened: t('العميل فتحها'), ordered: t('بقت طلب'), dismissed: t('اتلغت') };
const TONE: Record<string, any> = { review: 'warning', sent: 'info', opened: 'primary', ordered: 'success', dismissed: 'neutral' };
const tabs = computed(() => [
  { key: 'review', label: STATUS.review, count: counts.value.review },
  { key: 'sent', label: STATUS.sent, count: counts.value.sent },
  { key: 'opened', label: STATUS.opened, count: counts.value.opened },
  { key: 'ordered', label: STATUS.ordered, count: counts.value.ordered },
  { key: 'dismissed', label: STATUS.dismissed },
]);
const editable = computed(() => !!d.value && ['review', 'sent', 'opened'].includes(d.value.cart.status) && can('order.manage'));
const total = computed(() => lines.value.reduce((n, l) => n + Number(l.qty || 0) * Number(l.price), 0));
const validQty = computed(() => lines.value.every((l) => Number(l.qty) > 0));

async function load() {
  error.value = null; loading.value = true;
  try { const r = await api.get(`/api/v1/chat-carts${qs({ status: tab.value })}`); items.value = r.items; counts.value = r.counts; }
  catch (e) { error.value = e; } finally { loading.value = false; }
}
watch(tab, () => { router.replace({ query: { ...route.query, tab: tab.value } }); load(); });

async function openCart(id: string) {
  try {
    d.value = await api.get(`/api/v1/chat-carts/${id}`);
    lines.value = d.value.cart.lines.map((l: any) => ({ ...l, qty: String(l.qty) }));
    doubts.value = [...d.value.cart.unresolved];
    q.value = ''; found.value = [];
    if (route.query.open !== id) router.replace({ query: { ...route.query, open: id } });
  } catch (e) { toast.error(errText(e)); }
}
function close() { d.value = null; const { open: _o, ...rest } = route.query; router.replace({ query: rest }); }

function addLine(f: any, qty: number) {
  const same = lines.value.find((l) => l.variant_id === f.variant_id);
  if (same) same.qty = String(Number(same.qty) + qty);
  else lines.value.push({ variant_id: f.variant_id, name: f.name, price: f.price, qty: String(qty), said: '' });
  q.value = ''; found.value = [];
}
function pickCandidate(i: number, c: any) { addLine(c, Number(doubts.value[i].qty) || 1); doubts.value.splice(i, 1); }

let findTimer: any;
function find() {
  clearTimeout(findTimer);
  const v = q.value.trim();
  if (!v) { found.value = []; return; }
  findTimer = setTimeout(async () => { try { found.value = (await api.get(`/api/v1/chat-carts/products${qs({ q: v })}`)).items; } catch { found.value = []; } }, 250);
}

async function save(quiet = false) {
  busy.value = quiet ? busy.value : 'save';
  try {
    const r = await api.put(`/api/v1/chat-carts/${d.value.cart.id}/lines`, { lines: lines.value.map((l) => ({ variant_id: l.variant_id, qty: Number(l.qty) })), keep_unresolved: doubts.value.length > 0 });
    d.value.cart = r.cart;
    if (!quiet) { toast.success(t('اتحفظ')); await load(); }
    return true;
  } catch (e) { toast.error(errText(e)); return false; } finally { if (!quiet) busy.value = ''; }
}
async function saveAndSend() {
  busy.value = 'send';
  try {
    if (!(await save(true))) return;
    const r = await api.post(`/api/v1/chat-carts/${d.value.cart.id}/send`, {});
    d.value.cart = r.cart; doubts.value = [];
    toast.success(t('السلة اتبعتت للعميل على واتساب')); await load();
  } catch (e) { toast.error(errText(e)); } finally { busy.value = ''; }
}
async function dismiss() {
  const reason = await prompt({ title: t('إلغاء {0}', [d.value.cart.code]), label: t('السبب (اختياري)'), placeholder: t('مثلاً: العميل كان بيسأل بس') });
  if (reason === null) return;
  busy.value = 'dismiss';
  try { await api.post(`/api/v1/chat-carts/${d.value.cart.id}/dismiss`, { reason: reason || null }); close(); await load(); }
  catch (e) { toast.error(errText(e)); } finally { busy.value = ''; }
}
onMounted(async () => { await load(); if (route.query.open) openCart(String(route.query.open)); });
</script>
<style>
.co-list{display:grid;grid-template-columns:repeat(auto-fill,minmax(320px,1fr));gap:12px}
.co-card{display:flex;flex-direction:column;gap:8px;text-align:start;padding:14px;border-radius:var(--r-3);border:1px solid var(--line);background:var(--tile);color:var(--ink);cursor:pointer}
.co-card.review{border-color:var(--warn);border-inline-start-width:4px}
.co-card:hover{border-color:var(--brand)}
.co-said{margin:0;padding:8px 10px;border-radius:var(--r-2);background:var(--tile-2);font-size:var(--fs-sm);white-space:pre-wrap;display:-webkit-box;-webkit-line-clamp:3;-webkit-box-orient:vertical;overflow:hidden}
.co-said.big{-webkit-line-clamp:unset;font-size:15px}
.co-msg{margin:6px 0 0;white-space:pre-wrap}
.co-block{display:flex;flex-direction:column;gap:10px;padding:14px;border:1px solid var(--line);border-radius:var(--r-3);background:var(--tile)}
.co-doubt{border-color:var(--warn)}
.co-line{display:flex;align-items:center;gap:10px;padding:6px 0;border-bottom:1px solid var(--line)}
.co-qty{width:84px}
.co-amt{min-width:90px;text-align:end}
.co-find{position:relative}
.co-found{position:absolute;inset-inline:0;top:calc(100% + 4px);z-index:5;background:var(--tile);border:1px solid var(--line);border-radius:var(--r-2);box-shadow:var(--shadow-2, 0 8px 24px rgba(0,0,0,.12));max-height:260px;overflow:auto}
.co-found-item{display:flex;gap:10px;width:100%;padding:10px 12px;border:0;background:none;color:var(--ink);text-align:start;cursor:pointer}
.co-found-item:hover{background:var(--tile-2)}
</style>
