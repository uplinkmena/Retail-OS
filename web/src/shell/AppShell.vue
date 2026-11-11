<template>
  <div class="shell" :class="{ 'nav-open': navOpen, rail }">
    <aside class="side" :aria-label="$t('القائمة الرئيسية')">
      <router-link to="/" class="side-brand" @click="navOpen = false">
        <img v-if="logo" :src="logo" alt="" class="side-logo" />
        <span v-else class="side-mono" aria-hidden="true">{{ monogram }}</span>
        <span class="side-brand-text"><strong class="truncate">{{ me?.tenant.name }}</strong><span class="caption t-3 truncate">{{ me?.tenant.template_name }}</span></span>
      </router-link>
      <nav class="side-nav">
        <template v-for="(g, gi) in shownGroups" :key="g.label">
          <button type="button" class="side-group" :aria-expanded="rail ? undefined : groupOpen(g, gi)" :tabindex="rail ? -1 : undefined" :aria-hidden="rail ? 'true' : undefined" @click="!rail && toggleGroup(g, gi)">
            <span class="grow">{{ g.label }}</span><UiIcon name="chevron-down" :size="14" class="side-chev" />
          </button>
          <div v-show="rail || groupOpen(g, gi)" class="side-items">
            <router-link v-for="it in g.items" :key="it.to" :to="it.to" class="side-link" :class="{ on: isOn(it.to) }" :aria-current="isOn(it.to) ? 'page' : undefined" :aria-label="rail ? it.label : undefined" :title="rail ? it.label : undefined" @click="navOpen = false">
              <UiIcon :name="it.icon" :size="18" /><span class="truncate">{{ it.label }}</span>
            </router-link>
          </div>
        </template>
      </nav>
      <div class="side-foot">
        <router-link to="/account" class="side-user" @click="navOpen = false">
          <span class="side-avatar" aria-hidden="true">{{ initials }}</span>
          <span class="side-user-text"><strong class="truncate">{{ me?.user.name }}</strong><span class="caption t-3 truncate">{{ roleNames }}</span></span>
        </router-link>
        <button class="side-icon-btn rail-btn" type="button" :aria-label="rail ? $t('وسّع القائمة') : $t('صغّر القائمة')" :title="rail ? $t('وسّع القائمة') : $t('صغّر القائمة')" :aria-pressed="rail" @click="toggleRail"><UiIcon name="sidebar" :size="18" class="rail-ic" /></button>
        <button class="side-icon-btn" type="button" :aria-label="$t('تسجيل الخروج')" :title="$t('تسجيل الخروج')" @click="logout"><UiIcon name="logout" :size="18" /></button>
      </div>
    </aside>
    <div class="side-scrim" @click="navOpen = false"></div>

    <div class="main">
      <header class="top">
        <button class="side-icon-btn menu-btn" type="button" :aria-label="$t('القائمة')" @click="navOpen = true"><UiIcon name="menu" :size="20" /></button>
        <button class="top-search" type="button" @click="cmdOpen = true"><UiIcon name="search" :size="16" /><span>{{ $t('ابحث أو انتقل…') }}</span><kbd>Ctrl K</kbd></button>
        <div class="grow"></div>
        <router-link v-if="posCta" to="/pos" class="ui-btn primary top-cta"><UiIcon name="cash" :size="16" /><span>{{ $t('الكاشير') }}</span></router-link>
        <a v-if="me?.trial && !me.trial.locked" class="top-chip trial-chip" :class="{ soon: (me.trial.days_left ?? 99) <= 3 }" :href="me.trial.subscribe_url || undefined" target="_blank" rel="noopener"
          :title="$t('اشترك قبل ما التجربة تخلص')"><UiIcon name="clock" :size="14" />{{ (me.trial.days_left ?? 0) <= 0 ? $t('التجربة بتخلص النهارده') : $t('تجربة مجانية — باقي {0} يوم', [me.trial.days_left]) }}</a>
        <router-link v-if="me?.update?.ready" to="/settings/updates" class="top-chip upd-chip" :title="$t('نسخة جديدة من البرنامج جاهزة تتركّب')"><UiIcon name="download" :size="14" />{{ $t('تحديث جاهز') }}</router-link>
        <span v-if="branchLabel" class="top-chip" :title="$t('الفروع المتاحة لك')"><UiIcon name="pin" :size="14" />{{ branchLabel }}</span>
        <NotificationBell />
        <button class="side-icon-btn lang-btn" type="button" :aria-label="locale === 'ar' ? 'English' : 'العربية'" :title="locale === 'ar' ? 'English' : 'العربية'" @click="toggleLang">{{ locale === 'ar' ? 'EN' : 'ع' }}</button>
        <button class="side-icon-btn" type="button" :aria-label="$t('تبديل الوضع الفاتح والداكن')" :title="modeTitle" @click="cycleMode"><UiIcon :name="theme.resolved === 'dark' ? 'moon' : 'sun'" :size="18" /></button>
      </header>
      <main class="content" id="main">
        <!-- the Windows program's licence: ending within a week, ended, or stopped on this PC (src/modules/platform/license-routes.ts) -->
        <div v-if="licSay" class="lic-bar" :class="me?.license?.tone" role="status">
          <UiIcon :name="me?.license?.tone === 'danger' ? 'alert' : 'clock'" :size="16" />
          <span class="grow">{{ licSay }}</span>
          <router-link v-if="me?.user?.is_owner" to="/settings/license" class="lic-bar-link">{{ $t('الترخيص') }}</router-link>
          <button v-if="me?.license?.tone === 'warning'" type="button" class="lic-bar-x" :aria-label="$t('اقفل')" @click="hideLic"><UiIcon name="x" :size="14" /></button>
        </div>
        <nav v-if="crumb" class="crumbs" :aria-label="$t('مسار الصفحة')"><span>{{ crumb.group }}</span><UiIcon name="chevron" :size="12" class="crumb-sep" /><router-link :to="crumb.to">{{ crumb.label }}</router-link></nav>
        <slot />
      </main>
      <footer class="foot caption t-3"><span class="brand-line"><BrandMark :size="18" /><span class="ltr">{{ brand.name }}</span></span><a v-if="me?.edition === 'desktop' && me?.user?.is_owner" class="foot-link" href="/api/v1/support/report" download>{{ $t('ابعت تقرير للدعم') }}</a><span class="num ltr">v{{ me?.version }}</span></footer>
    </div>
    <UiCommand :open="cmdOpen" :commands="commands" @close="cmdOpen = false" />
  </div>
