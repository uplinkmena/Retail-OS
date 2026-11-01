<template>
  <div class="stack lg">
    <UiSkeleton v-if="!v && !err" :lines="4" />
    <UiError v-else-if="err" :text="err" @retry="load" />
    <template v-else-if="v">
      <section class="panel">
        <div class="panel-head"><h2>{{ $t('آخر نسخة') }}</h2></div>
        <div class="panel-body stack">
          <UiAlert v-if="!v.last" tone="warning" :title="$t('لسه مفيش نسخة احتياطية')">{{ $t('اعمل واحدة دلوقتي. بعد كده بتتعمل لوحدها كل يوم.') }}</UiAlert>
          <UiAlert v-else-if="v.last.ok && !v.last.fallback" tone="success" :title="$t('آخر نسخة اتعملت {0}', [fmtRel(v.last.at)])">
            <div class="stack" style="gap:4px">
              <span>{{ $t('في') }} <bdi dir="ltr" class="mono">{{ v.last.path }}</bdi> · <bdi dir="ltr" class="num">{{ gb(v.last.size) }}</bdi></span>
              <span v-if="v.last.removable?.ok">{{ $t('وعلى الفلاشة كمان:') }} <bdi dir="ltr" class="mono">{{ v.last.removable.path }}</bdi></span>
            </div>
          </UiAlert>
          <UiAlert v-else-if="v.last.ok" tone="warning" :title="$t('آخر نسخة اتعملت، بس مش في المكان اللي اخترته')">
            {{ $t('المكان {0} ماكانش موجود وقتها، فاتحفظت في {1}. لو ده فلاشة أو هارد خارجي، اتأكد إنه متركّب وقت النسخة.', [v.last.wanted, v.last.path]) }}
          </UiAlert>
          <UiAlert v-else tone="danger" :title="$t('آخر نسخة ماكملتش')">{{ v.last.error || v.last.local_error || $t('مفيش تفاصيل') }}</UiAlert>
          <div class="row"><UiButton variant="primary" icon="shield" :loading="busy === 'run'" :disabled="!!busy" @click="runNow">{{ $t('اعمل نسخة دلوقتي') }}</UiButton></div>
          <p class="caption t-2">{{ $t('النسخة فيها كل بيانات المحل والصور. بتاخد من ثواني لدقيقة على حسب حجم المحل.') }}</p>
        </div>
      </section>

      <section class="panel">
        <div class="panel-head"><h2>{{ $t('مكان النسخة على الجهاز ده') }}</h2></div>
        <div class="panel-body stack">
          <div class="bk-now">
            <span>{{ $t('بتتحفظ دلوقتي في') }} <bdi dir="ltr" class="mono">{{ v.dir }}</bdi></span>
            <span v-if="v.place.ok" class="caption t-2"><bdi dir="ltr" class="num">{{ gb(v.place.free) }}</bdi> {{ $t('فاضي') }}</span>
            <span v-else class="bk-warn">{{ v.place.error_ar }}</span>
          </div>
          <div class="bk-drives" role="radiogroup" :aria-label="$t('القرص')">
            <label v-for="d in v.drives" :key="d.root" class="bk-drive" :class="{ on: root === d.root }">
              <input v-model="root" type="radio" name="bk-root" :value="d.root" class="sr-only" />
              <span class="bk-drive-name"><UiIcon :name="d.kind === 'removable' ? 'usb' : 'drive'" :size="16" /><bdi dir="ltr">{{ driveName(d) }}</bdi></span>
              <span class="caption t-2">{{ driveKind(d) }}<template v-if="d.free !== null"> · <bdi dir="ltr" class="num">{{ gb(d.free) }}</bdi> {{ $t('فاضي') }}</template></span>
            </label>
          </div>
          <UiField :label="$t('اسم المجلد على القرص')" :hint="$t('هيتعمل لوحده لو مش موجود.')" :error="badName ? $t('اسم المجلد من غير علامات زي / أو \\ أو : أو ?') : ''"><UiInput v-model="folder" :placeholder="v.default_folder" /></UiField>
          <p class="caption t-2">{{ $t('هتتحفظ في') }} <bdi dir="ltr" class="mono">{{ preview }}</bdi></p>
          <UiAlert v-if="chosen?.system" tone="info">{{ $t('على نفس قرص ويندوز، النسخة بتحميك لو حاجة اتمسحت بالغلط، بس لو الهارد باظ بتروح معاه. الأحسن قرص تاني أو فلاشة، أو حط علامة النسخ على فلاشة من اللي تحت.') }}</UiAlert>
          <div class="row wrap">
            <UiButton variant="primary" :loading="busy === 'place'" :disabled="!!busy || !root || preview === v.dir" @click="savePlace">{{ $t('احفظ المكان') }}</UiButton>
            <UiButton v-if="v.dir !== v.default_dir" variant="ghost" :disabled="!!busy" @click="useDefault">{{ $t('رجّع المكان الأساسي') }}</UiButton>
          </div>
        </div>
      </section>

      <section class="panel">
        <div class="panel-head"><h2>{{ $t('فلاشة أو هارد خارجي كمان') }}</h2></div>
        <div class="panel-body stack">
          <p class="caption t-2">{{ $t('لو حطيت علامة النسخ على فلاشة، كل نسخة بتتكتب عليها كمان وهي متركّبة، غير المكان اللي فوق. كده لو الجهاز باظ، نسختك برّه.') }}</p>
          <p v-if="!removables.length" class="caption t-2">{{ $t('مفيش فلاشة ولا هارد خارجي متركّب دلوقتي. ركّب واحدة ودوس «حدّث القايمة».') }}</p>
          <div v-for="d in removables" :key="d.root" class="bk-flash">
            <span class="grow"><UiIcon name="usb" :size="16" /> <bdi dir="ltr">{{ driveName(d) }}</bdi><template v-if="d.free !== null"> · <bdi dir="ltr" class="num">{{ gb(d.free) }}</bdi> {{ $t('فاضي') }}</template></span>
            <UiBadge v-if="d.marked" tone="success">{{ $t('عليها علامة النسخ') }}</UiBadge>
            <UiButton v-if="!d.marked" size="sm" :loading="busy === 'mark' + d.root" :disabled="!!busy" @click="mark(d, true)">{{ $t('استخدم دي للنسخ') }}</UiButton>
            <UiButton v-else size="sm" variant="ghost" :loading="busy === 'mark' + d.root" :disabled="!!busy" @click="mark(d, false)">{{ $t('بطّل') }}</UiButton>
          </div>
          <div class="row"><UiButton size="sm" variant="ghost" icon="refresh" :disabled="!!busy" @click="load">{{ $t('حدّث القايمة') }}</UiButton></div>
        </div>
      </section>

      <section class="panel">
        <div class="panel-head"><h2>{{ $t('الميعاد') }}</h2></div>
        <div class="panel-body stack">
          <UiSwitch :model-value="v.enabled" :disabled="!!busy" :label="$t('نسخة كل يوم لوحدها')" :hint="$t('بتتعمل في الميعاد ده، أو أول ما الجهاز يشتغل بعده.')" @update:model-value="(on: boolean) => saveWhen({ enabled: on })" />
          <UiField :label="$t('الساعة')"><UiInput v-model="at" type="time" :disabled="!v.enabled || !!busy" style="max-width:160px" @change="saveWhen({ at })" /></UiField>
        </div>
      </section>
    </template>
  </div>
