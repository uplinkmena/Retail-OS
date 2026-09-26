<template>
  <div class="stack lg">
    <PageHeader :title="$t('الدور')" :description="$t('أرقام بتبدأ من أول كل يوم، وترتيب مايتغيّرش — واللي دوره قرّب بيوصله رسالة مرة واحدة.')">
      <template #actions>
        <UiSelect v-if="branches.length > 1" v-model="branchId" :options="branchOptions" style="max-width:200px" />
        <UiButton v-if="canManage" variant="primary" icon="plus" @click="ticketOpen = true">{{ $t('ضيف للدور') }}</UiButton>
        <UiButton v-if="canManage" icon="bell" :loading="busy === 'call'" :disabled="!board?.counts.waiting" @click="callNext">{{ $t('نادِ اللي بعده') }}</UiButton>
      </template>
    </PageHeader>

    <UiError v-if="error" @retry="load" />
    <UiSkeleton v-else-if="loading" :lines="6" />
    <template v-else-if="board">
      <div class="grid auto-3">
        <UiStat :label="$t('مستنيين')" :value="fmtNum(board.counts.waiting)" icon="clock" :tone="board.counts.waiting ? 'warning' : 'neutral'" />
        <UiStat :label="$t('بيتعملوا دلوقتي')" :value="fmtNum(board.counts.active)" icon="user" tone="primary" />
        <UiStat :label="$t('خلصوا النهارده')" :value="fmtNum(board.counts.done)" icon="check" tone="success" />
      </div>

      <section v-if="board.active.length" class="panel">
        <div class="panel-head"><h2>{{ $t('على الكرسي دلوقتي') }}</h2></div>
        <div class="panel-body flush">
          <div v-for="t2 in board.active" :key="t2.id" class="p-row">
            <span class="q-num num on">{{ t2.number }}</span>
            <span class="grow stack" style="gap:0">
              <strong class="sm">{{ t2.customer_label }}</strong>
              <span class="caption t-3">{{ QUEUE_STATUS[t2.status] }}<template v-if="t2.service_name"> · {{ t2.service_name }}</template><template v-if="t2.staff_name"> · {{ t2.staff_name }}</template></span>
            </span>
            <div v-if="canManage" class="row">
              <UiButton v-if="t2.status === 'called'" size="sm" icon="play" @click="move(t2, 'serving')">{{ $t('ابدأ') }}</UiButton>
              <UiButton size="sm" variant="primary" icon="check" @click="move(t2, 'done')">{{ $t('خلص') }}</UiButton>
              <UiButton size="sm" variant="ghost" icon="ban" :aria-label="$t('مشي')" @click="move(t2, 'left')" />
            </div>
          </div>
        </div>
      </section>

      <section class="panel">
        <div class="panel-head"><h2>{{ $t('في الانتظار') }}</h2><span class="caption t-3">{{ $t('{0} في الدور', [board.counts.waiting]) }}</span></div>
        <div class="panel-body flush">
          <UiEmpty v-if="!board.waiting.length" icon="users" :title="$t('مفيش حد مستني')" :text="$t('لما حد يدخل من غير ميعاد، ضيفه هنا وهياخد رقم.')" />
          <div v-for="t2 in board.waiting" :key="t2.id" class="p-row">
            <span class="q-num num">{{ t2.number }}</span>
            <span class="grow stack" style="gap:0">
              <strong class="sm">{{ t2.customer_label }}</strong>
              <span class="caption t-3">
                {{ $t('رقم {0} في الدور', [t2.position]) }} · {{ $t('تقريبًا بعد {0} د', [t2.wait_minutes || 0]) }}
                <template v-if="t2.service_name"> · {{ t2.service_name }}</template>
                <template v-if="t2.notified_at"> · {{ $t('اتبعتله «دورك قرّب»') }}</template>
              </span>
            </span>
            <div v-if="canManage" class="row">
              <UiButton v-if="hasModule('appointments')" size="sm" variant="ghost" icon="calendar" :aria-label="$t('احجزله ميعاد')" @click="openBook(t2)" />
              <UiButton size="sm" variant="ghost" icon="ban" :aria-label="$t('مشي')" @click="move(t2, 'left')" />
            </div>
          </div>
        </div>
      </section>

      <section v-if="board.done.length" class="panel">
        <div class="panel-head"><h2>{{ $t('خلصوا') }}</h2></div>
        <div class="panel-body flush">
          <div v-for="t2 in board.done" :key="t2.id" class="p-row">
            <span class="q-num num t-3">{{ t2.number }}</span>
            <span class="grow"><strong class="sm">{{ t2.customer_label }}</strong></span>
            <UiBadge :tone="t2.status === 'done' ? 'success' : 'neutral'">{{ QUEUE_STATUS[t2.status] }}</UiBadge>
          </div>
        </div>
      </section>
    </template>

    <UiModal :open="ticketOpen" :title="$t('ضيف للدور')" @close="ticketOpen = false">
      <div class="stack">
        <div class="form-grid">
          <UiField :label="$t('الاسم')" required v-slot="x"><UiInput :id="x.id" v-model="ticket.customer_label" autofocus /></UiField>
          <UiField :label="$t('التليفون')" :hint="$t('عشان توصله رسالة لما دوره يقرّب.')" v-slot="x"><UiInput :id="x.id" v-model="ticket.phone" type="tel" mono /></UiField>
          <UiField :label="$t('الخدمة')" v-slot="x"><UiSelect :id="x.id" v-model="ticket.product_id" :options="serviceOptions" /></UiField>
          <UiField :label="$t('مع مين')" v-slot="x"><UiSelect :id="x.id" v-model="ticket.staff_id" :options="staffOptions" /></UiField>
        </div>
        <UiField :label="$t('ملاحظة')" v-slot="x"><UiInput :id="x.id" v-model="ticket.note" /></UiField>
      </div>
      <template #footer>
        <UiButton variant="primary" :loading="busy === 'ticket'" :disabled="ticket.customer_label.trim().length < 2" @click="addTicket">{{ $t('خد رقم') }}</UiButton>
        <UiButton variant="ghost" @click="ticketOpen = false">{{ $t('إلغاء') }}</UiButton>
      </template>
    </UiModal>
  </div>
