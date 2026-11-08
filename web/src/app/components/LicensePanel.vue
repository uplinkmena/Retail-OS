<template>
  <div class="stack lg">
    <UiSkeleton v-if="!v && !err" :lines="5" />
    <UiError v-else-if="err" :text="err" @retry="load" />
    <template v-else-if="v">
      <!-- the licence of this PC: what it is, until when, and the last word from UPLINKO -->
      <section class="panel">
        <div class="panel-head">
          <h2>{{ $t('ترخيص البرنامج') }}</h2>
          <UiBadge :tone="badge.tone" dot>{{ badge.label }}</UiBadge>
        </div>
        <div class="panel-body stack">
          <UiAlert v-if="v.banner?.say" :tone="v.banner.tone">{{ v.banner.say }}</UiAlert>
          <dl class="lic-facts">
            <div><dt>{{ $t('صاحب الترخيص') }}</dt><dd>{{ v.state.customer || '—' }}</dd></div>
            <div><dt>{{ $t('رقم الترخيص') }}</dt><dd class="num ltr">{{ v.state.license_code || '—' }}</dd></div>
            <div><dt>{{ $t('بيخلص') }}</dt><dd>{{ ends }}</dd></div>
            <div><dt>{{ $t('الجهاز ده') }}</dt><dd><bdi class="ltr">{{ v.pc.name }}</bdi></dd></div>
            <div><dt>{{ $t('اتفعّل') }}</dt><dd>{{ activated }}</dd></div>
          </dl>
          <!-- stopped here (moved away, freed) or never activated online: the serial brings this PC back (it counts as a move) -->
          <div v-if="v.online && (v.state.read_only || v.state.status === 'none' || v.state.status === 'invalid')" class="lic-again">
            <UiField :label="$t('فعّل الجهاز ده بالسيريال تاني')" :hint="$t('لو الترخيص على جهاز تاني، هيتنقل للجهاز ده ويتحسب نقلة.')" for="lic-serial">
              <UiInput id="lic-serial" v-model="serial" mono placeholder="XXXXX-XXXXX-XXXXX-XXXXX" autocomplete="off" @enter="activateAgain" />
            </UiField>
            <UiButton variant="primary" icon="check" :loading="busy === 'activate'" :disabled="!!busy || serial.replace(/[^0-9A-Za-z]/g, '').length !== 20" @click="activateAgain">{{ $t('فعّل') }}</UiButton>
          </div>
          <div class="lic-check">
            <span class="caption t-2">{{ checkedLine }}</span>
            <UiButton v-if="v.can_check" icon="refresh" :loading="busy === 'check'" :disabled="!!busy" @click="check">{{ $t('اتأكد دلوقتي') }}</UiButton>
          </div>
        </div>
      </section>

      <!-- moving the licence to a new PC -->
      <section class="panel">
        <div class="panel-head"><h2>{{ $t('نقل الترخيص لجهاز جديد') }}</h2></div>
        <div class="panel-body stack">
          <template v-if="v.can_check && !v.state.read_only">
            <p class="lic-p">{{ $t('عندك جهاز جديد، أو الويندوز اتسطّب من جديد؟ سطّب البرنامج على الجهاز الجديد وفعّله بنفس السيريال. الترخيص بيتنقل لوحده، والجهاز القديم بيبقى للقراية بس. ده بيحصل لوحده مرتين في السنة، وأكتر من كده كلّم UPLINKO.') }}</p>
            <p class="lic-p">{{ $t('ولو عايز تشيل الترخيص من الجهاز ده الأول، من غير ما تستهلك نقلة:') }}</p>
            <div class="lic-release">
              <UiField :label="$t('اكتب كلمة «انقل» عشان تأكد')" for="lic-confirm">
                <UiInput id="lic-confirm" v-model="word" :disabled="!!busy || v.state.read_only" autocomplete="off" />
              </UiField>
              <UiButton variant="danger" icon="logout" :loading="busy === 'release'" :disabled="!!busy || word.trim() !== confirmWord || v.state.read_only" @click="release">{{ $t('شيل الترخيص من الجهاز ده') }}</UiButton>
            </div>
            <p class="caption t-2">{{ $t('بعدها الجهاز ده بيبقى للقراية بس: تقدر تشوف البيانات وتطبع التقارير، بس مفيش بيع.') }}</p>
          </template>
          <p v-else-if="v.state.read_only" class="lic-p">{{ $t('الترخيص مش على الجهاز ده دلوقتي. عشان يرجع، فعّله بالسيريال من فوق، أو كلّم UPLINKO يرجّعه وبعدين دوس «اتأكد دلوقتي».') }}</p>
          <p v-else class="lic-p">{{ $t('الترخيص ده اتفعّل بكود من غير نت. عشان تنقله لجهاز تاني كلّم UPLINKO.') }}</p>
        </div>
      </section>
    </template>
  </div>
</template>
<script setup lang="ts">
import { computed, onMounted, ref, watch } from 'vue';
import { UiAlert, UiBadge, UiButton, UiError, UiField, UiInput, UiSkeleton, confirm, fmtDate, fmtRel, toast } from '../../ui';
import { api, errText } from '../../api';
import { loadMe } from '../session';
import { t } from '../../i18n';

/** «الترخيص» in the Windows program's settings (src/modules/platform/license-routes.ts): owner only. */
const v = ref<any>(null);
const err = ref('');
const busy = ref<'' | 'check' | 'release' | 'activate'>('');
const serial = ref('');
watch(serial, (x) => { const raw = String(x || '').toUpperCase().replace(/[^0-9A-Z]/g, '').slice(0, 20); const f = (raw.match(/.{1,5}/g) || []).join('-'); if (f !== x) serial.value = f; });
const word = ref('');
const confirmWord = 'انقل';

