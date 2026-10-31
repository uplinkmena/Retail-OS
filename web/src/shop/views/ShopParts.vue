<template>
  <div class="stack lg">
    <h1 class="sh-h1">{{ $t('قطع الغيار') }}</h1>
    <div class="se-tabs" role="tablist">
      <button type="button" role="tab" class="bk-chip" :aria-selected="tab === 'find'" :class="{ on: tab === 'find' }" @click="tab = 'find'">{{ $t('قطع لعربيتك') }}</button>
      <button type="button" role="tab" class="bk-chip" :aria-selected="tab === 'mine'" :class="{ on: tab === 'mine' }" @click="tab = 'mine'">{{ $t('طلباتي') }}</button>
    </div>

    <template v-if="tab === 'find'">
      <!-- the car -->
      <section class="sh-card stack">
        <strong class="sm">{{ $t('عربيتك') }}</strong>
        <div v-if="myCars.length" class="sp-cars" role="group" :aria-label="$t('عربياتك')">
          <button v-for="c in myCars" :key="c.id" type="button" class="sp-car" :class="{ on: car?.id === c.id }" :aria-pressed="car?.id === c.id" @click="useCar(c)">
            <CarPlate :letters="c.plate_letters" :numbers="c.plate_numbers" size="sm" />
            <span class="caption">{{ c.label || $t('موديل مش متسجل') }}</span>
          </button>
          <button type="button" class="sp-car add" :class="{ on: !car }" :aria-pressed="!car" @click="car = null"><UiIcon name="car" :size="20" /><span class="caption">{{ $t('عربية تانية') }}</span></button>
        </div>
        <CarPicker v-if="!car" :tree="tree" :vehicle-id="pick.vehicle_id" :year="pick.year" @change="setPick" />
      </section>

      <UiInput v-model="q" icon="search" :placeholder="$t('اسم القطعة: تيل، فلتر زيت، مساعد…')" :aria-label="$t('دوّر على قطعة')" />

      <UiEmpty v-if="!vehicleId && q.trim().length < 2" icon="car" :title="$t('اختار عربيتك')" :text="$t('هنوريك القطع اللي بتركب عليها بس، بسعرها وإذا كانت موجودة.')" />
      <UiSkeleton v-else-if="loading && !items.length" :lines="5" />
      <template v-else>
        <div v-for="x in items" :key="x.variant_id" class="sh-card sp-item">
          <span class="grow stack" style="gap:4px;min-width:0">
            <strong class="sm">{{ x.name }}</strong>
            <span class="caption t-3 row" style="gap:8px;flex-wrap:wrap"><span class="pf-origin" :class="x.origin">{{ ORIGIN()[x.origin] }}</span><bdi v-if="x.brand">{{ x.brand }}</bdi><span v-if="x.position">{{ x.position }}</span></span>
            <span class="caption" :class="x.available ? 't-ok' : 't-2'">{{ x.available ? $t('موجودة') : $t('مش موجودة دلوقتي — نجيبهالك') }}<template v-if="x.fits === 'unknown'"> · {{ $t('اتأكد معانا إنها بتركب') }}</template></span>
          </span>
          <span class="stack" style="gap:6px;align-items:flex-end">
            <strong class="num sm">{{ fmtMoney(x.price, cur) }}</strong>
            <UiButton v-if="x.available" size="sm" variant="outline" icon="plus" :aria-label="$t('ضيف {0} للسلة', [x.name])" @click="toCart(x)">{{ $t('للسلة') }}</UiButton>
            <UiButton v-else size="sm" variant="primary" :loading="busy === x.variant_id" @click="ask({ variant_id: x.variant_id, part_text: x.name }, x.variant_id)">{{ $t('اطلبهالي') }}</UiButton>
          </span>
        </div>
        <UiEmpty v-if="!items.length" icon="search" :title="$t('مش لاقيين ده عندنا')" :text="$t('اكتبلنا القطعة تحت وإحنا ندوّرلك عليها.')" />
        <section class="sh-card stack">
          <strong class="sm">{{ $t('مش لاقي القطعة؟') }}</strong>
          <UiField :label="$t('القطعة')" v-slot="x"><UiInput :id="x.id" v-model="f.part" :placeholder="$t('طقم دبرياج')" /></UiField>
          <UiField :label="$t('ملاحظة (اختياري)')" v-slot="x"><UiInput :id="x.id" v-model="f.notes" :placeholder="$t('عايزها أصلي، أو رقمها لو معاك')" /></UiField>
          <UiButton variant="primary" icon="truck" block :disabled="f.part.trim().length < 2" :loading="busy === 'free'" @click="ask({ part_text: f.part.trim(), notes: f.notes.trim() || null }, 'free')">{{ shopper ? $t('اطلبهالي') : $t('سجّل دخول واطلب') }}</UiButton>
          <span class="caption t-3">{{ $t('أول ما توصل هنبعتلك على واتساب.') }}</span>
        </section>
      </template>
    </template>

    <template v-else>
      <UiEmpty v-if="!shopper" icon="user" :title="$t('سجّل دخول تشوف طلباتك')"><UiButton variant="primary" :to="`/s/${slug}/login?next=${encodeURIComponent(`/s/${slug}/parts?tab=mine`)}`">{{ $t('دخول') }}</UiButton></UiEmpty>
      <UiSkeleton v-else-if="!mine" :lines="4" />
      <template v-else>
        <UiEmpty v-if="!mine.items.length" icon="truck" :title="$t('مفيش طلبات لسه')" />
        <div v-for="r in mine.items" :key="r.code" class="sh-card stack" style="gap:4px">
          <div class="row between"><strong class="sm">{{ r.part_text }}</strong><UiBadge :tone="REQ_TONE[r.status]" dot>{{ r.status === 'arrived' ? $t('وصلت — عدّي استلمها') : REQ_STATUS()[r.status] }}</UiBadge></div>
          <span class="caption t-2">{{ [r.code, r.vehicle_label].filter(Boolean).join('، ') }}</span>
        </div>
      </template>
    </template>
  </div>
