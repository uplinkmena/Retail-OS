<template>
  <div class="stack lg">
    <PageHeader :title="$t('صوت العميل')" :description="$t('اللي العملاء بيقولوه واللي بيطلبوه. مفيش تقييم بينشر قبل ما حد هنا يقراه.')" />

    <div class="grid auto-4">
      <UiStat :label="$t('متوسط التقييم')" :value="summary.average ? fmtNum(summary.average, 2) : '—'" :hint="$t('{0} تقييم منشور', [summary.published || 0])" :tone="Number(summary.average) >= 4 ? 'success' : 'neutral'" />
      <UiStat :label="$t('مستني مراجعة')" :value="fmtNum(summary.pending || 0)" :tone="summary.pending ? 'warning' : 'neutral'" />
      <UiStat :label="$t('طلبات مفتوحة')" :value="fmtNum(openRequests)" :tone="openRequests ? 'warning' : 'neutral'" />
      <UiStat :label="$t('مستنيين صنف يرجع')" :value="fmtNum(waitingTotal)" :tone="waitingTotal ? 'primary' : 'neutral'" to="/feedback?tab=waiting" />
    </div>

    <section class="panel">
      <UiTabs v-model="tab" :tabs="tabs" />

      <!-- ---------------- reviews ---------------- -->
      <div v-if="tab === 'reviews'" class="panel-body flush">
        <UiSkeleton v-if="loading" :lines="6" />
        <UiEmpty v-else-if="!reviews.length" icon="star" :title="$t('مفيش تقييمات')" :text="$t('لما عميل يقيّم طلب أو منتج هيظهر هنا للمراجعة.')" />
        <article v-for="r in reviews" :key="r.id" class="fb">
          <header class="fb-head">
            <span class="fb-stars" :aria-label="$t('{0} من 5', [r.rating])">{{ '★'.repeat(r.rating) }}<span class="t-3">{{ '★'.repeat(5 - r.rating) }}</span></span>
            <strong class="sm">{{ r.customer_name }}</strong>
            <span class="caption t-3">{{ SUBJECTS[r.subject] }}<template v-if="r.product_name"> · {{ r.product_name }}</template><template v-if="r.order_code"> · {{ r.order_code }}</template></span>
            <div class="grow"></div>
            <UiBadge :tone="R_TONE[r.status]" dot>{{ R_STATUS[r.status] }}</UiBadge>
            <span class="caption t-3">{{ fmtRel(r.created_at) }}</span>
          </header>
          <p v-if="r.comment" class="fb-body">{{ r.comment }}</p>
          <p v-if="r.reply" class="fb-reply"><strong class="caption">{{ $t('ردكم:') }}</strong> {{ r.reply }}</p>
          <footer v-if="canModerate" class="row">
            <UiButton v-if="r.status !== 'published'" size="sm" variant="primary" icon="check" :loading="busy === r.id" @click="moderate(r, 'published')">{{ $t('انشر') }}</UiButton>
            <UiButton v-if="r.status !== 'rejected'" size="sm" variant="ghost" icon="close" :loading="busy === r.id" @click="moderate(r, 'rejected')">{{ $t('ارفض') }}</UiButton>
            <UiButton size="sm" variant="outline" icon="message" @click="openReply(r)">{{ r.reply ? $t('تعديل الرد') : $t('رد') }}</UiButton>
          </footer>
        </article>
      </div>

      <!-- ---------------- requests ---------------- -->
      <div v-else-if="tab === 'requests'" class="panel-body flush">
        <UiSkeleton v-if="loading" :lines="6" />
        <UiEmpty v-else-if="!requests.length" icon="message" :title="$t('مفيش طلبات')" :text="$t('العميل يقدر يبعت اقتراح أو شكوى أو يطلب صنف من التطبيق.')" />
        <article v-for="q in requests" :key="q.id" class="fb">
          <header class="fb-head">
            <UiBadge :tone="K_TONE[q.kind]">{{ KINDS[q.kind] }}</UiBadge>
            <strong class="sm">{{ q.subject }}</strong>
            <span class="caption t-3 mono ltr">{{ q.code }}</span>
            <div class="grow"></div>
            <UiBadge :tone="Q_TONE[q.status]" dot>{{ Q_STATUS[q.status] }}</UiBadge>
            <span class="caption t-3">{{ q.customer_name }} · {{ fmtRel(q.created_at) }}</span>
          </header>
          <p v-if="q.body" class="fb-body">{{ q.body }}</p>
          <p v-if="q.reply" class="fb-reply"><strong class="caption">{{ $t('ردكم:') }}</strong> {{ q.reply }}</p>
          <footer v-if="canRequests" class="row">
            <UiButton size="sm" variant="primary" icon="message" @click="openReply(q, true)">{{ q.reply ? $t('تعديل الرد') : $t('رد') }}</UiButton>
            <UiButton v-if="q.status !== 'closed'" size="sm" variant="ghost" :loading="busy === q.id" @click="setStatus(q, 'closed')">{{ $t('اقفل') }}</UiButton>
          </footer>
        </article>
      </div>

      <!-- ---------------- waiting list ---------------- -->
      <div v-else class="panel-body flush">
        <UiSkeleton v-if="loading" :lines="6" />
        <UiEmpty v-else-if="!waiting.length" icon="bell" :title="$t('محدش مستني حاجة')" :text="$t('لما صنف يخلص، العميل يقدر يطلب نبلّغه لما يرجع.')" />
        <div v-for="w in waiting" :key="w.variant_id" class="p-row">
          <span class="grow">
            <strong class="sm">{{ w.name }}<span v-if="w.variant_name" class="t-2"> — {{ w.variant_name }}</span></strong><br>
            <span class="caption t-3">{{ $t('من {0}', [fmtRel(w.since)]) }}</span>
          </span>
          <span v-if="Number(w.available) > 0" class="caption t-ok">{{ $t('متاح دلوقتي — هيتبلّغوا') }}</span>
          <UiBadge tone="primary">{{ $t('{0} مستني', [w.waiting]) }}</UiBadge>
        </div>
      </div>
    </section>

    <UiModal :open="!!replying" :title="$t('الرد على العميل')" @close="replying = null">
      <div class="stack">
        <p v-if="replying" class="sm t-2">{{ replying.subject || replying.comment || '' }}</p>
        <UiField :label="$t('ردك')" required :hint="isRequest ? $t('بيتبعت للعميل على واتساب.') : $t('بيظهر تحت التقييم بعد النشر.')" v-slot="x">
          <UiTextarea :id="x.id" v-model="replyText" :rows="4" />
        </UiField>
      </div>
      <template #footer>
        <UiButton variant="primary" :loading="busy === 'reply'" :disabled="replyText.trim().length < 2" @click="sendReply">{{ $t('ابعت الرد') }}</UiButton>
        <UiButton variant="ghost" @click="replying = null">{{ $t('إلغاء') }}</UiButton>
      </template>
    </UiModal>
  </div>