const badge = computed(() => {
  const s = v.value?.state;
  if (!s) return { tone: 'neutral' as const, label: '' };
  if (s.read_only) return { tone: 'danger' as const, label: t('متوقف على الجهاز ده') };
  if (s.status === 'grace') return { tone: 'danger' as const, label: t('في مدة السماح') };
  if (s.status === 'expired') return { tone: 'danger' as const, label: t('خلص') };
  if (typeof s.days_left === 'number' && s.days_left <= 7) return { tone: 'warning' as const, label: t('بيخلص قريب') };
  if (s.status === 'ok') return { tone: 'success' as const, label: t('شغال') };
  return { tone: 'neutral' as const, label: t('مش متفعّل') };
});
const ends = computed(() => {
  const s = v.value?.state;
  if (!s) return '—';
  // a stopped PC holds a stop, not a licence: the date it ran to is the last one UPLINKO said, if any
  if (s.read_only) { const e = v.value?.last_check?.expires_at; return e ? fmtDate(e) : '—'; }
  if (!s.expires_at) return t('مدى الحياة');
  const d = fmtDate(s.expires_at);
  return typeof s.days_left === 'number' && s.days_left >= 0 ? t('{0}، فاضل {1} يوم', [d, s.days_left]) : d;
});
const activated = computed(() => {
  const p = v.value?.pc;
  if (!p?.activated_at) return p?.how === 'code' ? t('بكود من غير نت') : '—';
  return t('{0}، بالسيريال على النت', [fmtDate(p.activated_at, true)]);
});
const checkedLine = computed(() => {
  const c = v.value?.last_check;
  if (!v.value?.can_check) return t('الترخيص ده مش بيتأكد بالنت.');
  if (!c) return t('لسه ماتأكدناش من UPLINKO. البرنامج بيتأكد لوحده كل يوم لما يكون فيه نت.');
  if (c.state === 'unreachable') return t('آخر محاولة نتأكد من UPLINKO ماوصلتش ({0}). البرنامج شغال عادي، وهيحاول تاني لوحده.', [fmtRel(c.at)]);
  return t('اتأكدنا من UPLINKO {0}. بيتأكد لوحده كل يوم لما يكون فيه نت.', [fmtRel(c.at)]);
});

async function load() {
  err.value = '';
  try { v.value = await api.get('/api/v1/license'); } catch (e) { err.value = errText(e); }
}
async function check() {
  busy.value = 'check';
  try {
    const r = await api.post('/api/v1/license/check');
    const c = r.check;
    if (c.state === 'ok' || c.state === 'expired') toast.success(c.changed ? t('الترخيص اتجدّد من UPLINKO.') : t('الترخيص زي ما هو، مفيش جديد.'));
    else toast.error(c.message_ar || t('UPLINKO وقّف الترخيص على الجهاز ده.'));
    await load(); await loadMe().catch(() => undefined);
  } catch (e) { toast.error(errText(e)); await load(); } finally { busy.value = ''; }
}
async function release() {
  if (!(await confirm({ title: t('نشيل الترخيص من الجهاز ده؟'), message: t('الجهاز ده هيبقى للقراية بس، والسيريال يتفعّل على جهاز تاني. لو غيّرت رأيك كلّم UPLINKO يرجّعه.'), confirmLabel: t('شيله'), danger: true }))) return;
  busy.value = 'release';
  try {
    await api.post('/api/v1/license/release', { confirm: word.value.trim() });
    word.value = '';
    toast.success(t('الترخيص اتشال من الجهاز ده. فعّله على الجهاز الجديد بنفس السيريال.'));
    await load(); await loadMe().catch(() => undefined);
  } catch (e) { toast.error(errText(e)); await load(); } finally { busy.value = ''; }
}
async function activateAgain() {
  if (serial.value.replace(/[^0-9A-Za-z]/g, '').length !== 20) return;
  busy.value = 'activate';
  try {
    const r = await api.post('/api/v1/license/activate', { key: serial.value });
    serial.value = '';
    toast.success(r?.moved ? t('اتفعّل. الترخيص اتنقل من الجهاز «{0}»، وهو هيبقى للقراية بس.', [r.moved.label || r.moved.device || '']) : t('اتفعّل'));
    await load(); await loadMe().catch(() => undefined);
  } catch (e) { toast.error(errText(e)); } finally { busy.value = ''; }
}
onMounted(load);
</script>
<style>
.lic-facts{display:grid;grid-template-columns:repeat(auto-fit,minmax(220px,1fr));gap:12px 24px;margin:0}
.lic-facts div{display:flex;flex-direction:column;gap:2px;min-width:0}
.lic-facts dt{font-size:var(--fs-caption);color:var(--ink-3)}
.lic-facts dd{margin:0;font-weight:600;overflow-wrap:anywhere}
.lic-check{display:flex;align-items:center;justify-content:space-between;gap:12px;flex-wrap:wrap;padding-top:12px;border-top:1px solid var(--line)}
.lic-p{margin:0;line-height:1.8;max-width:70ch}
.lic-again{display:flex;align-items:flex-end;gap:12px;flex-wrap:wrap;padding:14px 16px;border:1px solid var(--line);border-radius:var(--r-2);background:var(--tile-2)}
.lic-again .ui-field{min-width:240px;flex:1 1 320px}
.lic-release{display:flex;align-items:flex-end;gap:12px;flex-wrap:wrap}
.lic-release .ui-field{min-width:220px;flex:0 1 280px}
</style>
