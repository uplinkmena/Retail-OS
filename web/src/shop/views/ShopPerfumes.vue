<template>
  <div class="stack lg">
    <h1 class="sh-h1">{{ $t('ركّب برفانك') }}</h1>
    <div class="se-tabs">
      <button type="button" class="bk-chip" :class="{ on: tab === 'scents' }" @click="tab = 'scents'">{{ $t('الروايح') }}</button>
      <button type="button" class="bk-chip" :class="{ on: tab === 'mine' }" @click="tab = 'mine'">{{ $t('تركيباتي') }}</button>
    </div>

    <UiSkeleton v-if="!d" :lines="6" />
    <template v-else-if="tab === 'scents'">
      <UiInput v-model="q" icon="search" :placeholder="$t('اسم الريحة أو البرفان الأصلي')" :aria-label="$t('بحث')" />
      <div class="sp-chips">
        <button type="button" class="bk-chip" :class="{ on: !gender }" @click="gender = ''">{{ $t('الكل') }}</button>
        <button v-for="(l, k) in GENDER()" :key="k" type="button" class="bk-chip" :class="{ on: gender === k }" @click="gender = k">{{ l }}</button>
      </div>
      <div v-if="families.length > 1" class="sp-chips">
        <button v-for="f in families" :key="f" type="button" class="bk-chip" :class="{ on: family === f }" @click="family = family === f ? '' : f">{{ $t(f) }}</button>
      </div>
      <UiEmpty v-if="!shown.length" icon="sparkle" :title="$t('مفيش روايح بالاسم ده')" />
      <div class="sp-grid">
        <button v-for="s in shown" :key="s.id" type="button" class="sh-card sp-card" @click="open(s)">
          <span class="stack grow" style="gap:2px;min-width:0">
            <strong class="sm">{{ s.name }} <UiIcon v-if="s.popular" name="star" :size="12" /></strong>
            <span v-if="s.inspired_by" class="caption t-3"><bdi>{{ s.inspired_by }}</bdi></span>
            <span class="caption t-2">{{ [s.family && t(s.family), GENDER()[s.gender]].filter(Boolean).join(' · ') }}</span>
          </span>
          <span v-if="from(s) != null" class="stack" style="gap:0;align-items:flex-end"><span class="caption t-3">{{ $t('من') }}</span><strong class="num sm">{{ fmtMoney(from(s), cur) }}</strong></span>
        </button>
      </div>
    </template>

    <template v-else>
      <UiEmpty v-if="!shopper" icon="user" :title="$t('سجّل دخول تشوف تركيباتك')"><UiButton variant="primary" :to="`/s/${slug}/login?next=${encodeURIComponent(`/s/${slug}/perfumes?tab=mine`)}`">{{ $t('دخول') }}</UiButton></UiEmpty>
      <UiSkeleton v-else-if="!mine" :lines="4" />
      <template v-else>
        <UiEmpty v-if="!mine.length" icon="sparkle" :title="$t('لسه ماركّبتش عندنا')" :text="$t('أي برفان تركّبه هيتسجل هنا، وتطلبه تاني بضغطة.')" />
        <div v-for="m in mine" :key="m.id" class="sh-card stack" style="gap:6px">
          <div class="row between"><strong class="sm">{{ m.scent_name }}</strong><UiBadge :tone="m.status === 'request' ? 'warning' : 'success'" dot>{{ m.status === 'request' ? $t('بيتجهز') : $t('اتعمل') }}</UiBadge></div>
          <span class="caption t-2">{{ m.size_ml }} {{ $t('مل') }} · {{ m.level_name }}<template v-if="m.refill"> · {{ $t('تعبئة') }}</template> · {{ stamp(m.created_at) }}</span>
          <div class="row between"><strong class="num sm">{{ fmtMoney(m.price, cur) }}</strong><UiButton v-if="m.status !== 'request' && scentOf(m)" size="sm" icon="refresh" @click="again(m)">{{ $t('اطلبه تاني') }}</UiButton></div>
        </div>
      </template>
    </template>

    <UiModal :open="!!pick" :title="pick?.name || ''" @close="pick = null">
      <div v-if="pick" class="stack">
        <p v-if="pick.notes" class="sm t-2" style="margin:0">{{ pick.notes }}</p>
        <strong class="sm">{{ $t('الحجم') }}</strong>
        <div class="sp-chips">
          <button v-for="z in d.sizes" :key="z.id" type="button" class="bk-chip" :class="{ on: f.size_id === z.id }" @click="f.size_id = z.id">{{ z.ml }} {{ $t('مل') }}</button>
        </div>
        <strong class="sm">{{ $t('التركيز') }}</strong>
        <div class="sp-chips">
          <button v-for="l in d.levels" :key="l.id" type="button" class="bk-chip" :class="{ on: f.level_id === l.id }" :disabled="price(pick, f.size_id, l.id, false) == null" @click="f.level_id = l.id">{{ l.name }}</button>
        </div>
        <span class="caption t-3">{{ $t('كل ما التركيز يعلى، الريحة بتثبت أكتر.') }}</span>
        <UiSwitch v-if="d.refill_discount_pct" v-model="f.refill" :label="$t('هجيب إزازتي (خصم {0}%)', [d.refill_discount_pct])" />
        <UiField :label="$t('ملاحظة (اختياري)')" v-slot="x"><UiInput :id="x.id" v-model="f.notes" :placeholder="$t('مثلًا: هعدّي الساعة 7')" /></UiField>
        <div class="row between sp-total"><span>{{ $t('السعر') }}</span><strong class="num">{{ now == null ? '—' : fmtMoney(now, cur) }}</strong></div>
        <span class="caption t-3">{{ $t('هنجهزه ونكلمك، وتدفع لما تستلم.') }}</span>
      </div>
      <template #footer><UiButton variant="primary" icon="sparkle" block :disabled="now == null" :loading="busy" @click="send">{{ shopper ? $t('جهّزوهالي') : $t('سجّل دخول واطلب') }}</UiButton></template>
    </UiModal>
  </div>
