<template>
  <div class="pb" :style="{ '--b': d?.store.brand || '#4F46E5' }" dir="rtl">
    <header class="pb-head">
      <img v-if="d?.store.logo_url" :src="d.store.logo_url" alt="" class="pb-logo" />
      <div class="pb-title"><strong>{{ d?.store.name || '' }}</strong><span>{{ d?.title || $t('أسعار النهارده') }}</span></div>
      <div class="pb-goods" aria-hidden="true"><svg v-for="g in goods" :key="g" viewBox="0 0 32 32" v-html="art?.items[g]"></svg></div>
      <div class="pb-clock num">{{ clock }}</div>
    </header>
    <main class="pb-main">
      <p v-if="err" class="pb-err">{{ err }}</p>
      <section v-for="(grp, gi) in pageGroups" :key="gi + '-' + page" class="pb-group">
        <h2 v-if="grp.name" class="pb-cat">{{ grp.name }}</h2>
        <div class="pb-grid" :class="{ photos: d?.show_photos }">
          <article v-for="i in grp.items" :key="i.id" class="pb-item">
            <img v-if="d?.show_photos && i.image_url" :src="i.image_url" alt="" class="pb-img" loading="lazy" />
            <span class="pb-name">{{ i.name }}</span>
            <span class="pb-price"><b class="num">{{ fmtNum(i.price, 2) }}</b><small>{{ currencyWord }}<template v-if="i.per_unit"> / {{ i.unit }}</template></small></span>
          </article>
        </div>
      </section>
    </main>
    <footer class="pb-foot">
      <span v-if="d?.note" class="pb-note">{{ d.note }}</span>
      <span v-if="pages > 1" class="pb-pages num">{{ page + 1 }} / {{ pages }}</span>
    </footer>
  </div>
</template>
<script setup lang="ts">
import { computed, onBeforeUnmount, onMounted, ref } from 'vue';
import { useRoute } from 'vue-router';
import { fmtNum } from '../../ui';
import { useArt } from '../../ui/decor/art';
import { t } from '../../i18n';

/**
 * «شاشة الأسعار» on a TV: the shop's name and logo, today's prices in big type grouped by category, the goods pictures of its
 * decor, a clock. It reloads every minute, and turns its pages by itself when there are more prices than fit the screen.
 */
const route = useRoute();
const d = ref<any>(null); const err = ref(''); const clock = ref(''); const page = ref(0);
const art = useArt(() => d.value?.store.decor || 'shop');
const goods = computed(() => (art.value ? art.value.floor.slice(0, 3) : []));
const currencyWord = computed(() => (d.value?.store.currency === 'EGP' || !d.value ? t('ج.م') : d.value.store.currency));
const PER_PAGE = computed(() => (d.value?.show_photos ? 12 : 24));
const pages = computed(() => Math.max(1, Math.ceil((d.value?.items.length || 0) / PER_PAGE.value)));
const pageGroups = computed(() => {
  const items = (d.value?.items || []).slice(page.value * PER_PAGE.value, (page.value + 1) * PER_PAGE.value);
  const out: { name: string | null; items: any[] }[] = [];
  for (const i of items) { const last = out[out.length - 1]; if (last && last.name === (i.category || null)) last.items.push(i); else out.push({ name: i.category || null, items: [i] }); }
  return out;
});
async function load() {
  try {
    const r = await fetch(`/api/v1/board/${encodeURIComponent(String(route.params.token))}`, { credentials: 'omit' });
    if (!r.ok) { err.value = r.status === 404 ? t('الشاشة دي اتفصلت. اعمل رابط جديد من «شاشة الأسعار».') : t('مش قادر يوصل للنظام. هيحاول تاني لوحده.'); return; }
    d.value = await r.json(); err.value = '';
    if (page.value >= pages.value) page.value = 0;
  } catch { err.value = t('مش قادر يوصل للنظام. هيحاول تاني لوحده.'); }
}
function tick() { clock.value = new Date().toLocaleTimeString('ar-EG', { hour: 'numeric', minute: '2-digit', timeZone: d.value?.timezone || 'Africa/Cairo' }); }
let a: any, b: any, c: any;
onMounted(() => { load(); tick(); a = setInterval(load, 60000); b = setInterval(tick, 15000); c = setInterval(() => { page.value = (page.value + 1) % pages.value; }, 12000); document.title = t('شاشة الأسعار'); });
onBeforeUnmount(() => { clearInterval(a); clearInterval(b); clearInterval(c); });
</script>
<style>
.pb{position:fixed;inset:0;display:grid;grid-template-rows:auto 1fr auto;background:#0E1116;color:#F5F6F8;font-family:var(--font, system-ui);overflow:hidden}
.pb::before{content:"";position:absolute;inset:0;background:radial-gradient(900px 500px at 85% -10%,color-mix(in srgb,var(--b) 35%,transparent),transparent 70%);pointer-events:none}
.pb-head{position:relative;display:flex;align-items:center;gap:2.2vw;padding:2vh 3vw;border-bottom:4px solid var(--b)}
.pb-logo{height:9vh;width:auto;max-width:14vw;object-fit:contain;background:#fff;border-radius:1vh;padding:.6vh}
.pb-title{display:flex;flex-direction:column;gap:.4vh;flex:1;min-width:0}
.pb-title strong{font-size:4.2vh;line-height:1.1}
.pb-title span{font-size:2.6vh;color:color-mix(in srgb,var(--b) 55%,#fff)}
.pb-goods{display:flex;gap:1vw}
.pb-goods svg{width:7vh;height:7vh}
.pb-clock{font-size:4.4vh;font-weight:700;min-width:12vw;text-align:end}
.pb-main{position:relative;padding:2.4vh 3vw;display:flex;flex-direction:column;gap:2vh;overflow:hidden}
.pb-cat{margin:0;font-size:2.8vh;color:color-mix(in srgb,var(--b) 50%,#fff);border-inline-start:.6vh solid var(--b);padding-inline-start:1vw}
.pb-grid{display:grid;grid-template-columns:repeat(4,minmax(0,1fr));gap:1.6vh 1.4vw}
.pb-grid.photos{grid-template-columns:repeat(4,minmax(0,1fr))}
.pb-grid:not(.photos){grid-template-columns:repeat(3,minmax(0,1fr))}
.pb-item{display:flex;flex-direction:column;gap:.8vh;padding:1.6vh 1.4vw;border-radius:1.4vh;background:rgba(255,255,255,.06);border:1px solid rgba(255,255,255,.08);min-width:0}
.pb-grid:not(.photos) .pb-item{flex-direction:row;align-items:center;justify-content:space-between;gap:1vw}
.pb-img{width:100%;height:16vh;object-fit:cover;border-radius:1vh}
.pb-name{font-size:3vh;font-weight:700;line-height:1.25;overflow:hidden;text-overflow:ellipsis;display:-webkit-box;-webkit-line-clamp:2;-webkit-box-orient:vertical}
.pb-price{display:flex;align-items:baseline;gap:.6vw;white-space:nowrap}
.pb-price b{font-size:5vh;color:#fff;line-height:1}
.pb-price small{font-size:2.2vh;color:rgba(255,255,255,.72)}
.pb-foot{position:relative;display:flex;justify-content:space-between;align-items:center;gap:2vw;padding:1.4vh 3vw;background:var(--b);color:#fff;font-size:2.8vh;font-weight:700;min-height:6vh}
.pb-pages{opacity:.85}
.pb-err{font-size:3vh;color:#FCA5A5}
</style>
