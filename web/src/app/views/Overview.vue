<template>
  <div class="stack lg ov">
    <PageHeader :title="title" :description="line">
      <template #actions>
        <UiButton v-if="can('product.manage')" variant="outline" icon="plus" to="/products/new">{{ $t('صنف جديد') }}</UiButton>
      </template>
    </PageHeader>

    <UiError v-if="error" :request-id="error?.body?.request_id" @retry="load" />

    <!-- getting set up: one calm line, not a page — the whole list is a click away -->
    <section v-if="setupLeft.length && !loading" class="panel ov-setup">
      <div class="ov-setup-row">
        <svg class="ov-ring" viewBox="0 0 36 36" aria-hidden="true"><circle cx="18" cy="18" r="15" class="bg" /><circle cx="18" cy="18" r="15" class="fg" :stroke-dasharray="`${(setupDone / Math.max(1, setup.length)) * 94.2} 94.2`" /></svg>
        <div class="ov-setup-text">
          <strong>{{ $t('جهّز {your_place}') }}</strong>
          <span class="caption t-3"><span class="num">{{ $t('{0} من {1} خلصت', [setupDone, setup.length]) }}</span> · {{ SETUP[next.key]?.title }}</span>
        </div>
        <UiButton size="sm" variant="secondary" :to="next.to">{{ SETUP[next.key]?.cta }}</UiButton>
        <button type="button" class="ov-more" :aria-expanded="setupOpen" @click="setupOpen = !setupOpen">{{ setupOpen ? $t('اخفي الخطوات') : $t('كل الخطوات') }}<UiIcon name="chevron-down" :size="14" :class="{ up: setupOpen }" /></button>
      </div>
      <ol v-if="setupOpen" class="setup">
        <li v-for="s in setup" :key="s.key" class="setup-item" :class="{ done: s.done }">
          <span class="setup-dot" aria-hidden="true"><UiIcon v-if="s.done" name="check" :size="14" /></span>
          <span class="grow"><strong>{{ SETUP[s.key]?.title }}</strong><span class="caption t-3 setup-sub">{{ SETUP[s.key]?.text }}</span></span>
          <UiButton v-if="!s.done" size="sm" :to="s.to" variant="secondary">{{ SETUP[s.key]?.cta }}</UiButton>
          <span v-else class="caption t-ok">{{ $t('تم') }}</span>
        </li>
      </ol>
    </section>

    <!-- what is happening: today against yesterday, the last full week against the one before -->
    <div v-if="data?.today || loading" class="ov-kpis">
      <UiStat :label="$t('مبيعات النهارده')" :value="loading ? undefined : money(data.today.sales)" :unit="cur" :hint="salesHint" :spark="spark" :loading="loading" to="/sales" tone="primary" />
      <UiStat :label="$t('7 أيام قبل النهارده')" :value="loading ? undefined : money(week.revenue)" :unit="cur" :delta="weekDelta" :hint="$t('{0} فاتورة', [week.invoices])" :loading="loading" to="/sales" />
      <UiStat :label="$t('فواتير النهارده')" :value="data?.today?.invoices" :hint="basketHint" :loading="loading" />
      <UiStat v-if="data?.today?.profit !== undefined" :label="$t('مجمل ربح النهارده')" :value="loading ? undefined : money(data.today.profit)" :unit="cur" :hint="$t('بعد تكلفة البضاعة والضريبة')" :loading="loading" />
      <UiStat v-else-if="Number(data?.today?.returns) > 0" :label="$t('مرتجعات النهارده')" :value="money(data.today.returns)" :unit="cur" tone="warning" :loading="loading" />
      <UiStat v-else-if="Number(data?.today?.credit) > 0" :label="$t('اتباع آجل النهارده')" :value="money(data.today.credit)" :unit="cur" :loading="loading" to="/customers" />
    </div>

    <div class="ov-cols" :class="{ solo: !loading && !trend }">
      <div class="stack lg ov-main">
        <section v-if="data?.trend || loading" class="panel">
          <div class="panel-head">
            <h2>{{ $t('المبيعات آخر 14 يوم') }}</h2>
            <span class="ov-legend caption t-3"><i class="dot today"></i>{{ $t('النهارده — لسه شغال') }}<i class="dot"></i>{{ $t('أيام كاملة') }}</span>
          </div>
          <div class="panel-body">
            <UiSkeleton v-if="loading" :lines="5" />
            <template v-else>
              <SalesChart :days="data.trend.days" :currency="cur" :today="todayStr" />
              <p v-if="!hasSales" class="caption t-3 ov-nosales">{{ $t('أول فاتورة تتباع من الكاشير هتظهر هنا.') }}</p>
            </template>
          </div>
        </section>

        <section v-if="top.length" class="panel">
          <div class="panel-head"><h2>{{ $t('الأكتر مبيعًا') }}</h2><span class="caption t-3">{{ $t('آخر 7 أيام') }}</span></div>
          <ol class="panel-body flush ov-top">
            <li v-for="(x, i) in top" :key="x.name">
              <span class="ov-rank num" aria-hidden="true">{{ i + 1 }}</span>
              <span class="grow stack" style="gap:5px;min-width:0"><span class="sm truncate">{{ x.name }}</span><span class="ov-bar" aria-hidden="true"><i :style="{ width: Math.max(4, (x.revenue / topMax) * 100) + '%' }"></i></span></span>
              <span class="stack" style="gap:0;align-items:flex-end"><strong class="num sm">{{ fmtMoney(x.revenue, currency) }}</strong><span class="caption t-3 num">{{ $t('{0} قطعة', [fmtNum(x.qty, 1)]) }}</span></span>
            </li>
          </ol>
        </section>
      </div>

      <aside class="stack lg ov-side">
        <!-- is anything wrong, and what needs me -->
        <section class="panel">
          <div class="panel-head"><h2>{{ $t('محتاج انتباهك') }}</h2><span v-if="att.length" class="ov-count num">{{ att.length }}</span></div>
          <div class="panel-body flush">
            <UiSkeleton v-if="loading" :lines="3" style="padding:18px" />
            <div v-else-if="!att.length" class="ov-ok"><span class="ov-ok-i" aria-hidden="true"><UiIcon name="check" :size="18" /></span><span class="sm">{{ $t('كل حاجة تمام — مفيش حاجة محتاجة انتباهك دلوقتي.') }}</span></div>
            <ul v-else class="att-list">
              <li v-for="a in att" :key="a.key">
                <router-link :to="a.to" class="att" :class="a.tone">
                  <span class="att-i" aria-hidden="true"><UiIcon :name="a.icon" :size="18" /></span>
                  <span class="grow stack" style="gap:1px;min-width:0"><strong class="sm">{{ a.title }}</strong><span v-if="a.sub" class="caption t-3 truncate">{{ a.sub }}</span></span>
                  <UiIcon name="chevron" :size="14" class="att-go" />
                </router-link>
              </li>
            </ul>
          </div>
        </section>

        <section v-if="can('audit.view')" class="panel">
          <div class="panel-head"><h2>{{ $t('آخر النشاط') }}</h2><router-link to="/audit" class="link-btn sm">{{ $t('السجل') }}</router-link></div>
          <div class="panel-body flush">
            <UiSkeleton v-if="loading" :lines="5" style="padding:18px" />
            <ul v-else class="ov-act">
              <li v-for="a in data?.recent" :key="a.id"><span class="act-dot" :class="a.result" aria-hidden="true"></span><span class="grow sm"><strong>{{ a.actor_label }}</strong> · {{ actionLabel(a.action) }}<span v-if="a.target_label" class="t-3"> · {{ a.target_label }}</span></span><time class="caption t-3 num" :datetime="a.at">{{ fmtRel(a.at) }}</time></li>
            </ul>
          </div>
        </section>
      </aside>
    </div>
  </div>