</template>
<script setup lang="ts">
import { computed, onMounted, reactive, ref, watch } from 'vue';
import { useRoute, useRouter } from 'vue-router';
import { UiBadge, UiButton, UiEmpty, UiField, UiIcon, UiInput, UiModal, UiSkeleton, UiSwitch, fmtMoney, toast } from '../../ui';
import { api, errText } from '../../api';
import { shop, shopper, slug } from '../store';
import { t } from '../../i18n';
import { stampIn } from '../../app/bookings';
import '../../app/bookings.css';

/** The perfume shop in the customer's app: every scent with its price by size and strength, «make it for me», and the mixes they had before. */
const route = useRoute(); const router = useRouter();
const cur = computed(() => shop.value?.currency || 'EGP');
const tz = computed(() => shop.value?.timezone || 'Africa/Cairo');
const stamp = (s: any) => (s ? stampIn(s, tz.value) : '');
const GENDER = (): Record<string, string> => ({ men: t('رجالي'), women: t('حريمي'), unisex: t('للاتنين') });
const tab = ref(route.query.tab === 'mine' ? 'mine' : 'scents');
const d = ref<any>(null); const q = ref(''); const gender = ref(''); const family = ref('');
const families = computed(() => (d.value?.families || []).filter((f: string) => d.value.scents.some((s: any) => s.family === f)));
const shown = computed(() => (d.value?.scents || []).filter((s: any) => (!gender.value || s.gender === gender.value || s.gender === 'unisex') && (!family.value || s.family === family.value)
  && (!q.value.trim() || `${s.name} ${s.inspired_by || ''}`.toLowerCase().includes(q.value.trim().toLowerCase()))));

/** The same sum the counter makes: the grid, the scent's surcharge, the refill discount, rounded the shop's way. */
function price(s: any, sizeId: string, levelId: string, refill: boolean): number | null {
  const z = d.value?.sizes.find((x: any) => x.id === sizeId); const base = z?.prices?.[levelId];
  if (base == null || base === '') return null;
  let p = Number(base) * (1 + Number(s.premium_pct || 0) / 100);
  if (refill) p *= 1 - Number(d.value.refill_discount_pct || 0) / 100;
  const step = Number(d.value.round_to || 0);
  return step > 0 ? Math.round(p / step) * step : Math.round(p * 100) / 100;
}
function from(s: any) { const all = d.value.sizes.flatMap((z: any) => d.value.levels.map((l: any) => price(s, z.id, l.id, false))).filter((p: any) => p != null); return all.length ? Math.min(...all) : null; }

const pick = ref<any>(null); const busy = ref(false);
const f = reactive({ size_id: '', level_id: '', refill: false, notes: '' });
const now = computed(() => (pick.value && f.size_id && f.level_id ? price(pick.value, f.size_id, f.level_id, f.refill) : null));
function open(s: any, m?: any) {
  pick.value = s;
  const mid = d.value.sizes.find((z: any) => z.ml === 50) || d.value.sizes[Math.floor(d.value.sizes.length / 2)];
  f.size_id = m?.size_id && d.value.sizes.some((z: any) => z.id === m.size_id) ? m.size_id : mid?.id || '';
  f.level_id = m?.level_id && d.value.levels.some((l: any) => l.id === m.level_id) ? m.level_id : d.value.levels[1]?.id || d.value.levels[0]?.id || '';
  f.refill = !!m?.refill; f.notes = '';
}
const scentOf = (m: any) => d.value?.scents.find((s: any) => s.id === m.scent_id);
function again(m: any) { const s = scentOf(m); if (s) open(s, m); }
async function send() {
  if (!shopper.value) { router.push({ path: `/s/${slug.value}/login`, query: { next: `/s/${slug.value}/perfumes` } }); return; }
  busy.value = true;
  try {
    const r = await api.post(`/api/v1/shop/${slug.value}/perfumes/request`, { scent_id: pick.value.id, size_id: f.size_id, level_id: f.level_id, refill: f.refill, notes: f.notes.trim() || null });
    toast.success(t('طلبك وصل — رقمه {0}. هنكلمك أول ما يجهز.', [r.code])); pick.value = null; tab.value = 'mine';
  } catch (e) { toast.error(errText(e)); } finally { busy.value = false; }
}
const mine = ref<any[] | null>(null);
async function loadMine() { if (!shopper.value) return; mine.value = null; try { mine.value = (await api.get(`/api/v1/shop/${slug.value}/perfumes/mine`)).items; } catch (e) { toast.error(errText(e)); mine.value = []; } }
watch(tab, (v) => { router.replace({ query: v === 'mine' ? { tab: v } : {} }); if (v === 'mine') loadMine(); });
onMounted(async () => {
  try { d.value = await api.get(`/api/v1/shop/${slug.value}/perfumes`); } catch (e) { toast.error(errText(e)); }
  if (tab.value === 'mine') loadMine();
});
</script>
<style>
.sp-chips{display:flex;gap:8px;overflow-x:auto;padding-bottom:2px}
.sp-chips .bk-chip:disabled{opacity:.45}
.sp-grid{display:grid;grid-template-columns:repeat(auto-fill,minmax(min(100%,260px),1fr));gap:10px}
.sp-card{align-items:center;text-align:start;color:var(--ink);cursor:pointer;width:100%}
.sp-card:hover{border-color:var(--line-strong)}
.sp-total{padding-top:8px;border-top:1px solid var(--line);font-size:var(--fs-lg, 18px)}
</style>
