<template>
  <div class="stack lg">
    <PageHeader :title="$t('دور النهارده')" :description="d ? dayText(d.today, true) : ''">
      <template #actions>
        <UiButton v-if="can('vet.view')" variant="ghost" icon="search" to="/pets">{{ $t('دوّر على حيوان') }}</UiButton>
        <UiButton v-if="can('vet.reception')" variant="primary" icon="plus" @click="openCheckIn()">{{ $t('استقبال حالة') }}</UiButton>
      </template>
    </PageHeader>

    <!-- one quiet line of numbers, not a wall of cards -->
    <dl class="vh-sum" :aria-busy="!d">
      <div><dt>{{ $t('مستنيين') }}</dt><dd>{{ d ? d.counts.waiting : '–' }}</dd></div>
      <div><dt>{{ $t('مع الدكتور') }}</dt><dd>{{ d ? d.counts.in_room : '–' }}</dd></div>
      <div><dt>{{ $t('خلصوا') }}</dt><dd>{{ d ? d.counts.done : '–' }}</dd></div>
      <div><dt>{{ $t('تطعيمات النهارده') }}</dt><dd>{{ d ? d.counts.vaccines : '–' }}</dd></div>
      <div v-if="can('report.view') || can('pos.sell')"><dt>{{ $t('دخل الزيارات') }}</dt><dd>{{ d ? fmtMoney(d.counts.revenue, cur) : '–' }}</dd></div>
    </dl>

    <div class="vh-grid">
      <section class="panel vh-queue" :aria-label="$t('الدور')">
        <UiSkeleton v-if="!d" :lines="6" style="padding:18px" />
        <UiEmpty v-else-if="!d.queue.length" icon="paw" :title="$t('مفيش حالات لسه النهارده')" :text="$t('أول ما حد يوصل، استقبله وهيظهر هنا بالدور.')">
          <UiButton v-if="can('vet.reception')" variant="primary" icon="plus" @click="openCheckIn()">{{ $t('استقبال حالة') }}</UiButton>
        </UiEmpty>
        <template v-else>
          <template v-for="g in groups" :key="g.key">
            <h2 v-if="g.rows.length" class="vq-h"><span>{{ g.label }}</span><span class="vq-n">{{ g.rows.length }}</span></h2>
            <ol v-if="g.rows.length" class="vq">
              <li v-for="v in g.rows" :key="v.id" class="vq-row" :class="v.status">
                <span class="vq-no" :aria-label="$t('رقم {0}', [v.queue_no])">{{ v.queue_no }}</span>
                <RouterLink :to="`/pets/${v.pet_id}`" class="vq-pet">
                  <PetAvatar :name="v.pet_name" :species="v.species" :src="petPhoto(v.photo_media_id)" size="md" :alert="!!v.alerts" />
                  <span class="vq-who">
                    <strong>{{ v.pet_name }}</strong>
                    <span class="vq-sub">{{ SPECIES()[v.species] }}<template v-if="v.breed">، {{ v.breed }}</template></span>
                    <span class="vq-sub">{{ v.owner_name }}</span>
                  </span>
                </RouterLink>
                <span class="vq-why">
                  <UiBadge tone="neutral">{{ KINDS()[v.kind] }}</UiBadge>
                  <span v-if="v.complaint" class="vq-c">{{ v.complaint }}</span>
                  <span v-if="v.alerts" class="vq-alert"><UiIcon name="alert" :size="13" />{{ v.alerts }}</span>
                </span>
                <span class="vq-time" :class="{ late: v.status === 'waiting' && mins(v.arrived_at) >= 30 }">
                  <template v-if="v.status === 'waiting'">{{ mins(v.arrived_at) < 1 ? $t('لسه واصل') : $t('مستني من {0}', [waited(v.arrived_at, now)]) }}</template>
                  <template v-else-if="v.status === 'in_room'">{{ v.vet_label ? $t('مع {0}', [v.vet_label]) : $t('جوّه') }}<br /><span class="vq-sub">{{ mins(v.started_at) < 1 ? $t('لسه داخل') : $t('من {0}', [waited(v.started_at, now)]) }}</span></template>
                  <template v-else>{{ timeIn(v.finished_at, tz) }}<br /><span class="vq-sub">{{ fmtMoney(v.total, cur) }}</span></template>
                </span>
                <span class="vq-act">
                  <UiButton v-if="v.status === 'waiting' && can('vet.treat')" size="sm" variant="primary" :loading="busy === v.id" @click="start(v)">{{ $t('دخّله') }}</UiButton>
                  <UiButton v-else-if="v.status !== 'done'" size="sm" :variant="v.status === 'in_room' ? 'primary' : 'outline'" :to="`/visits/${v.id}`">{{ v.status === 'in_room' ? $t('افتح الكشف') : $t('افتح') }}</UiButton>
                  <UiButton v-else size="sm" variant="ghost" :to="`/visits/${v.id}`">{{ $t('الملخص') }}</UiButton>
                </span>
              </li>
            </ol>
          </template>
        </template>
      </section>

      <aside class="stack vh-side">
        <section v-if="d?.appointments.length" class="panel">
          <div class="panel-head"><h2>{{ $t('مواعيد النهارده') }}</h2><span class="caption t-3">{{ d.appointments.length }}</span></div>
          <div class="panel-body flush">
            <div v-for="a in d.appointments" :key="a.id" class="nf-row">
              <span class="vh-t">{{ timeIn(a.starts_at, tz) }}</span>
              <span class="grow stack" style="gap:0"><strong class="sm">{{ a.customer_label }}</strong><span v-if="a.note" class="caption t-3">{{ a.note }}</span></span>
              <UiButton v-if="can('vet.reception')" size="sm" variant="outline" @click="openCheckIn(a)">{{ $t('وصل') }}</UiButton>
            </div>
          </div>
        </section>

        <section class="panel">
          <div class="panel-head"><h2>{{ $t('تطعيمات مستحقة') }}</h2><span class="caption t-3">{{ $t('خلال أسبوع') }}</span></div>
          <div class="panel-body flush">
            <UiSkeleton v-if="!d" :lines="3" style="padding:18px" />
            <p v-else-if="!d.due.length" class="nf-none">{{ $t('مفيش تطعيمات جاية الأسبوع ده.') }}</p>
            <div v-for="x in d?.due || []" :key="x.id" class="nf-row" :class="{ bad: Number(x.days_left) < 0 }">
              <PetAvatar :name="x.pet_name" :species="x.species" :src="petPhoto(x.photo_media_id)" size="sm" />
              <RouterLink :to="`/pets/${x.pet_id}`" class="grow stack vh-link" style="gap:0">
                <strong class="sm">{{ x.pet_name }}</strong>
                <span class="caption t-2">{{ x.name }}</span>
                <span class="caption" :class="`t-${dueState(x.next_due_on, d.today).tone === 'bad' ? 'bad' : 'warn'}`">{{ dueState(x.next_due_on, d.today).text }}</span>
              </RouterLink>
              <span v-if="x.reminded_at" class="caption t-3 vh-sent"><UiIcon name="check" :size="13" />{{ $t('اتفكّر') }}</span>
              <UiButton v-else-if="can('vet.reception')" size="sm" variant="outline" icon="whatsapp" :loading="busy === x.id" @click="remind(x)">{{ $t('فكّره') }}</UiButton>
            </div>
          </div>
        </section>

        <section v-if="d?.stays.length" class="panel">
          <div class="panel-head"><h2>{{ $t('في الاستضافة') }}</h2><UiButton size="sm" variant="ghost" to="/boarding">{{ $t('الكل') }}</UiButton></div>
          <div class="panel-body flush">
            <RouterLink v-for="s in d.stays" :key="s.id" :to="`/boarding?tab=${s.status === 'in' ? 'now' : 'coming'}`" class="nf-row vh-link">
              <PetAvatar :name="s.pet_name" :species="s.species" :src="petPhoto(s.photo_media_id)" size="sm" />
              <span class="grow stack" style="gap:0"><strong class="sm">{{ s.pet_name }}</strong><span class="caption t-3">{{ s.status === 'in' ? $t('لحد {0}', [dayText(s.to_on)]) : $t('داخل النهارده') }}</span></span>
              <span v-if="s.cage" class="caption t-2">{{ $t('قفص {0}', [s.cage]) }}</span>
            </RouterLink>
          </div>
        </section>
      </aside>
    </div>

    <VetCheckIn :open="ciOpen" :appointment="ciAppt" @close="ciOpen = false" @done="onCheckedIn" />
  </div>
