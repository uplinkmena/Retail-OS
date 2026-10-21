<template>
  <div class="stack lg">
    <PageHeader :title="$t('المساعد')" :description="$t('اسأل عن مبيعاتك ومخزونك بالعربي. بيجاوب من أرقام المحل بس، وفي حدود صلاحياتك.')" />

    <UiSkeleton v-if="loading" :lines="4" />
    <template v-else-if="d">
      <UiAlert v-if="!d.settings.ready" tone="warning" :title="$t('المساعد لسه مش متظبط')">{{ $t('UPLINKO محتاجة تحط عنوان النموذج واسمه في إعدادات المنصة.') }}</UiAlert>

      <section class="panel">
        <div class="panel-body stack as-thread">
          <div v-if="!thread.length" class="stack sm-gap">
            <p class="t-3 sm">{{ $t('جرّب:') }}</p>
            <div class="row" style="gap:8px;flex-wrap:wrap">
              <UiButton v-for="s in samples" :key="s" size="sm" variant="ghost" @click="question = s; send()">{{ s }}</UiButton>
            </div>
          </div>
          <div v-for="(m, i) in thread" :key="i" class="as-msg" :class="m.role">
            <div class="as-bubble">{{ m.content }}</div>
            <div v-if="m.tools && m.tools.length" class="caption t-3">{{ $t('من: {0}', [m.tools.map((x: any) => TOOL[x.name] || x.name).join('، ')]) }}</div>
          </div>
          <div v-if="busy" class="as-msg assistant"><div class="as-bubble t-3">{{ $t('بيدوّر في الأرقام…') }}</div></div>
        </div>
        <div class="panel-body row" style="gap:8px">
          <UiInput v-model="question" class="grow" :placeholder="$t('مثلاً: مبيعات امبارح كام؟')" :disabled="!d.settings.ready || busy" @enter="send" />
          <UiButton variant="primary" :loading="busy" :disabled="!d.settings.ready || question.trim().length < 2" @click="send">{{ $t('اسأل') }}</UiButton>
        </div>
      </section>

      <section v-if="d.turns.length" class="panel">
        <div class="panel-head"><h2>{{ $t('أسئلتك اللي فاتت') }}</h2></div>
        <div class="panel-body stack sm-gap">
          <details v-for="tn in d.turns" :key="tn.id">
            <summary class="sm"><span class="t-3">{{ fmtDate(tn.at, true) }} · </span>{{ tn.question }}</summary>
            <p class="sm" style="white-space:pre-wrap;margin:8px 0">{{ tn.answer || tn.error }}</p>
            <p v-if="tn.tools?.length" class="caption t-3">{{ $t('من: {0}', [tn.tools.map((x: any) => TOOL[x.name] || x.name).join('، ')]) }}</p>
          </details>
        </div>
      </section>
    </template>
  </div>
</template>
<script setup lang="ts">
import { onMounted, ref } from 'vue';
import PageHeader from '../../shell/PageHeader.vue';
import { UiAlert, UiButton, UiInput, UiSkeleton, fmtDate, toast } from '../../ui';
import { api, errText } from '../../api';
import { t } from '../../i18n';

const d = ref<any>(null); const loading = ref(true); const busy = ref(false);
const question = ref(''); const thread = ref<{ role: 'user' | 'assistant'; content: string; tools?: any[] }[]>([]);
// the person reads which of the shop's own reports an answer came from, not the tool's internal name
const TOOL: Record<string, string> = {
  sales_totals: t('إجمالي المبيعات'), sales_by_day: t('المبيعات باليوم'), busy_hours: t('ساعات الزحمة'), top_items: t('الأكتر مبيعًا'),
  sales_by_branch: t('المبيعات بالفرع'), sales_by_staff: t('المبيعات بالموظف'), sales_by_payment: t('طرق الدفع'), running_out: t('هيخلص قريب'),
  dead_stock: t('البضاعة الراكدة'), branches: t('الفروع'),
};
const samples = [t('مبيعات امبارح كام؟'), t('إيه أكتر 5 أصناف بتتباع الشهر ده؟'), t('إيه اللي هيخلص الأسبوع ده؟'), t('أنهي ساعة أزحم ساعة في اليوم؟')];

async function load() {
  try { d.value = await api.get('/api/v1/assistant?limit=15'); } catch (e) { toast.error(errText(e)); } finally { loading.value = false; }
}
async function send() {
  const q = question.value.trim(); if (q.length < 2 || busy.value) return;
  const history = thread.value.slice(-8).map((m) => ({ role: m.role, content: m.content }));
  thread.value.push({ role: 'user', content: q }); question.value = ''; busy.value = true;
  try { const r = await api.post('/api/v1/assistant/ask', { question: q, history }); thread.value.push({ role: 'assistant', content: r.answer, tools: r.tools }); }
  catch (e) { thread.value.push({ role: 'assistant', content: errText(e) }); } finally { busy.value = false; }
}
onMounted(load);
</script>
<style>
.as-thread{gap:12px}
.as-msg{display:flex;flex-direction:column;gap:4px;max-width:80%}
.as-msg.user{align-self:flex-start}.as-msg.assistant{align-self:flex-end}
.as-bubble{padding:10px 14px;border-radius:var(--r-3);white-space:pre-wrap;line-height:1.7}
.as-msg.user .as-bubble{background:var(--brand-soft);color:var(--brand-text)}
.as-msg.assistant .as-bubble{background:var(--tile-2)}
</style>
