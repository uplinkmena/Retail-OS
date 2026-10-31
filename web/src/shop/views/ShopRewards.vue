<template>
  <div class="stack lg">
    <UiSkeleton v-if="loading" :lines="8" />
    <template v-else>
      <!-- what the points are worth, said as money, because that is the question -->
      <section v-if="loy?.enabled" class="sh-points">
        <span class="caption">{{ $t('رصيدك') }}</span>
        <strong class="sh-points-num num">{{ fmtNum(loy.points) }}</strong>
        <span class="sm">{{ $t('نقطة = {0}', [fmtMoney(loy.value, currency)]) }}</span>
        <span v-if="loy.tier" class="sh-tier">{{ loy.tier.name }}<template v-if="loy.tier.discount_pct"> · {{ $t('خصم {0}%', [loy.tier.discount_pct]) }}</template></span>
      </section>

      <UiAlert v-if="loy?.enabled" tone="info">
        {{ loy.points >= loy.min_redeem
          ? $t('تقدر تستبدلها عندنا: قول للكاشير إنك عايز تستخدم نقطك.')
          : $t('أقل استبدال {0} نقطة. لسه قدامك {1}.', [loy.min_redeem, fmtNum(Math.max(0, loy.min_redeem - loy.points))]) }}
      </UiAlert>

      <div v-if="loy?.next_tier" class="sh-card stack sm-gap">
        <strong class="sm">{{ $t('المستوى الجاي: {0}', [loy.next_tier.name]) }}</strong>
        <span class="caption t-3">{{ $t('فاضل {0} نقطة', [fmtNum(loy.next_tier.points_away)]) }}</span>
      </div>

      <!-- my coupons -->
      <section v-if="coupons.length" class="stack sm-gap">
        <h2 class="sm">{{ $t('كوبوناتي') }}</h2>
        <div v-for="c in coupons" :key="c.code" class="sh-coupon">
          <UiCopy :value="c.code" />
          <span class="grow sm">{{ c.name || (c.kind === 'percent' ? $t('خصم {0}%', [c.value]) : $t('خصم {0}', [fmtMoney(c.value, currency)])) }}</span>
          <span class="caption t-3">{{ c.ends_at ? $t('لحد {0}', [fmtDate(c.ends_at)]) : $t('مفتوح') }}</span>
        </div>
      </section>

      <!-- invite a friend -->
      <section v-if="ref_?.enabled" class="stack sm-gap">
        <h2 class="sm">{{ $t('اعزم صاحبك') }}</h2>
        <div class="sh-card stack sm-gap">
          <div class="row between">
            <strong class="mono ltr sh-code">{{ ref_.code }}</strong>
            <UiButton size="sm" variant="ghost" icon="copy" :aria-label="$t('نسخ')" @click="copyCode" />
          </div>
          <span class="caption t-3">{{ $t('هو ياخد {0} نقطة، وإنت تاخد {1} نقطة أول ما يشتري.', [ref_.referee_points, ref_.referrer_points]) }}</span>
          <div class="row">
            <UiButton icon="send" @click="share">{{ $t('ابعت الدعوة') }}</UiButton>
            <span class="caption t-3">{{ $t('عزمت {0} · اتحسبوا {1}', [ref_.invited, ref_.rewarded]) }}</span>
          </div>
        </div>
        <div v-if="!ref_.rewarded && !usedCode" class="sh-card stack sm-gap">
          <strong class="sm">{{ $t('معاك كود صاحبك؟') }}</strong>
          <div class="row">
            <UiInput v-model="friendCode" class="grow ltr" :placeholder="$t('اكتب الكود')" @enter="useCode" />
            <UiButton :loading="busy" @click="useCode">{{ $t('استخدمه') }}</UiButton>
          </div>
          <span class="caption t-3">{{ $t('بيتحسب قبل أول شراء بس.') }}</span>
        </div>
      </section>

      <!-- the ledger, so nobody has to take our word for the balance -->
      <section v-if="loy?.entries?.length" class="stack sm-gap">
        <h2 class="sm">{{ $t('حركة النقط') }}</h2>
        <div v-for="(e, i) in loy.entries" :key="i" class="sh-move">
          <span class="grow stack" style="gap:2px">
            <strong class="sm">{{ KINDS[e.kind] || e.kind }}</strong>
            <span class="caption t-3">{{ fmtRel(e.at) }}<template v-if="e.note"> · {{ e.note }}</template></span>
          </span>
          <strong class="num" :class="Number(e.points) > 0 ? 't-ok' : 't-bad'">{{ Number(e.points) > 0 ? '+' : '−' }}{{ fmtNum(Math.abs(Number(e.points))) }}</strong>
        </div>
      </section>

      <UiEmpty v-if="!loy?.enabled && !coupons.length && !ref_?.enabled" icon="gift" :title="$t('مفيش مكافآت لسه')" :text="$t('برنامج النقط لسه مش شغّال هنا.')" />
    </template>
  </div>
