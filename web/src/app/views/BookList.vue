<template>
  <div class="stack lg">
    <RouterLink to="/lists" class="vv-back"><UiIcon name="chevron-right" :size="16" />{{ $t('قوايم المدارس') }}</RouterLink>
    <UiSkeleton v-if="!d" :lines="10" />
    <template v-else>
      <PageHeader :title="`${d.list.school} — ${d.list.grade}`" :description="d.list.year ? $t('سنة {0}', [d.list.year]) : ''">
        <template #actions>
          <template v-if="mode === 'view'">
            <UiButton v-if="can('book.manage')" variant="ghost" icon="edit" @click="startEdit">{{ $t('عدّل البنود') }}</UiButton>
            <UiButton v-if="can('book.manage')" variant="ghost" icon="copy" @click="cpOpen = true">{{ $t('انسخها لصف تاني') }}</UiButton>
            <UiButton v-if="can('book.sell')" variant="outline" icon="user" @click="orOpen = true">{{ $t('طلب لولي أمر') }}</UiButton>
            <UiButton v-if="can('book.sell') && can('pos.sell')" variant="primary" icon="cash" @click="startSell">{{ $t('بيع القايمة') }}</UiButton>
          </template>
          <UiButton v-else variant="ghost" icon="close" @click="mode = 'view'">{{ mode === 'edit' ? $t('رجوع من غير حفظ') : $t('رجوع') }}</UiButton>
        </template>
      </PageHeader>
      <p v-if="d.list.notes" class="bl-notes"><UiIcon name="info" :size="15" />{{ d.list.notes }}</p>

      <div class="bl-grid">
        <!-- the page itself -->
        <div class="stack">
          <template v-if="mode !== 'edit'">
            <ListSheet :school="d.list.school" :grade="d.list.grade" :year="d.list.year" :lines="sheetLines" :selectable="mode === 'sell'" :picked="picked" show-stock @toggle="(i: number) => (picked[i] = !picked[i])">
              <template v-if="mode === 'sell'" #action="{ line, index }">
                <UiButton v-if="line.state !== 'ok' || line.sub" size="sm" variant="ghost" @click="openSub(index)">{{ line.sub ? $t('غيّر') : $t('بديل') }}</UiButton>
              </template>
              <template #foot>
                <div v-if="mode === 'sell'" class="bl-sum"><span>{{ $t('المختار') }}</span><strong class="num">{{ fmtMoney(sellGross, cur) }}</strong></div>
                <div v-else class="bl-sum"><span>{{ $t('القايمة') }}</span><strong class="num">{{ fmtMoney(d.total, cur) }}</strong></div>
              </template>
            </ListSheet>
            <UiEmpty v-if="!d.lines.length" icon="file" :title="$t('القايمة فاضية')" :text="$t('اكتب البنود زي ما هي في ورقة المدرسة، واربط كل بند بصنف من الرف.')">
              <UiButton v-if="can('book.manage')" variant="primary" icon="edit" @click="startEdit">{{ $t('اكتب البنود') }}</UiButton>
            </UiEmpty>
          </template>

          <!-- writing the lines -->
          <section v-else class="panel">
            <div class="panel-head"><h2>{{ $t('بنود القايمة') }}</h2><span class="caption t-3">{{ $t('زي ما هي مكتوبة في ورقة المدرسة') }}</span></div>
            <div class="panel-body stack">
              <div v-for="(e, i) in edit" :key="e.k" class="bl-ed">
                <span class="bl-ed-n">{{ i + 1 }}</span>
                <div class="stack" style="gap:6px;min-width:0">
                  <UiInput v-model="e.label" :placeholder="$t('كشكول 80 ورقة مسطر')" :aria-label="$t('البند {0}', [i + 1])" />
                  <div class="bl-ed-link">
                    <template v-if="e.variant_id"><UiIcon name="link" :size="14" /><span class="sm">{{ e.item_name }}</span><span class="caption t-3 num">{{ fmtNum(e.price) }}</span>
                      <button type="button" class="vv-x" :aria-label="$t('شيل الربط')" @click="e.variant_id = null; e.item_name = ''"><UiIcon name="close" :size="12" /></button></template>
                    <BookItemSearch v-else :placeholder="$t('اربطه بصنف من الرف')" @pick="(h: any) => { e.variant_id = h.variant_id; e.item_name = h.name; e.price = h.price; if (!e.label.trim()) e.label = h.name; }" />
                  </div>
                </div>
                <label class="bl-ed-q"><span class="caption t-3">{{ $t('العدد') }}</span><input v-model="e.qty" type="number" min="1" dir="ltr" :aria-label="$t('عدد {0}', [e.label || i + 1])" /></label>
                <label class="bl-ed-o"><input v-model="e.optional" type="checkbox" /><span class="caption">{{ $t('اختياري') }}</span></label>
                <button type="button" class="vv-x" :aria-label="$t('شيل البند {0}', [i + 1])" @click="edit.splice(i, 1)"><UiIcon name="trash" :size="14" /></button>
              </div>
              <div class="row" style="gap:8px">
                <UiButton icon="plus" @click="addLine">{{ $t('بند') }}</UiButton>
                <span class="grow"></span>
                <UiButton variant="primary" icon="check" :loading="busy === 'edit'" :disabled="!edit.length || edit.some((e: any) => !e.label.trim() || !(Number(e.qty) > 0))" @click="saveEdit">{{ $t('حفظ القايمة') }}</UiButton>
              </div>
            </div>
          </section>
        </div>

        <!-- beside it: the money and the season -->
        <aside class="stack">
          <section v-if="mode === 'sell'" class="panel bl-pay">
            <div class="panel-head"><h2>{{ $t('بيع القايمة') }}</h2><span class="caption t-3">{{ $t('{0} بند', [pickedCount]) }}</span></div>
            <div class="panel-body stack">
              <div class="bk-sum"><span>{{ $t('الأصناف') }}</span><span class="num">{{ fmtMoney(sellGross, cur) }}</span></div>
              <div v-if="d.discount_pct" class="bk-sum"><span>{{ $t('خصم القايمة {0}%', [d.discount_pct]) }}</span><span class="num">− {{ fmtMoney(sellGross - sellNet, cur) }}</span></div>
              <div class="bk-sum big"><span>{{ $t('يدفع') }}</span><span class="num">{{ fmtMoney(sellNet, cur) }}</span></div>
              <UiField :label="$t('طريقة الدفع')" v-slot="x"><UiSelect :id="x.id" v-model="pay.method" :options="METHODS()" /></UiField>
              <UiField v-if="registers.length > 1" :label="$t('الخزنة')" v-slot="x"><UiSelect :id="x.id" v-model="pay.register_id" :options="registers.map((r: any) => ({ value: r.id, label: r.name }))" /></UiField>
              <UiAlert v-if="!registers.length" tone="warning">{{ $t('مفيش خزنة مفتوحة. افتح وردية الأول.') }}</UiAlert>
              <UiButton variant="primary" icon="check" block :disabled="!pickedCount || !pay.register_id" :loading="busy === 'sell'" @click="sell">{{ $t('حصّل {0}', [fmtMoney(sellNet, cur)]) }}</UiButton>
            </div>
          </section>
          <template v-else>
            <section class="panel">
              <div class="panel-body bl-facts">
                <div><span>{{ $t('سعر القايمة') }}</span><strong class="num">{{ fmtMoney(d.total, cur) }}</strong></div>
                <div v-if="d.discount_pct"><span>{{ $t('بعد خصم {0}%', [d.discount_pct]) }}</span><strong class="num">{{ fmtMoney(d.total * (1 - d.discount_pct / 100), cur) }}</strong></div>
                <div><span>{{ $t('شنط كاملة من الرف') }}</span><strong class="num" :class="d.bags ? '' : 't-bad'">{{ d.bags }}</strong></div>
                <div v-if="d.short"><span>{{ $t('بنود ناقصة') }}</span><strong class="num t-bad">{{ d.short }}</strong></div>
                <div v-if="d.unmapped"><span>{{ $t('بنود مش متحددة') }}</span><strong class="num t-warn">{{ d.unmapped }}</strong></div>
              </div>
            </section>
            <section v-if="mapped.length" class="panel">
              <div class="panel-head"><h2>{{ $t('تجهيز الموسم') }}</h2></div>
              <div class="panel-body stack">
                <UiField :label="$t('عايز تجهز كام شنطة؟')" v-slot="x"><UiInput :id="x.id" v-model="target" type="number" min="1" dir="ltr" /></UiField>
                <p v-if="!toBuy.length" class="sm t-ok" style="margin:0"><UiIcon name="check" :size="14" /> {{ $t('الرف يكفي {0} شنطة.', [target]) }}</p>
                <table v-else class="bl-buy">
                  <thead><tr><th>{{ $t('الصنف') }}</th><th class="num">{{ $t('محتاج') }}</th><th class="num">{{ $t('عندك') }}</th><th class="num">{{ $t('اشتري') }}</th></tr></thead>
                  <tbody><tr v-for="b in toBuy" :key="b.variant_id"><td>{{ b.name }}</td><td class="num">{{ fmtNum(b.need) }}</td><td class="num">{{ fmtNum(b.have) }}</td><td class="num"><strong>{{ fmtNum(b.buy) }}</strong></td></tr></tbody>
                </table>
              </div>
            </section>
          </template>
        </aside>
      </div>
    </template>

    <UiModal :open="subIdx != null" :title="$t('بديل لـ«{0}»', [subIdx != null ? sheetLines[subIdx]?.label : ''])" @close="subIdx = null">
      <BookItemSearch :placeholder="$t('دوّر على صنف تاني')" @pick="setSub" />
      <p class="caption t-3" style="margin:10px 0 0">{{ $t('البديل بيتحط في الفاتورة دي بس، والقايمة نفسها مابتتغيرش.') }}</p>
    </UiModal>

    <UiModal :open="orOpen" :title="$t('طلب قايمة لولي أمر')" @close="orOpen = false">
      <div class="stack">
        <UiField :label="$t('الاسم')" v-slot="x"><UiInput :id="x.id" v-model="or.name" /></UiField>
        <UiField :label="$t('الموبايل')" :hint="$t('عليه هيوصله إن القايمة جاهزة')" v-slot="x"><UiInput :id="x.id" v-model="or.phone" type="tel" dir="ltr" inputmode="tel" /></UiField>
        <UiField :label="$t('ملاحظات')" v-slot="x"><UiInput :id="x.id" v-model="or.notes" :placeholder="$t('هيعدّي بكرة الضهر')" /></UiField>
        <UiSwitch v-model="or.optional" :label="$t('ضيف البنود الاختيارية كمان')" />
      </div>
      <template #footer><UiButton variant="primary" icon="check" :disabled="or.name.trim().length < 2" :loading="busy === 'order'" @click="order">{{ $t('سجّل الطلب') }}</UiButton></template>
    </UiModal>

    <UiModal :open="cpOpen" :title="$t('انسخ القايمة')" @close="cpOpen = false">
      <div class="stack">
        <UiField :label="$t('المدرسة')" v-slot="x"><UiInput :id="x.id" v-model="cp.school" /></UiField>
        <UiField :label="$t('الصف')" v-slot="x"><UiInput :id="x.id" v-model="cp.grade" :placeholder="$t('رابعة ابتدائي')" /></UiField>
        <p class="caption t-3" style="margin:0">{{ $t('هتتعمل قايمة جديدة بنفس البنود، وتعدّل اللي يفرق.') }}</p>
      </div>
      <template #footer><UiButton variant="primary" icon="copy" :disabled="cp.school.trim().length < 2 || !cp.grade.trim()" :loading="busy === 'copy'" @click="copy">{{ $t('انسخ') }}</UiButton></template>
    </UiModal>
  </div>