</template>
<script setup lang="ts">
import { computed, onMounted, onUnmounted, ref } from 'vue';
import { useRoute, useRouter } from 'vue-router';
import { UiIcon, UiCommand } from '../ui';
import NotificationBell from './NotificationBell.vue';
import { licenseBarHidden, hideLicenseBar } from './license-bar';
import BrandMark from './BrandMark.vue';
import { brand } from '../brand';
import { api } from '../api';
import { me, can, hasModule } from '../app/session';
import { watchKeptSales } from '../app/pos/offline';
import { theme, applyTheme } from '../theme';
import { t, locale, switchLocale } from '../i18n';
import { useMenu } from './menu';

const route = useRoute();
/** the licence sentence at the top: a warning (ending soon) may be closed for the day; an ended or stopped licence stays */
const licHidden = ref(licenseBarHidden());
// (the «الترخيص» page says it itself, once)
const licSay = computed(() => { const l = me.value?.license; if (!l?.say || route.path === '/settings/license') return ''; return l.tone === 'warning' && licHidden.value ? '' : l.say; });
function hideLic() { hideLicenseBar(); licHidden.value = true; }
 const router = useRouter();
const navOpen = ref(false); const cmdOpen = ref(false);
const logo = computed(() => me.value?.tenant.branding?.logo_url);
const monogram = computed(() => (me.value?.tenant.name || 'U').trim().charAt(0));
const initials = computed(() => (me.value?.user.name || '').split(/\s+/).slice(0, 2).map((w: string) => w.charAt(0)).join(''));
const roleNames = computed(() => (me.value?.user.roles || []).map((r: any) => r.name).join('، '));
const branchLabel = computed(() => { const b = me.value?.branches || []; if (me.value?.user.all_branches) return b.length > 1 ? t('كل الفروع ({0})', [b.length]) : b[0]?.name; return b.map((x: any) => x.name).join('، '); });

