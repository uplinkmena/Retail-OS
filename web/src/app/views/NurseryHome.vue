<template>
  <div class="stack lg">
    <PageHeader :title="greeting" :description="$t('{0} · {1}', [me?.tenant.name || '', todayText])">
      <template #actions>
        <UiButton v-if="can('nursery.gate')" variant="primary" icon="door" to="/gate">{{ $t('البوابة') }}</UiButton>
        <UiButton v-if="can('nursery.daybook')" icon="baby" to="/room">{{ $t('الفصل') }}</UiButton>
      </template>
    </PageHeader>
    <UiError v-if="error" :request-id="error?.body?.request_id" @retry="load" />

    <!-- first run: what is left before the nursery works on its own -->
    <section v-if="d && setupLeft.length" class="panel settle">
      <div class="panel-head"><h2>{{ $t('جهّز الحضانة') }}</h2><span class="caption t-3">{{ $t('{0} من {1} خلصت', [setupTotal - setupLeft.length, setupTotal]) }}</span></div>
      <ul class="nh-setup">
        <li v-for="s in setupAll" :key="s.key" :class="{ done: s.done }">
          <span class="nh-dot" aria-hidden="true"><UiIcon v-if="s.done" name="check" :size="14" /></span>
          <span class="grow stack" style="gap:2px"><strong class="sm">{{ s.title }}</strong><span class="caption t-3">{{ s.text }}</span></span>
          <UiButton v-if="!s.done" size="sm" variant="secondary" :to="s.to">{{ s.cta }}</UiButton>
        </li>
      </ul>
    </section>

    <!-- who is here -->
    <div class="grid auto-4">
      <UiStat :label="$t('جوه دلوقتي')" :value="d ? `${d.totals.in}` : undefined" :unit="d ? $t('من أصل {0}', [d.totals.enrolled]) : ''" icon="baby" tone="success" :loading="!d" to="/gate" />
      <UiStat :label="$t('لسه ماوصلوش')" :value="d?.totals.expected" icon="clock" :tone="d?.totals.expected ? 'warning' : 'neutral'" :loading="!d" to="/gate" />
      <UiStat :label="$t('غياب وإذن')" :value="d ? d.totals.absent + d.totals.excused : undefined" :hint="d ? $t('{0} غياب · {1} إذن', [d.totals.absent, d.totals.excused]) : ''" icon="calendar" :loading="!d" />
      <UiStat :label="$t('مشيوا')" :value="d?.totals.out" icon="door" :loading="!d" />
    </div>

    <div class="nh-grid">
      <div class="stack">
        <!-- what needs someone now -->
        <section class="panel">
          <div class="panel-head"><h2>{{ $t('محتاج انتباهك') }}</h2></div>
          <div class="panel-body flush">
            <UiSkeleton v-if="!d" :lines="3" style="padding:18px" />
            <div v-else-if="!d.attention.length" class="nh-calm"><UiIcon name="shield_check" :size="20" />{{ $t('كله تمام — مفيش حاجة مستنية حد.') }}</div>
            <router-link v-for="a in d?.attention || []" :key="a.key" :to="a.to" class="nh-att" :class="a.tone">
              <span class="nh-att-ic" aria-hidden="true"><UiIcon :name="ATT[a.key]?.icon || 'alert'" :size="18" /></span>
              <span class="grow stack" style="gap:2px">
                <strong class="sm">{{ ATT[a.key]?.title(a) }}</strong>
                <span v-if="a.names?.length" class="caption t-3 truncate">{{ a.names.join('، ') }}</span>
              </span>
              <UiIcon name="chevron" :size="16" class="t-3 nh-go" />
            </router-link>
          </div>
        </section>

        <!-- the rooms -->
        <section class="panel">
          <div class="panel-head"><h2>{{ $t('الفصول النهارده') }}</h2><span class="caption t-3">{{ $t('مواعيد اليوم {0} – {1}', [d?.settings.opens_at || '', d?.settings.closes_at || '']) }}</span></div>
          <div class="panel-body">
            <UiSkeleton v-if="!d" :lines="3" />
            <UiEmpty v-else-if="!d.rooms.length" icon="baby" :title="$t('لسه مفيش فصول')" :text="$t('ضيف الفصول بالسن والسعة من إعداد الحضانة.')" />
            <div v-else class="nh-rooms">
              <article v-for="r in d.rooms" :key="r.id" class="nh-room" :style="r.color ? { '--rc': r.color } : {}">
                <header class="row between"><strong>{{ r.name }}</strong><UiBadge v-if="r.short" tone="danger" dot>{{ $t('ناقص مدرّسة') }}</UiBadge></header>
                <div class="nh-room-num"><span class="num">{{ r.in }}</span><span class="caption t-3">{{ $t('جوه من {0} مسجّل · السعة {1}', [r.enrolled, r.capacity]) }}</span></div>
                <div class="nh-bar" role="img" :aria-label="$t('{0} من {1}', [r.in, r.capacity])"><span :style="{ width: `${Math.min(100, (r.in / Math.max(1, r.capacity)) * 100)}%` }"></span></div>
                <span class="caption" :class="r.short ? 't-bad' : 't-3'">{{ $t('المدرّسات: {0} حاضرة · محتاجين {1}', [r.staff_in, r.need_staff]) }}</span>
              </article>
            </div>
          </div>
        </section>

        <!-- the last two weeks -->
        <section v-if="d?.week.length" class="panel">
          <div class="panel-head"><h2>{{ $t('الحضور آخر أسبوعين') }}</h2></div>
          <div class="panel-body">
            <div class="nh-week" role="img" :aria-label="$t('الحضور آخر أسبوعين')">
              <div v-for="w in d.week" :key="w.day" class="nh-wk" :title="`${dayText(w.day)} — ${w.present} / ${w.away}`">
                <span class="nh-wk-bar"><span class="p" :style="{ height: `${(w.present / weekMax) * 100}%` }"></span><span class="a" :style="{ height: `${(w.away / weekMax) * 100}%` }"></span></span>
                <span class="caption t-3 num">{{ w.day.slice(8) }}</span>
              </div>
            </div>
            <div class="row caption t-3" style="gap:14px;margin-top:8px"><span class="nh-key p"></span>{{ $t('حضور') }}<span class="nh-key a"></span>{{ $t('غياب') }}</div>
          </div>
        </section>
      </div>

      <aside class="stack">
        <!-- medicine due -->
        <section class="panel">
          <div class="panel-head"><h2>{{ $t('أدوية النهارده') }}</h2><UiButton size="sm" variant="ghost" to="/room">{{ $t('الفصل') }}</UiButton></div>
          <div class="panel-body flush">
            <p v-if="d && !d.doses.length" class="nf-none">{{ $t('مفيش أدوية مستنية') }}</p>
            <div v-for="x in d?.doses || []" :key="x.medication_id + x.slot" class="nh-dose">
              <ChildAvatar :name="x.child" :src="staffPhoto(x.photo_media_id)" size="sm" />
              <span class="grow stack" style="gap:0"><strong class="sm">{{ x.child }}</strong><span class="caption t-3">{{ x.name }} · {{ x.dose }}</span></span>
              <span class="stack" style="gap:2px;align-items:flex-end"><span class="num sm">{{ x.slot }}</span><UiBadge :tone="DOSE_TONE[x.state]" dot>{{ DOSE[x.state] }}</UiBadge></span>
            </div>
          </div>
        </section>

        <!-- money -->
        <section v-if="d?.fees" class="panel">
          <div class="panel-head"><h2>{{ $t('مصروفات الشهر') }}</h2><UiButton size="sm" variant="ghost" to="/nursery-fees">{{ $t('المصروفات') }}</UiButton></div>
          <div class="panel-body stack">
            <div class="row between"><span class="sm t-2">{{ $t('اتحصّل') }}</span><strong class="num">{{ fmtMoney(d.fees.collected, currency) }}</strong></div>
            <div class="nh-bar ok"><span :style="{ width: `${pct(d.fees.collected, d.fees.issued)}%` }"></span></div>
            <div class="row between caption t-3"><span>{{ $t('من {0} مطلوبين', [fmtMoney(d.fees.issued, currency)]) }}</span><span class="num">{{ pct(d.fees.collected, d.fees.issued) }}%</span></div>
            <div v-if="d.fees.overdue > 0" class="row between"><span class="sm t-bad">{{ $t('متأخر') }}</span><strong class="num t-bad">{{ fmtMoney(d.fees.overdue, currency) }}</strong></div>
            <div class="row between"><span class="sm t-2">{{ $t('إجمالي المستحق على الكل') }}</span><strong class="num">{{ fmtMoney(d.fees.outstanding_all, currency) }}</strong></div>
          </div>
        </section>

        <!-- birthdays -->
        <section v-if="d?.birthdays.length" class="panel">
          <div class="panel-head"><h2>{{ $t('أعياد ميلاد قريبة') }} 🎂</h2></div>
          <div class="panel-body flush">
            <router-link v-for="b in d.birthdays" :key="b.id" :to="`/children/${b.id}`" class="nh-dose">
              <ChildAvatar :name="b.name" :src="staffPhoto(b.photo_media_id)" size="sm" />
              <span class="grow sm"><strong>{{ b.nickname || b.name }}</strong> · {{ $t('هيكمّل {0}', [b.turns]) }}</span>
              <UiBadge :tone="b.in_days === 0 ? 'accent' : 'neutral'">{{ b.in_days === 0 ? $t('النهارده') : b.in_days === 1 ? $t('بكرة') : $t('بعد {0} أيام', [b.in_days]) }}</UiBadge>
            </router-link>
          </div>
        </section>
      </aside>
    </div>
  </div>
