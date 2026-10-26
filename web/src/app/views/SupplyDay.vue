<template>
  <div class="stack lg">
    <PageHeader :title="$t('التوريد اليومي')" :description="$t('كشف لكل مكان. سلّمه وهو بيتسجّل على حسابه.')">
      <template #actions>
        <div class="ec-month">
          <UiButton variant="ghost" icon="chevron" class="ec-prev" :aria-label="$t('اليوم اللي فات')" @click="day = addDays(day, -1)" />
          <strong class="sm">{{ dayText(day, true) }}</strong>
          <UiButton variant="ghost" icon="chevron" :aria-label="$t('اليوم الجاي')" @click="day = addDays(day, 1)" />
        </div>
        <UiButton icon="printer" :to="`/supply/print?day=${day}`">{{ $t('اطبع كشوف الخطوط') }}</UiButton>
      </template>
    </PageHeader>
    <UiSkeleton v-if="!d" :lines="8" />
    <template v-else>
      <UiEmpty v-if="!d.runs.length" icon="truck" :title="$t('مفيش توريد اليوم ده')" :text="can('supply.manage') ? $t('ضيف عملاء التوريد وكمياتهم من «عملاء التوريد».') : ''">
        <UiButton v-if="can('supply.manage')" variant="primary" icon="plus" to="/supply/accounts">{{ $t('عملاء التوريد') }}</UiButton>
      </UiEmpty>

      <!-- yesterday's unsold bread -->
      <section v-if="d.yesterday.length" class="panel">
        <div class="panel-head"><h2>{{ $t('مرتجع امبارح') }}</h2><span class="caption t-3">{{ $t('سجّل البايت اللي رجع — بيتخصم من حسابهم') }}</span></div>
        <div class="panel-body flush">
          <div v-for="r in d.yesterday" :key="r.id" class="nf-row">
            <span class="grow stack" style="gap:0"><strong class="sm">{{ r.customer }}</strong><span class="caption t-3">{{ r.route || '' }}</span></span>
            <UiButton v-if="can('supply.deliver')" size="sm" icon="refresh" @click="openReturn(r)">{{ $t('سجّل المرتجع') }}</UiButton>
          </div>
        </div>
      </section>

      <div v-if="d.runs.length" class="sd-grid">
        <div class="stack lg">
          <section v-for="g in groups" :key="g.route" class="panel">
            <div class="panel-head"><h2><UiIcon name="truck" :size="18" class="t-brand" /> {{ g.route }}</h2><span class="caption t-3">{{ $t('{0} مكان · {1}', [g.runs.length, fmtMoney(g.total, cur)]) }}</span></div>
            <div class="panel-body flush">
              <article v-for="r in g.runs" :key="r.id" class="sd-run" :class="r.status">
                <div class="row between" style="gap:8px;flex-wrap:wrap">
                  <span class="stack" style="gap:0"><strong>{{ r.customer }}</strong><span class="caption t-3">{{ [r.deliver_at, r.address].filter(Boolean).join(' · ') }}</span></span>
                  <span class="row" style="gap:6px">
                    <UiBadge :tone="r.status === 'delivered' ? 'success' : r.status === 'skipped' ? 'neutral' : 'warning'" dot>{{ STATUS()[r.status] }}</UiBadge>
                    <strong class="num">{{ fmtMoney(r.total, cur) }}</strong>
                  </span>
                </div>
                <div class="sd-lines"><span v-for="l in r.lines" :key="l.variant_id" class="sd-line"><strong class="num">{{ fmtNum(l.qty, 2) }}</strong> {{ l.name }}</span></div>
                <div v-if="r.status === 'skipped'" class="caption t-3">{{ r.skip_reason }}</div>
                <div v-if="r.status === 'delivered'" class="caption t-3">{{ $t('اتسلّم {0} ({1})', [stamp(r.delivered_at), r.delivered_by]) }} · <router-link :to="`/receipt/${r.sale_id}`" target="_blank">{{ r.sale_code }}</router-link></div>
                <div v-if="r.status === 'planned' && can('supply.deliver')" class="row" style="gap:6px;flex-wrap:wrap">
                  <UiButton size="sm" variant="primary" icon="check" :loading="busy === r.id" @click="deliver(r)">{{ $t('اتسلّم') }}</UiButton>
                  <UiButton size="sm" variant="ghost" icon="edit" @click="openEdit(r)">{{ $t('عدّل الكميات') }}</UiButton>
                  <UiButton size="sm" variant="ghost" icon="ban" @click="skip(r)">{{ $t('مش هياخد') }}</UiButton>
                </div>
              </article>
            </div>
          </section>
        </div>
        <aside class="stack">
          <section class="panel">
            <div class="panel-head"><h2>{{ $t('محتاجين نخبز للتوريد') }}</h2></div>
            <div class="panel-body flush">
              <div v-for="b in d.bake" :key="b.variant_id" class="nf-row"><span class="grow sm">{{ b.name }}</span><strong class="num">{{ fmtNum(b.qty, 2) }}</strong></div>
            </div>
          </section>
          <UiAlert tone="info">{{ $t('الكميات دي داخلة لوحدها في «خطة الخَبز».') }}</UiAlert>
        </aside>
      </div>
    </template>

    <!-- change today's quantities -->
    <UiModal :open="!!editing" :title="editing ? $t('كشف {0}', [editing.customer]) : ''" size="sm" @close="editing = null">
      <div v-if="editing" class="stack">
        <div v-for="l in editLines" :key="l.variant_id" class="row" style="gap:8px">
          <span class="grow sm">{{ l.name }}</span>
          <UiInput v-model="l.qty" type="number" dir="ltr" style="width:100px" :aria-label="l.name" />
        </div>
        <UiSelect v-model="addId" :options="[{ value: '', label: $t('+ ضيف صنف للنهارده') }, ...products.filter((p) => !editLines.some((l) => l.variant_id === p.variant_id)).map((p) => ({ value: p.variant_id, label: p.name }))]" :aria-label="$t('ضيف صنف')" />
      </div>
      <template #footer><UiButton variant="primary" icon="check" :loading="busy === 'edit'" @click="saveEdit">{{ $t('حفظ') }}</UiButton></template>
    </UiModal>

    <!-- what came back -->
    <UiModal :open="!!returning" :title="returning ? $t('مرتجع {0}', [returning.customer]) : ''" size="sm" @close="returning = null">
      <div v-if="returning" class="stack">
        <span class="caption t-2">{{ $t('اكتب اللي رجع من كل صنف. بيتخصم من حسابهم، ومش بيرجع للرف.') }}</span>
        <div v-for="l in backLines" :key="l.variant_id" class="row" style="gap:8px">
          <span class="grow sm">{{ l.name }} <span class="t-3 caption">({{ $t('اتسلّم {0}', [fmtNum(l.max, 2)]) }})</span></span>
          <UiInput v-model="l.qty" type="number" dir="ltr" style="width:100px" :aria-label="l.name" />
        </div>
      </div>
      <template #footer><UiButton variant="primary" icon="check" :loading="busy === 'ret'" @click="saveReturn">{{ $t('سجّل') }}</UiButton></template>
    </UiModal>
  </div>
