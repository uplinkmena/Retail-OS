<template>
  <main class="ct-page">
    <div class="ct-bar no-print">
      <strong>{{ $t('إيصال التأجير') }}</strong>
      <span class="grow"></span>
      <UiButton variant="ghost" icon="close" @click="$router.back()">{{ $t('رجوع') }}</UiButton>
      <UiButton variant="primary" icon="printer" :disabled="!o" @click="print">{{ $t('اطبع') }}</UiButton>
    </div>
    <UiSkeleton v-if="!o && !error" :lines="8" />
    <p v-else-if="error" class="ct-sheet">{{ error }}</p>
    <article v-else class="ct-sheet">
      <header class="ct-head">
        <div><h1>{{ me?.tenant.name }}</h1><p>{{ $t('إيصال تأجير') }}</p></div>
        <div class="ct-code"><span>{{ $t('رقم الحجز') }}</span><strong dir="ltr">{{ o.code }}</strong><span>{{ dayText(todayDay) }}</span></div>
      </header>
      <table class="ct-kv">
        <tr><th>{{ $t('العميل') }}</th><td>{{ o.customer_label }}</td><th>{{ $t('الموبايل') }}</th><td dir="ltr">{{ o.phone || '—' }}</td></tr>
        <tr><th>{{ $t('الاستلام') }}</th><td>{{ dayText(o.starts_on, true) }}</td><th>{{ $t('الرجوع') }}</th><td>{{ dayText(o.ends_on, true) }}</td></tr>
        <tr v-if="o.fitting_on"><th>{{ $t('البروفة') }}</th><td colspan="3">{{ dayText(o.fitting_on, true) }}</td></tr>
      </table>
      <table class="ct-lines">
        <thead><tr><th>{{ $t('القطعة') }}</th><th>{{ $t('المقاس') }}</th><th>{{ $t('الكود') }}</th><th class="n">{{ $t('الإيجار') }}</th><th class="n">{{ $t('غرامة اليوم') }}</th></tr></thead>
        <tbody><tr v-for="l in o.lines" :key="l.unit_id"><td>{{ l.name }}<template v-if="l.color"> · {{ l.color }}</template></td><td>{{ l.size || '—' }}</td><td dir="ltr">{{ l.code }}</td><td class="n">{{ fmtDec(l.amount) }}</td><td class="n">{{ l.late_fee ? fmtDec(l.late_fee) : '—' }}</td></tr></tbody>
        <tfoot>
          <tr v-if="o.discount > 0"><td colspan="4">{{ $t('خصم') }}</td><td class="n">− {{ fmtDec(o.discount) }}</td></tr>
          <tr class="big"><td colspan="4">{{ $t('الإيجار') }}</td><td class="n">{{ fmtMoney(o.total, cur) }}</td></tr>
          <tr><td colspan="4">{{ o.sale_id ? $t('اتدفع') : $t('عربون') }}</td><td class="n">{{ fmtMoney(o.sale_id ? o.total : o.paid, cur) }}</td></tr>
          <tr><td colspan="4">{{ $t('التأمين') }}</td><td class="n">{{ fmtMoney(o.security_held || o.security_required, cur) }}</td></tr>
        </tfoot>
      </table>
      <section v-if="terms" class="ct-terms"><h2>{{ $t('الشروط') }}</h2><ol><li v-for="(x, i) in terms" :key="i">{{ x }}</li></ol></section>
      <footer class="ct-sign">
        <div><span>{{ $t('توقيع العميل') }}</span><i></i></div>
        <div><span>{{ $t('عن {0}', [me?.tenant.name || '']) }}</span><i></i></div>
      </footer>
    </article>
  </main>
</template>
<script setup lang="ts">
import { computed, onMounted, ref } from 'vue';
import { useRoute } from 'vue-router';
import { UiButton, UiSkeleton, fmtDec, fmtMoney, storeDay } from '../../ui';
import { api, errText } from '../../api';
import { printIfCopy, printPage } from '../printing';
import { me } from '../session';
import { dayText } from '../bookings';
import '../contract.css';

/** The slip the customer signs at pickup: the pieces with their codes, the days, the money, the shop's terms. */
const route = useRoute();
const o = ref<any>(null); const error = ref(''); const terms = ref<string[] | null>(null);
const cur = computed(() => me.value?.tenant.currency || 'EGP');
const todayDay = computed(() => storeDay(me.value?.tenant.timezone || 'Africa/Cairo'));
function print() { void printPage('a4'); }
onMounted(async () => {
  try {
    const [v, s] = await Promise.all([api.get(`/api/v1/rental/orders/${route.params.id}`), api.get('/api/v1/rental/setup')]);
    o.value = v.order;
    const lines = String(s.settings.terms || '').split('\n').map((x: string) => x.trim()).filter(Boolean);
    terms.value = lines.length ? lines : null;
  } catch (e) { error.value = errText(e); }
  printIfCopy('a4', { failed: error.value || null });
});
</script>
