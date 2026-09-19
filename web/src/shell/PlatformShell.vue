<template>
  <div class="pshell">
    <header class="ptop">
      <router-link to="/platform" class="pbrand"><span class="pbrand-mark" aria-hidden="true"><UiIcon name="cart" :size="18" /></span><span><strong class="ltr">UPLINK Retail OS</strong><span class="caption t-3">{{ $t('لوحة المنصة') }}</span></span></router-link>
      <nav class="pnav" :aria-label="$t('قائمة المنصة')">
        <router-link v-for="it in items" :key="it.to" :to="it.to" class="pnav-link" :class="{ on: isOn(it.to) }"><UiIcon :name="it.icon" :size="16" />{{ it.label }}</router-link>
      </nav>
      <div class="grow"></div>
      <span class="caption t-3 ltr pmail">{{ platformMe?.email }}</span>
      <button class="side-icon-btn" type="button" :aria-label="$t('تسجيل الخروج')" :title="$t('تسجيل الخروج')" @click="logout"><UiIcon name="logout" :size="18" /></button>
    </header>
    <main class="content"><slot /></main>
  </div>
</template>
<script setup lang="ts">
import { computed } from 'vue';
import { useRoute, useRouter } from 'vue-router';
import { UiIcon } from '../ui';
import { api } from '../api';
import { platformMe } from '../platform/session';
import { t } from '../i18n';
const route = useRoute(); const router = useRouter();
const items = computed(() => [
  { to: '/platform', label: t('نظرة عامة'), icon: 'overview' },
  { to: '/platform/stores', label: t('المتاجر'), icon: 'store' },
  { to: '/platform/stores/new', label: t('متجر جديد'), icon: 'plus' },
  { to: '/platform/catalog', label: t('أنواع الأنشطة والخصائص'), icon: 'modules' },
  { to: '/platform/audit', label: t('سجل المنصة'), icon: 'activity' },
]);
const isOn = (to: string) => (to === '/platform' ? route.path === '/platform' : to === '/platform/stores' ? route.path.startsWith('/platform/stores') && route.path !== '/platform/stores/new' : route.path.startsWith(to));
async function logout() { await api.post('/api/v1/platform/auth/logout').catch(() => undefined); platformMe.value = null; router.push('/platform/login'); }
</script>
<style>
.pshell{min-height:100vh;display:flex;flex-direction:column}
.ptop{position:sticky;top:0;z-index:var(--z-sticky);display:flex;align-items:center;gap:14px;min-height:60px;padding:8px var(--gutter);background:var(--tile);border-bottom:1px solid var(--line);flex-wrap:wrap}
.pbrand{display:flex;align-items:center;gap:10px;color:var(--ink);text-decoration:none!important}
.pbrand > span:last-child{display:flex;flex-direction:column;line-height:1.3}
.pbrand-mark{width:36px;height:36px;border-radius:var(--r-2);display:grid;place-items:center;background:var(--brand);color:var(--brand-ink)}
.pnav{display:flex;gap:4px;flex-wrap:wrap}
.pnav-link{display:inline-flex;align-items:center;gap:8px;height:36px;padding:0 12px;border-radius:var(--r-2);color:var(--ink-2);font-size:var(--fs-sm);text-decoration:none!important}
.pnav-link:hover{background:var(--tile-2);color:var(--ink)}
.pnav-link.on{background:var(--brand-soft);color:var(--ink);font-weight:600}
@media (max-width:760px){.pmail{display:none}.pnav{order:5;width:100%;overflow-x:auto;flex-wrap:nowrap}}
</style>
