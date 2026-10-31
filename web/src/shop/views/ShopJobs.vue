<template>
  <div class="stack lg">
    <h1 class="sh-h1">{{ title }}</h1>
    <div class="se-tabs" role="tablist">
      <button type="button" role="tab" class="bk-chip" :aria-selected="tab === 'ask'" :class="{ on: tab === 'ask' }" @click="tab = 'ask'">{{ kind === 'tailor' ? $t('اطلب تفصيل') : kind === 'press' ? $t('اطلب عرض سعر') : $t('اطلب معاينة') }}</button>
      <button type="button" role="tab" class="bk-chip" :aria-selected="tab === 'mine'" :class="{ on: tab === 'mine' }" @click="tab = 'mine'">{{ kind === 'tailor' ? $t('طلبياتي') : kind === 'press' ? $t('طلباتي') : $t('شغلاناتي') }}<template v-if="pending.length"><span class="sj-dot" aria-hidden="true">{{ pending.length }}</span><span class="sr-only">{{ $t('{0} بروفة مستنية ردك', [pending.length]) }}</span></template></button>
      <button v-if="kind === 'tailor'" type="button" role="tab" class="bk-chip" :aria-selected="tab === 'sizes'" :class="{ on: tab === 'sizes' }" @click="tab = 'sizes'">{{ $t('مقاساتي') }}</button>
    </div>

    <template v-if="tab === 'ask'">
      <UiSkeleton v-if="!types" :lines="4" />
      <section v-else class="sh-card stack">
        <div v-if="types.trades.length > 1" class="vci-chips" role="radiogroup" :aria-label="$t('الحرفة')">
          <button v-for="tr in types.trades" :key="tr.key" type="button" role="radio" class="bk-chip" :class="{ on: f.trade === tr.key }" :aria-checked="f.trade === tr.key" @click="f.trade = tr.key; f.item_type_id = ''">{{ tr.ar }}</button>
        </div>
        <UiField :label="$t('عايز إيه؟')" v-slot="x"><UiSelect :id="x.id" v-model="f.item_type_id" :options="[{ value: '', label: $t('حاجة تانية / مش عارف') }, ...types.items.filter((i: any) => i.trade === f.trade).map((i: any) => ({ value: i.id, label: `${i.name} — ${$t('من {0}', [fmtMoney(i.price, cur)])} / ${UNIT()[i.pricing]}` }))]" /></UiField>
        <UiField :label="$t('اوصفه لنا')" v-slot="x"><UiTextarea :id="x.id" v-model="f.text" :rows="3" :placeholder="kind === 'tailor' ? $t('بدلة كحلي كلاسيك وقميصين أبيض — محتاجهم قبل العيد') : kind === 'press' ? $t('500 كارت شخصي وش وظهر، وبنر 3 × 1 متر للمحل') : $t('3 شبابيك سحاب للدور التاني وباب للبلكونة — المقاسات تقريبًا 150 × 120')" /></UiField>
        <UiField v-if="kind !== 'tailor'" :label="kind === 'press' ? $t('عنوان التسليم أو التركيب') : $t('العنوان')" :hint="kind === 'press' ? $t('لو محتاج حد يركّب لك البنر أو اللافتة') : $t('عشان نيجي نعاين')" v-slot="x"><UiInput :id="x.id" v-model="f.address" /></UiField>
        <UiButton variant="primary" icon="check" block :disabled="f.text.trim().length < 2" :loading="busy" @click="ask">{{ shopper ? $t('ابعت الطلب') : $t('سجّل دخول واطلب') }}</UiButton>
        <span class="caption t-3">{{ kind === 'tailor' ? $t('هنكلّمك نحدد ميعاد القياس، وبعدها يوصلك الحساب على واتساب. العربون {0}% والباقي عند التسليم.', [types.deposit_pct])
          : kind === 'press' ? $t('هيوصلك عرض السعر على واتساب. الطباعة بتبدأ بعد العربون {0}% وبعد ما توافق على البروفة.', [types.deposit_pct])
          : $t('هنكلّمك نحدد ميعاد المعاينة، وبعدها يوصلك عرض السعر على واتساب. العربون {0}% والباقي عند التسليم.', [types.deposit_pct]) }}</span>
      </section>
    </template>

    <template v-else-if="tab === 'mine'">
      <UiEmpty v-if="!shopper" icon="user" :title="kind === 'tailor' ? $t('سجّل دخول تشوف طلبياتك') : kind === 'press' ? $t('سجّل دخول تشوف طلباتك') : $t('سجّل دخول تشوف شغلاناتك')"><UiButton variant="primary" :to="`/s/${slug}/login?next=${encodeURIComponent(`/s/${slug}/jobs?tab=mine`)}`">{{ $t('دخول') }}</UiButton></UiEmpty>
      <UiSkeleton v-else-if="!mine" :lines="4" />
      <template v-else>
        <!-- proofs waiting on this customer: the design in its frame, and two big honest buttons -->
        <section v-for="p in pending" :key="p.id" class="sh-card stack sj-proof" :aria-label="$t('بروفة {0}', [p.title || p.code])">
          <div class="row between" style="gap:8px"><strong class="sm">{{ p.title || p.code }}</strong><UiBadge tone="warning" dot>{{ $t('مستنية ردك') }}</UiBadge></div>
          <ProofSheet :src="p.has_image ? `/api/v1/shop/${slug}/jobs/proof/${p.id}/md.webp` : null" :version="p.version" size="md" />
          <p v-if="p.note" class="sm" style="margin:0">{{ p.note }}</p>
          <template v-if="deciding === p.id">
            <UiField :label="$t('عايز يتعدّل إيه؟')" :hint="$t('اكتب اللي عايزه وهنبعتلك نسخة جديدة')" v-slot="x"><UiTextarea :id="x.id" v-model="note" :rows="3" :placeholder="$t('الخط أكبر واللون الأزرق أغمق')" /></UiField>
            <div class="row" style="gap:8px"><UiButton variant="primary" icon="send" :disabled="note.trim().length < 2" :loading="busy2 === p.id" @click="decide(p, 'changes')">{{ $t('ابعت التعديل') }}</UiButton><UiButton variant="ghost" @click="deciding = ''">{{ $t('لأ، رجوع') }}</UiButton></div>
          </template>
          <div v-else class="sj-act">
            <UiButton class="sj-big" variant="primary" icon="check" :loading="busy2 === p.id" @click="decide(p, 'approved')">{{ $t('موافق — اطبعوا') }}</UiButton>
            <UiButton class="sj-big" variant="outline" icon="edit" @click="deciding = p.id; note = ''">{{ $t('عايز تعديل') }}</UiButton>
          </div>
        </section>

        <UiEmpty v-if="!mine.length" :icon="kind === 'tailor' ? 'scissors' : kind === 'press' ? 'printer' : 'tool'" :title="kind === 'tailor' ? $t('مفيش طلبيات لسه') : kind === 'press' ? $t('مفيش طلبات لسه') : $t('مفيش شغلانات لسه')" />
        <div v-for="j in mine" :key="j.id" class="sh-card stack" style="gap:8px">
          <div class="row between" style="gap:8px"><strong class="sm">{{ j.title || j.summary || TRADE()[j.trade] }}</strong><UiBadge :tone="STATUS_TONE[j.status]" dot>{{ STATUS()[j.status] }}</UiBadge></div>
          <div v-if="j.status === 'in_progress' && j.stages" class="sj-prog" :aria-label="$t('المرحلة {0} من {1}', [j.stage_no, j.stages])"><span v-for="n in j.stages" :key="n" :class="{ on: n <= (j.stage_no || 0) }"></span></div>
          <span v-if="j.status === 'in_progress'" class="caption t-2">{{ $t('دلوقتي في: {0}', [j.stage]) }}</span>
          <span v-else-if="j.status === 'visit' && j.visit_at" class="caption t-2">{{ kind === 'tailor' ? $t('القياس {0}', [stampIn(j.visit_at, tz)]) : $t('المعاينة {0}', [stampIn(j.visit_at, tz)]) }}</span>
          <span v-else-if="j.status === 'quoted'" class="caption t-2">{{ kind === 'tailor' ? $t('الحساب {0} — العربون {1} للبدء', [fmtMoney(j.total, cur), fmtMoney(j.deposit_required, cur)]) : $t('عرض السعر {0} — العربون {1} للبدء', [fmtMoney(j.total, cur), fmtMoney(j.deposit_required, cur)]) }}</span>
          <span v-else-if="j.status === 'ready'" class="caption t-ok">{{ j.install_at ? $t('التركيب {0}', [stampIn(j.install_at, tz)]) : kind === 'workshop' ? $t('جاهزة — هنتواصل معاك للتركيب') : $t('جاهزة للاستلام') }}</span>
          <span v-if="kind === 'tailor' && j.fitting_at && ['approved', 'in_progress'].includes(j.status)" class="caption t-2">{{ $t('البروفة {0}', [stampIn(j.fitting_at, tz)]) }}</span>
          <span v-if="kind === 'press' && j.proof_status && ['approved', 'in_progress'].includes(j.status)" class="caption" :class="{ 't-warn': j.proof_status === 'sent', 't-ok': j.proof_status === 'approved', 't-bad': j.proof_status === 'changes' }">{{ PROOF_CUSTOMER()[j.proof_status] }}</span>
          <div v-if="j.total" class="row between caption t-2"><span>{{ j.code }}</span><span class="num">{{ j.left > 0 && j.status !== 'done' ? $t('الباقي {0}', [fmtMoney(j.left, cur)]) : $t('الإجمالي {0}', [fmtMoney(j.total, cur)]) }}</span></div>
          <span v-else class="caption t-3">{{ j.code }}</span>
        </div>
      </template>
    </template>

    <!-- the tailor's measurements, the way the shop keeps them -->
    <template v-else>
      <UiEmpty v-if="!shopper" icon="user" :title="$t('سجّل دخول تشوف مقاساتك')"><UiButton variant="primary" :to="`/s/${slug}/login?next=${encodeURIComponent(`/s/${slug}/jobs?tab=sizes`)}`">{{ $t('دخول') }}</UiButton></UiEmpty>
      <UiSkeleton v-else-if="!sizes" :lines="4" />
      <UiEmpty v-else-if="!sizes.people.length" icon="ruler" :title="$t('لسه مفيش مقاسات متسجلة')" :text="$t('أول ما نقيس لك بتتسجل هنا، وبعد كده مش هنقيس تاني إلا لو احتجت.')" />
      <template v-else>
        <article v-for="x in sizes.people" :key="x.id" class="sh-card sj-size">
          <MeasureCard :keys="Object.keys(x.sizes)" :values="x.sizes" size="sm" />
          <div class="stack" style="gap:4px;min-width:0"><strong>{{ x.person }}</strong><span class="caption t-3">{{ GENDER()[x.gender] }}<template v-if="x.at"> · {{ $t('آخر قياس {0}', [dayText(dayIn(x.at, tz))]) }}</template></span>
            <span class="caption t-2">{{ sizesText(x.sizes) || $t('لسه ماتقاسش') }}</span></div>
        </article>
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
import { dayText, stampIn } from '../../app/bookings';
import { GENDER, TRADE, STATUS, STATUS_TONE, UNIT, dayIn, sizesText } from '../../app/jobs';
import MeasureCard from '../../app/components/MeasureCard.vue';
import ProofSheet from '../../app/components/ProofSheet.vue';
import '../../app/bookings.css';

