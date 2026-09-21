<template>
  <div class="po-page">
    <div class="po-card">
      <UiError v-if="error" :title="$t('اللينك مش شغّال')" :text="errorText" />
      <UiSkeleton v-else-if="loading" :lines="8" />
      <template v-else-if="data">
        <header class="po-head">
          <img v-if="data.branding?.logo_url" :src="data.branding.logo_url" :alt="data.store.name" class="po-logo" />
          <div class="stack" style="gap:2px">
            <strong>{{ data.store.name }}</strong>
            <span class="caption t-3">{{ $t('طلب شراء') }} · <span class="mono ltr">{{ data.order.code }}</span></span>
          </div>
          <UiBadge :tone="PO_TONE[data.order.status] || 'neutral'" dot>{{ data.status_ar }}</UiBadge>
        </header>

        <UiAlert v-if="done" tone="success" :title="$t('وصلنا ردك')">{{ $t('المحل هيشوف رده دلوقتي. مش محتاج تعمل حاجة تانية.') }}</UiAlert>
        <p v-else-if="!data.can_answer" class="caption t-3">{{ $t('الطلب ده اترد عليه خلاص. ده اللي اتفقنا عليه:') }}</p>
        <p v-else class="sm">{{ $t('مرحبًا {0} — ده طلب شراء من {1}. راجع الكميات وأكّد أو عدّل.', [data.order.supplier_name || '', data.store.name]) }}</p>

        <p v-if="data.order.note" class="po-note">{{ data.order.note }}</p>
        <p v-if="data.order.expected_on" class="caption t-3">{{ $t('المطلوب يوصل: {0}', [fmtDate(data.order.expected_on)]) }}</p>

        <ul class="po-lines">
          <li v-for="l in data.lines" :key="l.id">
            <div class="row between">
              <span class="grow stack" style="gap:0">
                <strong class="sm">{{ l.name }}</strong>
                <span v-if="l.supplier_sku" class="caption t-3 mono ltr">{{ l.supplier_sku }}</span>
              </span>
              <span class="stack" style="gap:0;text-align:end">
                <span class="num">{{ fmtMoney(l.total, data.store.currency) }}</span>
                <span class="caption t-3">{{ fmtNum(l.qty, 3) }} × {{ fmtMoney(l.unit_cost, data.store.currency) }}</span>
              </span>
            </div>
            <div v-if="answer.action === 'amend' && data.can_answer" class="row" style="margin-top:8px">
              <label class="caption t-3 grow" :for="`q-${l.id}`">{{ $t('هبعت كام؟') }}</label>
              <UiInput :id="`q-${l.id}`" v-model.number="amend[l.id]" type="number" min="0" :max="l.qty" style="max-width:120px" />
            </div>
            <div v-else-if="l.qty_confirmed !== null" class="caption" :class="Number(l.qty_confirmed) >= Number(l.qty) ? 't-ok' : 't-bad'" style="margin-top:6px">
              {{ Number(l.qty_confirmed) > 0 ? $t('هيتبعت منه {0}', [fmtNum(l.qty_confirmed, 3)]) : $t('مش متوفر') }}
            </div>
          </li>
        </ul>

        <div class="row between po-total">
          <span>{{ $t('الإجمالي') }}</span>
          <strong class="num">{{ fmtMoney(data.order.total, data.store.currency) }}</strong>
        </div>

        <template v-if="data.can_answer && !done">
          <div class="po-actions">
            <button type="button" class="pick" :class="{ on: answer.action === 'confirm' }" @click="answer.action = 'confirm'">
              <strong class="sm">{{ $t('هبعت الطلب كله') }}</strong>
              <span class="caption t-3">{{ $t('الكميات زي ما هي.') }}</span>
            </button>
            <button type="button" class="pick" :class="{ on: answer.action === 'amend' }" @click="answer.action = 'amend'">
              <strong class="sm">{{ $t('هبعت جزء') }}</strong>
              <span class="caption t-3">{{ $t('اكتب الكمية اللي هتبعتها من كل صنف.') }}</span>
            </button>
            <button type="button" class="pick" :class="{ on: answer.action === 'decline' }" @click="answer.action = 'decline'">
              <strong class="sm">{{ $t('معلش، مش هقدر') }}</strong>
              <span class="caption t-3">{{ $t('الطلب ده مش متاح عندي.') }}</span>
            </button>
          </div>
          <UiField :label="$t('اسمك')" v-slot="x"><UiInput :id="x.id" v-model="answer.by" :placeholder="$t('محمود')" /></UiField>
          <UiField :label="$t('تحب تقول حاجة؟')" v-slot="x"><UiTextarea :id="x.id" v-model="answer.note" :rows="2" :placeholder="$t('هيوصل بكرة الصبح')" /></UiField>
          <UiButton variant="primary" block :loading="busy" @click="submit">{{ $t('ابعت الرد') }}</UiButton>
          <p class="caption t-3 center">{{ $t('اللينك ده مخصوص للطلب ده بس، ومش بيوري أي حاجة تانية عن المحل.') }}</p>
        </template>
        <p v-else-if="data.order.supplier_note" class="po-note">{{ data.order.supplier_note }}</p>
        <p v-if="data.store.phone" class="caption t-3 center">{{ $t('لأي استفسار: {0}', [data.store.phone]) }}</p>
      </template>
    </div>
  </div>
