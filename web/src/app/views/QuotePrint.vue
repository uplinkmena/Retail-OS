<template>
  <div class="ct-page">
    <div class="ct-bar no-print">
      <UiButton icon="printer" variant="primary" @click="print">{{ $t('طباعة') }}</UiButton>
      <div class="grow"></div>
      <UiButton variant="ghost" @click="back">{{ $t('رجوع') }}</UiButton>
    </div>
    <UiSkeleton v-if="!q" :lines="10" style="max-width:800px;margin:20px auto" />
    <article v-else class="ct-sheet">
      <header class="ct-head">
        <div class="row" style="gap:12px;align-items:center">
          <img v-if="logo" :src="logo" alt="" style="height:54px;width:auto" />
          <div><h1>{{ me?.tenant.name }}</h1><p>{{ me?.branches?.[0]?.name }}</p></div>
        </div>
        <div class="ct-code"><strong>{{ $t('عرض سعر') }}</strong><span class="ltr">{{ q.code }}</span><span>{{ dayText(String(q.created_at).slice(0, 10), true) }}</span></div>
      </header>
      <table class="ct-kv"><tbody>
        <tr><th>{{ $t('السادة') }}</th><td>{{ q.customer_label }}</td><th>{{ $t('الموبايل') }}</th><td class="ltr">{{ q.phone || '—' }}</td></tr>
        <tr v-if="q.site_name"><th>{{ $t('الموقع') }}</th><td colspan="3">{{ [q.site_name, q.site_address].filter(Boolean).join('، ') }}</td></tr>
      </tbody></table>
      <table class="ct-lines">
        <thead><tr><th>#</th><th>{{ $t('الصنف') }}</th><th>{{ $t('الوحدة') }}</th><th class="n">{{ $t('الكمية') }}</th><th class="n">{{ $t('السعر') }}</th><th class="n">{{ $t('الإجمالي') }}</th></tr></thead>
        <tbody><tr v-for="(l, i) in q.lines" :key="i"><td>{{ i + 1 }}</td><td>{{ l.name }}</td><td>{{ l.pack_name || l.unit_label }}</td><td class="n">{{ fmtNum(l.qty, 3) }}</td><td class="n">{{ fmtNum(l.unit_price, 2) }}</td><td class="n">{{ fmtNum(l.amount, 2) }}</td></tr></tbody>
        <tfoot>
          <tr v-if="q.discount"><td colspan="5">{{ $t('خصم') }}</td><td class="n">−{{ fmtNum(q.discount, 2) }}</td></tr>
          <tr v-if="q.delivery_fee"><td colspan="5">{{ $t('نولون التوصيل') }}</td><td class="n">{{ fmtNum(q.delivery_fee, 2) }}</td></tr>
          <tr class="big"><td colspan="5">{{ $t('الإجمالي') }}</td><td class="n">{{ fmtMoney(q.total, cur) }}</td></tr>
        </tfoot>
      </table>
      <div class="ct-terms">
        <p v-if="q.valid_until">{{ $t('العرض ساري لحد {0}، والأسعار دي ثابتة لحد الميعاد ده.', [dayText(q.valid_until, true)]) }}</p>
        <p v-if="q.notes">{{ q.notes }}</p>
      </div>
      <div class="ct-sign"><div>{{ $t('توقيع العميل') }}</div><div>{{ $t('ختم وتوقيع المعرض') }}</div></div>
    </article>
  </div>
</template>
<script setup lang="ts">
import { computed, onMounted, ref } from 'vue';
import { useRoute, useRouter } from 'vue-router';
import { UiButton, UiSkeleton, fmtMoney, fmtNum, toast } from '../../ui';
import { api, errText } from '../../api';
import { me } from '../session';
import { dayText } from '../bookings';
import '../contract.css';

/** The quote on A4, for the contractor to sign and keep. */
const route = useRoute(); const router = useRouter();
const q = ref<any>(null);
const cur = computed(() => me.value?.tenant.currency || 'EGP');
const logo = computed(() => me.value?.tenant.branding?.logo_url || null);
const print = () => window.print();
const back = () => (history.length > 1 ? router.back() : router.push(`/quotes/${route.params.id}`));
onMounted(async () => { try { q.value = await api.get(`/api/v1/contractors/quotes/${route.params.id}`); } catch (e) { toast.error(errText(e)); } });
</script>
