<template>
  <div class="stack lg">
    <PageHeader :title="$t('التوصيلات')" :description="d ? dayText(d.day, true) : ''">
      <template #actions>
        <UiButton variant="outline" icon="calendar" @click="shiftDay(d && d.day === d.today ? 1 : 0)">{{ d && d.day !== d.today ? $t('النهارده') : $t('بكرة') }}</UiButton>
        <UiButton v-if="can('florist.order')" variant="primary" icon="plus" to="/florist/new">{{ $t('طلب ورد جديد') }}</UiButton>
      </template>
    </PageHeader>
    <dl class="vh-sum" :aria-busy="!d">
      <div><dt>{{ $t('توصيلات اليوم ده') }}</dt><dd>{{ d ? d.counts.orders : '–' }}</dd></div>
      <div><dt>{{ $t('اتسلّمت') }}</dt><dd class="t-ok">{{ d ? d.counts.delivered : '–' }}</dd></div>
      <div><dt>{{ $t('متأخرة من قبل كده') }}</dt><dd :class="{ 't-bad': d?.counts.late }">{{ d ? d.counts.late : '–' }}</dd></div>
      <div><dt>{{ $t('طلبات جاية') }}</dt><dd>{{ d ? d.counts.ahead : '–' }}</dd></div>
      <div v-if="can('report.view') || can('pos.sell')"><dt>{{ $t('فواتير النهارده') }}</dt><dd>{{ d ? d.counts.sales : '–' }}<span v-if="d?.counts.total" class="bh-dd2">{{ fmtMoney(d.counts.total, cur) }}</span></dd></div>
    </dl>
    <UiSkeleton v-if="!d" :lines="6" />
    <UiEmpty v-else-if="!d.orders.length" icon="flower" :title="$t('مفيش توصيلات في اليوم ده')" :text="$t('سجّل طلب الورد بميعاد التوصيل والكارت، ويظهر هنا في الفترة بتاعته.')">
      <UiButton v-if="can('florist.order')" variant="primary" icon="plus" to="/florist/new">{{ $t('طلب ورد جديد') }}</UiButton>
    </UiEmpty>
    <div v-else class="fh-board">
      <section v-for="col in columns" :key="col.key" class="fh-col">
        <h2 class="fh-col-h">{{ col.label }} <span class="t-3">{{ col.items.length }}</span></h2>
        <article v-for="o in col.items" :key="o.id" class="tr-card fh-card" :class="o.status">
          <div class="row" style="gap:8px;align-items:center"><strong class="grow">{{ o.recipient_name }}</strong><UiBadge :tone="FL_TONE[o.status]" dot>{{ FL_STATUS()[o.status] }}</UiBadge></div>
          <span class="caption t-2">{{ o.pickup ? $t('استلام من المحل') : o.address }}<template v-if="o.recipient_phone">، <a :href="`tel:${o.recipient_phone}`" dir="ltr">{{ o.recipient_phone }}</a></template></span>
          <span class="caption">{{ o.items.map((i: any) => `${i.name}${i.qty > 1 ? ' × ' + fmtNum(i.qty) : ''}`).join('، ') }}</span>
          <span v-if="o.card_message" class="fh-msg">«{{ o.card_message }}»</span>
          <span class="caption t-3">{{ o.code }}، {{ $t('من {0}', [o.anonymous ? $t('من غير اسم') : o.customer_label]) }}<template v-if="o.deliver_on < d.day">، {{ $t('كان المفروض {0}', [dayText(o.deliver_on)]) }}</template></span>
          <div class="row" style="gap:6px;flex-wrap:wrap">
            <UiButton size="sm" variant="ghost" icon="printer" :to="`/florist/${o.id}/card`">{{ $t('الكارت') }}</UiButton>
            <a v-if="o.map_url" :href="o.map_url" target="_blank" rel="noopener" class="ui-btn ghost sm">{{ $t('الخريطة') }}</a>
            <UiButton v-if="nextStep(o) && can('florist.deliver')" size="sm" :variant="o.status === 'out' || o.status === 'ready' ? 'primary' : 'outline'" :loading="busy === o.id" @click="advance(o)">{{ nextStep(o)!.label }}</UiButton>
          </div>
        </article>
      </section>
    </div>

    <section v-if="d?.occasions.length" class="panel">
      <div class="panel-head"><h2>{{ $t('مناسبات العملاء الجاية') }}</h2><UiButton size="sm" variant="ghost" to="/florist/occasions">{{ $t('الكل') }}</UiButton></div>
      <div class="panel-body flush">
        <div v-for="x in d.occasions" :key="x.id" class="nf-row">
          <span class="grow sm"><strong>{{ x.title }}</strong>، {{ x.customer_name }}</span>
          <span class="caption" :class="x.days_left <= 2 ? 't-warn' : 't-2'">{{ x.days_left === 0 ? $t('النهارده') : x.days_left === 1 ? $t('بكرة') : $t('بعد {0} أيام', [x.days_left]) }}</span>
          <a v-if="x.customer_phone" :href="remind(x)" target="_blank" rel="noopener" class="ui-btn outline sm" @click="markReminded(x)">{{ $t('فكّره') }}</a>
        </div>
      </div>
    </section>
  </div>