</template>
<script setup lang="ts">
import { computed, onMounted, ref } from 'vue';
import PageHeader from '../../shell/PageHeader.vue';
import { UiStat, UiSkeleton, UiIcon, UiButton, UiError, fmtRel, fmtMoney, fmtNum, currencyLabel, storeDay } from '../../ui';
import { api } from '../../api';
import { me, can } from '../session';
import { t } from '../../i18n';
import { dayText } from '../bookings';
import { actionLabel } from '../labels';
import SalesChart from '../components/SalesChart.vue';

/**
 * The owner's first screen, in the order they ask: what is happening (today, and the last full week against the one before),
 * is anything wrong, what needs me — and then how to get on with it (the till, a new item). Only figures that help a decision.
 */
const currency = computed(() => me.value?.tenant.currency || 'EGP');
const cur = computed(() => currencyLabel(currency.value));
/** Money as a price tag reads: whole amounts bare (250), fractional with two places (36.50) — never 5,679.5. */
const money = (n: number | string) => { const v = Number(n || 0); return v.toLocaleString('en-US', { minimumFractionDigits: Number.isInteger(v) ? 0 : 2, maximumFractionDigits: 2 }); };
const tz = computed(() => me.value?.tenant.timezone || 'Africa/Cairo');
const todayStr = computed(() => storeDay(tz.value));