</template>
<script setup lang="ts">
import { computed, onBeforeUnmount, onMounted, ref } from 'vue';
import PageHeader from '../../shell/PageHeader.vue';
import ChildAvatar from '../components/ChildAvatar.vue';
import { UiBadge, UiButton, UiEmpty, UiError, UiIcon, UiSkeleton, UiStat, fmtMoney, pct, storeDay } from '../../ui';
import { api } from '../../api';
import '../nursery.css';
import { can, me } from '../session';
import { t, dateLocale } from '../../i18n';
import { staffPhoto, dayText } from '../nursery';

/** The director's morning: who is here, which room is short of hands, what needs someone now. */
const d = ref<any>(null); const error = ref<any>(null);
const currency = computed(() => me.value?.tenant.currency || 'EGP');
const tz = computed(() => me.value?.tenant.timezone || 'Africa/Cairo');
const todayText = computed(() => new Date().toLocaleDateString(dateLocale(), { timeZone: tz.value, weekday: 'long', day: 'numeric', month: 'long' }));
const greeting = computed(() => {
  const h = Number(new Date().toLocaleString('en-US', { timeZone: tz.value, hour: 'numeric', hourCycle: 'h23' }));
  // «د. هبة سامي» is greeted as «د. هبة», not «د.»
  const parts = String(me.value?.user.name || '').trim().split(/\s+/);
  const name = parts[0]?.endsWith('.') && parts[1] ? `${parts[0]} ${parts[1]}` : parts[0] || '';
  return h < 12 ? t('صباح الخير يا {0}', [name]) : t('مساء الخير يا {0}', [name]);
});
const weekMax = computed(() => Math.max(1, ...(d.value?.week || []).map((w: any) => w.present + w.away)));

