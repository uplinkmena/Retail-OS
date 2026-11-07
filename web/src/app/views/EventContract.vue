<template>
  <main class="ct-page">
    <div class="ct-bar no-print">
      <strong>{{ $t('عقد الحجز') }}</strong>
      <span class="grow"></span>
      <UiButton variant="ghost" icon="close" @click="$router.back()">{{ $t('رجوع') }}</UiButton>
      <UiButton variant="primary" icon="printer" :disabled="!b" @click="print">{{ $t('اطبع') }}</UiButton>
    </div>
    <UiSkeleton v-if="!b && !error" :lines="8" />
    <p v-else-if="error" class="ct-sheet">{{ error }}</p>
    <article v-else class="ct-sheet">
      <header class="ct-head">
        <div><h1>{{ me?.tenant.name }}</h1><p>{{ $t('عقد حجز قاعة') }}</p></div>
        <div class="ct-code"><span>{{ $t('رقم الحجز') }}</span><strong dir="ltr">{{ b.code }}</strong><span>{{ dayText(stampDay) }}</span></div>
      </header>

      <table class="ct-kv">
        <tr><th>{{ $t('صاحب المناسبة') }}</th><td>{{ b.customer_label }}</td><th>{{ $t('الموبايل') }}</th><td dir="ltr">{{ b.phone || '—' }}</td></tr>
        <tr><th>{{ $t('المناسبة') }}</th><td>{{ b.title || b.kind_text }}</td><th>{{ $t('القاعة') }}</th><td>{{ b.space }}</td></tr>
        <tr><th>{{ $t('اليوم') }}</th><td>{{ dayText(b.day, true) }}</td><th>{{ $t('الوقت') }}</th><td>{{ tm(b.starts_at) }} – {{ tm(b.ends_at) }}</td></tr>
        <tr><th>{{ $t('عدد الضيوف') }}</th><td>{{ b.guests }}</td><th>{{ $t('الباقة') }}</th><td>{{ b.package || $t('القاعة بس') }}</td></tr>
      </table>

      <table class="ct-lines">
        <thead><tr><th>{{ $t('البند') }}</th><th class="n">{{ $t('العدد') }}</th><th class="n">{{ $t('السعر') }}</th><th class="n">{{ $t('المبلغ') }}</th></tr></thead>
        <tbody><tr v-for="(l, i) in b.lines" :key="i"><td>{{ l.name }}</td><td class="n">{{ l.qty }}</td><td class="n">{{ fmtDec(l.unit) }}</td><td class="n">{{ fmtDec(l.amount) }}</td></tr></tbody>
        <tfoot>
          <tr v-if="b.discount > 0"><td colspan="3">{{ $t('خصم') }}</td><td class="n">− {{ fmtDec(b.discount) }}</td></tr>
          <tr class="big"><td colspan="3">{{ $t('الإجمالي') }}</td><td class="n">{{ fmtMoney(b.total, cur) }}</td></tr>
          <tr><td colspan="3">{{ $t('اتدفع') }}</td><td class="n">{{ fmtMoney(b.paid, cur) }}</td></tr>
          <tr v-if="b.status !== 'cancelled'"><td colspan="3">{{ $t('الباقي') }}</td><td class="n">{{ fmtMoney(b.left, cur) }}</td></tr>
        </tfoot>
      </table>

      <section v-if="terms" class="ct-terms">
        <h2>{{ $t('الشروط') }}</h2>
        <ol><li v-for="(x, i) in terms" :key="i">{{ x }}</li></ol>
      </section>

      <footer class="ct-sign">
        <div><span>{{ $t('توقيع صاحب المناسبة') }}</span><i></i></div>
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
import { dayText, timeIn } from '../bookings';
import '../contract.css';

/** The paper both sides sign: what, when, how much, and the hall's terms — printed on A4 from the booking. */
const route = useRoute();
const b = ref<any>(null); const error = ref(''); const terms = ref<string[] | null>(null);
const cur = computed(() => me.value?.tenant.currency || 'EGP');
const tz = computed(() => me.value?.tenant.timezone || 'Africa/Cairo');
const tm = (s: any) => timeIn(s, tz.value);
const stampDay = computed(() => storeDay(tz.value));
function print() { void printPage('a4'); }
onMounted(async () => {
  try {
    const [v, s] = await Promise.all([api.get(`/api/v1/events/bookings/${route.params.id}`), api.get('/api/v1/events/setup')]);
    b.value = v.booking;
    const lines = String(s.settings.terms || '').split('\n').map((x: string) => x.trim()).filter(Boolean);
    terms.value = lines.length ? lines : null;
  } catch (e) { error.value = errText(e); }
  printIfCopy('a4', { failed: error.value || null });
});
</script>