</template>
<script setup lang="ts">
import { computed, ref, watch } from 'vue';
import PageHeader from '../../shell/PageHeader.vue';
import { UiBadge, UiButton, UiEmpty, UiField, UiModal, UiSkeleton, UiStat, UiTabs, UiTextarea, fmtNum, fmtRel, toast } from '../../ui';
import { api, errText } from '../../api';
import { can, hasModule } from '../session';
import { useQueryState } from '../../shell/useQuery';
import { t } from '../../i18n';

const R_STATUS: Record<string, string> = { pending: t('مستني'), published: t('منشور'), rejected: t('مرفوض') };
const R_TONE: Record<string, any> = { pending: 'warning', published: 'success', rejected: 'neutral' };
const Q_STATUS: Record<string, string> = { new: t('جديد'), in_progress: t('بنشوفه'), answered: t('اترد عليه'), closed: t('مقفول') };
const Q_TONE: Record<string, any> = { new: 'warning', in_progress: 'info', answered: 'success', closed: 'neutral' };
const KINDS: Record<string, string> = { suggestion: t('اقتراح'), complaint: t('شكوى'), product: t('طلب صنف'), other: t('غير ذلك') };
const K_TONE: Record<string, any> = { suggestion: 'info', complaint: 'danger', product: 'primary', other: 'neutral' };
const SUBJECTS: Record<string, string> = { store: t('{place}'), order: t('الطلب'), product: t('المنتج'), delivery: t('التوصيل') };

