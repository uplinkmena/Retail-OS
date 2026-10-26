<template>
  <div class="pshell">
    <header class="ptop">
      <router-link to="/platform" class="pbrand"><BrandMark :size="36" /><span><strong class="ltr">{{ brand.name }}</strong><span class="caption t-3">{{ $t('لوحة المنصة') }}</span></span></router-link>
      <nav class="pnav" :aria-label="$t('قائمة المنصة')">
        <router-link v-for="it in items" :key="it.to" :to="it.to" class="pnav-link" :class="{ on: isOn(it.to) }"><UiIcon :name="it.icon" :size="16" />{{ it.label }}</router-link>
      </nav>
      <div class="grow"></div>
      <button type="button" class="caption t-3 ltr pmail" :title="$t('تغيير كلمة المرور')" @click="pwOpen = true">{{ platformMe?.email }}</button>
      <button class="side-icon-btn lang-btn" type="button" :aria-label="locale === 'ar' ? 'English' : 'العربية'" @click="switchLocale(locale === 'ar' ? 'en' : 'ar')">{{ locale === 'ar' ? 'EN' : 'ع' }}</button>
      <button class="side-icon-btn" type="button" :aria-label="$t('تسجيل الخروج')" :title="$t('تسجيل الخروج')" @click="logout"><UiIcon name="logout" :size="18" /></button>
    </header>
    <main class="content"><slot /></main>
    <UiModal :open="pwOpen" :title="$t('تغيير كلمة المرور')" size="sm" @close="pwOpen = false">
      <form class="stack" @submit.prevent="savePw" novalidate>
        <UiField :label="$t('كلمة المرور الحالية')" v-slot="x"><UiInput :id="x.id" v-model="pw.current" type="password" autocomplete="current-password" /></UiField>
        <UiField :label="$t('كلمة المرور الجديدة')" :hint="$t('8 حروف على الأقل')" v-slot="x"><UiInput :id="x.id" v-model="pw.next" type="password" autocomplete="new-password" /></UiField>
        <UiAlert v-if="pwErr" tone="danger">{{ pwErr }}</UiAlert>
      </form>
      <template #footer><UiButton variant="primary" :loading="pwBusy" :disabled="!pw.current || pw.next.length < 8" @click="savePw">{{ $t('حفظ') }}</UiButton><UiButton variant="ghost" @click="pwOpen = false">{{ $t('إلغاء') }}</UiButton></template>
    </UiModal>
  </div>
</template>
<script setup lang="ts">
import { computed, reactive, ref } from 'vue';
import { useRoute, useRouter } from 'vue-router';
import { UiIcon, UiModal, UiField, UiInput, UiButton, UiAlert, toast } from '../ui';
import { api, errText } from '../api';
import { platformMe } from '../platform/session';
import { brand } from '../brand';
import BrandMark from './BrandMark.vue';
import { t, locale, switchLocale } from '../i18n';
const route = useRoute(); const router = useRouter();
const items = computed(() => [
  { to: '/platform', label: t('نظرة عامة'), icon: 'overview' },
  { to: '/platform/stores', label: t('المتاجر'), icon: 'store' },
  { to: '/platform/stores/new', label: t('متجر جديد'), icon: 'plus' },
  { to: '/platform/malls', label: t('المولات'), icon: 'building' },
  { to: '/platform/global-catalog', label: t('كتالوج UPLINKO'), icon: 'image' },
  { to: '/platform/catalog', label: t('أنواع الأنشطة والخصائص'), icon: 'modules' },
  { to: '/platform/audit', label: t('سجل المنصة'), icon: 'activity' },
  { to: '/platform/license', label: t('الترخيص'), icon: 'shield' },
  { to: '/platform/trials', label: t('التجارب المجانية'), icon: 'clock' },
  { to: '/platform/support', label: t('دخول الدعم'), icon: 'user' },
  { to: '/platform/security', label: t('الأمان'), icon: 'lock' },
  { to: '/platform/settings', label: t('إعدادات المنصة'), icon: 'settings' },
]);
const isOn = (to: string) => (to === '/platform' ? route.path === '/platform' : to === '/platform/stores' ? route.path.startsWith('/platform/stores') && route.path !== '/platform/stores/new' : route.path.startsWith(to));
const pwOpen = ref(false); const pwBusy = ref(false); const pwErr = ref(''); const pw = reactive({ current: '', next: '' });
async function savePw() {
  pwBusy.value = true; pwErr.value = '';
  try { await api.post('/api/v1/platform/auth/password', { current: pw.current, next: pw.next }); toast.success(t('تم تغيير كلمة المرور')); pw.current = pw.next = ''; pwOpen.value = false; }
  catch (e) { pwErr.value = errText(e); } finally { pwBusy.value = false; }
}
async function logout() { await api.post('/api/v1/platform/auth/logout').catch(() => undefined); platformMe.value = null; router.push('/platform/login'); }
</script>
<style>
.pshell{min-height:100vh;display:flex;flex-direction:column}
.ptop{position:sticky;top:0;z-index:var(--z-sticky);display:flex;align-items:center;gap:14px;min-height:60px;padding:8px var(--gutter);background:var(--tile);border-bottom:1px solid var(--line);flex-wrap:wrap}
.pbrand{display:flex;align-items:center;gap:10px;color:var(--ink);text-decoration:none!important}
.pbrand > span:last-child{display:flex;flex-direction:column;line-height:1.3}
.pmail{padding:6px 8px;border-radius:var(--r-2)} .pmail:hover{background:var(--tile-2);color:var(--ink)}
.pnav{display:flex;gap:4px;flex-wrap:wrap}
.pnav-link{display:inline-flex;align-items:center;gap:8px;height:36px;padding:0 12px;border-radius:var(--r-2);color:var(--ink-2);font-size:var(--fs-sm);text-decoration:none!important}
.pnav-link:hover{background:var(--tile-2);color:var(--ink)}
.pnav-link.on{background:var(--brand-soft);color:var(--ink);font-weight:600}
@media (max-width:760px){.pmail{max-width:130px;overflow:hidden;text-overflow:ellipsis;white-space:nowrap}.pnav{order:5;width:100%;overflow-x:auto;flex-wrap:nowrap}}
</style>