</template>
<script setup lang="ts">
import { computed, onMounted, reactive, ref } from 'vue';
import { useRoute, useRouter } from 'vue-router';
import PageHeader from '../../shell/PageHeader.vue';
import { UiAlert, UiButton, UiEmpty, UiField, UiIcon, UiInput, UiModal, UiSelect, UiSkeleton, UiSwitch, fmtMoney, fmtNum, toast } from '../../ui';
import { api, errText } from '../../api';
import { can, me } from '../session';
import { t } from '../../i18n';
import { METHODS } from '../bookings';
import ListSheet from '../components/ListSheet.vue';
import BookItemSearch from '../components/BookItemSearch.vue';
import '../bookings.css';
import '../vet.css';

/** One school list: the page the parent holds, sold as one at the counter, written once, and planned for the season. */
const route = useRoute(); const router = useRouter();
const d = ref<any>(null); const busy = ref(''); const mode = ref<'view' | 'sell' | 'edit'>('view');
const cur = computed(() => me.value?.tenant.currency || 'EGP');
async function load() { try { d.value = await api.get(`/api/v1/book/lists/${route.params.id}`); } catch (e) { toast.error(errText(e)); } }

/* ---- selling: the sheet becomes the checklist */
const picked = ref<boolean[]>([]); const subs = ref<Record<number, any>>({});
const sheetLines = computed(() => (d.value?.lines || []).map((l: any, i: number) => {
  const s = subs.value[i];
  return s ? { ...l, sub: s, item_name: s.name, state: (s.free == null || s.free >= l.qty) ? 'ok' : 'short', line: Math.round(s.price * l.qty * 100) / 100 } : l;
}));
function startSell() { subs.value = {}; picked.value = d.value.lines.map((l: any) => l.state === 'ok' && !l.optional); mode.value = 'sell'; }
const pickedCount = computed(() => picked.value.filter(Boolean).length);
const sellGross = computed(() => sheetLines.value.reduce((s: number, l: any, i: number) => s + (picked.value[i] && l.line != null ? l.line : 0), 0));
const sellNet = computed(() => Math.round(sheetLines.value.reduce((s: number, l: any, i: number) => {
  if (!picked.value[i] || l.line == null) return s;
  const unit = Math.round((l.sub ? l.sub.price : l.price) * (1 - (d.value.discount_pct || 0) / 100) * 100) / 100;
  return s + unit * l.qty;
}, 0) * 100) / 100);
const subIdx = ref<number | null>(null);
function openSub(i: number) { subIdx.value = i; }
function setSub(h: any) { if (subIdx.value == null) return; subs.value = { ...subs.value, [subIdx.value]: h }; picked.value[subIdx.value] = true; subIdx.value = null; }
const registers = ref<any[]>([]); const pay = reactive({ method: 'cash', register_id: '' });
async function sell() {
  busy.value = 'sell';
  const lines = sheetLines.value.map((l: any, i: number) => (picked.value[i] && (l.sub || l.variant_id) ? { variant_id: l.sub ? l.sub.variant_id : l.variant_id, qty: l.qty, item_id: l.id } : null)).filter(Boolean);
  try {
    const r = await api.post(`/api/v1/book/lists/${route.params.id}/sell`, { register_id: pay.register_id, lines, payments: [{ method: pay.method, amount: sellNet.value }] });
    toast.success(t('اتباعت — فاتورة {0}', [r.sale.code])); mode.value = 'view'; await load();
    window.open(`/receipt/${r.sale.id}`, '_blank');
  } catch (e) { toast.error(errText(e)); } finally { busy.value = ''; }
}

