<template>
  <div class="stack lg">
    <UiSkeleton v-if="!v && !err" :lines="4" />
    <UiError v-else-if="err" :text="err" @retry="load" />
    <template v-else-if="v">
      <section class="panel">
        <div class="panel-head"><h2>{{ $t('تحديث البرنامج') }}</h2></div>
        <div class="panel-body stack">
          <div class="upd-now">
            <div class="upd-now-text">
              <div>{{ $t('النسخة اللي عندك') }} <b class="num ltr">{{ v.version }}</b></div>
              <div class="caption t-2">{{ checkedLine }}</div>
            </div>
            <UiButton v-if="v.asks" icon="refresh" :loading="busy === 'check'" :disabled="!!busy" @click="check">{{ $t('دوّر على تحديث') }}</UiButton>
          </div>

          <UiAlert v-if="v.installing" tone="info" :title="$t('التحديث شغال دلوقتي')">{{ $t('بنركّب نسخة {0}. البرنامج هيرجع لوحده.', [v.installing.version]) }}</UiAlert>
          <UiAlert v-else-if="v.last_result && !v.last_result.ok && !resultSeen" tone="warning" :title="$t('آخر تحديث ماكملش')" dismissible @dismiss="seeResult">
            {{ v.last_result.reason_ar || $t('رجّعنا النسخة اللي كانت شغالة، وبياناتك زي ما هي.') }}
          </UiAlert>
          <UiAlert v-else-if="v.last_result?.ok && v.last_result.to === v.version && !resultSeen" tone="success" :title="$t('البرنامج اتحدّث لنسخة {0}', [v.version])" dismissible @dismiss="seeResult">
            {{ $t('اتحدّث {0}.', [fmtDate(v.last_result.at, true)]) }}
          </UiAlert>

          <div v-if="v.staged" class="upd-card ready">
            <div class="upd-card-head">
              <UiIcon name="download" :size="18" />
              <strong>{{ $t('نسخة جديدة جاهزة') }} <span class="num ltr">{{ v.staged.version }}</span></strong>
              <UiBadge tone="success">{{ v.staged.source === 'file' ? $t('من ملف') : $t('اتحمّلت') }}</UiBadge>
            </div>
            <ul v-if="v.staged.notes.length" class="upd-notes"><li v-for="(n, i) in v.staged.notes" :key="i">{{ n }}</li></ul>
            <p v-if="v.staged.failed_before" class="upd-warn">{{ $t('النسخة دي ماتركّبتش على الجهاز ده قبل كده، فمش هتتركّب لوحدها. تقدر تجرّبها تاني بنفسك.') }}</p>
            <p v-else class="caption t-2">{{ $t('لو مدوستش، هتتركّب لوحدها لما الجهاز يتقفل ويفتح، أو بالليل لو فضل شغال ومحدش بيبيع. بتاخد دقيقة أو اتنين، وبناخد نسخة من بياناتك قبلها.') }}</p>
            <div class="row wrap">
              <UiButton v-if="v.can_install" variant="primary" icon="download" :loading="busy === 'install'" :disabled="!!busy || !!v.installing" @click="install">{{ $t('حدّث دلوقتي') }}</UiButton>
              <UiButton variant="ghost" :disabled="!!busy" @click="discard">{{ $t('شيل التحديث ده') }}</UiButton>
            </div>
            <p v-if="!v.can_install" class="caption t-2">{{ $t('التحديث بيتركّب على ويندوز بس.') }}</p>
          </div>

          <div v-else-if="v.download" class="upd-card">
            <div class="upd-card-head"><UiIcon name="download" :size="18" /><strong>{{ $t('بننزّل نسخة {0}', [v.download.version]) }}</strong></div>
            <div class="upd-bar" role="progressbar" :aria-valuenow="pct" aria-valuemin="0" aria-valuemax="100" :aria-label="$t('التحميل')"><span :style="{ width: pct + '%' }"></span></div>
            <div class="caption t-2 num"><bdi dir="ltr">{{ pct }}% · {{ mb(v.download.got) }} / {{ mb(v.download.size) }}</bdi></div>
            <p v-if="v.download.error && !v.download.running" class="upd-warn">{{ v.download.error_ar }}</p>
          </div>

          <div v-else-if="v.offer" class="upd-card">
            <div class="upd-card-head"><UiIcon name="info" :size="18" /><strong>{{ $t('في نسخة جديدة') }} <span class="num ltr">{{ v.offer.version }}</span></strong></div>
            <ul v-if="v.offer.notes.length" class="upd-notes"><li v-for="(n, i) in v.offer.notes" :key="i">{{ n }}</li></ul>
            <div class="row"><UiButton variant="primary" icon="download" :loading="busy === 'check'" :disabled="!!busy" @click="check">{{ $t('نزّلها') }} <bdi class="num" dir="ltr">({{ mb(v.offer.size) }})</bdi></UiButton></div>
          </div>

          <p v-else-if="v.last_check?.ok" class="upd-latest"><UiIcon name="check" :size="16" /> {{ $t('البرنامج على آخر نسخة.') }}</p>

          <UiSwitch :model-value="v.auto" :disabled="!!busy" :label="$t('نزّل التحديثات لوحدها')" :hint="$t('بتتنزّل في الخلفية من غير ما توقّف الشغل، وبتتركّب بس في الأوقات اللي فوق.')" @update:model-value="setAuto" />
        </div>
      </section>

      <section class="panel">
        <div class="panel-head"><h2>{{ $t('تحديث من ملف') }}</h2></div>
        <div class="panel-body stack">
          <p class="caption t-2">{{ $t('لو الجهاز ده مفيهوش نت، UPLINKO هيبعتلك ملف التحديث على واتساب أو فلاشة. اختاره من هنا، والبرنامج هيتأكد إنه من UPLINKO وسليم قبل ما يركّبه.') }}</p>
          <input ref="picker" type="file" accept=".uplinko" class="sr-only" tabindex="-1" @change="onFile" />
          <div class="row"><UiButton icon="upload" :loading="busy === 'file'" :disabled="!!busy" @click="picker?.click()">{{ $t('اختار ملف التحديث') }}</UiButton></div>
        </div>
      </section>

      <section v-if="v.history.length" class="panel">
        <div class="panel-head"><h2>{{ $t('التحديثات اللي فاتت') }}</h2></div>
        <ul class="panel-body upd-history">
          <li v-for="(h, i) in v.history" :key="i">
            <UiIcon :name="h.ok ? 'check' : 'alert'" :size="16" :class="h.ok ? 'ok' : 'bad'" />
            <span class="num ltr">{{ h.from }} → {{ h.to }}</span>
            <span class="grow t-2">{{ h.ok ? $t('اتركّبت') : (h.reason_ar || $t('ماكملش')) }}</span>
            <span class="caption t-2">{{ fmtDate(h.at, true) }}</span>
          </li>
        </ul>
      </section>
    </template>
  </div>