/** The shop in the customer's pocket: ask for a visit (or a fitting, or a quote), approve a proof, follow each job stage by stage, see their own sizes. */
const route = useRoute(); const router = useRouter();
const kind = computed(() => (shop.value?.tailor ? 'tailor' : shop.value?.press ? 'press' : 'workshop'));
const title = computed(() => (kind.value === 'tailor' ? t('التفصيل') : kind.value === 'press' ? t('الطباعة') : t('الورشة')));
const PROOF_CUSTOMER = (): Record<string, string> => ({ draft: t('بنجهّز البروفة'), sent: t('البروفة مستنية ردك'), approved: t('وافقت على البروفة'), changes: t('بنعدّل البروفة حسب كلامك') });
const cur = computed(() => shop.value?.currency || 'EGP');
const tz = computed(() => shop.value?.timezone || 'Africa/Cairo');
const tab = ref(route.query.tab === 'mine' ? 'mine' : route.query.tab === 'sizes' ? 'sizes' : 'ask');
const types = ref<any>(null); const busy = ref(false);
const f = reactive({ trade: '', item_type_id: '', text: '', address: '' });
async function ask() {
  if (!shopper.value) { router.push({ path: `/s/${slug.value}/login`, query: { next: `/s/${slug.value}/jobs` } }); return; }
  busy.value = true;
  try { const r = await api.post(`/api/v1/shop/${slug.value}/jobs/request`, { trade: f.trade || null, item_type_id: f.item_type_id || null, text: f.text.trim(), address: kind.value === 'tailor' ? null : f.address.trim() || null });
    toast.success(kind.value === 'tailor' ? t('طلبك وصل — رقمه {0}. هنكلّمك لميعاد القياس.', [r.code]) : kind.value === 'press' ? t('طلبك وصل — رقمه {0}. هيوصلك عرض السعر على واتساب.', [r.code]) : t('طلبك وصل — رقمه {0}. هنكلّمك لميعاد المعاينة.', [r.code])); f.text = ''; tab.value = 'mine'; }
  catch (e) { toast.error(errText(e)); } finally { busy.value = false; }
}

