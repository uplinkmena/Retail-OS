<template>
  <div class="stack lg">
    <PageHeader :title="$t('الباص')" :description="$t('رحلة النهارده محطة محطة: «قرّبنا» بتبعت لأهل المحطة، وكل طفل بيتعلّم ركب أو نزل.')">
      <template #actions>
        <UiButton v-if="can('nursery.manage')" variant="ghost" icon="sliders" to="/nursery-setup?tab=bus">{{ $t('الخطوط والمحطات') }}</UiButton>
      </template>
    </PageHeader>

    <UiEmpty v-if="setup && !routes.length" icon="bus" :title="$t('لسه مفيش خطوط')" :text="$t('ضيف خط بالمحطات من إعداد الحضانة، وبعدين حدد كل طفل بيركب منين.')" />
    <template v-else>
      <div class="row wrap" style="gap:8px">
        <UiSelect v-model="routeId" :options="routes.map((r: any) => ({ value: r.id, label: `${r.name} (${r.riders})` }))" :aria-label="$t('الخط')" />
        <div class="bs-run" role="group" :aria-label="$t('الرحلة')">
          <button type="button" :class="{ on: run === 'am' }" @click="run = 'am'">{{ $t('الصبح — للحضانة') }}</button>
          <button type="button" :class="{ on: run === 'pm' }" @click="run = 'pm'">{{ $t('الضهر — للبيت') }}</button>
        </div>
      </div>

      <UiSkeleton v-if="!tr" :lines="6" />
      <template v-else>
        <section class="panel">
          <div class="panel-body row between wrap" style="gap:12px">
            <div class="stack" style="gap:2px">
              <strong>{{ tr.route.name }}</strong>
              <span class="caption t-3">{{ [tr.route.vehicle, tr.route.driver_name, tr.route.supervisor ? $t('المشرفة: {0}', [tr.route.supervisor]) : ''].filter(Boolean).join(' · ') }}</span>
            </div>
            <div class="row" style="gap:8px">
              <UiBadge v-if="tr.trip?.finished_at" tone="neutral" dot>{{ $t('الرحلة خلصت {0}', [tm(tr.trip.finished_at)]) }}</UiBadge>
              <UiBadge v-else-if="tr.trip" tone="success" dot>{{ $t('شغّالة من {0}', [tm(tr.trip.started_at)]) }}</UiBadge>
              <UiButton v-if="!tr.trip && can('nursery.bus')" variant="primary" icon="play" :loading="busy === 'start'" @click="start">{{ $t('ابدأ الرحلة') }}</UiButton>
              <UiButton v-if="tr.trip && !tr.trip.finished_at && can('nursery.bus')" variant="secondary" icon="check" :loading="busy === 'finish'" @click="finish">{{ $t('خلّصت الرحلة') }}</UiButton>
            </div>
          </div>
        </section>
        <UiAlert v-if="stillOn.length" tone="danger" :title="$t('أطفال لسه في الباص!')">{{ stillOn.join('، ') }}</UiAlert>

        <ol class="bs-stops">
          <li v-for="(s, i) in tr.stops" :key="s.id" class="bs-stop" :class="{ near: s.near_at }">
            <div class="bs-rail" aria-hidden="true"><span class="bs-n num">{{ i + 1 }}</span></div>
            <div class="panel grow">
              <div class="panel-head">
                <div class="stack" style="gap:0"><h2>{{ s.name }}</h2><span class="caption t-3">{{ s.time ? $t('الميعاد {0}', [s.time]) : '' }}<template v-if="s.near_at"> · {{ $t('اتبلّغوا {0}', [tm(s.near_at)]) }}</template></span></div>
                <UiButton v-if="tr.trip && !tr.trip.finished_at && can('nursery.bus') && s.riders.length" size="sm" :variant="s.near_at ? 'ghost' : 'primary'" icon="send" :loading="busy === 'near' + s.id" @click="near(s)">{{ s.near_at ? $t('بلّغهم تاني') : $t('قرّبنا') }}</UiButton>
              </div>
              <div class="panel-body flush">
                <p v-if="!s.riders.length" class="nf-none">{{ $t('مفيش أطفال في المحطة دي') }}</p>
                <div v-for="k in s.riders" :key="k.child_id" class="bs-kid" :class="{ off: !k.expected || k.excused }">
                  <ChildAvatar :name="k.name" :src="staffPhoto(k.photo_media_id)" size="sm" />
                  <span class="grow stack" style="gap:0"><strong class="sm">{{ k.name }}</strong>
                    <span class="caption t-3">{{ k.excused ? $t('معتذر النهارده') : !k.expected ? $t('مش يومه') : k.state ? `${STATE_BUS[k.state]} ${tm(k.at)}` : $t('لسه') }}</span></span>
                  <template v-if="tr.trip && !tr.trip.finished_at && can('nursery.bus') && k.expected && !k.excused">
                    <UiButton size="sm" :variant="k.state === 'boarded' ? 'primary' : 'secondary'" :loading="busy === 'b' + k.child_id" @click="mark(s, k, 'boarded')">{{ $t('ركب') }}</UiButton>
                    <UiButton size="sm" :variant="k.state === 'dropped' ? 'primary' : 'secondary'" :loading="busy === 'd' + k.child_id" @click="mark(s, k, 'dropped')">{{ $t('نزل') }}</UiButton>
                    <UiButton size="sm" variant="ghost" :loading="busy === 'n' + k.child_id" @click="mark(s, k, 'no_show')">{{ $t('ماجاش') }}</UiButton>
                  </template>
                </div>
              </div>
            </div>
          </li>
        </ol>
      </template>
    </template>
  </div>