</template>
<script setup lang="ts">
import { computed, onBeforeUnmount, onMounted, ref } from 'vue';
import { UiAlert, UiBadge, UiButton, UiError, UiIcon, UiSkeleton, UiSwitch, confirm, fmtDate, fmtRel, toast } from '../../ui';
import { api, errText } from '../../api';
import { loadMe } from '../session';
import { showUpdating } from '../updating';
import { t } from '../../i18n';

const v = ref<any>(null);
const err = ref('');
const busy = ref<'' | 'check' | 'install' | 'file' | 'auto' | 'discard'>('');
const picker = ref<HTMLInputElement | null>(null);
const SEEN = 'ros.update.seen';
const resultSeen = ref(false);
const pct = computed(() => (v.value?.download?.size ? Math.min(100, Math.floor((v.value.download.got / v.value.download.size) * 100)) : 0));
const mb = (n: number) => `${(Number(n || 0) / 1048576).toFixed(1)} MB`;
const checkedLine = computed(() => {
  const c = v.value?.last_check;
  if (!v.value?.asks) return t('النسخة دي بتتحدّث من ملف بس.');
  if (!c) return t('لسه مادورناش على تحديث. هندوّر لوحدنا كل يوم.');
  return c.ok ? t('دورنا على تحديث {0}. هندوّر تاني لوحدنا كل يوم.', [fmtRel(c.at)]) : t('حاولنا نكلّم UPLINKO {0} ومعرفناش. هنحاول تاني لوحدنا.', [fmtRel(c.at)]);
});