const data = ref<any>(null); const loading = ref(true); const error = ref<any>(null); const setupOpen = ref(false);
const setup = computed<any[]>(() => data.value?.setup || []);
const setupDone = computed(() => setup.value.filter((s) => s.done).length);
const setupLeft = computed(() => setup.value.filter((s) => !s.done));
const next = computed(() => setupLeft.value[0]);

const title = computed(() => { const h = Number(new Date().toLocaleString('en-GB', { hour: '2-digit', hour12: false, timeZone: tz.value })); return `${h < 12 ? t('صباح الخير') : t('مساء الخير')}، ${(me.value?.user.name || '').split(/\s+/)[0]}`; });
const line = computed(() => `${dayText(todayStr.value, true)} · ${data.value?.store.name || me.value?.tenant.name || ''}`);

/* ---- the figures */
const trend = computed(() => data.value?.trend || null);
const week = computed(() => trend.value?.last7 || { revenue: 0, invoices: 0 });
const weekDelta = computed(() => { const a = week.value.revenue, b = trend.value?.prev7?.revenue || 0; return b > 0 ? ((a - b) / b) * 100 : null; });
const spark = computed(() => (trend.value?.days || []).map((d: any) => d.revenue));
const hasSales = computed(() => (trend.value?.days || []).some((d: any) => d.revenue > 0));
const salesHint = computed(() => { const y = trend.value?.yesterday; return y ? t('امبارح {0}', [fmtMoney(y.revenue, currency.value)]) : ''; });
const basketHint = computed(() => { const d = data.value?.today; const y = trend.value?.yesterday; if (!d) return ''; const avg = d.invoices ? d.sales / d.invoices : 0; return d.invoices ? t('متوسط الفاتورة {0} · امبارح {1}', [fmtMoney(avg, currency.value), y?.invoices ?? 0]) : y ? t('امبارح {0} فاتورة', [y.invoices]) : ''; });
const top = computed<any[]>(() => trend.value?.top || []);
const topMax = computed(() => Math.max(1, ...top.value.map((x) => x.revenue)));