</template>
<script setup lang="ts">
import { computed, onMounted, ref, watch } from 'vue';
import PageHeader from '../../shell/PageHeader.vue';
import ChildAvatar from '../components/ChildAvatar.vue';
import { UiAlert, UiBadge, UiButton, UiEmpty, UiSelect, UiSkeleton, toast } from '../../ui';
import '../nursery.css';
import { api, errText, qs } from '../../api';
import { can, me } from '../session';
import { t } from '../../i18n';
import { staffPhoto, timeIn } from '../nursery';

/** The bus supervisor's phone: today's run, stop by stop, every child on or off. */
const setup = ref<any>(null); const routeId = ref(''); const run = ref<'am' | 'pm'>('am'); const tr = ref<any>(null); const busy = ref(''); const stillOn = ref<string[]>([]);
const routes = computed(() => setup.value?.routes || []);
const STATE_BUS: Record<string, string> = { boarded: t('ركب'), dropped: t('نزل'), no_show: t('ماجاش'), near: '' };
const tz = computed(() => me.value?.tenant.timezone || 'Africa/Cairo');
const tm = (s: any) => timeIn(s, tz.value);

async function load() {
  if (!routeId.value) return;
  try { tr.value = await api.get(`/api/v1/nursery/bus/trip${qs({ route_id: routeId.value, run: run.value })}`); } catch (e) { toast.error(errText(e)); }
}
async function start() { busy.value = 'start'; try { tr.value = await api.post('/api/v1/nursery/bus/trip/start', { route_id: routeId.value, run: run.value }); } catch (e) { toast.error(errText(e)); } finally { busy.value = ''; } }
async function near(s: any) {
  busy.value = 'near' + s.id;
  try { const r = await api.post(`/api/v1/nursery/bus/trip/${tr.value.trip.id}/event`, { kind: 'near', stop_id: s.id }); toast.success(r.told ? t('اتبعت لـ {0} ولي أمر', [r.told]) : t('اتسجّل — الواتساب مش متوصّل')); await load(); }
  catch (e) { toast.error(errText(e)); } finally { busy.value = ''; }
}
async function mark(s: any, k: any, kind: string) {
  busy.value = kind[0] + k.child_id;
  try { await api.post(`/api/v1/nursery/bus/trip/${tr.value.trip.id}/event`, { kind, stop_id: s.id, child_id: k.child_id }); await load(); }
  catch (e) { toast.error(errText(e)); } finally { busy.value = ''; }
}
async function finish() {
  busy.value = 'finish';
  try { const r = await api.post(`/api/v1/nursery/bus/trip/${tr.value.trip.id}/finish`, {}); stillOn.value = r.still_on_bus || []; if (!stillOn.value.length) toast.success(t('الرحلة خلصت')); await load(); }
  catch (e) { toast.error(errText(e)); } finally { busy.value = ''; }
}
watch([routeId, run], () => { tr.value = null; stillOn.value = []; load(); });
onMounted(async () => {
  try { setup.value = await api.get('/api/v1/nursery/setup'); } catch (e) { toast.error(errText(e)); }
  const mine = routes.value.find((r: any) => r.supervisor_id === me.value?.user.id);
  routeId.value = (mine || routes.value[0])?.id || '';
  const h = Number(new Date().toLocaleString('en-US', { timeZone: tz.value, hour: 'numeric', hourCycle: 'h23' }));
  run.value = h < 11 ? 'am' : 'pm';
});
</script>
<style>
.bs-run{display:inline-flex;border:1px solid var(--line);border-radius:var(--r-2);overflow:hidden}
.bs-run button{padding:8px 14px;border:0;background:var(--tile);color:var(--ink-2)}
.bs-run button.on{background:var(--brand);color:var(--brand-ink)}
.bs-stops{list-style:none;margin:0;padding:0;display:flex;flex-direction:column;gap:12px}
.bs-stop{display:flex;gap:12px}
.bs-rail{display:flex;flex-direction:column;align-items:center;width:32px;flex:none}
.bs-n{width:32px;height:32px;border-radius:50%;display:grid;place-items:center;background:var(--tile-2);border:2px solid var(--line-strong);font-weight:700}
.bs-stop.near .bs-n{background:var(--ok);border-color:var(--ok);color:#fff}
.bs-kid{display:flex;gap:8px;align-items:center;padding:10px 18px;border-bottom:1px solid var(--line);flex-wrap:wrap}
.bs-kid:last-child{border-bottom:0}
.bs-kid.off{opacity:.55}
</style>