</template>
<script setup lang="ts">
import { computed, reactive, ref, watch } from 'vue';
import { useRouter } from 'vue-router';
import PageHeader from '../../shell/PageHeader.vue';
import { UiBadge, UiButton, UiEmpty, UiError, UiField, UiInput, UiModal, UiSelect, UiSkeleton, UiStat, fmtNum, toast } from '../../ui';
import { api, errText, qs as query } from '../../api';
import { can, hasModule } from '../session';
import { t } from '../../i18n';
import { QUEUE_STATUS } from '../services';

const router = useRouter();
const board = ref<any>(null); const loading = ref(true); const error = ref(false); const busy = ref('');
const branches = ref<any[]>([]); const branchId = ref(''); const staffList = ref<any[]>([]); const servicesList = ref<any[]>([]);
const ticketOpen = ref(false);
const ticket = reactive<any>({ customer_label: '', phone: '', product_id: '', staff_id: '', note: '' });

const canManage = computed(() => can('appointment.manage'));
const branchOptions = computed(() => branches.value.map((b: any) => ({ value: b.id, label: b.name })));
const staffOptions = computed(() => [{ value: '', label: t('أي حد') }, ...staffList.value.map((s: any) => ({ value: s.id, label: s.name }))]);
const serviceOptions = computed(() => [{ value: '', label: t('مش محدد') }, ...servicesList.value.map((s: any) => ({ value: s.product_id, label: s.name }))]);

async function load() {
  if (!branchId.value) return;
  loading.value = true; error.value = false;
  try { board.value = await api.get('/api/v1/queue' + query({ branch_id: branchId.value })); }
  catch { error.value = true; } finally { loading.value = false; }
}
async function addTicket() {
  busy.value = 'ticket';
  try {
    const r = await api.post('/api/v1/queue', {
      branch_id: branchId.value, customer_label: ticket.customer_label.trim(), phone: ticket.phone.trim() || null,
      product_id: ticket.product_id || null, staff_id: ticket.staff_id || null, note: ticket.note.trim() || null,
    });
    ticketOpen.value = false;
    Object.assign(ticket, { customer_label: '', phone: '', product_id: '', staff_id: '', note: '' });
    toast.success(t('رقمه {0}', [r.number]));
    await load();
  } catch (e) { toast.error(errText(e)); } finally { busy.value = ''; }
}
async function callNext() {
  busy.value = 'call';
  try { const r = await api.post('/api/v1/queue/call', { branch_id: branchId.value }); toast.success(t('نادينا رقم {0} — {1}', [r.number, r.customer_label])); await load(); }
  catch (e) { toast.error(errText(e)); } finally { busy.value = ''; }
}
async function move(t2: any, status: string) {
  try { await api.post(`/api/v1/queue/${t2.id}/status`, { status }); await load(); }
  catch (e) { toast.error(errText(e)); }
}
function openBook(t2: any) { router.push(`/appointments?new=1&ticket=${t2.id}`); }
async function boot() {
  try {
    const meta = await api.get('/api/v1/services/meta');
    branches.value = meta.branches; branchId.value = meta.branches[0]?.id || '';
    staffList.value = meta.staff; servicesList.value = meta.services;
    await load();
  } catch { error.value = true; loading.value = false; }
}
watch(branchId, load);
boot();
</script>