const DOSE: Record<string, string> = { given: t('اتدّت'), skipped: t('ماتدّتش'), late: t('متأخرة'), due: t('دلوقتي'), later: t('بعدين') };
const DOSE_TONE: Record<string, any> = { given: 'success', skipped: 'neutral', late: 'danger', due: 'warning', later: 'neutral' };
const ATT: Record<string, { icon: string; title: (a: any) => string }> = {
  doses_late: { icon: 'pill', title: (a) => t('{0} جرعة دوا متأخرة', [a.count]) },
  rooms_short: { icon: 'users', title: (a) => t('{0} فصل ناقص مدرّسات عن النسبة', [a.count]) },
  incidents_unacked: { icon: 'alert', title: (a) => t('{0} موقف لسه ولي الأمر ماشافوش', [a.count]) },
  pickups_refused: { icon: 'ban', title: (a) => t('{0} محاولة استلام اترفضت النهارده', [a.count]) },
  still_in: { icon: 'clock', title: (a) => t('{0} طفل لسه جوه بعد الميعاد', [a.count]) },
  enquiries_new: { icon: 'message', title: (a) => t('{0} استفسار جديد عن التسجيل', [a.count]) },
  fees_overdue: { icon: 'wallet', title: (a) => t('{0} مطالبة متأخرة — {1}', [a.count, fmtMoney(a.amount, currency.value)]) },
  bills_not_issued: { icon: 'receipt', title: (a) => t('مطالبات الشهر لسه ماطلعتش لـ {0} طفل', [a.count]) },
};

