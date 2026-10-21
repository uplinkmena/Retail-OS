<template>
  <div class="stack lg">
    <header class="stack sm-gap">
      <h1>{{ $t('دخول الدعم') }}</h1>
      <p class="t-2 sm">{{ $t('لما تحتاج حد من UPLINKO يبص على النظام، إنت اللي بتفتح الباب — والباب بيتقفل لوحده.') }}</p>
    </header>

    <UiSkeleton v-if="loading" :lines="4" />
    <template v-else>
      <UiAlert v-if="d && d.active" tone="warning" :title="$t('في جلسة دعم مفتوحة دلوقتي')">
        {{ $t('بتنتهي {0}.', [fmtDate(d.active.expires_at, true)]) }}
        {{ d.active.used_at ? $t('اتستخدمت {0}.', [fmtDate(d.active.used_at, true)]) : $t('لسه محدش دخل بيها.') }}
      </UiAlert>

      <UiAlert v-if="code" tone="success" :title="$t('الكود ده بيتقال مرة واحدة')">
        <div class="stack">
          <strong class="mono ltr" style="font-size:1.5rem;letter-spacing:.12em">{{ code }}</strong>
          <span class="sm">{{ $t('ابعته لـ UPLINKO بأي طريقة مريحة. مش محفوظ عندنا، ومش هيتعرض تاني.') }}</span>
          <div class="row" style="gap:8px">
            <UiButton size="sm" @click="copy">{{ $t('انسخ') }}</UiButton>
            <UiButton size="sm" variant="ghost" @click="code = ''">{{ $t('خلاص خدته') }}</UiButton>
          </div>
        </div>
      </UiAlert>

      <section class="panel">
        <div class="panel-head"><h2>{{ $t('افتح الباب') }}</h2></div>
        <div class="panel-body stack">
          <UiAlert tone="info">
            {{ $t('الكود بيدي صلاحية «دعم»: يشوف، مش يغيّر اللي المالك بس بيغيّره. بيشتغل مرة واحدة، وبينتهي بعد الساعات اللي تحددها، وكل حاجة بتتعمل بيه بتتسجل في سجل المنصة باسم UPLINKO Support.') }}
          </UiAlert>
          <div class="form-grid">
            <UiField :label="$t('كام ساعة')" v-slot="x"><UiInput :id="x.id" v-model.number="hours" type="number" min="1" max="72" /></UiField>
            <UiField :label="$t('السبب (اختياري)')" v-slot="x"><UiInput :id="x.id" v-model="note" :placeholder="$t('مثلاً: الكاشير بيعلّق وقت الدفع')" /></UiField>
          </div>
          <div class="row">
            <UiButton variant="primary" :loading="busy === 'open'" @click="open">{{ $t('اعمل كود دعم') }}</UiButton>
          </div>
        </div>
      </section>

      <section class="panel">
        <div class="panel-head"><h2>{{ $t('الجلسات') }}</h2></div>
        <div class="panel-body flush">
          <UiEmpty v-if="!d || !d.sessions.length" :title="$t('محدش دخل لسه')" />
          <UiTable v-else :columns="cols" :rows="d.sessions" row-key="id">
            <template #cell-created_at="{ row }"><span class="sm">{{ fmtDate(row.created_at, true) }}</span></template>
            <template #cell-state="{ row }">
              <UiBadge :tone="stateOf(row).tone" dot>{{ stateOf(row).label }}</UiBadge>
            </template>
            <template #cell-used_at="{ row }">
              <span v-if="row.used_at" class="sm">{{ fmtDate(row.used_at, true) }}<span v-if="row.used_ip" class="t-3 mono ltr"> · {{ row.used_ip }}</span></span>
              <span v-else class="t-3">—</span>
            </template>
            <template #cell-act="{ row }">
              <UiButton v-if="!row.ended_at && new Date(row.expires_at) > new Date()" size="sm" variant="ghost" :loading="busy === 'end:' + row.id" @click="end(row)">{{ $t('اقفل دلوقتي') }}</UiButton>
            </template>
          </UiTable>
        </div>
      </section>

      <UiAlert tone="neutral" :title="$t('حاجة لازم تتقال')">
        {{ $t('الكود ده بيفتح الدخول، مش الوصول: لو الجهاز على شبكة المحل بس، UPLINKO لسه محتاجة طريقة توصله — نفق زي Tailscale بتركّبه إنت وتقفله إمتى ما تحب. النظام نفسه مابيتصلش بينا لوحده عن قصد، لأن حاجة تتفتح من بعيد يبقى هي أصلاً ماكانتش مقفولة.') }}
      </UiAlert>
    </template>
  </div>
</template>
<script setup lang="ts">
import { onMounted, ref } from 'vue';
import { UiAlert, UiBadge, UiButton, UiEmpty, UiField, UiInput, UiSkeleton, UiTable, fmtDate, toast } from '../../ui';
import { api, errText } from '../../api';
import { t } from '../../i18n';

const d = ref<any>(null); const loading = ref(true); const busy = ref('');
const hours = ref(8); const note = ref(''); const code = ref('');

const cols = [
  { key: 'created_at', label: t('اتفتحت'), width: '170px' },
  { key: 'state', label: t('الحالة'), width: '120px' },
  { key: 'used_at', label: t('اتستخدمت'), width: '220px' },
  { key: 'note', label: t('السبب') },
  { key: 'act', label: '', width: '110px' },
];

function stateOf(row: any) {
  if (row.ended_at) return { tone: 'neutral', label: t('اتقفلت') };
  if (new Date(row.expires_at) <= new Date()) return { tone: 'neutral', label: t('انتهت') };
  return { tone: row.used_at ? 'warning' : 'success', label: row.used_at ? t('مفتوحة ومستخدمة') : t('مفتوحة') };
}

async function load() {
  loading.value = true;
  try { d.value = await api.get('/api/v1/platform/support'); }
  catch (e) { toast.error(errText(e)); } finally { loading.value = false; }
}
async function open() {
  busy.value = 'open';
  try { const r = await api.post('/api/v1/platform/support', { hours: hours.value, note: note.value.trim() || null }); code.value = r.code; note.value = ''; await load(); }
  catch (e) { toast.error(errText(e)); } finally { busy.value = ''; }
}
async function end(row: any) {
  busy.value = `end:${row.id}`;
  try { d.value = await api.del(`/api/v1/platform/support/${row.id}`); toast.success(t('اتقفلت')); }
  catch (e) { toast.error(errText(e)); } finally { busy.value = ''; }
}
async function copy() {
  try { await navigator.clipboard.writeText(code.value); toast.success(t('اتنسخ')); }
  catch { toast.error(t('المتصفح مارضيش ينسخ — حدّد النص بإيدك')); }
}
onMounted(load);
</script>
