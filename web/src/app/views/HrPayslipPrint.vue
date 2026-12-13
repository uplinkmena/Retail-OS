<template>
  <main class="ct-page">
    <div class="ct-bar no-print">
      <strong>{{ $t('قسيمة مرتب') }}</strong>
      <span class="grow"></span>
      <UiButton variant="ghost" icon="close" to="/hr/payroll">{{ $t('رجوع') }}</UiButton>
      <UiButton variant="primary" icon="printer" :disabled="!s" @click="print">{{ $t('اطبع') }}</UiButton>
    </div>
    <article v-if="s" class="ct-sheet">
      <header class="ct-head">
        <div><h1>{{ me?.tenant.name }}</h1><p>{{ $t('قسيمة مرتب {0}', [monthLabel]) }}</p></div>
        <div class="ct-code"><strong class="ltr">{{ s.code }}</strong><span>{{ s.run_status === 'approved' ? $t('شهر مقفول') : $t('مسودة') }}</span></div>
      </header>
      <table class="ct-kv">
        <tbody>
          <tr><th>{{ $t('الموظف') }}</th><td>{{ s.name }}</td><th>{{ $t('الوظيفة') }}</th><td>{{ s.job || '—' }}</td></tr>
          <tr><th>{{ $t('الفرع') }}</th><td>{{ s.branch_name }}</td><th>{{ $t('نوع المرتب') }}</th><td>{{ s.pay_type === 'daily' ? $t('باليومية') : $t('شهري') }}</td></tr>
          <tr><th>{{ $t('أيام الشغل') }}</th><td>{{ s.work_days }}</td><th>{{ $t('حضر / غاب') }}</th><td>{{ s.present_days }} / {{ s.absent_days }}</td></tr>
          <tr><th>{{ $t('التأخير') }}</th><td>{{ s.late_days ? $t('{0} مرة · {1}', [s.late_days, fmtMinutes(s.late_min)]) : '—' }}</td><th>{{ $t('ساعات الشغل') }}</th><td>{{ fmtMinutes(s.worked_min) }}</td></tr>
        </tbody>
      </table>
      <table class="ct-lines">
        <thead><tr><th>{{ $t('البند') }}</th><th class="n">{{ $t('له') }}</th><th class="n">{{ $t('عليه') }}</th></tr></thead>
        <tbody>
          <tr><td>{{ s.pay_type === 'daily' ? $t('اليومية × {0} يوم', [s.present_days + s.paid_leave_days]) : $t('المرتب الأساسي') }}</td><td class="n">{{ fmtDec(s.base) }}</td><td></td></tr>
          <tr v-if="s.overtime_pay"><td>{{ $t('إضافي ({0})', [fmtMinutes(s.overtime_min)]) }}</td><td class="n">{{ fmtDec(s.overtime_pay) }}</td><td></td></tr>
          <tr v-for="(l, i) in s.lines.filter((x: any) => x.type === 'bonus')" :key="'b' + i"><td>{{ $t('مكافأة: {0}', [l.reason]) }}</td><td class="n">{{ fmtDec(l.amount) }}</td><td></td></tr>
          <tr v-if="s.absence_deduct"><td>{{ $t('غياب {0} يوم', [s.absent_days]) }}</td><td></td><td class="n">{{ fmtDec(s.absence_deduct) }}</td></tr>
          <tr v-if="s.unpaid_deduct"><td>{{ $t('إجازة بدون مرتب {0} يوم', [s.unpaid_leave_days]) }}</td><td></td><td class="n">{{ fmtDec(s.unpaid_deduct) }}</td></tr>
          <tr v-if="s.late_deduct"><td>{{ $t('تأخير {0}', [fmtMinutes(s.late_min)]) }}</td><td></td><td class="n">{{ fmtDec(s.late_deduct) }}</td></tr>
          <tr v-for="(l, i) in s.lines.filter((x: any) => x.type === 'penalty')" :key="'p' + i"><td>{{ $t('جزاء: {0}', [l.reason]) }}</td><td></td><td class="n">{{ fmtDec(l.amount) }}</td></tr>
          <tr v-for="(l, i) in s.lines.filter((x: any) => x.type === 'advance')" :key="'a' + i"><td>{{ $t('قسط سلفة {0} (باقي {1})', [l.code, fmtDec(l.left_after)]) }}</td><td></td><td class="n">{{ fmtDec(l.amount) }}</td></tr>
        </tbody>
        <tfoot><tr><th>{{ $t('الصافي') }}</th><th class="n" colspan="2">{{ fmtMoney(s.net, cur) }}</th></tr></tfoot>
      </table>
      <div class="ct-sign"><span>{{ $t('توقيع الموظف') }}</span><span>{{ $t('توقيع الإدارة') }}</span></div>
    </article>
  </main>
</template>
<script setup lang="ts">
import { computed, onMounted, ref } from 'vue';
import { useRoute } from 'vue-router';
import { UiButton, fmtDec, fmtMoney, toast } from '../../ui';
import { api, errText } from '../../api';
import { printPage } from '../printing';
import { me } from '../session';
import { fmtMinutes } from '../hr';
import '../contract.css';

/** One payslip on A4, with what was earned and what came off, line by line, and room for both signatures. */
const route = useRoute(); const s = ref<any>(null);
const cur = computed(() => me.value?.tenant.currency || 'EGP');
const monthLabel = computed(() => s.value ? new Date(`${s.value.month}-15T00:00:00Z`).toLocaleDateString('ar-EG-u-nu-latn', { month: 'long', year: 'numeric', timeZone: 'UTC' }) : '');
function print() { void printPage('a4'); }
onMounted(async () => { try { s.value = await api.get(`/api/v1/hr/payslips/${route.params.id}`); } catch (e) { toast.error(errText(e)); } });
</script>
<style>
.ct-sign{display:flex;justify-content:space-between;margin-top:40px;gap:40px}
.ct-sign span{flex:1;border-top:1px solid #999;padding-top:6px;text-align:center;font-size:10pt}
</style>