const setupAll = computed(() => {
  const s = d.value?.setup || {};
  return [
    { key: 'rooms', done: s.rooms, title: t('الفصول'), text: t('كل فصل بسنه وسعته ونسبة المدرّسات.'), to: '/nursery-setup?tab=rooms', cta: t('ضيف فصل') },
    { key: 'staff', done: s.staff, title: t('المدرّسات على الفصول'), text: t('عشان الحضانة تعرف لو فصل ناقص إيد.'), to: '/nursery-setup?tab=rooms', cta: t('وزّع المدرّسات') },
    { key: 'fees', done: s.fees, title: t('المصروفات'), text: t('المصروفات الشهرية والتسجيل والباص.'), to: '/nursery-setup?tab=fees', cta: t('حدد المصروفات') },
    { key: 'children', done: s.children, title: t('الأطفال'), text: t('سجّل الأطفال وأولياء الأمور وقائمة الاستلام.'), to: '/children?new=1', cta: t('سجّل طفل') },
    { key: 'whatsapp', done: s.whatsapp, title: t('الواتساب'), text: t('رسايل الوصول والتسليم وتقرير اليوم لأولياء الأمور.'), to: '/settings/whatsapp', cta: t('اربط الواتساب') },
  ];
});
const setupLeft = computed(() => setupAll.value.filter((s) => !s.done));
const setupTotal = computed(() => setupAll.value.length);

async function load() {
  error.value = null;
  try { d.value = await api.get('/api/v1/nursery/home'); } catch (e) { error.value = e; }
}
let timer: any = null;
onMounted(() => { load(); timer = setInterval(() => { if (!document.hidden) load(); }, 60000); });
onBeforeUnmount(() => clearInterval(timer));
void storeDay;
</script>
<style>
.nh-grid{display:grid;grid-template-columns:minmax(0,1fr) 360px;gap:20px;align-items:start}
.nh-setup{list-style:none;margin:0;padding:0}
.nh-setup li{display:flex;gap:12px;align-items:center;padding:12px 18px;border-bottom:1px solid var(--line)}
.nh-setup li:last-child{border-bottom:0}
.nh-setup li.done{opacity:.6}
.nh-dot{width:22px;height:22px;border-radius:50%;border:2px dashed var(--line-strong);display:grid;place-items:center;flex:none}
.nh-setup li.done .nh-dot{border:0;background:var(--ok);color:#fff}
.nh-calm{display:flex;gap:10px;align-items:center;padding:18px;color:var(--ok)}
.nh-att{display:flex;gap:12px;align-items:center;padding:12px 18px;border-bottom:1px solid var(--line);color:var(--ink);text-decoration:none!important}
.nh-att:last-child{border-bottom:0}
.nh-att:hover{background:var(--tile-2)}
.nh-att-ic{width:34px;height:34px;border-radius:var(--r-2);display:grid;place-items:center;flex:none;background:var(--tile-2)}
.nh-att.danger .nh-att-ic{background:color-mix(in srgb,var(--bad) 14%,transparent);color:var(--bad)}
.nh-att.warning .nh-att-ic{background:color-mix(in srgb,var(--warn) 16%,transparent);color:var(--warn)}
.nh-att.info .nh-att-ic{background:color-mix(in srgb,var(--brand) 14%,transparent);color:var(--brand-text)}
[dir=rtl] .nh-go{transform:scaleX(-1)}
.nh-rooms{display:grid;grid-template-columns:repeat(auto-fill,minmax(210px,1fr));gap:12px}
.nh-room{--rc:var(--brand);display:flex;flex-direction:column;gap:8px;padding:14px;border:1px solid var(--line);border-radius:var(--r-3);border-inline-start:4px solid var(--rc);background:var(--tile)}
.nh-room-num{display:flex;align-items:baseline;gap:8px}
.nh-room-num .num{font-size:28px;font-weight:700;line-height:1}
.nh-bar{height:6px;border-radius:99px;background:var(--tile-2);overflow:hidden}
.nh-bar span{display:block;height:100%;background:var(--rc, var(--brand));border-radius:99px}
.nh-bar.ok span{background:var(--ok)}
.nh-dose{display:flex;gap:10px;align-items:center;padding:10px 18px;border-bottom:1px solid var(--line);color:var(--ink);text-decoration:none!important}
.nh-dose:last-child{border-bottom:0}
a.nh-dose:hover{background:var(--tile-2)}
.nh-week{display:flex;gap:6px;align-items:flex-end;height:120px}
.nh-wk{flex:1;display:flex;flex-direction:column;align-items:center;gap:4px;height:100%}
.nh-wk-bar{flex:1;width:100%;max-width:26px;display:flex;flex-direction:column-reverse;border-radius:6px;overflow:hidden;background:var(--tile-2)}
.nh-wk-bar .p{background:var(--ok)} .nh-wk-bar .a{background:color-mix(in srgb,var(--bad) 55%,transparent)}
.nh-key{width:10px;height:10px;border-radius:3px;display:inline-block}
.nh-key.p{background:var(--ok)} .nh-key.a{background:color-mix(in srgb,var(--bad) 55%,transparent)}
@media (max-width:1080px){.nh-grid{grid-template-columns:1fr}}
</style>
