<template>
  <div class="stack lg">
    <PageHeader :title="$t('الطلبيات')" :description="$t('التورت والطلبيات الخاصة بميعادها: الكتابة والصورة والعربون والمتبقي، واللي لازم يتعمل لكل يوم.')">
      <template #actions>
        <UiButton icon="refresh" :loading="loading" :aria-label="$t('تحديث')" @click="load" />
        <UiButton v-if="can('order.manage')" variant="primary" icon="plus" to="/orders/new?custom=1">{{ $t('طلبية جديدة') }}</UiButton>
      </template>
    </PageHeader>

    <div class="co-range">
      <button v-for="r in RANGES" :key="r.key" type="button" class="co-chip" :class="{ on: range === r.key }" @click="range = r.key">{{ r.label }}</button>
      <div class="grow"></div>
      <UiSwitch v-model="showClosed" :label="$t('اعرض اللي اتسلّم')" />
    </div>

    <UiSkeleton v-if="loading && !d" :lines="6" />
    <UiError v-else-if="error" @retry="load" />
    <template v-else-if="d">
      <section v-if="d.to_make.length" class="panel">
        <div class="panel-head"><h2>{{ $t('المطلوب يتعمل') }}</h2><span class="caption t-3">{{ rangeLabel }}</span></div>
        <div class="panel-body cu-make">
          <span v-for="m in d.to_make" :key="m.name" class="cu-make-item"><strong class="num">{{ fmtNum(m.qty, 2) }}×</strong> {{ m.name }}</span>
        </div>
      </section>

      <UiEmpty v-if="!d.items.length" icon="gift" :title="$t('مفيش طلبيات في الفترة دي')" />
      <section v-for="g in days" :key="g.day" class="stack">
        <h2 class="cu-day">{{ g.label }} <span class="caption t-3">· {{ $t('{0} طلبية', [g.items.length]) }}</span></h2>
        <article v-for="o in g.items" :key="o.id" class="cu-card" :class="o.status">
          <header class="row between">
            <span class="row" style="gap:8px"><strong class="num cu-time">{{ fmtStore(o.due_at, tz, false) }}</strong><strong class="mono ltr sm">{{ o.code }}</strong><UiBadge :tone="TONE[o.status]" dot>{{ STATUS[o.status] }}</UiBadge></span>
            <UiBadge :tone="o.type === 'delivery' ? 'info' : 'neutral'">{{ o.type === 'delivery' ? $t('توصيل') : $t('استلام') }}</UiBadge>
          </header>
          <div class="cu-body">
            <div class="stack" style="gap:6px;min-width:0">
              <span class="sm"><strong>{{ o.customer_label }}</strong> · <a class="mono ltr t-brand" :href="`tel:${o.phone}`">{{ o.phone }}</a></span>
              <span v-for="(l, i) in o.lines" :key="i" class="sm"><strong class="num">{{ fmtNum(l.qty, 2) }}×</strong> {{ l.name }}</span>
              <p v-if="o.details.writing" class="cu-writing">«{{ o.details.writing }}»</p>
              <span class="caption t-3">
                <template v-if="o.details.servings">{{ $t('{0} فرد', [o.details.servings]) }} · </template>
                <template v-if="o.details.flavor">{{ o.details.flavor }} · </template>
                <template v-if="o.details.colors">{{ o.details.colors }}</template>
              </span>
              <p v-if="o.details.notes || o.note" class="caption">{{ o.details.notes || o.note }}</p>
            </div>
            <div class="cu-photos">
              <a v-for="(p, i) in o.photo_urls" :key="i" :href="p.lg" target="_blank" rel="noopener"><img :src="p.sm" alt="" /></a>
            </div>
          </div>
          <footer class="row wrap between">
            <span class="sm">{{ $t('الإجمالي') }} <strong class="num">{{ fmtMoney(o.total, currency) }}</strong> · {{ $t('العربون') }} <strong class="num">{{ fmtMoney(o.deposit_paid, currency) }}</strong> ·
              <span :class="o.remaining > 0 ? 't-bad' : 't-ok'">{{ $t('المتبقي') }} <strong class="num">{{ fmtMoney(o.remaining, currency) }}</strong></span></span>
            <span v-if="can('order.manage') && !['completed', 'cancelled'].includes(o.status)" class="row" style="gap:6px">
              <UiButton v-if="o.remaining > 0" size="sm" icon="cash" @click="deposit(o)">{{ $t('عربون') }}</UiButton>
              <UiButton v-if="NEXT[o.status]" size="sm" variant="primary" :loading="busy === o.id" @click="move(o, NEXT[o.status].to)">{{ NEXT[o.status].label }}</UiButton>
              <UiButton size="sm" variant="ghost" :to="`/orders?open=${o.id}`">{{ $t('فتح') }}</UiButton>
            </span>
          </footer>
        </article>
      </section>
    </template>
  </div>
</template>
<script setup lang="ts">
import { computed, onMounted, ref, watch } from 'vue';
import PageHeader from '../../shell/PageHeader.vue';
import { UiBadge, UiButton, UiEmpty, UiError, UiSkeleton, UiSwitch, fmtMoney, fmtNum, fmtStore, prompt, storeDay, toast } from '../../ui';
import { api, errText, qs } from '../../api';
import { can, me } from '../session';
import { t } from '../../i18n';

