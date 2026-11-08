<template>
  <header class="page-head" :class="{ hero, 'hero-photo': !!pic }">
    <!-- «صورة احترافية» or the owner's own picture, behind the greeting (web/src/ui/decor/hero.ts) -->
    <img v-if="pic" class="hero-photo-img" :src="pic.src" :style="{ objectPosition: pic.pos }" alt="" decoding="async" fetchpriority="high" />
    <div class="page-head-text">
      <span v-if="hero" class="hero-eyebrow"><svg class="hero-eyebrow-ic" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true" v-html="ICONS[decor.hero[0]]"></svg>{{ locale === 'en' ? decor.en : decor.ar }}</span>
      <div class="page-head-title"><h1>{{ title }}</h1><slot name="status" /></div>
      <p v-if="description" class="page-head-desc">{{ description }}</p>
    </div>
    <div v-if="$slots.actions" class="page-head-actions"><slot name="actions" /></div>
    <!-- «شكل نشاطك»: the first screen opens on a picture of the trade (web/src/ui/decor) -->
    <DecorArt v-if="hero && !pic" class="hero-art" :decor="theme.decor" />
  </header>
</template>
<script setup lang="ts">
import { computed } from 'vue';
import { useRoute } from 'vue-router';
import DecorArt from '../ui/decor/DecorArt.vue';
import { DECORS } from '../ui/decor/decors';
import { ICONS } from '../ui/decor/icons';
import { heroPicture } from '../ui/decor/hero';
import { theme } from '../theme';
import { locale } from '../i18n';

defineProps<{ title: string; description?: string; crumbs?: { label: string; to?: string }[] }>();
const route = useRoute();
const hero = computed(() => theme.look === 'nashat' && route?.path === '/');
/** the decor's own name over the title (the page already says the day) */
const decor = computed(() => DECORS[theme.decor] || DECORS.shop);
const pic = computed(() => (hero.value ? heroPicture(theme.decor) : null));
</script>
<style>
.page-head{display:flex;align-items:flex-end;justify-content:space-between;gap:16px;flex-wrap:wrap;padding-bottom:16px;margin-bottom:18px;border-bottom:1px solid var(--line)}
.page-head-text{display:flex;flex-direction:column;gap:4px;min-width:0;max-width:78ch}
.page-head-title{display:flex;align-items:center;gap:10px;flex-wrap:wrap}
.page-head-desc{color:var(--ink-2);font-size:var(--fs-sm);line-height:var(--lh-sm)}
.page-head-actions{display:flex;gap:8px;flex-wrap:wrap;align-items:center}
@media (max-width:640px){.page-head-actions{width:100%}.page-head-actions .ui-btn.primary{flex:1}}
</style>