/* ---- writing the lines */
const edit = ref<any[]>([]); let k = 0;
function startEdit() { edit.value = d.value.lines.map((l: any) => ({ k: k++, label: l.label, variant_id: l.variant_id, item_name: l.item_name, price: l.price, qty: String(l.qty), optional: l.optional, note: l.note })); if (!edit.value.length) addLine(); mode.value = 'edit'; }
function addLine() { edit.value.push({ k: k++, label: '', variant_id: null, item_name: '', price: null, qty: '1', optional: false, note: null }); }
async function saveEdit() {
  busy.value = 'edit';
  try { await api.put(`/api/v1/book/lists/${route.params.id}/items`, { items: edit.value.map((e) => ({ label: e.label.trim(), variant_id: e.variant_id || null, qty: Number(e.qty), optional: !!e.optional, note: e.note || null })) });
    toast.success(t('القايمة اتحفظت')); mode.value = 'view'; await load(); }
  catch (e) { toast.error(errText(e)); } finally { busy.value = ''; }
}

/* ---- the season: what to buy for N bags */
const target = ref('20');
const mapped = computed(() => (d.value?.lines || []).filter((l: any) => l.variant_id && !l.optional));
const toBuy = computed(() => {
  const n = Math.max(0, Number(target.value) || 0); const by = new Map<string, any>();
  for (const l of mapped.value) { const x = by.get(l.variant_id) || { variant_id: l.variant_id, name: l.item_name, need: 0, have: l.free ?? 0 }; x.need += l.qty * n; by.set(l.variant_id, x); }
  return [...by.values()].map((x) => ({ ...x, buy: Math.max(0, x.need - Math.max(0, x.have)) })).filter((x) => x.buy > 0);
});