</template>
<script setup lang="ts">
import { computed, onMounted, ref } from 'vue';
import { UiAlert, UiBadge, UiButton, UiError, UiField, UiIcon, UiInput, UiSkeleton, UiSwitch, fmtRel, toast } from '../../ui';
import { api, errText } from '../../api';
import { t } from '../../i18n';

type Drive = { root: string; label: string; kind: 'fixed' | 'removable' | 'network' | 'other'; free: number | null; total: number | null; marked: boolean; system: boolean };
const v = ref<any>(null);
const err = ref('');
const busy = ref('');
const root = ref('');
const folder = ref('');
const at = ref('11:00');

const gb = (n: number | null) => (n === null ? '' : n >= 1024 ** 3 ? `${(n / 1024 ** 3).toFixed(1)} GB` : `${Math.round(n / 1024 ** 2)} MB`);
const sep = computed(() => (/^[A-Za-z]:/.test(v.value?.dir || '') ? '\\' : '/'));
const chosen = computed<Drive | undefined>(() => v.value?.drives.find((d: Drive) => d.root === root.value));
const removables = computed<Drive[]>(() => (v.value?.drives || []).filter((d: Drive) => d.kind === 'removable' || (d.marked && !d.system)));
const preview = computed(() => {
  if (!root.value) return v.value?.dir || '';
  const f = folder.value.trim() || v.value?.default_folder || '';
  const r = root.value.replace(/[\\/]+$/, '');
  return f ? `${r}${sep.value}${f}` : root.value;
});
function driveName(d: Drive) {
  const letter = d.root.replace(/[\\/]+$/, '');
  if (d.system) return `${letter} ${t('(ويندوز)')}`;
  return d.label ? `${letter} ${d.label}` : letter;
}
function driveKind(d: Drive) {
  if (d.system) return t('قرص ويندوز');
  return d.kind === 'removable' ? t('فلاشة أو هارد خارجي') : d.kind === 'fixed' ? t('هارد') : d.kind === 'network' ? t('على الشبكة') : t('قرص');
}