</template>
<script setup lang="ts">
import { computed, reactive, ref } from 'vue';
import { useRoute } from 'vue-router';
import { UiAlert, UiBadge, UiButton, UiError, UiField, UiInput, UiSkeleton, UiTextarea, fmtDate, fmtMoney, fmtNum, toast } from '../../ui';
import { api, errText } from '../../api';
import { t } from '../../i18n';
import { PO_TONE } from '../purchases';

/**
 * The page a supplier opens from the link in their WhatsApp. No account and no password: the key is in the
 * address, it belongs to one order, and it shows nothing else about the shop.
 */
const route = useRoute();
const loading = ref(true); const error = ref(false); const errorText = ref(''); const busy = ref(false); const done = ref(false);
const data = ref<any>(null);
const amend = reactive<Record<string, number>>({});
const answer = reactive<any>({ action: 'confirm', by: '', note: '' });

const token = computed(() => String(route.params.token || ''));

async function load() {
  loading.value = true; error.value = false;
  try {
    const r = await api.get(`/api/v1/po/${encodeURIComponent(token.value)}`);
    data.value = r;
    for (const l of r.lines) amend[l.id] = Number(l.qty_confirmed ?? l.qty);
    document.title = `${r.order.code} · ${r.store.name}`;
  } catch (e: any) { error.value = true; errorText.value = errText(e); } finally { loading.value = false; }
}
async function submit() {
  busy.value = true;
  try {
    const r = await api.post(`/api/v1/po/${encodeURIComponent(token.value)}/respond`, {
      action: answer.action, by: answer.by.trim() || null, note: answer.note.trim() || null,
      lines: answer.action === 'amend' ? data.value.lines.map((l: any) => ({ id: l.id, qty_confirmed: Number(amend[l.id]) || 0 })) : [],
    });
    data.value = { ...data.value, ...r };
    done.value = true;
  } catch (e) { toast.error(errText(e)); } finally { busy.value = false; }
}
load();
</script>
<style>
.po-page{min-height:100dvh;display:flex;align-items:flex-start;justify-content:center;padding:24px 16px;background:var(--bg)}
.po-card{width:100%;max-width:560px;background:var(--tile);border:1px solid var(--line);border-radius:var(--r-2);padding:20px;display:flex;flex-direction:column;gap:14px}
.po-head{display:flex;align-items:center;gap:12px}
.po-logo{width:40px;height:40px;object-fit:contain;border-radius:var(--r-md)}
.po-note{background:var(--tile-2);border-radius:var(--r-md);padding:10px 12px;font-size:var(--fs-sm)}
.po-lines{list-style:none;margin:0;padding:0;display:flex;flex-direction:column}
.po-lines li{padding:12px 0;border-bottom:1px solid var(--line)}
.po-lines li:last-child{border-bottom:0}
.po-total{padding-top:10px;border-top:2px solid var(--line-strong);font-size:var(--fs-h3)}
.po-actions{display:flex;flex-direction:column;gap:8px}
.po-actions .pick{text-align:start;display:flex;flex-direction:column;gap:2px}
.center{text-align:center}
</style>
