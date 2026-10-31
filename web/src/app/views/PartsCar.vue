<template>
  <div class="stack lg">
    <RouterLink to="/parts/cars" class="vv-back"><UiIcon name="chevron-right" :size="16" />{{ $t('عربيات العملاء') }}</RouterLink>
    <UiSkeleton v-if="!d" :lines="8" />
    <template v-else>
      <header class="pcr-head">
        <CarPlate :letters="d.car.plate_letters" :numbers="d.car.plate_numbers" size="lg" />
        <div class="stack" style="gap:4px;min-width:0">
          <h1 class="pcr-title">{{ d.car.label || $t('موديل مش متسجل') }}</h1>
          <span class="sm t-2">{{ [d.car.color, d.car.chassis ? $t('شاسيه {0}', [d.car.chassis]) : ''].filter(Boolean).join('، ') }}</span>
          <span v-if="d.car.notes" class="caption t-3">{{ d.car.notes }}</span>
        </div>
        <span class="grow"></span>
        <div class="pcr-actions">
          <UiButton v-if="can('parts.sell')" variant="ghost" icon="edit" @click="carOpen = true">{{ $t('عدّل') }}</UiButton>
          <UiButton v-if="can('parts.sell')" variant="outline" icon="truck" @click="askOpen = true">{{ $t('اطلب قطعة لها') }}</UiButton>
          <UiButton v-if="can('parts.sell') && can('pos.sell')" variant="primary" icon="cash" :to="`/parts?car=${d.car.id}`">{{ $t('بيع لها') }}</UiButton>
        </div>
      </header>

      <div class="vh-grid">
        <section class="panel">
          <div class="panel-head"><h2>{{ $t('اتركّب لها قبل كده') }}</h2><span class="caption t-3">{{ d.history.length ? $t('{0} فاتورة', [d.history.length]) : '' }}</span></div>
          <div class="panel-body flush">
            <p v-if="!d.history.length" class="nf-none">{{ $t('لسه مفيش فواتير للعربية دي. أول ما تبيع لها من «دوّر على قطعة» هتتسجل هنا.') }}</p>
            <ol v-else class="pcr-hist">
              <li v-for="s in d.history" :key="s.id">
                <button type="button" class="pcr-sale" @click="saleId = s.id">
                  <span class="pcr-day"><strong class="sm">{{ dayText(dayIn(s.created_at, tz)) }}</strong><span class="caption t-3">{{ s.code }}</span></span>
                  <span class="grow stack" style="gap:2px;min-width:0">
                    <span v-for="(l, i) in s.lines || []" :key="i" class="sm">{{ l.name }}<span v-if="Number(l.qty) !== 1" class="caption t-3"> × {{ fmtNum(l.qty) }}</span></span>
                  </span>
                  <span class="num sm">{{ fmtMoney(s.total, cur) }}</span>
                </button>
              </li>
            </ol>
          </div>
        </section>
        <aside class="stack">
          <section class="panel">
            <div class="panel-head"><h2>{{ $t('صاحبها') }}</h2></div>
            <div class="panel-body bl-facts">
              <div><span>{{ d.customer.name }}</span><UiBadge v-if="d.customer.mechanic" tone="primary">{{ $t('ميكانيكي') }}</UiBadge></div>
              <div v-if="d.customer.phone"><span>{{ $t('الموبايل') }}</span><a :href="`tel:${d.customer.phone}`" dir="ltr" class="sm">{{ d.customer.phone }}</a></div>
              <div><span>{{ $t('عليه') }}</span><strong class="num" :class="{ 't-bad': d.customer.credit_limit && d.customer.balance > d.customer.credit_limit }">{{ fmtMoney(d.customer.balance, cur) }}</strong></div>
              <div v-if="d.customer.credit_limit"><span>{{ $t('حد الحساب') }}</span><span class="num sm">{{ fmtMoney(d.customer.credit_limit, cur) }}</span></div>
            </div>
          </section>
          <section class="panel">
            <div class="panel-head"><h2>{{ $t('قطع طلبها') }}</h2></div>
            <div class="panel-body flush">
              <p v-if="!d.requests.length" class="nf-none">{{ $t('مفيش.') }}</p>
              <RouterLink v-for="r in d.requests" :key="r.id" to="/parts/requests" class="nf-row bhm-row">
                <span class="grow sm">{{ r.part_text }}</span>
                <UiBadge :tone="REQ_TONE[r.status]" dot>{{ REQ_STATUS()[r.status] }}</UiBadge>
              </RouterLink>
            </div>
          </section>
        </aside>
      </div>
    </template>

    <SaleDetail :sale-id="saleId" @close="saleId = null" />
    <CarForm v-if="d" :open="carOpen" :tree="tree" :car="d.car" @close="carOpen = false" @saved="carSaved" />
    <PartRequestForm v-if="d" :open="askOpen" :preset="{ customer_id: d.customer.id, customer_label: d.customer.name, car_id: d.car.id, vehicle_id: d.car.vehicle_id, vehicle_label: d.car.label }" @close="askOpen = false" @saved="askOpen = false; load()" />
  </div>
