<template>
  <div class="stack lg">
    <h1 class="sh-h1">{{ $t('الورشة') }}</h1>
    <div class="se-tabs" role="tablist">
      <button type="button" role="tab" class="bk-chip" :aria-selected="tab === 'ask'" :class="{ on: tab === 'ask' }" @click="tab = 'ask'">{{ $t('اطلب معاينة') }}</button>
      <button type="button" role="tab" class="bk-chip" :aria-selected="tab === 'mine'" :class="{ on: tab === 'mine' }" @click="tab = 'mine'">{{ $t('شغلاناتي') }}</button>
    </div>

    <template v-if="tab === 'ask'">
      <UiSkeleton v-if="!types" :lines="4" />
      <section v-else class="sh-card stack">
        <div v-if="types.trades.length > 1" class="vci-chips" role="radiogroup" :aria-label="$t('الحرفة')">
          <button v-for="tr in types.trades" :key="tr.key" type="button" role="radio" class="bk-chip" :class="{ on: f.trade === tr.key }" :aria-checked="f.trade === tr.key" @click="f.trade = tr.key; f.item_type_id = ''">{{ tr.ar }}</button>
        </div>
        <UiField :label="$t('عايز إيه؟')" v-slot="x"><UiSelect :id="x.id" v-model="f.item_type_id" :options="[{ value: '', label: $t('حاجة تانية / مش عارف') }, ...types.items.filter((i: any) => i.trade === f.trade).map((i: any) => ({ value: i.id, label: `${i.name} — ${$t('من {0}', [fmtMoney(i.price, cur)])} / ${UNIT()[i.pricing]}` }))]" /></UiField>
        <UiField :label="$t('اوصفه لنا')" v-slot="x"><UiTextarea :id="x.id" v-model="f.text" :rows="3" :placeholder="$t('3 شبابيك سحاب للدور التاني وباب للبلكونة — المقاسات تقريبًا 150 × 120')" /></UiField>
        <UiField :label="$t('العنوان')" :hint="$t('عشان نيجي نعاين')" v-slot="x"><UiInput :id="x.id" v-model="f.address" /></UiField>
        <UiButton variant="primary" icon="check" block :disabled="f.text.trim().length < 2" :loading="busy" @click="ask">{{ shopper ? $t('ابعت الطلب') : $t('سجّل دخول واطلب') }}</UiButton>
        <span class="caption t-3">{{ $t('هنكلّمك نحدد ميعاد المعاينة، وبعدها يوصلك عرض السعر على واتساب. العربون {0}% والباقي عند التسليم.', [types.deposit_pct]) }}</span>
      </section>
    </template>

    <template v-else>
      <UiEmpty v-if="!shopper" icon="user" :title="$t('سجّل دخول تشوف شغلاناتك')"><UiButton variant="primary" :to="`/s/${slug}/login?next=${encodeURIComponent(`/s/${slug}/jobs?tab=mine`)}`">{{ $t('دخول') }}</UiButton></UiEmpty>
      <UiSkeleton v-else-if="!mine" :lines="4" />
      <template v-else>
        <UiEmpty v-if="!mine.length" icon="tool" :title="$t('مفيش شغلانات لسه')" />
        <div v-for="j in mine" :key="j.id" class="sh-card stack" style="gap:8px">
          <div class="row between" style="gap:8px"><strong class="sm">{{ j.title || j.summary || TRADE()[j.trade] }}</strong><UiBadge :tone="STATUS_TONE[j.status]" dot>{{ STATUS()[j.status] }}</UiBadge></div>
          <div v-if="j.status === 'in_progress' && j.stages" class="sj-prog" :aria-label="$t('المرحلة {0} من {1}', [j.stage_no, j.stages])"><span v-for="n in j.stages" :key="n" :class="{ on: n <= (j.stage_no || 0) }"></span></div>
          <span v-if="j.status === 'in_progress'" class="caption t-2">{{ $t('دلوقتي في: {0}', [j.stage]) }}</span>
          <span v-else-if="j.status === 'visit' && j.visit_at" class="caption t-2">{{ $t('المعاينة {0}', [stampIn(j.visit_at, tz)]) }}</span>
          <span v-else-if="j.status === 'quoted'" class="caption t-2">{{ $t('عرض السعر {0} — العربون {1} للبدء', [fmtMoney(j.total, cur), fmtMoney(j.deposit_required, cur)]) }}</span>
          <span v-else-if="j.status === 'ready'" class="caption t-ok">{{ j.install_at ? $t('التركيب {0}', [stampIn(j.install_at, tz)]) : $t('جاهزة — هنتواصل معاك للتركيب') }}</span>
          <div v-if="j.total" class="row between caption t-2"><span>{{ j.code }}</span><span class="num">{{ j.left > 0 && j.status !== 'done' ? $t('الباقي {0}', [fmtMoney(j.left, cur)]) : $t('الإجمالي {0}', [fmtMoney(j.total, cur)]) }}</span></div>
          <span v-else class="caption t-3">{{ j.code }}</span>
        </div>
      </template>
    </template>
  </div>
