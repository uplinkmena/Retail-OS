<template>
  <div class="qp-page">
    <div class="rc-bar no-print">
      <UiButton icon="printer" variant="primary" @click="print">{{ $t('طباعة') }}</UiButton>
      <div class="grow"></div>
      <UiButton variant="ghost" @click="close">{{ $t('إغلاق') }}</UiButton>
    </div>
    <UiSkeleton v-if="!v" :lines="10" />
    <article v-else class="qp">
      <header class="qp-head">
        <div class="qp-store">
          <img v-if="logo" :src="logo" alt="" class="qp-logo" />
          <div><strong class="qp-name">{{ me?.tenant.name }}</strong><div class="caption">{{ me?.branches?.[0]?.name }}</div></div>
        </div>
        <div class="qp-meta">
          <h1>{{ kind === 'tailor' ? $t('ورقة الطلبية') : $t('عرض سعر') }}</h1>
          <div><span>{{ $t('رقم') }}</span><span class="mono ltr">{{ j.code }}</span></div>
          <div v-if="j.quote_version > 1"><span>{{ $t('نسخة') }}</span><span>{{ j.quote_version }}</span></div>
          <div><span>{{ $t('التاريخ') }}</span><span>{{ dayText(dayIn(j.updated_at, tz), true) }}</span></div>
        </div>
      </header>
      <section class="qp-cust">
        <div><span>{{ $t('العميل') }}</span><strong>{{ j.customer_label }}</strong></div>
        <div v-if="j.phone"><span>{{ $t('الموبايل') }}</span><span class="ltr">{{ j.phone }}</span></div>
        <div v-if="j.address"><span>{{ $t('العنوان') }}</span><span>{{ j.address }}</span></div>
        <div v-if="j.title"><span>{{ words.job }}</span><span>{{ j.title }}</span></div>
        <div v-if="kind === 'tailor' && j.fitting_at"><span>{{ $t('البروفة') }}</span><span>{{ stampIn(j.fitting_at, tz) }}</span></div>
      </section>
      <table class="qp-lines">
        <thead><tr><th>#</th><th>{{ $t('الرسمة') }}</th><th>{{ $t('البند') }}</th><th v-if="kind !== 'tailor'">{{ $t('المقاس') }}</th><th class="num">{{ $t('العدد') }}</th><th class="num">{{ $t('سعر الوحدة') }}</th><th class="num">{{ $t('الإجمالي') }}</th></tr></thead>
        <tbody>
          <tr v-for="(l, i) in v.lines" :key="l.id">
            <td>{{ i + 1 }}</td>
            <td v-if="kind === 'tailor'" class="qp-mc"><MeasureCard :keys="l.item_meta?.measures || []" :values="l.spec?.measures" size="sm" /></td>
            <td v-else><MeasureSketch :kind="l.sketch === 'banner' ? 'banner' : l.pricing === 'm2' ? 'opening' : 'none'" :pricing="l.pricing" :width="l.width_cm" :height="l.height_cm" :divisions="l.divisions" :fixed-part="l.fixed_part" :measure="l.measure" size="sm" /></td>
            <td><strong>{{ l.name }}</strong><div v-if="l.spec?.person" class="caption">{{ $t('المقاس لـ{0}', [l.spec.person]) }}</div><div v-if="kind === 'tailor' && sizesText(l.spec?.measures, l.item_meta?.measures)" class="caption qp-sizes">{{ sizesText(l.spec?.measures, l.item_meta?.measures) }}</div><div v-if="optionText(l)" class="caption">{{ optionText(l) }}</div><div v-if="fabricText(l)" class="caption">{{ fabricText(l) }}</div><div v-if="l.notes" class="caption">{{ l.notes }}</div></td>
            <td v-if="kind !== 'tailor'">{{ measureText(l) }}</td>
            <td class="num">{{ fmtNum(l.qty) }}</td>
            <td class="num">{{ fmtNum(l.unit_price, 2) }} / {{ UNIT()[l.pricing] }}<bdi v-if="l.pct" class="ltr"> +{{ l.pct }}%</bdi></td>
            <td class="num">{{ fmtNum(l.total, 2) }}</td>
          </tr>
        </tbody>
      </table>
      <section class="qp-totals">
        <div class="qp-grand"><span>{{ $t('الإجمالي') }}</span><span class="num">{{ fmtMoney(j.total, cur) }}</span></div>
        <div><span>{{ $t('العربون للبدء') }}</span><span class="num">{{ fmtMoney(j.deposit_required, cur) }}</span></div>
        <div v-if="j.paid - j.refunded > 0"><span>{{ $t('اتدفع') }}</span><span class="num">{{ fmtMoney(j.paid - j.refunded, cur) }}</span></div>
        <div v-if="j.due_on"><span>{{ $t('التسليم خلال') }}</span><span>{{ dayText(j.due_on, true) }}</span></div>
      </section>
      <footer class="qp-foot">
        <p v-if="v.warranty_text">{{ v.warranty_text }}</p>
        <p class="caption">{{ kind === 'tailor' ? $t('الشغل بيبدأ بعد العربون، والباقي عند التسليم. القطعة اللي اتفصلت على مقاسك ما بتتردّش.') : kind === 'press' ? $t('عرض السعر ده ساري 15 يوم. الطباعة بتبدأ بعد العربون وبعد موافقتك على البروفة، والباقي عند التسليم.') : $t('عرض السعر ده ساري 15 يوم. الشغل بيبدأ بعد العربون، والباقي عند التسليم.') }}</p>
        <div class="qp-sign"><span>{{ kind === 'workshop' ? $t('توقيع الورشة') : $t('توقيع المحل') }}</span><span>{{ $t('توقيع العميل') }}</span></div>
      </footer>
    </article>
  </div>