const { tradeGroups, groups } = useMenu();
/** Only the most specific matching link lights up, so /stock/adjustments does not also highlight /stock. */
const active = computed(() => {
  const all = groups.value.flatMap((g) => g.items).map((i) => i.to);
  const hits = all.filter((to) => (to === '/' ? route.path === '/' : route.path === to || route.path.startsWith(to + '/')));
  return hits.sort((a, b) => b.length - a.length)[0] || '';
});
const isOn = (to: string) => active.value === to;
/** Groups fold away: the first two and the one you are in stay open; what you open or close is remembered. */
const shownGroups = computed(() => groups.value.filter((g) => g.items.length));
const NAV_KEY = 'ros.nav.groups';
/** The sidebar can fold to a rail of icons (a wide screen is for the work, not the menu); the choice is the device's own. */
const RAIL_KEY = 'ros.nav.rail';
const rail = ref((() => { try { return localStorage.getItem(RAIL_KEY) === '1'; } catch { return false; } })());
function toggleRail() { rail.value = !rail.value; try { localStorage.setItem(RAIL_KEY, rail.value ? '1' : '0'); } catch { /* private mode */ } }
/** Where you are, as a path: «المتجر › المنتجات والخدمات». Only for pages the menu knows. */
const crumb = computed(() => { const to = active.value; if (!to || to === '/') return null; for (const g of shownGroups.value) { const it = g.items.find((i: any) => i.to === to); if (it) return { group: g.label, label: it.label, to }; } return null; });
/** The till is one click from anywhere, since it is what the shop is for. */
const posCta = computed(() => hasModule('pos') && can('pos.sell') && route.path !== '/pos');
const navState = ref<Record<string, boolean>>((() => { try { return JSON.parse(localStorage.getItem(NAV_KEY) || '{}'); } catch { return {}; } })());
const navKeyOf = (g: any) => g.items[0]?.to || g.label;
const groupOpen = (g: any, i: number) => g.items.some((it: any) => isOn(it.to)) || (navKeyOf(g) in navState.value ? navState.value[navKeyOf(g)] : i < 2);
function toggleGroup(g: any, i: number) {
  navState.value = { ...navState.value, [navKeyOf(g)]: !groupOpen(g, i) };
  try { localStorage.setItem(NAV_KEY, JSON.stringify(navState.value)); } catch { /* private mode */ }
}
const commands = computed(() => [
  // (a page hidden from the menu is still found here)
  { label: t('انتقال'), items: tradeGroups.value.flatMap((g) => g.items).map((i) => ({ id: i.to, label: i.label, icon: i.icon, action: () => router.push(i.to) })) },
  { label: t('إجراءات'), items: [
    ...(can('product.manage') ? [{ id: 'new-product', label: t('إضافة صنف'), icon: 'plus', action: () => router.push('/products/new') }] : []),
    ...(can('pos.sell') && hasModule('pos') ? [{ id: 'sell', label: t('افتح الكاشير'), icon: 'cash', action: () => router.push('/pos') }] : []),
    ...(can('inventory.adjust') && hasModule('inventory') ? [{ id: 'receive', label: t('استلام بضاعة'), icon: 'download', action: () => router.push({ path: '/stock/adjustments/new', query: { kind: 'receive' } }) }] : []),
    ...(can('inventory.count') && hasModule('inventory') ? [{ id: 'new-count', label: t('جرد جديد'), icon: 'clock', action: () => router.push('/stock/counts') }] : []),
    ...(can('order.manage') && hasModule('online_store') ? [{ id: 'new-order', label: t('طلب بالتليفون'), icon: 'cart', action: () => router.push('/orders/new') }] : []),
    ...(can('whatsapp.manage') && hasModule('whatsapp') ? [{ id: 'wa', label: t('اربط الواتساب'), icon: 'whatsapp', action: () => router.push('/settings/whatsapp') }] : []),
    ...(can('user.manage') ? [{ id: 'new-staff', label: t('إضافة موظف'), icon: 'plus', action: () => router.push({ path: '/staff', query: { new: '1' } }) }] : []),
    ...(can('branch.manage') ? [{ id: 'new-branch', label: t('إضافة فرع'), icon: 'plus', action: () => router.push({ path: '/branches', query: { new: '1' } }) }] : []),
    { id: 'password', label: t('تغيير كلمة المرور'), icon: 'lock', action: () => router.push('/account') },
    { id: 'logout', label: t('تسجيل الخروج'), icon: 'logout', action: logout },
  ] },
]);
const modeTitle = computed(() => ({ light: t('الوضع: فاتح'), dark: t('الوضع: داكن'), auto: t('الوضع: حسب الجهاز') } as any)[theme.mode]);
async function cycleMode() {
  const next = theme.mode === 'light' ? 'dark' : theme.mode === 'dark' ? 'auto' : 'light';
  applyTheme({ mode: next });
  api.put('/api/v1/me/preferences', { mode: next }).catch(() => undefined);
}
function toggleLang() { const next = locale.value === 'ar' ? 'en' : 'ar'; api.put('/api/v1/me/preferences', { locale: next }).catch(() => undefined).finally(() => switchLocale(next)); }
async function logout() { await api.post('/api/v1/auth/logout').catch(() => undefined); me.value = null; router.push('/login'); }
const onKey = (e: KeyboardEvent) => { if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'k') { e.preventDefault(); cmdOpen.value = true; } };
onMounted(() => document.addEventListener('keydown', onKey));
// the Windows program: sales kept on the PC while the system was away go in by themselves from any screen (a power cut left one
// waiting until somebody opened the till, and the day's figures were short meanwhile)
let stopKept: (() => void) | null = null;
onMounted(async () => { if (me.value?.edition === 'desktop') stopKept = await watchKeptSales().catch(() => null); });
onUnmounted(() => stopKept?.());
onUnmounted(() => document.removeEventListener('keydown', onKey));
</script>
<style>
.shell{display:flex;min-height:100vh}
.side{position:sticky;top:0;height:100vh;width:var(--side-w);flex:none;display:flex;flex-direction:column;background:var(--side-bg);color:var(--side-ink);border-inline-end:1px solid var(--side-line);z-index:var(--z-drawer)}
.side-brand{display:flex;align-items:center;gap:12px;padding:16px;border-bottom:1px solid var(--side-line);color:var(--side-ink);text-decoration:none!important}
.side-brand .t-3{color:var(--side-ink-3)}
.side-logo{width:40px;height:40px;border-radius:var(--r-2);object-fit:contain;background:#fff}
.side-mono{width:40px;height:40px;flex:none;border-radius:var(--r-2);display:grid;place-items:center;background:var(--brand);color:var(--brand-ink);font-family:var(--display);font-weight:700;font-size:19px}
.side-brand-text{display:flex;flex-direction:column;min-width:0;line-height:1.35}
.side-nav{flex:1;overflow:auto;padding:8px 10px 16px;display:flex;flex-direction:column;gap:1px;scrollbar-width:thin;scrollbar-color:var(--side-tile) transparent}
.side-group{display:flex;align-items:center;gap:6px;width:100%;margin-top:10px;padding:6px 10px;border-radius:var(--r-1);font-size:11.5px;font-weight:600;color:var(--side-ink-3);letter-spacing:.02em;text-align:start}
.side-group:hover{color:var(--side-ink-2)}
.side-chev{transition:transform var(--t-fast) var(--ease)}
.side-group[aria-expanded="false"] .side-chev{transform:rotate(90deg)}
[dir="ltr"] .side-group[aria-expanded="false"] .side-chev{transform:rotate(-90deg)}
.side-items{display:flex;flex-direction:column;gap:1px}
.side-link{position:relative;display:flex;align-items:center;gap:12px;height:40px;padding:0 12px;border-radius:var(--r-2);color:var(--side-ink-2);font-size:var(--fs-sm);font-weight:500;text-decoration:none!important;transition:background var(--t-fast),color var(--t-fast)}
.side-link:hover{background:var(--side-hover);color:var(--side-ink)}
.side-link.on{background:var(--side-on);color:var(--side-on-ink);font-weight:600}
.side-link.on .ui-icon{color:var(--side-on-icon)}
.side-link.on::before{content:"";position:absolute;inset-inline-start:-10px;top:9px;bottom:9px;width:3px;border-radius:0 3px 3px 0;background:var(--brand)}
[dir="rtl"] .side-link.on::before{border-radius:3px 0 0 3px}
.side-foot{display:flex;align-items:center;gap:6px;padding:10px;border-top:1px solid var(--side-line)}
.side-user{flex:1;min-width:0;display:flex;align-items:center;gap:10px;padding:6px;border-radius:var(--r-2);color:var(--side-ink);text-decoration:none!important}
.side-user:hover{background:var(--side-hover)}
.side-user .t-3{color:var(--side-ink-3)}
.side-avatar{width:34px;height:34px;flex:none;border-radius:50%;display:grid;place-items:center;background:var(--side-tile);font-weight:700;font-size:13px}
.side-user-text{display:flex;flex-direction:column;min-width:0;line-height:1.3;font-size:var(--fs-sm)}
.side .side-icon-btn{color:var(--side-ink-2)}
.side .side-icon-btn:hover{background:var(--side-hover);color:var(--side-ink)}
.side-icon-btn{width:40px;height:40px;flex:none;display:grid;place-items:center;border-radius:var(--r-2);color:var(--ink-2)}
.side-icon-btn:hover{background:var(--tile-2);color:var(--ink)}
.main{flex:1;min-width:0;display:flex;flex-direction:column}
.top{position:sticky;top:0;z-index:var(--z-sticky);height:var(--head-h);display:flex;align-items:center;gap:10px;padding:0 var(--gutter);background:var(--top-bg);backdrop-filter:blur(10px);border-bottom:1px solid var(--line)}
.top-search{display:flex;align-items:center;gap:10px;height:38px;min-width:min(340px,100%);padding:0 12px;border:1px solid var(--line);border-radius:var(--r-2);background:var(--tile);color:var(--ink-3);font-size:var(--fs-sm)}
.top-search:hover{border-color:var(--line-strong)}
.top-search kbd{margin-inline-start:auto}
.top-chip{display:inline-flex;align-items:center;gap:6px;height:30px;padding:0 12px;border-radius:var(--r-pill);background:var(--tile-2);color:var(--ink-2);font-size:var(--fs-caption);max-width:260px;overflow:hidden;white-space:nowrap;text-overflow:ellipsis}
.content{flex:1;width:100%;max-width:var(--content-max);margin:0 auto;padding:24px var(--gutter) 40px}
.foot{display:flex;justify-content:space-between;align-items:center;gap:12px;padding:14px var(--gutter);border-top:1px solid var(--line)}
.foot-link{display:inline-flex;align-items:center;min-height:24px;color:var(--ink-2);text-decoration:underline;text-underline-offset:3px}
.foot-link:hover{color:var(--ink)}
@media (pointer:coarse){.foot-link{min-height:44px}}
.menu-btn{display:none}
.lang-btn{font-weight:700;font-size:13px;font-family:var(--font)}
.side-scrim{display:none}
/* the rail: icons only, groups become hairlines, names move into tooltips (a wide screen only: the phone's menu is a drawer with words) */
@media (min-width:901px){
.rail-btn .rail-ic{transition:transform var(--t-fast) var(--ease)}
[dir="ltr"] .rail-btn .rail-ic{transform:scaleX(-1)}
.shell.rail{--side-w:72px}
.shell.rail .side-brand{justify-content:center;padding:14px 0}
.shell.rail .side-brand-text,.shell.rail .side-user-text,.shell.rail .side-link .truncate,.shell.rail .side-group > *{display:none}
.shell.rail .side-group{height:1px;margin:10px 16px 8px;padding:0;background:var(--side-line);pointer-events:none;border-radius:0}
.shell.rail .side-group:first-child{display:none}
.shell.rail .side-nav{padding:8px 0 16px;align-items:center}
.shell.rail .side-items{align-items:center;width:100%}
.shell.rail .side-link{justify-content:center;padding:0;width:44px;height:44px;margin:1px auto}
.shell.rail .side-link.on::before{inset-inline-start:-14px;top:11px;bottom:11px}
.shell.rail .side-foot{flex-direction:column;align-items:center;padding:10px 0}
.shell.rail .side-user{flex:none;padding:4px}
}
.top-cta{gap:8px;padding:0 14px}
.crumbs{display:flex;align-items:center;gap:6px;margin:0 0 14px;font-size:var(--fs-caption);color:var(--ink-3)}
.crumbs a{color:var(--ink-2);font-weight:500;min-height:24px;display:inline-flex;align-items:center}
.crumbs a:hover{color:var(--ink);text-decoration:none}
.crumb-sep{transform:rotate(180deg);opacity:.7}
/* on a phone the title is right there and the menu drawer shows the path; on a touch tablet the link is a full-size target */
@media (max-width:640px){.crumbs{display:none}}
@media (pointer:coarse){.crumbs a{min-height:44px;display:inline-flex;align-items:center}}
[dir="ltr"] .crumb-sep{transform:none}
@media (max-width:900px){
  .side{position:fixed;inset-block:0;inset-inline-start:0;transform:translateX(100%);transition:transform var(--t-base) var(--ease);box-shadow:var(--shadow-pop)}
  [dir="ltr"] .side{transform:translateX(-100%)}
  .shell.nav-open .side{transform:none}
  .shell.nav-open .side-scrim{display:block;position:fixed;inset:0;background:var(--scrim);z-index:calc(var(--z-drawer) - 1)}
  .menu-btn{display:grid}
  .top-search{min-width:0;flex:1}
  .top-search span,.top-search kbd{display:none}
  .top-chip{display:none}
  .rail-btn{display:none}
}
@media (max-width:600px){.top-cta span{display:none}.top-cta{padding:0;width:44px}}
.trial-chip{text-decoration:none;color:var(--ink-2)}
.lic-bar{display:flex;align-items:center;gap:10px;margin:0 0 16px;padding:10px 14px;border-radius:var(--r-2);font-size:var(--fs-sm);font-weight:600;background:var(--warn-soft);color:var(--warn);border:1px solid color-mix(in srgb,var(--warn) 30%,transparent)}
.lic-bar.danger{background:var(--bad-soft);color:var(--bad);border-color:color-mix(in srgb,var(--bad) 30%,transparent)}
.lic-bar-link{color:inherit;text-decoration:underline;text-underline-offset:3px;min-height:44px;display:inline-flex;align-items:center}
.lic-bar-x{display:inline-grid;place-items:center;width:44px;height:44px;margin:-10px -10px -10px 0;border:0;background:none;color:inherit;cursor:pointer}
.upd-chip{text-decoration:none;background:var(--ok-soft);color:var(--ok);font-weight:600}
.trial-chip.soon{background:var(--warn-soft);color:var(--warn);font-weight:600}
</style>
