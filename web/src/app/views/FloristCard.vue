<template>
  <div class="ct-page">
    <div class="ct-bar no-print">
      <UiButton icon="printer" variant="primary" @click="print">{{ $t('اطبع الكارت') }}</UiButton>
      <div class="grow"></div>
      <UiButton variant="ghost" @click="back">{{ $t('رجوع') }}</UiButton>
    </div>
    <UiSkeleton v-if="!o" :lines="6" style="max-width:500px;margin:20px auto" />
    <article v-else class="fc-card">
      <div class="fc-orn" aria-hidden="true">❦</div>
      <p class="fc-to">{{ $t('إلى {0}', [o.recipient_name]) }}</p>
      <p class="fc-msg">{{ o.card_message || $t('مع أطيب التمنيات') }}</p>
      <p v-if="!o.anonymous && o.card_from" class="fc-from">{{ o.card_from }}</p>
      <p class="fc-shop">{{ me?.tenant.name }}</p>
    </article>
    <p v-if="o" class="caption t-3 no-print" style="text-align:center">{{ o.code }}، {{ dayText(o.deliver_on, true) }}<template v-if="o.slot">، {{ o.slot }}</template></p>
  </div>
</template>
<script setup lang="ts">
import { onMounted, ref } from 'vue';
import { useRoute, useRouter } from 'vue-router';
import { UiButton, UiSkeleton, toast } from '../../ui';
import { api, errText } from '../../api';
import { me } from '../session';
import { dayText } from '../bookings';
import '../contract.css';

/** The card that goes with the flowers: a small page, the message in the shop's display face. */
const route = useRoute(); const router = useRouter();
const o = ref<any>(null);
const print = () => window.print();
const back = () => (history.length > 1 ? router.back() : router.push('/'));
onMounted(async () => { try { o.value = await api.get(`/api/v1/florist/orders/${route.params.id}`); } catch (e) { toast.error(errText(e)); } });
</script>
<style>
.fc-card{width:105mm;min-height:148mm;max-width:calc(100% - 32px);margin:24px auto;padding:14mm 10mm;background:#fff;color:#2A1730;box-shadow:0 10px 40px rgba(0,0,0,.12);border:1px solid #eee;
  display:flex;flex-direction:column;align-items:center;justify-content:center;text-align:center;gap:12px;font-family:var(--display)}
.fc-orn{font-size:34px;color:var(--brand)}
.fc-to{margin:0;font-size:18px;color:#6b4a73}
.fc-msg{margin:0;font-size:24px;line-height:1.7;white-space:pre-wrap;font-weight:600}
.fc-from{margin:0;font-size:18px}
.fc-shop{margin:auto 0 0;font-size:12px;color:#8a7a8f;font-family:var(--font)}
@media print{@page{size:A6;margin:0}.fc-card{box-shadow:none;border:0;margin:0 auto;width:100%;min-height:100vh}}
</style>
