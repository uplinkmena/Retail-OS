<template>
  <UiModal :open="open" :title="$t('ادفع بانستا باي أو محفظة')" size="sm" @close="$emit('close')">
    <div class="pq stack">
      <div class="pq-amount"><span class="sm t-2">{{ $t('المبلغ') }}</span><b class="num">{{ fmtMoney(amount, cur) }}</b></div>
      <template v-if="qr?.instapay">
        <img class="pq-code" :src="`/api/v1/qr?text=${encodeURIComponent(qr.instapay.link || qr.instapay.address || '')}`" :alt="$t('كود انستا باي')" width="220" height="220" />
        <p class="pq-ipa" dir="ltr">{{ qr.instapay.address || qr.instapay.link }}</p>
        <p class="caption t-2" style="text-align:center;margin:0">{{ $t('العميل يفتح انستا باي ويمسح الكود، ويكتب المبلغ ده.') }}</p>
      </template>
      <ul v-if="qr?.wallets?.length" class="pq-wallets">
        <li v-for="w in qr.wallets" :key="w.number"><span>{{ w.label }}</span><b dir="ltr">{{ w.number }}</b></li>
      </ul>
      <div v-if="watching" class="pq-wait" :class="{ ok: arrived }" role="status" aria-live="polite">
        <template v-if="arrived"><UiIcon name="check" :size="18" />{{ $t('وصل {0} على {1}', [fmtMoney(arrived.amount, cur), arrived.wallet_name]) }}<template v-if="arrived.counterparty_name"> {{ $t('من {0}', [arrived.counterparty_name]) }}</template></template>
        <template v-else><span class="pq-pulse" aria-hidden="true"></span>{{ $t('مستني التحويل يوصل…') }}</template>
      </div>
      <div class="row" style="gap:8px;justify-content:flex-end;flex-wrap:wrap">
        <UiButton variant="ghost" @click="$emit('close')">{{ $t('رجوع') }}</UiButton>
        <UiButton :variant="arrived || !watching ? 'primary' : 'outline'" icon="check" @click="done">{{ arrived ? $t('اقفل الفاتورة') : $t('الفلوس وصلت، اقفل الفاتورة') }}</UiButton>
      </div>
    </div>
  </UiModal>
</template>
<script setup lang="ts">
import { computed, onBeforeUnmount, ref, watch } from 'vue';
import { UiButton, UiIcon, UiModal, fmtMoney } from '../../ui';
import { api, qs } from '../../api';
import { hasModule, can, me } from '../session';

/**
 * The customer pays by InstaPay or a wallet: the shop's code and numbers, the amount in big type, and — when the shop's phone is
 * forwarding its wallet messages — «وصل» the moment the money lands, so the cashier closes the sale without checking a phone.
 */
const props = defineProps<{ open: boolean; amount: number }>();
const emit = defineEmits<{ (e: 'close'): void; (e: 'paid', opId: string | null): void }>();
const cur = computed(() => me.value?.tenant.currency || 'EGP');
const qr = computed(() => me.value?.tenant.pay_qr || null);
const watching = computed(() => hasModule('wallets') && can('pos.sell'));
const arrived = ref<any>(null);
let timer: any = null; let since = '';
async function check() {
  try { const r = await api.get('/api/v1/wallets/arrived' + qs({ amount: props.amount, since })); if (r.op) { arrived.value = r.op; clearInterval(timer); } } catch { /* keep waiting */ }
}
watch(() => props.open, (o) => {
  clearInterval(timer); arrived.value = null;
  if (o && watching.value && props.amount > 0) { since = new Date().toISOString(); timer = setInterval(check, 3000); }
});
function done() { clearInterval(timer); emit('paid', arrived.value?.id || null); }
onBeforeUnmount(() => clearInterval(timer));
</script>
<style>
.pq{align-items:stretch}
.pq-amount{display:flex;justify-content:space-between;align-items:baseline;padding:12px 16px;border-radius:var(--r-2);background:var(--tile-2)}
.pq-amount b{font-size:28px}
.pq-code{align-self:center;background:#fff;padding:10px;border-radius:12px;border:1px solid var(--line)}
.pq-ipa{text-align:center;font-family:var(--mono, monospace);font-size:15px;margin:0;word-break:break-all}
.pq-wallets{list-style:none;margin:0;padding:0;display:flex;flex-direction:column;gap:6px}
.pq-wallets li{display:flex;justify-content:space-between;gap:10px;padding:8px 12px;border:1px solid var(--line);border-radius:var(--r-2)}
.pq-wait{display:flex;align-items:center;gap:8px;padding:10px 14px;border-radius:var(--r-2);background:var(--tile-2);font-size:var(--fs-sm)}
.pq-wait.ok{background:color-mix(in srgb,var(--ok) 14%,var(--tile));color:var(--ok);font-weight:700}
.pq-pulse{width:10px;height:10px;border-radius:50%;background:var(--brand);animation:pqP 1.2s ease-in-out infinite}
@keyframes pqP{0%,100%{opacity:.25}50%{opacity:1}}
@media (prefers-reduced-motion:reduce){.pq-pulse{animation:none}}
</style>