</template>
<script setup lang="ts">
import { computed, onMounted, ref } from 'vue';
import { useRoute, useRouter } from 'vue-router';
import { UiBadge, UiButton, UiIcon, UiSkeleton, fmtMoney, fmtNum, toast } from '../../ui';
import { api, errText } from '../../api';
import { can, me } from '../session';
import { dayText } from '../bookings';
import { REQ_STATUS, REQ_TONE, dayIn } from '../parts';
import CarPlate from '../components/CarPlate.vue';
import CarForm from '../components/CarForm.vue';
import PartRequestForm from '../components/PartRequestForm.vue';
import SaleDetail from '../components/SaleDetail.vue';
import '../nursery.css';
import '../day.css';
import '../vet.css';

/** One car: its plate, who owns it, and everything fitted to it from this shop — newest first. */
const route = useRoute(); const router = useRouter();
const cur = computed(() => me.value?.tenant.currency || 'EGP');
const tz = computed(() => me.value?.tenant.timezone || 'Africa/Cairo');
const d = ref<any>(null); const tree = ref<any[]>([]); const saleId = ref<string | null>(null);
const carOpen = ref(false); const askOpen = ref(false);
async function load() { try { d.value = await api.get(`/api/v1/parts/cars/${route.params.id}`); } catch (e) { toast.error(errText(e)); } }
async function carSaved(c: any) { carOpen.value = false; if (c.status === 'archived') { router.push('/parts/cars'); return; } await load(); }
onMounted(async () => { await load(); try { tree.value = (await api.get('/api/v1/parts/setup')).tree; } catch { /* the form shows no models */ } });
</script>
<style>
.pcr-head{display:flex;align-items:center;gap:20px;flex-wrap:wrap}
.pcr-title{margin:0;font-size:var(--fs-h1);line-height:var(--lh-h1)}
.pcr-actions{display:flex;gap:8px;flex-wrap:wrap}
.pcr-hist{list-style:none;margin:0;padding:0}
.pcr-hist li + li{border-top:1px solid var(--line)}
.pcr-sale{display:flex;align-items:flex-start;gap:16px;width:100%;padding:12px 18px;border:0;background:transparent;color:inherit;text-align:start;cursor:pointer}
.pcr-sale:hover{background:var(--tile-2)}
.pcr-day{display:flex;flex-direction:column;min-width:92px}
.bl-facts{display:flex;flex-direction:column;gap:10px}
.bl-facts > div{display:flex;justify-content:space-between;align-items:center;gap:10px;font-size:var(--fs-sm);color:var(--ink-2)}
.bl-facts strong{color:var(--ink);font-variant-numeric:tabular-nums}
.bhm-row{color:inherit;text-decoration:none}
.bhm-row:hover{background:var(--tile-2)}
</style>
