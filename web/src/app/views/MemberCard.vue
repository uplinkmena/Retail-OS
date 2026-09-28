<template>
  <main class="mc-page">
    <UiSkeleton v-if="loading" :lines="6" />
    <div v-else-if="!c" class="mc-gone">
      <UiIcon name="ban" :size="32" />
      <h1>{{ $t('الكارنيه ده مش شغّال') }}</h1>
      <p class="sm t-3">{{ $t('ممكن يكون اتعمل كارنيه جديد بدل ده. اطلب اللينك الجديد من الاستقبال.') }}</p>
    </div>
    <template v-else>
      <article class="mc-card">
        <header class="mc-head">
          <img v-if="c.logo_url" :src="c.logo_url" alt="" class="mc-logo" />
          <strong>{{ c.store }}</strong>
        </header>
        <h1 class="mc-name">{{ c.name }}</h1>
        <div class="mc-code" v-html="barcode"></div>
        <p class="caption mc-hint">{{ $t('ارفع إضاءة الشاشة وقرّب الباركود من الماسح') }}</p>
      </article>

      <section v-if="c.subscriptions.length" class="mc-section">
        <h2>{{ $t('اشتراكاتك') }}</h2>
        <div v-for="(s, i) in c.subscriptions" :key="i" class="mc-row">
          <span class="grow"><strong class="sm">{{ s.name }}</strong><br /><span class="caption t-3">
            <template v-if="s.status === 'frozen'">{{ $t('متجمّد') }}</template>
            <template v-else-if="s.expires_on">{{ $t('لحد {0}', [fmtDate(s.expires_on)]) }}</template>
            <template v-if="s.sessions_left != null"> · {{ $t('فاضل {0} حصة', [s.sessions_left]) }}</template>
          </span></span>
          <UiBadge :tone="s.status === 'active' ? 'success' : 'info'" dot>{{ s.status === 'active' ? $t('شغّال') : $t('متجمّد') }}</UiBadge>
        </div>
      </section>
      <p v-else class="sm t-3 mc-section">{{ $t('مفيش اشتراك شغّال — جدّد من الاستقبال.') }}</p>

      <section v-if="c.levels.length" class="mc-section">
        <h2>{{ $t('مستواك') }}</h2>
        <div v-for="l in c.levels" :key="l.sport" class="mc-row"><span class="grow sm">{{ l.sport }}</span><strong class="sm">{{ l.level }}</strong></div>
      </section>
      <a v-if="c.slug" :href="`/s/${c.slug}/sports`" class="mc-link sm">{{ $t('احجز ملعب أو حصة') }}</a>
    </template>
  </main>
</template>
<script setup lang="ts">
import { computed, onMounted, ref } from 'vue';
import { useRoute } from 'vue-router';
import { UiBadge, UiIcon, UiSkeleton, fmtDate } from '../../ui';
import { api } from '../../api';
import { toSvg } from '../../lib/barcode';
import { applyTheme } from '../../theme';

/** The member's card on their own phone: their name, a barcode for the door, and what they have left. */
const route = useRoute();
const c = ref<any>(null); const loading = ref(true);
const barcode = computed(() => (c.value ? toSvg(c.value.code, { module: 3, height: 90, text: true }) : ''));
onMounted(async () => {
  try {
    c.value = await api.get(`/api/v1/card/${encodeURIComponent(String(route.params.token))}`);
    document.title = `${c.value.name} — ${c.value.store}`;
    if (c.value.brand) applyTheme({ brand: c.value.brand }, false);
  } catch { c.value = null; } finally { loading.value = false; }
});
</script>
<style>
.mc-page{max-width:440px;margin:0 auto;padding:20px 16px 40px;display:flex;flex-direction:column;gap:16px;min-height:100vh;background:var(--bg)}
.mc-card{padding:20px;border-radius:20px;background:var(--tile);border:1px solid var(--line);box-shadow:0 8px 30px rgba(0,0,0,.08);display:flex;flex-direction:column;gap:12px;align-items:center;text-align:center;border-top:6px solid var(--brand)}
.mc-head{display:flex;gap:10px;align-items:center}
.mc-logo{width:40px;height:40px;border-radius:10px;object-fit:cover}
.mc-name{margin:0;font-size:24px}
.mc-code{background:#fff;padding:14px 10px;border-radius:12px;width:100%;display:flex;justify-content:center}
.mc-code svg{max-width:100%;height:auto}
.mc-hint{color:var(--ink-3);margin:0}
.mc-section{display:flex;flex-direction:column;gap:8px}
.mc-section h2{margin:0;font-size:16px}
.mc-row{display:flex;gap:10px;align-items:center;padding:12px 14px;border-radius:12px;background:var(--tile);border:1px solid var(--line)}
.mc-gone{text-align:center;padding:60px 20px;display:flex;flex-direction:column;align-items:center;gap:8px}
.mc-link{text-align:center;color:var(--brand-text)}
</style>