</template>
<script setup lang="ts">
import { computed, onMounted, ref } from 'vue';
import { useRoute } from 'vue-router';
import { UiButton, UiSkeleton, fmtMoney, fmtNum, toast } from '../../ui';
import { api, errText } from '../../api';
import { printIfCopy, printPage } from '../printing';
import { me } from '../session';
import { dayText, stampIn } from '../bookings';
import { UNIT, measureText, dayIn, fabricText, sizesText, useVertical } from '../jobs';
import MeasureSketch from '../components/MeasureSketch.vue';
import MeasureCard from '../components/MeasureCard.vue';

/** The quote on A4, with the sketches: what the customer keeps, and signs. */
const route = useRoute();
const { kind, w: words } = useVertical();
const v = ref<any>(null);
const j = computed(() => v.value?.job);
const cur = computed(() => me.value?.tenant.currency || 'EGP');
const tz = computed(() => me.value?.tenant.timezone || 'Africa/Cairo');
const logo = computed(() => me.value?.tenant.branding?.logo_url);
const optionText = (l: any) => Object.values(l.options || {}).filter(Boolean).join('، ');
function print() { void printPage('a4'); }
function close() { window.close(); }
onMounted(async () => { try { v.value = await api.get(`/api/v1/jobs/${route.params.id}`); if (route.query.silent === '1') printIfCopy('a4'); else if (route.query.print) setTimeout(print, 450); } catch (e) { toast.error(errText(e)); printIfCopy('a4', { failed: errText(e) }); } });
</script>
<style>
.qp-page{min-height:100vh;background:var(--tile-2);padding:0 0 40px}
.rc-bar{position:sticky;top:0;display:flex;align-items:center;gap:10px;padding:12px 16px;background:var(--tile);border-bottom:1px solid var(--line);z-index:5}
.qp{width:210mm;min-height:280mm;margin:20px auto;padding:16mm 14mm;background:#fff;color:#111;font-size:13px;line-height:1.5;box-shadow:0 1px 3px rgba(0,0,0,.08),0 8px 24px rgba(0,0,0,.06)}
.qp .msk{color:#111}.qp .msk-frame{fill:#f3f3f3}.qp .msk-inner{fill:#fafafa}.qp .msk-dim line,.qp .msk-tip{stroke:#555;fill:#555}.qp .msk-t{fill:#333}.qp .msk-c{fill:#111}.qp .msk-side{fill:#e8e8e8}
.qp .mc-body circle,.qp .mc-body path{fill:#eee;stroke:#bbb}
.qp .mc-pt .mc-ln,.qp .mc-pt.filled .mc-ln{stroke:#111}
.qp .mc-pt .mc-ld,.qp .mc-pt.filled .mc-ld{stroke:#555;opacity:1}
.qp .mc-pt .mc-pill,.qp .mc-pt.filled .mc-pill{fill:#fff;stroke:#444}
.qp .mc-pt .mc-dot,.qp .mc-pt.filled .mc-dot{fill:#444}
.qp .mc-pt .mc-n,.qp .mc-pt.filled .mc-n{fill:#444}
.qp .mc-pt .mc-nt,.qp .mc-pt.filled .mc-nt{fill:#fff}
.qp .mc-pt .mc-v,.qp .mc-pt.filled .mc-v{fill:#111}
.qp-mc{width:150px}.qp-mc .mc{width:150px;height:auto}
.qp-sizes{margin-top:2px;line-height:1.7;color:#222}
.qp-head{display:flex;justify-content:space-between;align-items:flex-start;gap:16px;padding-bottom:12px;border-bottom:2px solid #111}
.qp-store{display:flex;align-items:center;gap:12px}
.qp-logo{max-height:56px;max-width:140px;object-fit:contain}
.qp-name{font-size:18px}
.qp-meta h1{margin:0 0 6px;font-size:22px}
.qp-meta div{display:flex;justify-content:space-between;gap:16px;font-size:12px}
.qp-meta div span:first-child{color:#555}
.qp-cust{display:grid;grid-template-columns:1fr 1fr;gap:4px 24px;padding:12px 0;border-bottom:1px dashed #999;font-size:12.5px}
.qp-cust div{display:flex;gap:10px}.qp-cust span:first-child{color:#555;min-width:60px}
.qp-lines{width:100%;border-collapse:collapse;margin:14px 0}
.qp-lines th{font-size:11px;color:#555;text-align:start;padding:6px 6px;border-bottom:1px solid #999}
.qp-lines td{padding:8px 6px;border-bottom:1px solid #ddd;vertical-align:middle}
.qp-lines .num{text-align:end;white-space:nowrap;font-variant-numeric:tabular-nums}
.qp-totals{display:flex;flex-direction:column;gap:4px;align-items:flex-end}
.qp-totals > div{display:flex;justify-content:space-between;gap:24px;min-width:260px}
.qp-grand{font-size:18px;font-weight:700;border-top:1px solid #111;border-bottom:1px solid #111;padding:6px 0;margin-bottom:4px}
.qp-foot{margin-top:28px;font-size:12px;color:#333}
.qp-foot p{margin:0 0 6px}
.qp-sign{display:flex;justify-content:space-between;margin-top:40px}
.qp-sign span{border-top:1px solid #111;padding-top:6px;min-width:180px;text-align:center}
@media print{.no-print{display:none!important}.qp-page{background:#fff;padding:0}.qp{margin:0;width:auto;box-shadow:none;padding:0}@page{size:A4;margin:12mm}}
</style>