/* ---- my jobs, and the proofs waiting on me */
const mineRes = ref<any>(null);
const mine = computed<any[] | null>(() => (mineRes.value ? mineRes.value.items : null));
const pending = computed<any[]>(() => mineRes.value?.proofs || []);
const deciding = ref(''); const note = ref(''); const busy2 = ref('');
async function loadMine() { if (!shopper.value) return; mineRes.value = null; try { mineRes.value = await api.get(`/api/v1/shop/${slug.value}/jobs/mine`); } catch (e) { toast.error(errText(e)); mineRes.value = { items: [], proofs: [] }; } }
async function decide(p: any, decision: 'approved' | 'changes') {
  busy2.value = p.id;
  try { await api.post(`/api/v1/shop/${slug.value}/jobs/proofs/${p.id}/decide`, { decision, note: decision === 'changes' ? note.value.trim() : null });
    toast.success(decision === 'approved' ? t('تمام — وافقت. هنبدأ الطباعة.') : t('وصلنا طلب التعديل — هنبعتلك نسخة جديدة.')); deciding.value = ''; note.value = ''; await loadMine(); }
  catch (e) { toast.error(errText(e)); } finally { busy2.value = ''; }
}

/* ---- my sizes */
const sizes = ref<any>(null);
async function loadSizes() { if (!shopper.value) return; sizes.value = null; try { sizes.value = await api.get(`/api/v1/shop/${slug.value}/tailor/measures`); } catch (e) { toast.error(errText(e)); sizes.value = { people: [] }; } }