/* ---- what needs me: each one a sentence, a reason, and a door */
const hoursSince = (iso: string | null) => (iso ? (Date.now() - new Date(iso).getTime()) / 3600000 : 0);
const att = computed(() => (data.value?.attention || []).map((a: any) => {
  switch (a.key) {
    case 'shifts': return { ...a, icon: 'clock', title: t('{0} وردية مفتوحة', [a.n]), sub: a.since ? t('أقدمها اتفتحت {0}', [fmtRel(a.since)]) : '', tone: hoursSince(a.since) > 14 ? 'warn' : '' };
    case 'orders': return { ...a, icon: 'basket', title: t('{0} طلب جديد مستني ردّك', [a.n]), sub: a.since ? t('أقدمهم {0}', [fmtRel(a.since)]) : '', tone: 'warn' };
    case 'low_stock': return { ...a, icon: 'box', title: t('{0} صنف قرّب يخلص', [a.n]), sub: (a.names || []).join('، '), tone: 'warn' };
    case 'expiry': return { ...a, icon: 'calendar', title: t('{0} تشغيلة صلاحيتها قربت', [a.n]), sub: a.first ? t('أقربها {0}', [dayText(a.first)]) : '', tone: a.first && a.first <= todayStr.value ? 'bad' : 'warn' };
    case 'receivables': return { ...a, icon: 'wallet', title: t('{0} عميل عليهم فلوس', [a.n]), sub: t('المجموع {0}', [fmtMoney(a.total, currency.value)]), tone: '' };
    default: return { ...a, icon: 'alert', title: a.key, sub: '', tone: '' };
  }
}));

