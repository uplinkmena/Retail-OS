<template>
  <section class="panel">
    <div class="panel-head"><h2>{{ $t('كود الدفع في الكاشير') }}</h2></div>
    <div class="panel-body stack">
      <p class="sm t-2" style="margin:0">{{ $t('لما العميل يختار يدفع بانستا باي أو محفظة، الكاشير بيعرضله الكود ده بالمبلغ. ولو موبايل المحافظ متوصّل، الكاشير بيشوف «وصل» لوحده أول ما الفلوس تنزل.') }}</p>
      <div class="tr-grid2">
        <UiField :label="$t('عنوان انستا باي (IPA)')" :hint="$t('زي: shop@instapay')"><UiInput v-model="f.address" dir="ltr" /></UiField>
        <UiField :label="$t('رابط الدفع من تطبيق انستا باي')" :hint="$t('اختياري: لو موجود الكود بيفتحه على طول')"><UiInput v-model="f.link" dir="ltr" placeholder="https://ipn.eg/S/..." /></UiField>
      </div>
      <div class="stack" style="gap:8px">
        <span class="sm t-2">{{ $t('أرقام المحافظ اللي بتظهر جنب الكود') }}</span>
        <div v-for="(w, i) in f.wallets" :key="i" class="row" style="gap:8px;flex-wrap:wrap;align-items:end">
          <UiField :label="$t('الاسم')"><UiInput v-model="w.label" :placeholder="$t('فودافون كاش')" /></UiField>
          <UiField :label="$t('الرقم')"><UiInput v-model="w.number" dir="ltr" inputmode="tel" /></UiField>
          <UiButton variant="ghost" icon="close" :aria-label="$t('شيل')" @click="f.wallets.splice(i, 1)" />
        </div>
        <UiButton v-if="f.wallets.length < 4" variant="ghost" icon="plus" style="width:max-content" @click="f.wallets.push({ label: '', number: '' })">{{ $t('ضيف رقم محفظة') }}</UiButton>
      </div>
      <div v-if="preview" class="row" style="gap:16px;align-items:center;flex-wrap:wrap">
        <img :src="`/api/v1/qr?text=${encodeURIComponent(preview)}`" :alt="$t('شكل الكود')" width="120" height="120" style="background:#fff;padding:6px;border-radius:8px;border:1px solid var(--line)" />
        <span class="caption t-3">{{ $t('ده الكود اللي هيظهر للعميل.') }}</span>
      </div>
      <div class="row" style="justify-content:flex-end"><UiButton variant="primary" icon="check" :loading="busy" @click="save">{{ $t('احفظ') }}</UiButton></div>
    </div>
  </section>
</template>
<script setup lang="ts">
import { computed, reactive, ref } from 'vue';
import { UiButton, UiField, UiInput, toast } from '../../ui';
import { api, errText } from '../../api';
import { loadMe, me } from '../session';
import { t } from '../../i18n';
import '../trades.css';

/** Settings › «كود الدفع»: the InstaPay address or link the till shows as a QR, and the wallet numbers beside it. */
const cur = me.value?.tenant.pay_qr;
const f = reactive<any>({ address: cur?.instapay?.address || '', link: cur?.instapay?.link || '', wallets: (cur?.wallets || []).map((w: any) => ({ ...w })) });
const busy = ref(false);
const preview = computed(() => f.link.trim() || f.address.trim());
async function save() {
  busy.value = true;
  try {
    await api.put('/api/v1/settings/pay-qr', { instapay: f.address.trim() || f.link.trim() ? { address: f.address.trim() || null, link: f.link.trim() || null } : null, wallets: f.wallets.filter((w: any) => w.label.trim() && w.number.trim()).map((w: any) => ({ label: w.label.trim(), number: w.number.trim() })) });
    await loadMe(); toast.success(t('كود الدفع اتحفظ'));
  } catch (e) { toast.error(errText(e)); } finally { busy.value = false; }
}
</script>
