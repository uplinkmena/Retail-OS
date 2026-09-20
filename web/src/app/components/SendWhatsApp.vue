<template>
  <UiModal :open="open" :title="$t('ابعت واتساب')" @close="$emit('close')">
    <div class="stack">
      <UiField v-if="choices.length > 1" :label="$t('نوع الرسالة')" v-slot="x">
        <UiSelect :id="x.id" v-model="event" :options="choices" />
      </UiField>
      <UiField v-if="event === 'order_ready'" :label="$t('ملاحظة للعميل')" :hint="$t('اختياري — بتظهر في سطر لوحدها.')" v-slot="x">
        <UiInput :id="x.id" v-model="note" :placeholder="$t('الطلب في الفرع لحد بكرة')" />
      </UiField>

      <UiSkeleton v-if="loading" :lines="6" />
      <template v-else-if="err">
        <UiAlert tone="danger">{{ err }}</UiAlert>
      </template>
      <template v-else>
        <div class="stack sm">
          <span class="caption t-3">{{ $t('هتروح لـ') }} <span class="mono ltr">{{ to }}</span></span>
          <UiTextarea v-model="body" :rows="10" />
          <span class="caption t-3">{{ $t('تقدر تعدّل النص قبل ما تبعته. التعديل ده للرسالة دي بس.') }}</span>
        </div>
      </template>
    </div>
    <template #footer>
      <UiButton variant="primary" icon="send" :loading="busy" :disabled="loading || !!err || !body.trim()" @click="send">{{ $t('ابعت') }}</UiButton>
      <UiButton variant="ghost" @click="$emit('close')">{{ $t('إلغاء') }}</UiButton>
    </template>
  </UiModal>
</template>
<script setup lang="ts">
import { computed, ref, watch } from 'vue';
import { UiAlert, UiButton, UiField, UiInput, UiModal, UiSelect, UiSkeleton, UiTextarea, toast } from '../../ui';
import { api, errText } from '../../api';
import { t } from '../../i18n';

/**
 * Sending one message on purpose. The text comes back from the server filled with the real figures, so what
 * the sender reads here is exactly what the customer receives — edited or not.
 */
const LABELS: Record<string, string> = {
  sale_receipt: t('إيصال الفاتورة'),
  order_ready: t('طلبك جاهز'),
  credit_reminder: t('تذكير بالسداد'),
  customer_welcome: t('ترحيب'),
};

const props = defineProps<{ open: boolean; events: string[]; customerId?: string | null; saleId?: string | null }>();
const emit = defineEmits(['close', 'sent']);

const event = ref(props.events[0] || 'sale_receipt');
const note = ref(''); const body = ref(''); const to = ref('');
const loading = ref(false); const busy = ref(false); const err = ref('');

const choices = computed(() => props.events.map((e) => ({ value: e, label: LABELS[e] || e })));

async function preview() {
  loading.value = true; err.value = ''; body.value = '';
  try {
    const r = await api.post('/api/v1/whatsapp/send', { event: event.value, customer_id: props.customerId || undefined, sale_id: props.saleId || undefined, note: note.value || undefined, preview: true });
    body.value = r.body; to.value = r.to;
  } catch (e) { err.value = errText(e); } finally { loading.value = false; }
}
async function send() {
  busy.value = true;
  try {
    await api.post('/api/v1/whatsapp/send', { event: event.value, customer_id: props.customerId || undefined, sale_id: props.saleId || undefined, note: note.value || undefined, body: body.value });
    toast.success(t('الرسالة في الطابور'));
    emit('sent'); emit('close');
  } catch (e) { toast.error(errText(e)); } finally { busy.value = false; }
}
let timer: any = null;
watch(() => [props.open, event.value], () => { if (props.open) preview(); }, { immediate: true });
watch(note, () => { if (props.open && event.value === 'order_ready') { clearTimeout(timer); timer = setTimeout(preview, 400); } });
watch(() => props.events, (v) => { if (v.length && !v.includes(event.value)) event.value = v[0]; });
</script>