</template>
<script setup lang="ts">
import { computed, ref } from 'vue';
import { UiAlert, UiButton, UiCopy, UiEmpty, UiInput, UiSkeleton, fmtDate, fmtMoney, fmtNum, fmtRel, toast } from '../../ui';
import { api, errText } from '../../api';
import { shop, shopper, slug } from '../store';
import { t } from '../../i18n';

/**
 * The customer's own page about what the shop owes them: points, tier, coupons and an invite code.
 *
 * Spending the points happens at the counter in this release, so the page says so plainly rather than
 * offering a button that would not work yet.
 */
const loy = ref<any>(null); const coupons = ref<any[]>([]); const ref_ = ref<any>(null);
const loading = ref(true); const busy = ref(false);
const friendCode = ref(''); const usedCode = ref(false);
const currency = computed(() => shop.value?.currency || 'EGP');

const KINDS: Record<string, string> = {
  earn: t('كسب من فاتورة'), redeem: t('استبدال'), reward: t('هدية من {place}'), referral: t('دعوة صاحب'),
  expire: t('انتهت صلاحيتها'), adjust: t('تسوية'), reverse: t('رجوع بعد مرتجع'),
};

async function load() {
  loading.value = true;
  const base = `/api/v1/shop/${slug.value}`;
  // each block is optional: a shop that switched one off should not blank the whole page
  const [a, b, c] = await Promise.allSettled([api.get(`${base}/loyalty`), api.get(`${base}/coupons`), api.get(`${base}/referral`)]);
  if (a.status === 'fulfilled') loy.value = a.value;
  if (b.status === 'fulfilled') coupons.value = b.value.items;
  if (c.status === 'fulfilled') ref_.value = c.value;
  loading.value = false;
}

async function useCode() {
  const code = friendCode.value.trim();
  if (!code) return;
  busy.value = true;
  try {
    await api.post(`/api/v1/shop/${slug.value}/referral/use`, { code });
    usedCode.value = true;
    toast.success(t('تمام — هتاخد نقطك أول ما تشتري.'));
  } catch (e) { toast.error(errText(e)); } finally { busy.value = false; }
}

async function copyCode() {
  try { await navigator.clipboard.writeText(ref_.value.code); toast.success(t('اتنسخ')); }
  catch { toast.error(t('مقدرش ينسخ — اكتبه بإيدك')); }
}

async function share() {
  const text = ref_.value?.share || '';
  const url = `${location.origin}/s/${slug.value}`;
  try {
    if (navigator.share) await navigator.share({ title: shop.value?.name, text, url });
    else { await navigator.clipboard.writeText(`${text}\n${url}`); toast.success(t('اتنسخت — ابعتها لصاحبك')); }
  } catch { /* the person changed their mind; that is not an error */ }
}

if (shopper.value) load(); else loading.value = false;
</script>
<style>
.sh-points{display:flex;flex-direction:column;align-items:center;gap:4px;padding:22px 16px;border-radius:var(--r-3);background:var(--brand);color:var(--brand-ink);text-align:center}
.sh-points-num{font-family:var(--display);font-size:44px;line-height:1.05}
.sh-tier{margin-top:6px;padding:4px 12px;border-radius:999px;border:1px solid color-mix(in srgb,var(--brand-ink) 45%,transparent);font-size:var(--fs-caption)}
.sh-coupon{display:flex;align-items:center;gap:10px;padding:12px;border:1px dashed var(--line-strong);border-radius:var(--r-3);background:var(--tile)}
.sh-code{font-size:22px;letter-spacing:.08em}
.sh-move{display:flex;align-items:center;gap:10px;padding:10px 0;border-bottom:1px solid var(--line)}
.sh-move:last-child{border-bottom:0}
</style>
