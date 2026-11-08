<template>
  <main class="bb" :aria-busy="!items">
    <header class="bb-head">
      <div class="bb-brand"><img v-if="logo" :src="logo" alt="" class="bb-logo" /><span>{{ me?.tenant.name }}</span></div>
      <div class="bb-title">{{ $t('أسعار النهارده') }}</div>
      <div class="bb-day">{{ dayText(today, true) }}</div>
    </header>
    <p v-if="items && !shown.length" class="bb-empty">{{ $t('مفيش أسعار لسه.') }}</p>
    <div class="bb-cols">
      <section v-for="g in groups" :key="g.name" class="bb-col">
        <h2>{{ g.name }}</h2>
        <div v-for="p in g.items" :key="p.variant_id" class="bb-row">
          <span class="bb-name">{{ p.name }}</span>
          <span class="bb-dots" aria-hidden="true"></span>
          <span class="bb-price">{{ fmtNum(p.price, p.price % 1 ? 2 : 0) }}<small>{{ $t('ج/ك') }}</small></span>
        </div>
      </section>
    </div>
    <footer class="bb-foot">
      <span>{{ $t('الأسعار بالكيلو، بتتحدّث لوحدها') }}</span>
      <RouterLink to="/" class="bb-back">{{ $t('رجوع') }}</RouterLink>
    </footer>
  </main>
</template>
<script setup lang="ts">
import { computed, onBeforeUnmount, onMounted, ref } from 'vue';
import { fmtNum } from '../../ui';
import { api } from '../../api';
import { me } from '../session';
import { t } from '../../i18n';
import { dayText } from '../bookings';

/** The shop's price board, for a screen on the wall: the kilo prices of the day in the shop's own colours, refreshed every minute. */
const items = ref<any[] | null>(null);
const today = ref(new Date().toISOString().slice(0, 10));
const logo = computed(() => me.value?.tenant.branding?.logo_url || null);
const shown = computed(() => (items.value || []).filter((p) => p.price > 0));
const groups = computed(() => {
  const m = new Map<string, any[]>();
  for (const p of shown.value) { const k = p.category || t('أصناف تانية'); (m.get(k) || m.set(k, []).get(k)!).push(p); }
  return [...m].map(([name, list]) => ({ name, items: list }));
});
async function load() {
  try { items.value = (await api.get('/api/v1/butchery/prices')).items; today.value = new Date().toLocaleDateString('en-CA', { timeZone: me.value?.tenant.timezone || 'Africa/Cairo' }); }
  catch { if (!items.value) items.value = []; }
}
let poll: any = null;
onMounted(() => { load(); poll = setInterval(load, 60000); });
onBeforeUnmount(() => clearInterval(poll));
</script>
<style>
.bb{min-height:100vh;display:flex;flex-direction:column;background:var(--side-bg);color:var(--side-ink);padding:clamp(16px,3vw,40px);gap:clamp(14px,2.4vw,28px);font-family:var(--font)}
.bb-head{display:grid;grid-template-columns:1fr auto 1fr;align-items:center;gap:16px;border-bottom:6px solid transparent;border-image:var(--decor-band, linear-gradient(90deg,var(--brand),var(--brand))) 1;padding-bottom:clamp(10px,1.6vw,18px)}
.bb-brand{display:flex;align-items:center;gap:12px;font-size:clamp(18px,2vw,28px);font-weight:700}
.bb-logo{height:clamp(36px,4vw,64px);width:auto;border-radius:8px;background:#fff;padding:4px}
.bb-title{font-family:var(--title, var(--display));font-size:clamp(32px,4.6vw,72px);font-weight:800;color:var(--brand);text-align:center;line-height:1.1}
.bb-day{text-align:end;font-size:clamp(14px,1.6vw,24px);opacity:.85}
.bb-cols{flex:1;display:grid;grid-template-columns:repeat(auto-fit,minmax(min(100%,380px),1fr));gap:clamp(16px,2.4vw,36px);align-content:start}
.bb-col h2{font-family:var(--display);font-size:clamp(20px,2.2vw,34px);margin:0 0 10px;padding:6px 14px;border-radius:10px;background:var(--brand);color:#fff;display:inline-block}
.bb-row{display:flex;align-items:baseline;gap:10px;padding:clamp(6px,.9vw,12px) 0;border-bottom:1px solid color-mix(in srgb,currentColor 18%,transparent);font-size:clamp(20px,2.3vw,38px)}
.bb-name{font-weight:600}
.bb-dots{flex:1;border-bottom:2px dotted color-mix(in srgb,currentColor 35%,transparent);transform:translateY(-6px)}
.bb-price{font-weight:800;font-variant-numeric:tabular-nums;font-size:1.15em}
.bb-price small{font-size:.5em;font-weight:500;margin-inline-start:6px;opacity:.8}
.bb-empty{font-size:28px;text-align:center;opacity:.8}
.bb-foot{display:flex;justify-content:space-between;align-items:center;font-size:clamp(12px,1.2vw,18px);opacity:.75}
.bb-back{color:inherit;padding:10px 14px;min-height:44px;display:inline-flex;align-items:center}
</style>
