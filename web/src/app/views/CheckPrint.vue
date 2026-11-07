<template>
  <div class="cp">
    <template v-if="k">
      <h1>{{ me?.tenant.name }}</h1>
      <p class="cp-sub">{{ $t('فاتورة مبدئية — مش إيصال دفع') }}</p>
      <p class="cp-meta">{{ k.table ? k.table.name : $t('تيك أواي') }} · {{ k.check.code }} · {{ $t('{0} فرد', [k.check.guests]) }}<br>{{ new Date().toLocaleString('en-GB') }}</p>
      <table>
        <tr v-for="i in lines" :key="i.id"><td class="q">{{ fmtNum(i.qty, 2) }}×</td><td>{{ i.name }}</td><td class="m">{{ fmtDec(i.total) }}</td></tr>
      </table>
      <div class="cp-row"><span>{{ $t('الأصناف') }}</span><span>{{ fmtDec(k.bill.subtotal) }}</span></div>
      <div v-if="k.bill.service" class="cp-row"><span>{{ $t('خدمة {0}%', [k.bill.service_pct]) }}</span><span>{{ fmtDec(k.bill.service) }}</span></div>
      <div class="cp-row total"><span>{{ $t('المطلوب') }}</span><span>{{ fmtMoney(k.bill.total, me?.tenant.currency || 'EGP') }}</span></div>
      <p class="cp-sub">{{ $t('شكرًا لزيارتك') }}</p>
    </template>
    <p v-else-if="error">{{ error }}</p>
  </div>
</template>
<script setup lang="ts">
import { computed, nextTick, onMounted, ref } from 'vue';
import { useRoute } from 'vue-router';
import { fmtDec, fmtMoney, fmtNum } from '../../ui';
import { api, errText } from '../../api';
import { printIfCopy, printPage } from '../printing';
import { me } from '../session';

/** The pre-bill a waiter brings to the table: what is still to pay, the service charge, and nothing that was voided. */
const route = useRoute();
const k = ref<any>(null); const error = ref('');
const lines = computed(() => (k.value?.items || []).filter((i: any) => i.status === 'new' || i.status === 'sent'));
onMounted(async () => {
  try { k.value = await api.get(`/api/v1/checks/${route.params.id}`); await nextTick(); if (route.query.silent === '1') printIfCopy('receipt'); else setTimeout(() => void printPage('receipt'), 300); }
  catch (e) { error.value = errText(e); }
});
</script>
<style>
.cp{width:72mm;margin:0 auto;padding:8px;font-size:13px;color:#000;background:#fff;direction:rtl}
.cp h1{font-size:18px;text-align:center;margin:4px 0}
.cp-sub{text-align:center;margin:4px 0;font-size:12px}
.cp-meta{text-align:center;margin:6px 0 10px;font-size:12px}
.cp table{width:100%;border-collapse:collapse;margin-bottom:8px}
.cp td{padding:3px 0;vertical-align:top;border-bottom:1px dashed #999}
.cp td.q{width:34px}
.cp td.m{text-align:left;white-space:nowrap}
.cp-row{display:flex;justify-content:space-between;padding:2px 0}
.cp-row.total{font-weight:700;font-size:16px;border-top:1px solid #000;margin-top:4px;padding-top:6px}
@media print{body{background:#fff}}
</style>
