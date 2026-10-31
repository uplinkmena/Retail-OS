<template>
  <div class="sh">
    <header class="sh-top">
      <router-link :to="`/s/${slug}`" class="sh-brand">
        <img v-if="shop?.branding?.logo_url" :src="shop.branding.logo_url" alt="" class="sh-logo" />
        <span v-else class="sh-mono" aria-hidden="true">{{ (shop?.name || '?').charAt(0) }}</span>
        <span class="sh-name truncate">{{ shop?.name }}</span>
      </router-link>
      <div class="grow"></div>
      <UiMenu v-if="shopper" :items="menu" align="end">
        <template #trigger>
          <button type="button" class="sh-icon" :aria-label="$t('حسابي')"><UiIcon name="user" :size="20" /></button>
        </template>
      </UiMenu>
      <router-link v-else :to="`/s/${slug}/login`" class="sh-icon" :aria-label="$t('تسجيل الدخول')"><UiIcon name="user" :size="20" /></router-link>
      <router-link :to="`/s/${slug}/cart`" class="sh-icon" :aria-label="$t('السلة')">
        <UiIcon name="cart" :size="20" />
        <span v-if="count" class="sh-dot num">{{ count }}</span>
      </router-link>
    </header>

    <UiAlert v-if="shop && !shop.accepting" tone="warning" class="sh-closed">{{ $t('مش بنستقبل طلبات دلوقتي.') }}</UiAlert>

    <main class="sh-main"><slot /></main>

    <footer class="sh-foot">
      <span class="caption t-3">{{ shop?.name }}</span>
      <span class="caption t-3 brand-line"><BrandMark :size="16" />{{ $t('بواسطة UPLINKO Retail OS') }}</span>
    </footer>
  </div>
</template>
<script setup lang="ts">
import { computed, onMounted, watch } from 'vue';
import { useRouter } from 'vue-router';
import { UiAlert, UiIcon, UiMenu, toast } from '../ui';
import { api } from '../api';
import BrandMark from '../shell/BrandMark.vue';
import { t } from '../i18n';
import { count, shop, shopper, signedOut, slug } from './store';

const router = useRouter();
/** Everything that belongs to the person rather than to the shop, in one place a thumb can reach. */
const menu = computed(() => [
  { label: t('طلباتي'), icon: 'receipt', action: () => router.push(`/s/${slug.value}/orders`) },
  ...(shop.value?.loyalty || shop.value?.promotions || shop.value?.referrals
    ? [{ label: t('مكافآتي'), icon: 'gift', action: () => router.push(`/s/${slug.value}/rewards`) }] : []),
  ...(shop.value?.appointments
    ? [{ label: t('حجوزاتي'), icon: 'calendar', action: () => router.push(`/s/${slug.value}/book`) }] : []),
  ...(shop.value?.sports
    ? [{ label: t('كارنيهي وحجوزاتي'), icon: 'qr', action: () => router.push(`/s/${slug.value}/sports?tab=mine`) }] : []),
  ...(shop.value?.events
    ? [{ label: t('حجوزات القاعة'), icon: 'calendar', action: () => router.push(`/s/${slug.value}/events?tab=mine`) }] : []),
  ...(shop.value?.books
    ? [{ label: t('طلبات المدرسة'), icon: 'book', action: () => router.push(`/s/${slug.value}/lists?tab=mine`) }] : []),
  ...(shop.value?.workshop
    ? [{ label: shop.value?.tailor ? t('طلبياتي') : shop.value?.press ? t('طلباتي') : t('شغلاناتي'), icon: shop.value?.tailor ? 'scissors' : shop.value?.press ? 'printer' : 'tool', action: () => router.push(`/s/${slug.value}/jobs?tab=mine`) }] : []),
  ...(shop.value?.tailor
    ? [{ label: t('مقاساتي'), icon: 'ruler', action: () => router.push(`/s/${slug.value}/jobs?tab=sizes`) }] : []),
  ...(shop.value?.parts
    ? [{ label: t('طلبات القطع'), icon: 'car', action: () => router.push(`/s/${slug.value}/parts?tab=mine`) }] : []),
  ...(shop.value?.vet
    ? [{ label: t('حيواناتي'), icon: 'paw', action: () => router.push(`/s/${slug.value}/pets`) }] : []),
  ...(shop.value?.perfume
    ? [{ label: t('تركيباتي'), icon: 'sparkle', action: () => router.push(`/s/${slug.value}/perfumes?tab=mine`) }] : []),
  ...(shop.value?.laundry
    ? [{ label: t('هدومي'), icon: 'shirt', action: () => router.push(`/s/${slug.value}/laundry?tab=mine`) }] : []),
  ...(shop.value?.rental
    ? [{ label: t('حجوزات التأجير'), icon: 'shirt', action: () => router.push(`/s/${slug.value}/rental?tab=mine`) }] : []),
  ...(shop.value?.payments
    ? [{ label: t('مدفوعاتي'), icon: 'wallet', action: () => router.push(`/s/${slug.value}/pay`) }] : []),
  ...(shop.value?.recurring
    ? [{ label: t('السلة الأسبوعية'), icon: 'refresh', action: () => router.push(`/s/${slug.value}/basket`) }] : []),
  ...(shop.value?.requests || shop.value?.back_in_stock
    ? [{ label: t('كلمنا'), icon: 'message', action: () => router.push(`/s/${slug.value}/ask`) }] : []),
  { sep: true },
  { label: t('خروج'), icon: 'logout', danger: true, action: signOut },
]);
async function signOut() {
  try { await api.post(`/api/v1/shop/${slug.value}/logout`, {}); } catch { /* the cookie goes either way */ }
  signedOut();
  toast.success(t('خرجت من حسابك'));
  router.push(`/s/${slug.value}`);
}

