<template>
  <main class="pp-page">
    <UiSkeleton v-if="loading" :lines="6" />
    <div v-else-if="!p" class="pp-gone">
      <UiIcon name="ban" :size="32" />
      <h1>{{ $t('التصريح ده مش شغّال') }}</h1>
      <p class="sm t-3">{{ $t('ممكن يكون اتعمل تصريح جديد بدل ده. اطلب اللينك الجديد من الحضانة.') }}</p>
    </div>
    <article v-else class="pp-card" :class="{ off: !p.active }">
      <header class="pp-head"><img v-if="p.logo_url" :src="p.logo_url" alt="" class="pp-logo" /><strong>{{ p.store }}</strong></header>
      <span class="pp-kicker">{{ $t('تصريح استلام أطفال') }}</span>
      <img v-if="p.has_photo" :src="`/api/v1/pass/${token}/photo`" alt="" class="pp-photo" />
      <h1 class="pp-name">{{ p.name }}</h1>
      <p class="pp-kids">{{ $t('مسموح له يستلم: {0}', [p.children.join(' و ') || '—']) }}</p>
      <div class="pp-code" v-html="barcode"></div>
      <p v-if="!p.active" class="pp-warn">{{ $t('التصريح ده موقوف — كلّم الحضانة') }}</p>
      <p v-else class="caption pp-hint">{{ $t('اعرض الشاشة دي على البوابة. موظف البوابة هيطابق صورتك قبل التسليم.') }}</p>
    </article>
  </main>
</template>
<script setup lang="ts">
import { computed, onMounted, ref } from 'vue';
import { useRoute } from 'vue-router';
import { UiIcon, UiSkeleton } from '../../ui';
import { toSvg } from '../../lib/barcode';
import { applyTheme } from '../../theme';

/** The pass on a phone at the gate: a face, a name, a code. It proves nothing by itself — the gate checks the face and the list. */
const route = useRoute(); const token = String(route.params.token);
const p = ref<any>(null); const loading = ref(true);
const barcode = computed(() => (p.value ? toSvg(p.value.code, { module: 2.4, height: 70, text: true }) : ''));
onMounted(async () => {
  try {
    const r = await fetch(`/api/v1/pass/${encodeURIComponent(token)}`, { credentials: 'omit' });
    if (r.ok) { p.value = await r.json(); if (p.value.brand) applyTheme({ look: 'raff', mode: 'light', brand: p.value.brand }, false); }
  } finally { loading.value = false; }
});
</script>
<style>
.pp-page{min-height:100vh;display:grid;place-items:center;padding:20px;background:var(--bg)}
.pp-gone{text-align:center;display:flex;flex-direction:column;align-items:center;gap:8px;color:var(--ink-2)}
.pp-card{width:100%;max-width:380px;background:#fff;color:#111;border-radius:24px;padding:22px;display:flex;flex-direction:column;align-items:center;gap:10px;box-shadow:0 20px 50px rgba(0,0,0,.18);text-align:center}
.pp-card.off{filter:grayscale(1)}
.pp-head{display:flex;gap:10px;align-items:center}
.pp-logo{width:40px;height:40px;border-radius:10px;object-fit:contain}
.pp-kicker{font-size:12px;letter-spacing:.02em;color:#666;padding:4px 12px;border-radius:99px;background:#f2f4f7}
.pp-photo{width:160px;height:160px;border-radius:50%;object-fit:cover;border:4px solid #fff;box-shadow:0 0 0 2px #dfe3ea}
.pp-name{margin:0;font-size:24px}
.pp-kids{margin:0;font-size:15px;color:#333}
.pp-code{background:#fff;padding:6px}
.pp-code svg{max-width:100%;height:auto}
.pp-hint{color:#666}
.pp-warn{color:#c0392b;font-weight:700}
</style>