/** Special orders by the day they are due — the board a sweets shop plans its week from. */
const d = ref<any>(null); const loading = ref(true); const error = ref<any>(null); const busy = ref('');
const range = ref<'today' | 'tomorrow' | 'week' | 'month'>('week'); const showClosed = ref(false);
const tz = computed(() => me.value?.tenant.timezone || 'Africa/Cairo');
const currency = computed(() => me.value?.tenant.currency || 'EGP');
const RANGES = [{ key: 'today', label: t('النهارده') }, { key: 'tomorrow', label: t('بكرة') }, { key: 'week', label: t('الأسبوع ده') }, { key: 'month', label: t('الشهر ده') }] as const;
const rangeLabel = computed(() => RANGES.find((r) => r.key === range.value)?.label || '');
const STATUS: Record<string, string> = { placed: t('جديدة'), confirmed: t('مؤكدة'), preparing: t('بتتعمل'), ready: t('جاهزة'), out_for_delivery: t('في الطريق'), completed: t('اتسلّمت'), cancelled: t('اتلغت') };
const TONE: Record<string, any> = { placed: 'warning', confirmed: 'info', preparing: 'primary', ready: 'success', out_for_delivery: 'accent', completed: 'neutral', cancelled: 'neutral' };
const NEXT: Record<string, { to: string; label: string }> = { placed: { to: 'confirmed', label: t('أكّد') }, confirmed: { to: 'preparing', label: t('ابدأ فيها') }, preparing: { to: 'ready', label: t('جاهزة') } };

const days = computed(() => {
  const out = new Map<string, any[]>();
  for (const o of d.value?.items || []) {
    const day = new Date(o.due_at).toLocaleDateString('en-CA', { timeZone: tz.value });
    out.set(day, [...(out.get(day) || []), o]);
  }
  const today = storeDay(tz.value); const tomorrow = storeDay(tz.value, 1);
  return [...out.entries()].map(([day, items]) => ({
    day, items,
    label: day === today ? t('النهارده') : day === tomorrow ? t('بكرة') : new Date(`${day}T12:00:00Z`).toLocaleDateString(undefined, { weekday: 'long', day: 'numeric', month: 'long', timeZone: 'UTC' }),
  }));
});

async function load() {
  loading.value = true; error.value = null;
  const from = range.value === 'tomorrow' ? storeDay(tz.value, 1) : storeDay(tz.value);
  const n = range.value === 'today' || range.value === 'tomorrow' ? 1 : range.value === 'week' ? 7 : 31;
  try { d.value = await api.get(`/api/v1/custom-orders${qs({ from, days: n, open: showClosed.value ? '0' : '1' })}`); }
  catch (e) { error.value = e; } finally { loading.value = false; }
}
watch([range, showClosed], load);

async function move(o: any, to: string) {
  busy.value = o.id;
  try { await api.post(`/api/v1/orders/${o.id}/status`, { status: to }); await load(); }
  catch (e) { toast.error(errText(e)); } finally { busy.value = ''; }
}
async function deposit(o: any) {
  const v = await prompt({ title: t('عربون على {0}', [o.code]), label: t('المبلغ — بيدخل ورديتك المفتوحة'), placeholder: String(o.remaining) });
  if (!v) return;
  try {
    const boot = await api.get('/api/v1/pos/boot').catch(() => null);
    await api.post(`/api/v1/orders/${o.id}/deposit`, { amount: Number(v), shift_id: boot?.shift?.id || null });
    toast.success(boot?.shift ? t('اتسجّل العربون ودخل الدرج') : t('اتسجّل العربون — مفيش وردية مفتوحة فمادخلش الدرج'));
    await load();
  } catch (e) { toast.error(errText(e)); }
}
onMounted(load);
</script>
<style>
.co-range{display:flex;gap:8px;align-items:center;flex-wrap:wrap}
.co-chip{height:36px;padding:0 14px;border-radius:var(--r-pill);border:1px solid var(--line);background:var(--tile);color:var(--ink-2);font-size:var(--fs-sm)}
.co-chip.on{background:var(--brand);border-color:var(--brand);color:var(--brand-ink)}
.cu-make{display:flex;flex-wrap:wrap;gap:8px}
.cu-make-item{padding:6px 12px;border-radius:var(--r-pill);background:var(--tile-2);font-size:var(--fs-sm)}
.cu-day{font-size:18px;margin:8px 0 0}
.cu-card{display:flex;flex-direction:column;gap:10px;padding:14px;border-radius:var(--r-3);border:1px solid var(--line);background:var(--tile)}
.cu-card.ready{border-color:var(--ok)}
.cu-card.completed,.cu-card.cancelled{opacity:.6}
.cu-time{font-size:18px}
.cu-body{display:flex;gap:14px;justify-content:space-between;align-items:flex-start}
.cu-writing{margin:0;padding:8px 12px;border-radius:var(--r-2);background:var(--brand-soft);color:var(--brand-text);font-weight:600;font-size:15px}
.cu-photos{display:flex;gap:6px;flex-wrap:wrap;justify-content:flex-end}
.cu-photos img{width:84px;height:84px;object-fit:cover;border-radius:var(--r-2);border:1px solid var(--line)}
@media (max-width:640px){.cu-body{flex-direction:column}.cu-photos{justify-content:flex-start}}
</style>