</template>
<script setup lang="ts">
import { computed, onMounted, ref, watch } from 'vue';
import { useRoute, useRouter } from 'vue-router';
import PageHeader from '../../shell/PageHeader.vue';
import { UiAlert, UiBadge, UiButton, UiEmpty, UiIcon, UiInput, UiModal, UiSelect, UiSkeleton, fmtMoney, fmtNum, prompt, storeDay, toast } from '../../ui';
import { api, errText } from '../../api';
import { can, me } from '../session';
import { t } from '../../i18n';
import { addDays, dayText, stampIn } from '../bookings';
import '../nursery.css';
import '../bookings.css';

/** The morning's supply: a sheet per café, grouped by the driver's route, delivered onto each account. */
const route = useRoute(); const router = useRouter();
const cur = computed(() => me.value?.tenant.currency || 'EGP');
const tz = computed(() => me.value?.tenant.timezone || 'Africa/Cairo');
const stamp = (s: any) => stampIn(s, tz.value);
const STATUS = (): Record<string, string> => ({ planned: t('لسه'), delivered: t('اتسلّم'), skipped: t('ماخدش') });
const day = ref(String(route.query.day || storeDay(tz.value)));
const d = ref<any>(null); const busy = ref('');
const groups = computed(() => {
  const m = new Map<string, any>();
  for (const r of d.value?.runs || []) { const k = r.route || t('بدون خط'); const g = m.get(k) || { route: k, runs: [], total: 0 }; g.runs.push(r); if (r.status !== 'skipped') g.total += r.total; m.set(k, g); }
  return [...m.values()];
});
async function load() { d.value = null; try { d.value = await api.get(`/api/v1/supply/day?day=${day.value}`); } catch (e) { toast.error(errText(e)); } }
watch(day, (v) => { router.replace({ query: { day: v } }); load(); });