async function load() {
  err.value = '';
  try {
    v.value = await api.get('/api/v1/updates');
    const id = v.value?.last_result ? `${v.value.last_result.to}@${v.value.last_result.at}` : '';
    try { resultSeen.value = !!id && localStorage.getItem(SEEN) === id; } catch { resultSeen.value = false; }
  } catch (e) { err.value = errText(e); }
}
function seeResult() {
  resultSeen.value = true;
  const r = v.value?.last_result;
  try { if (r) localStorage.setItem(SEEN, `${r.to}@${r.at}`); } catch { /* a private window: shown again next time, nothing worse */ }
}
async function act(kind: typeof busy.value, fn: () => Promise<any>, done?: string) {
  busy.value = kind;
  // a refusal still changed something worth showing (when we last tried, what failed): the screen is read again either way
  try { v.value = await fn(); if (done) toast.success(done); } catch (e) { toast.error(errText(e)); await load(); } finally { busy.value = ''; }
}
const check = () => act('check', () => api.post('/api/v1/updates/check'));
const setAuto = (on: boolean) => act('auto', () => api.put('/api/v1/updates/settings', { auto: on }));
async function discard() {
  if (!(await confirm({ title: t('شيل التحديث ده؟'), message: t('مش هيتركّب. لو UPLINKO لسه عايزك تاخده، هيتنزّل تاني في المرة الجاية.'), confirmLabel: t('شيله'), danger: true }))) return;
  await act('discard', () => api.del('/api/v1/updates/staged'));
  await loadMe().catch(() => undefined);
}
async function install() {
  const st = v.value?.staged;
  if (!st) return;
  if (!(await confirm({ title: t('نحدّث دلوقتي؟'), message: t('البرنامج هيقفل دقيقة أو اتنين وبعدين يرجع لوحده على نسخة {0}. خلّص البيعة اللي في إيدك الأول، ومتقفلش الجهاز.', [st.version]), confirmLabel: t('حدّث دلوقتي') }))) return;
  busy.value = 'install';
  try {
    const r = await api.post('/api/v1/updates/install');
    showUpdating(r.started || st.version);
  } catch (e) { toast.error(errText(e)); await load(); } finally { busy.value = ''; }
}
async function onFile(e: Event) {
  const input = e.target as HTMLInputElement;
  const f = input.files?.[0];
  input.value = '';
  if (!f) return;
  await act('file', () => api.upload('/api/v1/updates/file', f, f.name), t('الملف سليم ومن UPLINKO، وجاهز يتركّب.'));
  await loadMe().catch(() => undefined);
}

// while something is coming down, the bar moves by itself
let timer: ReturnType<typeof setInterval> | null = null;
onMounted(async () => {
  await load();
  timer = setInterval(() => { if (v.value?.download?.running || v.value?.installing) load(); }, 2000);
});
onBeforeUnmount(() => { if (timer) clearInterval(timer); });
</script>
<style>
.upd-now{display:flex;align-items:center;justify-content:space-between;gap:12px;flex-wrap:wrap}
.upd-now-text{display:flex;flex-direction:column;gap:4px}
.upd-card{display:flex;flex-direction:column;gap:10px;padding:14px 16px;border:1px solid var(--line);border-radius:var(--r-2);background:var(--tile-2)}
.upd-card.ready{border-color:var(--ok);background:var(--ok-soft)}
.upd-card-head{display:flex;align-items:center;gap:8px;flex-wrap:wrap}
.upd-notes{margin:0;padding-inline-start:20px;display:flex;flex-direction:column;gap:4px;font-size:var(--fs-sm);line-height:var(--lh-sm)}
.upd-warn{margin:0;color:var(--warn);font-size:var(--fs-sm)}
.upd-latest{margin:0;display:flex;align-items:center;gap:8px;color:var(--ok);font-size:var(--fs-sm)}
.upd-bar{height:8px;border-radius:var(--r-pill);background:var(--tile-3, var(--line));overflow:hidden}
.upd-bar span{display:block;height:100%;background:var(--accent);transition:width .4s ease}
.upd-history{list-style:none;margin:0;display:flex;flex-direction:column;gap:10px}
.upd-history li{display:flex;align-items:center;gap:10px;flex-wrap:wrap;font-size:var(--fs-sm)}
.upd-history .ok{color:var(--ok)} .upd-history .bad{color:var(--warn)}
@media (prefers-reduced-motion: reduce){.upd-bar span{transition:none}}
</style>
