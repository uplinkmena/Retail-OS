<template>
  <div class="stack lg">
    <PageHeader :title="$t('الاشتراكات والحسابات')" :description="$t('اشتراك كل طالب في كل مجموعة للشهر، وحساب كل مدرس بنسبته من اشتراكات مجموعاته.')">
      <template #actions><UiInput v-model="month" type="month" class="tf-month" :aria-label="$t('الشهر')" @update:model-value="load" /></template>
    </PageHeader>
    <div class="vci-chips" role="tablist">
      <button type="button" role="tab" class="bk-chip" :class="{ on: tab === 'fees' }" :aria-selected="tab === 'fees'" @click="tab = 'fees'">{{ $t('الاشتراكات') }}</button>
      <button v-if="can('tutor.manage')" type="button" role="tab" class="bk-chip" :class="{ on: tab === 'teachers' }" :aria-selected="tab === 'teachers'" @click="tab = 'teachers'; loadSet()">{{ $t('حساب المدرسين') }}</button>
    </div>
    <template v-if="tab === 'fees'">
      <div class="tr-sum"><span>{{ $t('اتدفع') }} <b>{{ paid.length }}</b> ({{ fmtMoney(paid.reduce((s, x) => s + (x.paid_amount || 0), 0), cur) }})</span><span>{{ $t('لسه') }} <b>{{ due.length }}</b> ({{ fmtMoney(due.reduce((s, x) => s + x.amount, 0), cur) }})</span></div>
      <section class="panel">
        <div class="panel-head"><h2>{{ $t('لسه مادفعوش') }}</h2>
          <UiField v-if="registers.length > 1" :label="$t('الخزنة')"><UiSelect v-model="registerId" :options="registers.map((r: any) => ({ value: r.id, label: r.name }))" /></UiField></div>
        <div class="panel-body flush">
          <UiSkeleton v-if="!items" :lines="5" style="padding:18px" />
          <p v-else-if="!due.length" class="nf-none">{{ $t('كله دفع اشتراك الشهر ده.') }}</p>
          <ul class="tr-list">
            <li v-for="x in due" :key="x.student_id + x.group_id" class="tr-row">
              <span class="tr-main"><strong class="sm">{{ x.name }}</strong><span class="caption t-3">{{ x.code }}، {{ x.group_name }}</span></span>
              <span class="sm tr-num">{{ fmtMoney(x.amount, cur) }}</span>
              <a v-if="x.parent_phone" :href="waLink(x.parent_phone, remindText(x))" target="_blank" rel="noopener" class="ui-btn ghost sm">{{ $t('فكّر') }}</a>
              <UiButton v-if="can('tutor.fees') && can('pos.sell')" size="sm" variant="primary" icon="cash" :loading="busy === x.student_id + x.group_id" :disabled="!registerId" @click="collect(x)">{{ $t('اتدفع') }}</UiButton>
            </li>
          </ul>
        </div>
      </section>
      <section class="panel">
        <div class="panel-head"><h2>{{ $t('اتدفع') }}</h2></div>
        <div class="panel-body flush">
          <p v-if="items && !paid.length" class="nf-none">{{ $t('لسه محدش دفع الشهر ده.') }}</p>
          <div v-for="x in paid" :key="x.fee_id" class="nf-row"><span class="grow sm">{{ x.name }}، {{ x.group_name }}</span><span class="caption t-3">{{ fmtDate(x.paid_at) }}</span><span class="sm tr-num">{{ fmtMoney(x.paid_amount, cur) }}</span></div>
        </div>
      </section>
    </template>
    <section v-else class="panel">
      <div class="panel-body flush">
        <UiSkeleton v-if="!set" :lines="4" style="padding:18px" />
        <p v-else-if="!set.length" class="nf-none">{{ $t('لسه مفيش مدرسين.') }}</p>
        <ul class="tr-list">
          <li v-for="x in set || []" :key="x.id" class="tr-row">
            <span class="tr-main"><strong class="sm">{{ x.name }}</strong><span class="caption t-3">{{ $t('اشتراكات مجموعاته {0}، نسبته {1}٪', [fmtMoney(x.fees, cur), fmtNum(x.share_pct)]) }}</span></span>
            <span class="sm tr-num"><b>{{ fmtMoney(x.share, cur) }}</b></span>
            <span v-if="x.payout" class="tr-chip ok">{{ $t('اتصرف') }}</span>
            <UiButton v-else size="sm" variant="primary" :disabled="x.share <= 0" :loading="busy === x.id" @click="pay(x)">{{ $t('اصرف') }}</UiButton>
          </li>
        </ul>
      </div>
    </section>
  </div>