const SETUP: Record<string, { title: string; text: string; cta: string }> = {
  password: { title: t('كلمة مرور خاصة بيك'), text: t('بدّل كلمة المرور المؤقتة بكلمة تعرفها أنت بس.'), cta: t('تغيير') },
  logo: { title: t('لوجو {place}'), text: t('بيظهر في النظام وعلى الإيصالات وتطبيق العميل.'), cta: t('رفع اللوجو') },
  profile: { title: t('بيانات التواصل'), text: t('الرقم والعنوان، بيظهروا {to_customer} في الرسائل والإيصال.'), cta: t('إكمال البيانات') },
  branch: { title: t('عنوان وتليفون الفرع'), text: t('العميل بيحتاجهم وقت الاستلام من الفرع.'), cta: t('تعديل الفرع') },
  products: { title: t('ضيف أصنافك'), text: t('أول 5 أصناف بصورها وأسعارها، أو استوردهم مرة واحدة من ملف.'), cta: t('إضافة أصناف') },
  staff: { title: t('ضيف فريقك'), text: t('كاشير ومدير بصلاحيات مناسبة لكل واحد.'), cta: t('إضافة موظف') },
  modules: { title: t('راجع خصائص النظام'), text: t('فعّل اللي محتاجه نشاطك ووقّف الباقي.'), cta: t('مراجعة') },
};
async function load() {
  error.value = null;
  try { data.value = await api.get('/api/v1/overview'); } catch (e) { error.value = e; } finally { loading.value = false; }
}
onMounted(load);
</script>
<style>
.ov-kpis{display:grid;grid-template-columns:repeat(auto-fit,minmax(min(100%,230px),1fr));gap:14px}
.ov-cols{display:grid;grid-template-columns:minmax(0,1.7fr) minmax(280px,1fr);gap:24px;align-items:start}
.ov-cols.solo{grid-template-columns:minmax(0,1fr)}.ov-cols.solo .ov-main{display:none}.ov-cols.solo .ov-side{display:grid;grid-template-columns:repeat(auto-fit,minmax(min(100%,340px),1fr));align-items:start}
@media (max-width:1100px){.ov-cols{grid-template-columns:1fr}}
.ov-setup{overflow:visible}
.ov-setup-row{display:flex;align-items:center;gap:14px;padding:12px 18px;flex-wrap:wrap}
.ov-setup-text{display:flex;flex-direction:column;gap:2px;flex:1;min-width:200px}
.ov-ring{width:38px;height:38px;flex:none;transform:rotate(-90deg)}
.ov-ring circle{fill:none;stroke-width:4}
.ov-ring .bg{stroke:var(--tile-3)} .ov-ring .fg{stroke:var(--brand);stroke-linecap:round}
.ov-more{display:inline-flex;align-items:center;gap:4px;min-height:32px;padding:0 6px;color:var(--ink-2);font-size:var(--fs-sm)}
.ov-more:hover{color:var(--ink)}
.ov-more .up{transform:rotate(180deg)}
@media (pointer:coarse),(max-width:640px){.ov-more{min-height:44px}}
.ov-setup .setup{border-top:1px solid var(--line)}
.setup{list-style:none;margin:0;padding:0}
.setup-item{display:flex;align-items:center;gap:14px;padding:14px 18px;border-bottom:1px solid var(--line)}
.setup-item:last-child{border-bottom:0}
.setup-item .grow{display:flex;flex-direction:column;gap:2px}
.setup-dot{width:24px;height:24px;flex:none;border-radius:50%;border:1.5px dashed var(--line-strong);display:grid;place-items:center}
.setup-item.done .setup-dot{border:0;background:var(--ok);color:#fff}
.setup-item.done strong{color:var(--ink-3);font-weight:500}
.ov-legend{display:inline-flex;align-items:center;gap:6px}
.ov-legend .dot{width:9px;height:9px;border-radius:3px;background:color-mix(in oklab,var(--ink-3) 36%,var(--tile));margin-inline-start:8px}
.ov-legend .dot.today{background:var(--brand);margin-inline-start:0}
.ov-nosales{margin:8px 0 0;text-align:center}
.ov-top{list-style:none;margin:0;padding:6px 0}
.ov-top li{display:flex;align-items:center;gap:14px;padding:10px 18px}
.ov-top li + li{border-top:1px solid var(--line)}
.ov-rank{width:22px;height:22px;flex:none;border-radius:50%;display:grid;place-items:center;font-size:12px;font-weight:700;background:var(--tile-2);color:var(--ink-2)}
.ov-top li:first-child .ov-rank{background:var(--brand-soft);color:var(--brand-text)}
.ov-bar{display:block;height:5px;border-radius:3px;background:var(--tile-2);overflow:hidden}
.ov-bar i{display:block;height:100%;border-radius:3px;background:color-mix(in oklab,var(--ink-3) 55%,var(--tile))}
.ov-top li:first-child .ov-bar i{background:var(--brand)}
.ov-count{min-width:22px;height:22px;padding:0 7px;border-radius:var(--r-pill);display:grid;place-items:center;background:var(--warn-soft);color:var(--warn);font-size:12px;font-weight:700}
.ov-ok{display:flex;align-items:center;gap:12px;padding:18px}
.ov-ok-i{width:34px;height:34px;flex:none;border-radius:50%;display:grid;place-items:center;background:var(--ok-soft);color:var(--ok)}
.att-list{list-style:none;margin:0;padding:6px 0}
.att{display:flex;align-items:center;gap:12px;padding:11px 18px;color:inherit;text-decoration:none!important;min-height:56px;transition:background var(--t-fast)}
.att:hover{background:var(--tile-2)}
.att:focus-visible{outline-offset:-2px}
.att-i{width:36px;height:36px;flex:none;border-radius:var(--r-2);display:grid;place-items:center;background:var(--tile-2);color:var(--ink-2)}
.att.warn .att-i{background:var(--warn-soft);color:var(--warn)} .att.bad .att-i{background:var(--bad-soft);color:var(--bad)}
.att-go{color:var(--ink-3);transform:rotate(180deg)}
[dir="ltr"] .att-go{transform:none}
.ov-act{list-style:none;margin:0;padding:6px 0}
.ov-act li{display:flex;align-items:baseline;gap:10px;padding:9px 18px}
.ov-act li + li{border-top:1px solid var(--line)}
.ov-act .act-dot{transform:translateY(-1px)}
</style>