/**
 * Two things make this a shop on a phone rather than a page about one: a manifest carrying the store's own
 * name and colours, so "add to home screen" installs *that* shop, and a service worker that keeps the app
 * itself available on a weak connection. Neither caches a price or an order — those always come from the server.
 */
function linkManifest() {
  if (!slug.value) return;
  const href = `/api/v1/shop/${encodeURIComponent(slug.value)}/manifest.webmanifest`;
  let el = document.querySelector('link[rel="manifest"]') as HTMLLinkElement | null;
  if (!el) { el = document.createElement('link'); el.rel = 'manifest'; document.head.appendChild(el); }
  el.href = href;
  const brand = shop.value?.branding?.brand;
  if (brand) document.querySelector('meta[name="theme-color"]')?.setAttribute('content', brand);
}
onMounted(() => {
  linkManifest();
  if ('serviceWorker' in navigator) navigator.serviceWorker.register('/sw.js').catch(() => undefined);
});
watch(() => shop.value?.slug, linkManifest);
</script>
<style>
.sh{min-height:100vh;display:flex;flex-direction:column;background:var(--ground);color:var(--ink)}
.sh-top{position:sticky;top:0;z-index:20;display:flex;align-items:center;gap:10px;padding:10px 16px;background:var(--tile);border-bottom:1px solid var(--line)}
.sh-brand{display:flex;align-items:center;gap:10px;min-width:0;color:var(--ink);text-decoration:none}
.sh-logo{width:36px;height:36px;border-radius:var(--r-2);object-fit:contain;background:var(--tile-2)}
.sh-mono{width:36px;height:36px;flex:none;border-radius:var(--r-2);display:grid;place-items:center;background:var(--brand);color:var(--brand-ink);font-family:var(--display);font-weight:700}
.sh-name{font-size:17px;font-weight:700;font-family:var(--display)}
.sh-icon{position:relative;width:40px;height:40px;display:grid;place-items:center;border-radius:var(--r-2);color:var(--ink-2)}
.sh-icon:hover{background:var(--tile-2);color:var(--ink)}
.sh-dot{position:absolute;top:2px;inset-inline-end:2px;min-width:17px;height:17px;padding:0 4px;border-radius:999px;background:var(--brand);color:var(--brand-ink);font-size:10px;font-weight:700;display:grid;place-items:center;line-height:1}
.sh-closed{margin:12px 16px 0}
.sh-main{flex:1;width:100%;max-width:720px;margin:0 auto;padding:16px}
.sh-foot{display:flex;justify-content:space-between;gap:12px;padding:16px;border-top:1px solid var(--line)}
/* the shop is a phone screen first: everything below is written for a thumb */
.sh-card{display:flex;gap:12px;padding:12px;background:var(--tile);border:1px solid var(--line);border-radius:var(--r-3)}
.sh-steps{display:flex;flex-direction:column;gap:0}
.sh-step{display:flex;gap:12px;align-items:flex-start;padding:10px 0}
.sh-step i{flex:none;width:12px;height:12px;margin-top:5px;border-radius:50%;background:var(--line-strong)}
.sh-step.on i{background:var(--brand)}
.sh-step.on strong{color:var(--ink)}
.sh-step strong{color:var(--ink-3);font-size:var(--fs-sm)}
.sh-qty{display:flex;align-items:center;gap:8px}
.sh-qty button{width:36px;height:36px;border-radius:50%;border:1.5px solid var(--line-strong);background:var(--tile);color:var(--ink);font-size:18px}
.sh-bar{position:sticky;bottom:0;display:flex;gap:10px;align-items:center;padding:12px 0;background:var(--ground)}
</style>