const registers = ref<any[]>([]);
async function register() {
  if (!registers.value.length) registers.value = (await api.get('/api/v1/pos/boot')).registers;
  return registers.value.find((r: any) => r.open_shifts > 0)?.id || registers.value[0]?.id;
}
async function deliver(r: any) {
  busy.value = r.id;
  try { const reg = await register(); if (!reg) throw new Error(t('مفيش خزنة')); const x = await api.post(`/api/v1/supply/runs/${r.id}/deliver`, { register_id: reg }); toast.success(t('اتسلّم — فاتورة {0} على حسابهم', [x.sale.code])); await load(); }
  catch (e) { toast.error(errText(e)); } finally { busy.value = ''; }
}
async function skip(r: any) {
  const reason = await prompt({ title: t('{0} مش هياخد النهارده؟', [r.customer]), label: t('السبب'), confirmLabel: t('تمام') });
  if (!reason?.trim()) return;
  try { await api.post(`/api/v1/supply/runs/${r.id}/skip`, { reason: reason.trim() }); await load(); } catch (e) { toast.error(errText(e)); }
}

// edit today's sheet
const editing = ref<any>(null); const editLines = ref<any[]>([]); const products = ref<any[]>([]); const addId = ref('');
async function openEdit(r: any) {
  if (!products.value.length) { try { products.value = (await api.get('/api/v1/supply/products')).items; } catch { products.value = []; } }
  editLines.value = r.lines.map((l: any) => ({ variant_id: l.variant_id, name: l.name, qty: String(l.qty) })); addId.value = ''; editing.value = r;
}
watch(addId, (v) => { if (!v) return; const p = products.value.find((x) => x.variant_id === v); if (p) editLines.value.push({ variant_id: v, name: p.name, qty: '' }); addId.value = ''; });
async function saveEdit() {
  busy.value = 'edit';
  try { await api.put(`/api/v1/supply/runs/${editing.value.id}`, { lines: editLines.value.map((l) => ({ variant_id: l.variant_id, qty: Number(l.qty) || 0 })) }); editing.value = null; toast.success(t('اتحفظ')); await load(); }
  catch (e) { toast.error(errText(e)); } finally { busy.value = ''; }
}

// returns
const returning = ref<any>(null); const backLines = ref<any[]>([]);
function openReturn(r: any) { backLines.value = (r.lines || []).map((l: any) => ({ variant_id: l.variant_id, name: l.name, max: l.qty, qty: '' })); returning.value = r; }
async function saveReturn() {
  busy.value = 'ret';
  try {
    const reg = await register();
    const x = await api.post(`/api/v1/supply/runs/${returning.value.id}/returns`, { register_id: reg, lines: backLines.value.map((l) => ({ variant_id: l.variant_id, qty: Number(l.qty) || 0 })) });
    toast.success(t('المرتجع اتسجل — اتخصم {0}', [fmtMoney(x.sale.total, cur.value)])); returning.value = null; await load();
  } catch (e) { toast.error(errText(e)); } finally { busy.value = ''; }
}
onMounted(load);
</script>
<style>
.sd-grid{display:grid;grid-template-columns:minmax(0,1fr) 320px;gap:20px;align-items:start}
.sd-run{display:flex;flex-direction:column;gap:8px;padding:14px 18px;border-bottom:1px solid var(--line)}
.sd-run:last-child{border-bottom:0}
.sd-run.delivered{background:color-mix(in srgb,var(--ok) 5%,transparent)}
.sd-run.skipped{opacity:.6}
.sd-lines{display:flex;gap:6px;flex-wrap:wrap}
.sd-line{font-size:var(--fs-sm);padding:3px 10px;border-radius:99px;background:var(--tile-2)}
@media (max-width:1000px){.sd-grid{grid-template-columns:1fr}}
</style>