/* ---- an order for a parent, a copy for another grade */
const orOpen = ref(false); const or = reactive({ name: '', phone: '', notes: '', optional: false });
async function order() {
  busy.value = 'order';
  try { const r = await api.post('/api/v1/book/list-orders', { list_id: route.params.id, customer_label: or.name.trim(), phone: or.phone.trim() || null, notes: or.notes.trim() || null, with_optional: or.optional });
    orOpen.value = false; toast.success(t('الطلب اتسجّل — {0}', [r.code])); router.push('/list-orders'); }
  catch (e) { toast.error(errText(e)); } finally { busy.value = ''; }
}
const cpOpen = ref(false); const cp = reactive({ school: '', grade: '' });
async function copy() {
  busy.value = 'copy';
  try { const r = await api.post(`/api/v1/book/lists/${route.params.id}/copy`, { school: cp.school.trim(), grade: cp.grade.trim() }); cpOpen.value = false; toast.success(t('اتنسخت')); await router.push(`/lists/${r.id}`); d.value = null; await load(); }
  catch (e) { toast.error(errText(e)); } finally { busy.value = ''; }
}
onMounted(async () => {
  await load(); if (d.value) { cp.school = d.value.list.school; }
  try { registers.value = (await api.get('/api/v1/pos/boot')).registers || []; pay.register_id = registers.value.find((r: any) => r.open_shifts > 0)?.id || registers.value[0]?.id || ''; } catch { /* no till */ }
});
import '../books.css';
</script>
<style>
.bl-grid{display:grid;grid-template-columns:minmax(0,1fr) 340px;gap:20px;align-items:start}
.bl-grid > aside{position:sticky;top:calc(var(--head-h, 60px) + 16px)}
.bl-sum{display:flex;justify-content:space-between;align-items:baseline;font-size:var(--fs-h3)}
.bl-facts{display:flex;flex-direction:column;gap:10px}
.bl-facts > div{display:flex;justify-content:space-between;align-items:baseline;gap:10px;font-size:var(--fs-sm);color:var(--ink-2)}
.bl-facts strong{font-size:var(--fs-h3);color:var(--ink);font-variant-numeric:tabular-nums}
.bl-facts strong.t-bad{color:var(--bad)}.bl-facts strong.t-warn{color:var(--warn)}
.bl-buy{width:100%;border-collapse:collapse;font-size:var(--fs-sm)}
.bl-buy th{font-weight:600;font-size:12px;color:var(--ink-3);text-align:start;padding:4px;border-bottom:1px solid var(--line)}
.bl-buy td{padding:6px 4px;border-bottom:1px solid var(--line)}
.bl-buy .num{text-align:end;font-variant-numeric:tabular-nums}
.bl-ed{display:grid;grid-template-columns:24px minmax(0,1fr) 72px auto 32px;gap:10px;align-items:start;padding-bottom:12px;border-bottom:1px dashed var(--line)}
.bl-ed-n{padding-top:10px;color:var(--ink-3);font-variant-numeric:tabular-nums;text-align:center}
.bl-ed-link{display:flex;align-items:center;gap:8px;min-height:36px;color:var(--ink-2)}
.bl-ed-link .bis{flex:1}
.bl-ed-q{display:flex;flex-direction:column;gap:2px}
.bl-ed-q input{width:72px;height:40px;border-radius:var(--r-1);border:1px solid var(--line-strong);background:var(--tile);color:var(--ink);text-align:center;font-variant-numeric:tabular-nums}
.bl-ed-o{display:flex;align-items:center;gap:6px;padding-top:24px}
@media (max-width:1100px){.bl-grid{grid-template-columns:1fr}.bl-grid > aside{position:static}}
@media (max-width:640px){.bl-ed{grid-template-columns:20px minmax(0,1fr) 32px}.bl-ed-q,.bl-ed-o{grid-column:2}}
</style>