function settle() {
  const d = v.value;
  at.value = d.at;
  const on = d.drives.find((x: Drive) => x.root === d.on_drive);
  if (on) {
    root.value = on.root;
    const rest = d.dir.slice(on.root.length).replace(/^[\\/]+/, '');
    folder.value = rest || '';
  } else if (!root.value) {
    // a copy still in the program's own folder: the first drive that is not Windows' own is the suggestion, the system one otherwise
    const first = d.drives.find((x: Drive) => !x.system && x.kind !== 'network') || d.drives[0];
    root.value = first?.root || '';
    folder.value = d.default_folder;
  }
}
async function load() {
  err.value = '';
  try { v.value = await api.get('/api/v1/backup'); settle(); } catch (e) { err.value = errText(e); }
}
async function act(kind: string, fn: () => Promise<any>, done?: string) {
  busy.value = kind;
  try { v.value = await fn(); settle(); if (done) toast.success(done); } catch (e) { toast.error(errText(e)); } finally { busy.value = ''; }
}
const badName = computed(() => /[<>:"|?*\\/]/.test(folder.value));
const savePlace = () => {
  if (badName.value) return toast.error(t('اسم المجلد من غير علامات زي / أو \\ أو : أو ?'));
  return act('place', () => api.put('/api/v1/backup', { root: root.value, folder: folder.value.trim() || v.value.default_folder }), t('اتحفظ. النسخة الجاية هتتعمل هنا.'));
};
const useDefault = () => act('place', () => api.put('/api/v1/backup', { dir: v.value.default_dir }), t('رجّعنا المكان الأساسي.'));
const saveWhen = (patch: { enabled?: boolean; at?: string }) => act('when', () => api.put('/api/v1/backup', patch), t('اتحفظ'));
const mark = (d: Drive, on: boolean) => act('mark' + d.root, () => api.post('/api/v1/backup/mark-drive', { root: d.root, on }), on ? t('تمام. كل نسخة هتتكتب على {0} كمان وهي متركّبة.', [driveName(d)]) : t('اتشالت العلامة.'));
async function runNow() {
  busy.value = 'run';
  try {
    const r = await api.post('/api/v1/backup/run');
    if (r.ok && !r.fallback) toast.success(r.removable?.ok ? t('اتعملت النسخة على الجهاز وعلى الفلاشة.') : t('اتعملت النسخة.'));
    else if (r.ok) toast.info(t('اتعملت النسخة، بس في المكان الأساسي: المكان اللي اخترته مش موجود دلوقتي.'));
    else toast.error(r.error || r.local_error || t('النسخة ماكملتش'));
    v.value = r.view; settle();
  } catch (e) { toast.error(errText(e)); } finally { busy.value = ''; }
}
onMounted(load);
</script>
<style>
.bk-now{display:flex;flex-direction:column;gap:4px}
.bk-warn{color:var(--warn);font-size:var(--fs-sm)}
.bk-drives{display:grid;grid-template-columns:repeat(auto-fill,minmax(200px,1fr));gap:10px}
.bk-drive{display:flex;flex-direction:column;gap:4px;min-height:60px;padding:10px 12px;border:1px solid var(--line);border-radius:var(--r-2);background:var(--tile-2);cursor:pointer}
.bk-drive:hover{border-color:var(--ink-3)}
.bk-drive.on{border-color:var(--accent);background:var(--accent-soft)}
.bk-drive:focus-within{outline:2px solid var(--accent);outline-offset:2px}
.bk-drive-name{display:flex;align-items:center;gap:6px;font-weight:600}
.bk-flash{display:flex;align-items:center;gap:10px;flex-wrap:wrap;min-height:44px;padding:8px 12px;border:1px solid var(--line);border-radius:var(--r-2)}
.bk-flash .grow{display:flex;align-items:center;gap:6px;flex-wrap:wrap;min-width:160px}
.bk-flash .num{white-space:nowrap}
</style>