</template>
<script setup lang="ts">
import { computed, onMounted, reactive, ref, watch } from 'vue';
import { useRoute, useRouter } from 'vue-router';
import { UiBadge, UiButton, UiEmpty, UiField, UiInput, UiSelect, UiSkeleton, UiTextarea, fmtMoney, toast } from '../../ui';
import { api, errText } from '../../api';
import { shop, shopper, slug } from '../store';
import { t } from '../../i18n';
import { stampIn } from '../../app/bookings';
import { TRADE, STATUS, STATUS_TONE, UNIT } from '../../app/jobs';
import '../../app/bookings.css';

/** The workshop in the customer's pocket: ask for a visit, and follow each job stage by stage. */
const route = useRoute(); const router = useRouter();
const cur = computed(() => shop.value?.currency || 'EGP');
const tz = computed(() => shop.value?.timezone || 'Africa/Cairo');
const tab = ref(route.query.tab === 'mine' ? 'mine' : 'ask');
const types = ref<any>(null); const busy = ref(false);
const f = reactive({ trade: '', item_type_id: '', text: '', address: '' });
async function ask() {
  if (!shopper.value) { router.push({ path: `/s/${slug.value}/login`, query: { next: `/s/${slug.value}/jobs` } }); return; }
  busy.value = true;
  try { const r = await api.post(`/api/v1/shop/${slug.value}/jobs/request`, { trade: f.trade || null, item_type_id: f.item_type_id || null, text: f.text.trim(), address: f.address.trim() || null });
    toast.success(t('طلبك وصل — رقمه {0}. هنكلّمك لميعاد المعاينة.', [r.code])); f.text = ''; tab.value = 'mine'; }
  catch (e) { toast.error(errText(e)); } finally { busy.value = false; }
}
const mine = ref<any[] | null>(null);
async function loadMine() { if (!shopper.value) return; mine.value = null; try { mine.value = (await api.get(`/api/v1/shop/${slug.value}/jobs/mine`)).items; } catch (e) { toast.error(errText(e)); mine.value = []; } }
watch(tab, (v) => { router.replace({ query: v === 'mine' ? { tab: 'mine' } : {} }); if (v === 'mine') loadMine(); });
onMounted(async () => {
  try { types.value = await api.get(`/api/v1/shop/${slug.value}/jobs/types`); f.trade = types.value.trades[0]?.key || 'general'; } catch (e) { toast.error(errText(e)); types.value = { trades: [], items: [], deposit_pct: 50 }; }
  if (tab.value === 'mine') loadMine();
});
</script>
<style>
.vci-chips{display:flex;flex-wrap:wrap;gap:8px}
.sj-prog{display:flex;gap:4px}
.sj-prog span{flex:1;height:6px;border-radius:3px;background:var(--tile-3)}
.sj-prog span.on{background:var(--brand)}
</style>