</template>
<script setup lang="ts">
import { computed, onMounted, ref } from 'vue';
import PageHeader from '../../shell/PageHeader.vue';
import { UiButton, UiField, UiInput, UiSelect, UiSkeleton, confirm, fmtDate, fmtMoney, fmtNum, toast } from '../../ui';
import { api, errText } from '../../api';
import { can, me } from '../session';
import { t } from '../../i18n';
import { waLink } from '../contractors';
import '../bookings.css';
import '../nursery.css';
import '../trades.css';

/** A month's fees by student and group (collected into the drawer as an invoice), and the teachers' shares. */
const cur = computed(() => me.value?.tenant.currency || 'EGP');
const month = ref(new Date().toLocaleDateString('en-CA', { timeZone: me.value?.tenant.timezone || 'Africa/Cairo' }).slice(0, 7));
const tab = ref('fees'); const items = ref<any[] | null>(null); const busy = ref(''); const registers = ref<any[]>([]); const registerId = ref('');
const due = computed(() => (items.value || []).filter((x) => !x.paid)); const paid = computed(() => (items.value || []).filter((x) => x.paid));
async function load() { items.value = null; try { items.value = (await api.get(`/api/v1/tutoring/fees?month=${month.value}`)).items; } catch (e) { toast.error(errText(e)); items.value = []; } if (tab.value === 'teachers') loadSet(); }
async function collect(x: any) {
  busy.value = x.student_id + x.group_id;
  try { const r = await api.post('/api/v1/tutoring/fees', { register_id: registerId.value, student_id: x.student_id, group_id: x.group_id, month: month.value, method: 'cash' }); toast.success(r.sale ? t('اتدفع، فاتورة {0}', [r.sale.code]) : t('اتسجل')); await load(); }
  catch (e) { toast.error(errText(e)); } finally { busy.value = ''; }
}
const remindText = (x: any) => t('أهلًا، اشتراك {0} في {1} عن شهر {2} ({3}) لسه مادفعش. — {4}', [x.name, x.group_name, month.value, fmtMoney(x.amount, cur.value), me.value?.tenant.name || '']);
const set = ref<any[] | null>(null);
async function loadSet() { set.value = null; try { set.value = (await api.get(`/api/v1/tutoring/settlement?month=${month.value}`)).items; } catch (e) { toast.error(errText(e)); set.value = []; } }
async function pay(x: any) {
  if (!(await confirm({ title: t('تصرف لـ{0} {1}؟', [x.name, fmtMoney(x.share, cur.value)]), message: t('المبلغ هيطلع من درج الوردية بتاعتك.'), confirmLabel: t('اصرف') }))) return;
  busy.value = x.id;
  try { await api.post('/api/v1/tutoring/settlement', { teacher_id: x.id, month: month.value, method: 'cash' }); toast.success(t('اتصرف')); await loadSet(); } catch (e) { toast.error(errText(e)); } finally { busy.value = ''; }
}
onMounted(async () => {
  load();
  try { registers.value = (await api.get('/api/v1/pos/boot')).registers || []; registerId.value = registers.value.find((r: any) => r.open_shifts > 0)?.id || registers.value[0]?.id || ''; } catch { registers.value = []; }
});
</script>
<style>
.vci-chips{display:flex;flex-wrap:wrap;gap:8px}
.tf-month{max-width:180px}
</style>