const f = useQueryState({ tab: 'reviews' });
const tab = computed({ get: () => f.value.tab, set: (v: string) => (f.value.tab = v) });
const reviews = ref<any[]>([]); const requests = ref<any[]>([]); const waiting = ref<any[]>([]);
const summary = ref<any>({}); const openRequests = ref(0); const loading = ref(true); const busy = ref('');
const replying = ref<any>(null); const isRequest = ref(false); const replyText = ref('');

const canModerate = computed(() => can('review.moderate'));
const canRequests = computed(() => can('request.manage'));
const waitingTotal = computed(() => waiting.value.reduce((n, w) => n + Number(w.waiting), 0));
const tabs = computed(() => [
  ...(hasModule('reviews') ? [{ key: 'reviews', label: t('التقييمات'), count: summary.value.pending }] : []),
  ...(hasModule('customer_requests') ? [{ key: 'requests', label: t('طلبات العملاء'), count: openRequests.value }] : []),
  ...(hasModule('back_in_stock') ? [{ key: 'waiting', label: t('مستنيين صنف') }] : []),
]);

async function load() {
  loading.value = true;
  try {
    if (tab.value === 'reviews') { const r = await api.get('/api/v1/reviews?limit=50'); reviews.value = r.items; summary.value = r.summary; }
    else if (tab.value === 'requests') { const r = await api.get('/api/v1/customer-requests?limit=50'); requests.value = r.items; openRequests.value = r.open; }
    else { waiting.value = (await api.get('/api/v1/stock-alerts?limit=50')).items; }
  } catch (e) { toast.error(errText(e)); } finally { loading.value = false; }
}
async function counts() {
  try { const r = await api.get('/api/v1/reviews?limit=1'); summary.value = r.summary; } catch { /* the tab still works */ }
  try { const r = await api.get('/api/v1/customer-requests?limit=1'); openRequests.value = r.open; } catch { /* same */ }
  try { waiting.value = (await api.get('/api/v1/stock-alerts?limit=50')).items; } catch { /* same */ }
}
async function moderate(r: any, status: string) {
  busy.value = r.id;
  try { await api.post(`/api/v1/reviews/${r.id}/moderate`, { status }); toast.success(R_STATUS[status]); await load(); }
  catch (e) { toast.error(errText(e)); } finally { busy.value = ''; }
}
async function setStatus(q: any, status: string) {
  busy.value = q.id;
  try { await api.post(`/api/v1/customer-requests/${q.id}/status`, { status }); await load(); }
  catch (e) { toast.error(errText(e)); } finally { busy.value = ''; }
}
function openReply(item: any, request = false) { replying.value = item; isRequest.value = request; replyText.value = item.reply || ''; }
async function sendReply() {
  busy.value = 'reply';
  try {
    if (isRequest.value) await api.post(`/api/v1/customer-requests/${replying.value.id}/reply`, { reply: replyText.value.trim(), status: 'answered' });
    else await api.post(`/api/v1/reviews/${replying.value.id}/reply`, { reply: replyText.value.trim() });
    replying.value = null; toast.success(t('اتبعت')); await load();
  } catch (e) { toast.error(errText(e)); } finally { busy.value = ''; }
}
watch(tab, load);
load(); counts();
</script>
<style>
.fb{display:flex;flex-direction:column;gap:8px;padding:14px 16px;border-bottom:1px solid var(--line)}
.fb:last-child{border-bottom:0}
.fb-head{display:flex;align-items:center;gap:10px;flex-wrap:wrap}
.fb-stars{color:var(--warn);font-size:15px;letter-spacing:1px}
.fb-body{font-size:var(--fs-sm);line-height:1.8}
.fb-reply{font-size:var(--fs-sm);padding:8px 12px;background:var(--tile-2);border-radius:var(--r-2);border-inline-start:3px solid var(--brand)}
</style>
