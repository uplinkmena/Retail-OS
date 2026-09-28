<template>
  <div class="ml">
    <header class="ml-head">
      <div class="grow">
        <strong class="ml-name">{{ o?.mall_name || '…' }}</strong>
        <span class="caption t-3">{{ $t('متابعة الطلب') }}</span>
      </div>
      <UiButton size="sm" variant="ghost" icon="refresh" :loading="loading" :aria-label="$t('تحديث')" @click="load" />
    </header>
    <main class="ml-main">
      <UiAlert v-if="error" tone="danger">{{ error }}</UiAlert>
      <UiSkeleton v-else-if="!o" :lines="5" />
      <template v-else>
        <section class="ml-card mt-hero">
          <span class="mono ltr ml-code">{{ o.code }}</span>
          <UiBadge :tone="TONE[o.status] || 'neutral'" dot>{{ STATUS[o.status] || o.status }}</UiBadge>
          <p v-if="o.status === 'cancelled'" class="sm t-2">{{ o.cancel_reason }}</p>
        </section>

        <ol v-if="o.status !== 'cancelled'" class="mt-steps">
          <li v-for="(s, i) in STEPS" :key="s.key" :class="{ on: i <= stepIndex, now: i === stepIndex }">
            <span class="mt-dot"></span><span class="sm">{{ s.label }}</span>
          </li>
        </ol>

        <section v-if="o.status === 'out_for_delivery' && o.courier_name" class="ml-card">
          <div class="row between">
            <span class="sm">{{ $t('المندوب {0} في الطريق لك', [o.courier_name]) }}</span>
            <a v-if="o.courier_phone" class="ui-btn sm primary" :href="`tel:${o.courier_phone}`">{{ $t('كلّمه') }}</a>
          </div>
        </section>

        <section class="ml-card">
          <h2 class="sm">{{ $t('من كل محل') }}</h2>
          <div v-for="p in o.parts" :key="p.order_code" class="ml-line">
            <span class="grow sm">{{ p.store_name }}</span>
            <UiBadge :tone="PTONE[p.status] || 'neutral'">{{ PSTATUS[p.status] || p.status }}</UiBadge>
            <span class="num sm ml-amt" :class="{ 't-3': p.status === 'cancelled' }" :style="p.status === 'cancelled' ? 'text-decoration:line-through' : ''">{{ money(p.total) }}</span>
          </div>
          <div class="row between sm"><span>{{ $t('التوصيل') }}</span><span class="num">{{ o.delivery_fee ? money(o.delivery_fee) : $t('مجاني') }}</span></div>
          <div class="row between"><strong>{{ o.status === 'delivered' ? $t('اتدفع') : $t('هتدفع للمندوب') }}</strong><strong class="num">{{ money(o.total) }}</strong></div>
        </section>
        <p v-if="o.mall_phone" class="caption t-3">{{ $t('أي استفسار: كلّم المول على') }} <a class="mono ltr t-brand" :href="`tel:${o.mall_phone}`">{{ o.mall_phone }}</a></p>
      </template>
    </main>
  </div>
</template>
<script setup lang="ts">
import { computed, onBeforeUnmount, onMounted, ref } from 'vue';
import { useRoute } from 'vue-router';
import { UiAlert, UiBadge, UiButton, UiSkeleton, fmtMoney } from '../ui';
import { t } from '../i18n';
import { applyTheme } from '../theme';
import './mall.css';

/** The customer's tracking link: the token in the address is the only key, and it opens one order. */
const route = useRoute();
const o = ref<any>(null); const error = ref(''); const loading = ref(false);
const STATUS: Record<string, string> = { placed: t('المحلات استلمت طلبك'), preparing: t('بيتجهّز'), ready: t('جاهز، المندوب بيلمّه'), out_for_delivery: t('في الطريق لك'), delivered: t('وصل'), cancelled: t('اتلغى') };
const TONE: Record<string, any> = { placed: 'warning', preparing: 'info', ready: 'primary', out_for_delivery: 'accent', delivered: 'success', cancelled: 'neutral' };
const PSTATUS: Record<string, string> = { placed: t('استلم'), confirmed: t('أكّد'), preparing: t('بيجهّز'), ready: t('جاهز'), completed: t('اتسلّم'), cancelled: t('مش متاح') };
const PTONE: Record<string, any> = { ready: 'primary', completed: 'success', cancelled: 'neutral' };
const STEPS = [
  { key: 'placed', label: t('المحلات استلمت') }, { key: 'preparing', label: t('بيتجهّز') }, { key: 'ready', label: t('جاهز') },
  { key: 'out_for_delivery', label: t('في الطريق') }, { key: 'delivered', label: t('وصل') },
];
const stepIndex = computed(() => STEPS.findIndex((s) => s.key === o.value?.status));
const money = (n: number) => fmtMoney(Number(n) || 0, o.value?.currency || 'EGP');

async function load() {
  loading.value = true;
  try {
    const r = await fetch(`/api/mall/v1/track/${encodeURIComponent(String(route.params.token))}`, { credentials: 'omit' });
    const data = await r.json().catch(() => ({}));
    if (!r.ok) throw new Error(data?.message_ar || data?.message || `HTTP ${r.status}`);
    o.value = data.order; error.value = ''; document.title = `${data.order.code} · ${data.order.mall_name}`;
  } catch (e: any) { if (!o.value) error.value = e.message; } finally { loading.value = false; }
}
// an order on its way is worth checking without a finger on the screen
let timer: any = null;
onMounted(() => { applyTheme({ mode: 'light' }, false); load(); timer = setInterval(() => { if (!['delivered', 'cancelled'].includes(o.value?.status)) load(); }, 30_000); });
onBeforeUnmount(() => clearInterval(timer));
</script>
<style>
.mt-hero{align-items:center;text-align:center}
.mt-steps{list-style:none;margin:0;padding:0;display:flex;flex-direction:column;gap:0}
.mt-steps li{display:flex;align-items:center;gap:12px;padding:8px 4px;color:var(--ink-3);position:relative}
.mt-steps li.on{color:var(--ink)}
.mt-steps li.now{font-weight:600}
.mt-dot{width:14px;height:14px;border-radius:50%;border:2px solid var(--line);background:var(--tile);flex:none}
.mt-steps li.on .mt-dot{background:var(--ok);border-color:var(--ok)}
.mt-steps li.now .mt-dot{background:var(--brand);border-color:var(--brand);box-shadow:0 0 0 4px var(--brand-soft)}
</style>