</template>
<script setup lang="ts">
import { computed, onBeforeUnmount, onMounted, ref } from 'vue';
import { useRouter } from 'vue-router';
import PageHeader from '../../shell/PageHeader.vue';
import { UiBadge, UiButton, UiEmpty, UiIcon, UiSkeleton, fmtMoney, toast } from '../../ui';
import { api, errText } from '../../api';
import { can, me } from '../session';
import { t } from '../../i18n';
import { dayText, timeIn } from '../bookings';
import { KINDS, SPECIES, dueState, petPhoto, waited } from '../vet';
import PetAvatar from '../components/PetAvatar.vue';
import VetCheckIn from '../components/VetCheckIn.vue';
import '../nursery.css';

/** The clinic's day: who is inside, who is waiting and for how long, who is done — and the vaccines coming due. */
const router = useRouter();
const d = ref<any>(null); const busy = ref(''); const now = ref(Date.now());
const cur = computed(() => me.value?.tenant.currency || 'EGP');
const tz = computed(() => me.value?.tenant.timezone || 'Africa/Cairo');
const mins = (s: string) => (now.value - Date.parse(s)) / 60000;
const groups = computed(() => {
  const q = d.value?.queue || [];
  return [{ key: 'in_room', label: t('مع الدكتور'), rows: q.filter((v: any) => v.status === 'in_room') },
    { key: 'waiting', label: t('مستنيين'), rows: q.filter((v: any) => v.status === 'waiting') },
    { key: 'done', label: t('خلصوا النهارده'), rows: q.filter((v: any) => v.status === 'done') }];
});
async function load() { try { d.value = await api.get('/api/v1/vet/today'); } catch (e) { if (!d.value) toast.error(errText(e)); } }
async function start(v: any) {
  busy.value = v.id;
  try { await api.post(`/api/v1/vet/visits/${v.id}/start`, {}); router.push(`/visits/${v.id}`); }
  catch (e) { toast.error(errText(e)); } finally { busy.value = ''; }
}
async function remind(x: any) {
  busy.value = x.id;
  try { const r = await api.post(`/api/v1/vet/vaccinations/${x.id}/remind`, {}); if (r.sent) { toast.success(t('اتبعتله على واتساب')); x.reminded_at = new Date().toISOString(); } else toast.error(t('ماتبعتش — اتأكد إن واتساب العيادة متوصل وإن رقمه صح')); }
  catch (e) { toast.error(errText(e)); } finally { busy.value = ''; }
}
const ciOpen = ref(false); const ciAppt = ref<any>(null);
function openCheckIn(a: any = null) { ciAppt.value = a; ciOpen.value = true; }
function onCheckedIn() { ciOpen.value = false; load(); }
let poll: any = null; let tick: any = null;
onMounted(() => { load(); poll = setInterval(load, 30000); tick = setInterval(() => { now.value = Date.now(); }, 30000); });
onBeforeUnmount(() => { clearInterval(poll); clearInterval(tick); });
import '../vet.css';
</script>
<style>
.vh-sum{display:flex;flex-wrap:wrap;margin:0;border:1px solid var(--line);border-radius:var(--r-3);background:var(--tile)}
.vh-sum>div{flex:1 1 140px;padding:12px 18px;border-inline-start:1px solid var(--line)}
.vh-sum>div:first-child{border-inline-start:0}
.vh-sum dt{font-size:var(--fs-sm);color:var(--ink-2)}
.vh-sum dd{margin:2px 0 0;font-size:var(--fs-h2);font-weight:700;font-variant-numeric:tabular-nums;color:var(--ink)}
.vh-grid{display:grid;grid-template-columns:minmax(0,1fr) 360px;gap:20px;align-items:start}
.vh-queue{padding-bottom:6px}
.vq-h{display:flex;align-items:center;gap:8px;margin:0;padding:14px 18px 6px;font-size:var(--fs-sm);font-weight:600;color:var(--ink-2)}
.vq-n{min-width:22px;height:22px;padding:0 6px;border-radius:var(--r-pill);background:var(--tile-2);display:inline-grid;place-items:center;font-size:12px;font-variant-numeric:tabular-nums}
.vq{list-style:none;margin:0;padding:0}
.vq-row{display:grid;grid-template-columns:44px minmax(180px,1.3fr) minmax(140px,1fr) 130px auto;gap:14px;align-items:center;padding:12px 18px;border-top:1px solid var(--line)}
.vq-row.in_room{background:color-mix(in srgb,var(--brand) 5%,var(--tile));box-shadow:inset 3px 0 0 var(--brand)}
.vq-row.done{color:var(--ink-2)}
.vq-no{font-size:22px;font-weight:700;font-variant-numeric:tabular-nums;color:var(--ink-3);text-align:center}
.vq-row.in_room .vq-no{color:var(--brand-text, var(--brand))}
.vq-why{display:flex;flex-direction:column;align-items:flex-start;gap:4px;min-width:0}
.vq-c{font-size:var(--fs-sm);color:var(--ink-2);overflow:hidden;text-overflow:ellipsis;white-space:nowrap;max-width:100%}
.vq-time{font-size:var(--fs-sm);font-variant-numeric:tabular-nums;color:var(--ink-2)}
.vq-time.late{color:var(--bad);font-weight:600}
.vq-act{display:flex;justify-content:flex-end}
.vh-side .panel-head h2{font-size:var(--fs-h3)}
.vh-t{width:62px;font-variant-numeric:tabular-nums;font-size:var(--fs-sm);color:var(--ink-2)}
.vh-link{color:inherit;text-decoration:none}
.vh-sent{display:inline-flex;align-items:center;gap:4px}
@media (max-width:1100px){.vh-grid{grid-template-columns:1fr}}
@media (max-width:760px){
  .vq-row{grid-template-columns:36px minmax(0,1fr) auto;grid-template-areas:'no pet act' 'no why time';row-gap:8px;padding:12px 14px}
  .vq-no{grid-area:no;align-self:start;font-size:18px}
  .vq-pet{grid-area:pet}.vq-why{grid-area:why}.vq-time{grid-area:time;text-align:end}.vq-act{grid-area:act}
  .vh-sum>div{flex-basis:45%;padding:10px 14px}
  .vh-sum>div:nth-child(odd){border-inline-start:0}
}
</style>