</template>
<script setup lang="ts">
import { computed, onBeforeUnmount, onMounted, ref } from 'vue';
import PageHeader from '../../shell/PageHeader.vue';
import { UiBadge, UiButton, UiEmpty, UiSkeleton, fmtMoney, fmtNum, prompt, toast } from '../../ui';
import { api, errText } from '../../api';
import { can, me } from '../session';
import { t } from '../../i18n';
import { dayText, addDays } from '../bookings';
import { FL_STATUS, FL_TONE, nextStep } from '../florist';
import { waLink } from '../contractors';
import '../nursery.css';
import '../day.css';
import '../trades.css';

/** The florist's board: a day's deliveries in their time slots, late ones first, each card moving from new to delivered; occasions coming up. */
const cur = computed(() => me.value?.tenant.currency || 'EGP');
const d = ref<any>(null); const busy = ref(''); const dayWanted = ref<string | null>(null);
async function load() { try { d.value = await api.get('/api/v1/florist/day' + (dayWanted.value ? `?day=${dayWanted.value}` : '')); } catch (e) { if (!d.value) toast.error(errText(e)); } }
function shiftDay(n: number) { dayWanted.value = n && d.value ? addDays(d.value.today, n) : null; d.value = null; load(); }
const columns = computed(() => {
  const all = d.value?.orders || [];
  const late = all.filter((o: any) => o.deliver_on < d.value.day);
  const cols = [...(late.length ? [{ key: 'late', label: t('متأخرة'), items: late }] : [])];
  for (const s of d.value?.slots || []) cols.push({ key: s, label: s, items: all.filter((o: any) => o.deliver_on === d.value.day && o.slot === s) });
  const other = all.filter((o: any) => o.deliver_on === d.value.day && !(d.value.slots || []).includes(o.slot));
  if (other.length) cols.push({ key: 'any', label: t('أي وقت'), items: other });
  return cols.filter((c) => c.items.length || c.key !== 'late');
});
async function advance(o: any) {
  const step = nextStep(o)!; let body: any = {};
  if (step.to === 'out') { const drv = await prompt({ title: t('مين هيوصّل؟'), label: t('اسم المندوب'), confirmLabel: t('طلع') }); if (drv === null) return; body = { driver: drv.trim() || null }; }
  if (step.to === 'delivered' && !o.pickup) { const who = await prompt({ title: t('اتسلّم لمين؟'), label: t('اسم اللي استلم'), placeholder: o.recipient_name, confirmLabel: t('اتسلّم') }); if (who === null) return; body = { received_by: who.trim() || o.recipient_name }; }
  busy.value = o.id;
  try { await api.post(`/api/v1/florist/orders/${o.id}/${step.to}`, body); await load(); } catch (e) { toast.error(errText(e)); } finally { busy.value = ''; }
}
const remind = (x: any) => waLink(x.customer_phone, t('أهلًا {0}، فاضل {1} على «{2}». تحب نجهّزلك بوكيه ورد ونوصّله في ميعاده؟ — {3}', [x.customer_name, x.days_left === 0 ? t('النهارده') : t('{0} أيام', [x.days_left]), x.title, me.value?.tenant.name || '']));
function markReminded(x: any) { api.post(`/api/v1/florist/occasions/${x.id}/reminded`).then(load).catch(() => undefined); }
let poll: any = null;
onMounted(() => { load(); poll = setInterval(load, 60000); });
onBeforeUnmount(() => clearInterval(poll));
</script>
<style>
.bh-dd2{display:block;font-size:var(--fs-sm);font-weight:400;color:var(--ink-2)}
.fh-board{display:grid;grid-auto-flow:column;grid-auto-columns:minmax(260px,1fr);gap:14px;overflow-x:auto;padding-bottom:6px;align-items:start}
.fh-col{display:flex;flex-direction:column;gap:10px;min-width:0}
.fh-col-h{font-size:var(--fs-body);margin:0;padding:8px 12px;border-radius:var(--r-2);background:var(--tile);border:1px solid var(--line)}
.fh-card.delivered{opacity:.7}
.fh-msg{font-family:var(--display);font-size:var(--fs-sm);color:var(--brand-text, var(--ink));line-height:1.6}
@media (max-width:760px){.fh-board{grid-auto-flow:row;grid-auto-columns:auto}}
</style>