</template>
<script setup lang="ts">
import { computed, onMounted, reactive, ref, watch } from 'vue';
import { useRoute, useRouter } from 'vue-router';
import { UiBadge, UiButton, UiEmpty, UiField, UiIcon, UiInput, UiSkeleton, fmtMoney, toast } from '../../ui';
import { api, errText } from '../../api';
import { add, shop, shopper, slug } from '../store';
import { t } from '../../i18n';
import { ORIGIN, REQ_STATUS, REQ_TONE } from '../../app/parts';
import CarPlate from '../../app/components/CarPlate.vue';
import CarPicker from '../../app/components/CarPicker.vue';
import '../../app/bookings.css';
import '../../app/parts.css';

/** The parts shop in the driver's pocket: pick the car once, see what fits at its price, put it in the basket — or «get it for me». */
const route = useRoute(); const router = useRouter();
const cur = computed(() => shop.value?.currency || 'EGP');
const tab = ref(route.query.tab === 'mine' ? 'mine' : 'find');
const tree = ref<any[]>([]); const myCars = ref<any[]>([]); const car = ref<any>(null); const busy = ref('');
const pick = reactive<{ vehicle_id: string | null; year: number | null; label: string }>({ vehicle_id: null, year: null, label: '' });
const vehicleId = computed(() => car.value?.vehicle_id || pick.vehicle_id);
const year = computed(() => car.value?.year || pick.year);
const carKey = () => `ros.parts.car.${slug.value}`;
function setPick(v: any) { Object.assign(pick, v); try { localStorage.setItem(carKey(), JSON.stringify(v)); } catch { /* private mode */ } }
function useCar(c: any) { car.value = c; }

const q = ref(''); const items = ref<any[]>([]); const loading = ref(false);
let timer: any = null; let seq = 0;
async function search() {
  if (!vehicleId.value && q.value.trim().length < 2) { items.value = []; return; }
  const my = ++seq; loading.value = true;
  const qs = new URLSearchParams({ q: q.value.trim() }); if (vehicleId.value) qs.set('vehicle_id', vehicleId.value);
  try { const r = await api.get(`/api/v1/shop/${slug.value}/parts?${qs}`); if (my === seq) items.value = r.items; }
  catch (e) { if (my === seq) toast.error(errText(e)); } finally { if (my === seq) loading.value = false; }
}
watch([q, vehicleId], () => { clearTimeout(timer); timer = setTimeout(search, 250); });
function toCart(x: any) { add({ variant_id: x.variant_id, name: x.name, price: x.price }); toast.success(t('اتضافت للسلة')); }

const f = reactive({ part: '', notes: '' });
async function ask(b: any, key: string) {
  if (!shopper.value) { router.push({ path: `/s/${slug.value}/login`, query: { next: `/s/${slug.value}/parts` } }); return; }
  busy.value = key;
  try {
    const r = await api.post(`/api/v1/shop/${slug.value}/parts/request`, { ...b, vehicle_id: vehicleId.value || null, year: year.value || null });
    toast.success(t('طلبك وصل — رقمه {0}. هنبعتلك أول ما القطعة توصل.', [r.code])); f.part = ''; f.notes = '';
  } catch (e) { toast.error(errText(e)); } finally { busy.value = ''; }
}

const mine = ref<any>(null);
async function loadMine() {
  if (!shopper.value) return;
  try { mine.value = await api.get(`/api/v1/shop/${slug.value}/parts/mine`); myCars.value = mine.value.cars || []; } catch (e) { toast.error(errText(e)); mine.value = { items: [], cars: [] }; }
}
watch(tab, (v) => { router.replace({ query: v === 'mine' ? { tab: 'mine' } : {} }); if (v === 'mine') loadMine(); });
onMounted(async () => {
  try { tree.value = (await api.get(`/api/v1/shop/${slug.value}/parts/cars`)).tree; } catch (e) { toast.error(errText(e)); }
  try { const saved = JSON.parse(localStorage.getItem(carKey()) || 'null'); if (saved?.vehicle_id) Object.assign(pick, saved); } catch { /* nothing saved */ }
  await loadMine();
  if (myCars.value.length && !pick.vehicle_id) car.value = myCars.value[0];
  search();
});
</script>
<style>
.sp-cars{display:flex;gap:10px;overflow-x:auto;padding-bottom:2px}
.sp-car{display:flex;flex-direction:column;align-items:center;gap:6px;padding:10px;border:1px solid var(--line);border-radius:var(--r-2);background:var(--tile);color:var(--ink-2);cursor:pointer;min-width:120px;flex:none}
.sp-car.on{border-color:var(--brand);box-shadow:0 0 0 1px var(--brand);color:var(--ink)}
.sp-car.add{justify-content:center;border-style:dashed}
.sp-item{align-items:flex-start}
</style>