watch(tab, (v) => { router.replace({ query: v === 'ask' ? {} : { tab: v } }); if (v === 'mine') loadMine(); if (v === 'sizes') loadSizes(); });
onMounted(async () => {
  try { types.value = await api.get(`/api/v1/shop/${slug.value}/jobs/types`); f.trade = types.value.trades[0]?.key || 'general'; } catch (e) { toast.error(errText(e)); types.value = { trades: [], items: [], deposit_pct: 50 }; }
  if (tab.value === 'mine') loadMine(); else if (tab.value === 'sizes') loadSizes(); else loadMine();
});
</script>
<style>
.vci-chips{display:flex;flex-wrap:wrap;gap:8px}
.sj-prog{display:flex;gap:4px}
.sj-prog span{flex:1;height:6px;border-radius:3px;background:var(--tile-3)}
.sj-prog span.on{background:var(--brand)}
.sj-dot{display:inline-grid;place-items:center;min-width:20px;height:20px;margin-inline-start:6px;padding:0 6px;border-radius:999px;background:var(--warn-soft);color:var(--warn);border:1px solid var(--warn);font-size:11px;font-weight:700;font-variant-numeric:tabular-nums}
.sj-big{min-height:48px}
.sj-proof{border-color:var(--warn)}
.sj-act{display:grid;grid-template-columns:1fr 1fr;gap:10px}
.sj-size{display:grid;grid-template-columns:120px minmax(0,1fr);gap:16px;align-items:center}
@media (max-width:420px){.sj-act{grid-template-columns:1fr}}
</style>
