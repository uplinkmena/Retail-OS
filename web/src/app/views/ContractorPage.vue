<template>
  <div class="stack lg">
    <PageHeader :title="d?.customer.name || $t('المقاول')" :description="d?.customer.phone || ''" :crumbs="[{ label: $t('المقاولين'), to: '/contractors' }]">
      <template #actions>
        <UiButton variant="outline" icon="wallet" :to="`/customers?open=${route.params.id}`">{{ $t('تحصيل وكشف الحساب') }}</UiButton>
        <UiButton v-if="can('quote.manage')" variant="primary" icon="file" :to="`/quotes/new?customer=${route.params.id}`">{{ $t('عرض سعر') }}</UiButton>
      </template>
    </PageHeader>
    <UiSkeleton v-if="!d" :lines="6" />
    <template v-else>
      <dl class="vh-sum">
        <div v-if="can('customer.credit')"><dt>{{ $t('عليه') }}</dt><dd :class="{ 't-bad': d.balance > 0 }">{{ fmtMoney(d.balance, cur) }}</dd></div>
        <div v-if="can('customer.credit')"><dt>{{ $t('حد الآجل') }}</dt><dd>{{ d.customer.credit_limit ? fmtMoney(d.customer.credit_limit, cur) : $t('كاش بس') }}</dd></div>
        <div><dt>{{ $t('المواقع') }}</dt><dd>{{ d.sites.filter((s: any) => s.status === 'active').length }}</dd></div>
        <div><dt>{{ $t('فواتير') }}</dt><dd>{{ d.sales.length }}</dd></div>
      </dl>
      <div class="vh-grid">
        <div class="stack">
          <section class="panel">
            <div class="panel-head"><h2>{{ $t('المواقع') }}</h2><UiButton v-if="can('contractor.manage')" size="sm" variant="outline" icon="plus" @click="editSite(null)">{{ $t('موقع جديد') }}</UiButton></div>
            <div class="panel-body flush">
              <p v-if="!d.sites.length" class="nf-none">{{ $t('ضيف مواقع المقاول عشان كل فاتورة ونقلة تتكتب على موقعها.') }}</p>
              <ul class="tr-list">
                <li v-for="s in d.sites" :key="s.id" class="tr-row">
                  <span class="tr-main"><strong class="sm">{{ s.name }}<UiBadge v-if="s.status === 'closed'" tone="neutral" style="margin-inline-start:8px">{{ $t('خلص') }}</UiBadge></strong>
                    <span class="caption t-3">{{ [s.address, s.contact_name, s.contact_phone].filter(Boolean).join('، ') || '—' }}</span></span>
                  <span class="caption t-2 tr-num">{{ $t('اشترى بـ {0}', [fmtMoney(s.bought, cur)]) }}</span>
                  <a v-if="s.map_url" :href="s.map_url" target="_blank" rel="noopener" class="ui-btn ghost sm">{{ $t('الخريطة') }}</a>
                  <UiButton v-if="can('contractor.manage')" size="sm" variant="ghost" icon="edit" :aria-label="$t('تعديل {0}', [s.name])" @click="editSite(s)" />
                </li>
              </ul>
            </div>
          </section>
          <section class="panel">
            <div class="panel-head"><h2>{{ $t('الفواتير') }}</h2></div>
            <div class="panel-body flush">
              <p v-if="!d.sales.length" class="nf-none">{{ $t('لسه مفيش فواتير.') }}</p>
              <div v-else class="tr-scroll"><table class="tr-table">
                <thead><tr><th>{{ $t('الفاتورة') }}</th><th>{{ $t('الموقع') }}</th><th>{{ $t('التاريخ') }}</th><th class="n">{{ $t('المبلغ') }}</th></tr></thead>
                <tbody><tr v-for="s in d.sales" :key="s.id"><td class="mono">{{ s.code }}</td><td>{{ s.site || '—' }}</td><td class="t-2">{{ fmtDate(s.created_at) }}</td><td class="n">{{ fmtMoney(s.total, cur) }}</td></tr></tbody>
              </table></div>
            </div>
          </section>
        </div>
        <aside class="stack">
          <section class="panel">
            <div class="panel-head"><h2>{{ $t('عروض الأسعار') }}</h2></div>
            <div class="panel-body flush">
              <p v-if="!d.quotes.length" class="nf-none">{{ $t('مفيش عروض.') }}</p>
              <RouterLink v-for="q in d.quotes" :key="q.id" :to="`/quotes/${q.id}`" class="nf-row bhm-row"><span class="grow sm">{{ q.code }}</span><UiBadge :tone="QUOTE_TONE[q.status]">{{ QUOTE_STATUS()[q.status] }}</UiBadge><span class="sm tr-num">{{ fmtMoney(q.total, cur) }}</span></RouterLink>
            </div>
          </section>
          <section class="panel">
            <div class="panel-head"><h2>{{ $t('النقلات') }}</h2></div>
            <div class="panel-body flush">
              <p v-if="!d.trips.length" class="nf-none">{{ $t('مفيش نقلات.') }}</p>
              <div v-for="x in d.trips" :key="x.id" class="nf-row"><span class="grow sm">{{ x.code }}</span><UiBadge :tone="TRIP_TONE[x.status]">{{ TRIP_STATUS()[x.status] }}</UiBadge></div>
            </div>
          </section>
        </aside>
      </div>
    </template>
    <UiModal :open="!!site" :title="site?.id ? $t('تعديل الموقع') : $t('موقع جديد')" @close="site = null">
      <div v-if="site" class="stack">
        <UiField :label="$t('اسم الموقع')" required><UiInput v-model="site.name" :placeholder="$t('عمارة المعادي')" /></UiField>
        <UiField :label="$t('العنوان')"><UiInput v-model="site.address" /></UiField>
        <UiField :label="$t('رابط الخريطة')" :hint="$t('من خرائط جوجل، عشان السواق يوصل')"><UiInput v-model="site.map_url" dir="ltr" /></UiField>
        <div class="tr-grid2">
          <UiField :label="$t('اللي بيستلم في الموقع')"><UiInput v-model="site.contact_name" /></UiField>
          <UiField :label="$t('موبايله')"><UiInput v-model="site.contact_phone" inputmode="tel" dir="ltr" /></UiField>
        </div>
        <UiSwitch v-if="site.id" v-model="site.closed" :label="$t('الموقع خلص')" />
      </div>
      <template #footer><UiButton variant="primary" icon="check" :loading="busy" :disabled="!site?.name?.trim()" @click="saveSite">{{ $t('احفظ') }}</UiButton></template>
    </UiModal>
  </div>
</template>
<script setup lang="ts">
import { computed, onMounted, ref } from 'vue';
import { useRoute } from 'vue-router';
import PageHeader from '../../shell/PageHeader.vue';
import { UiBadge, UiButton, UiField, UiInput, UiModal, UiSkeleton, UiSwitch, fmtDate, fmtMoney, toast } from '../../ui';
import { api, errText } from '../../api';
import { can, me } from '../session';
import { t } from '../../i18n';
import { QUOTE_STATUS, QUOTE_TONE, TRIP_STATUS, TRIP_TONE } from '../contractors';
import '../nursery.css';
import '../day.css';
import '../trades.css';

/** One contractor: the balance, each site with what went there, invoices, quotes and trips. */
const route = useRoute();
const cur = computed(() => me.value?.tenant.currency || 'EGP');
const d = ref<any>(null); const busy = ref(false); const site = ref<any>(null);
async function load() { try { d.value = await api.get(`/api/v1/contractors/${route.params.id}`); } catch (e) { toast.error(errText(e)); } }
function editSite(s: any) { site.value = s ? { ...s, closed: s.status === 'closed' } : { id: null, name: '', address: '', map_url: '', contact_name: '', contact_phone: '', closed: false }; }
async function saveSite() {
  busy.value = true;
  const b = { customer_id: route.params.id, name: site.value.name.trim(), address: site.value.address || null, map_url: site.value.map_url || null, contact_name: site.value.contact_name || null, contact_phone: site.value.contact_phone || null };
  try {
    if (site.value.id) await api.put(`/api/v1/contractors/sites/${site.value.id}`, { ...b, status: site.value.closed ? 'closed' : 'active' });
    else await api.post('/api/v1/contractors/sites', b);
    toast.success(t('اتحفظ')); site.value = null; await load();
  } catch (e) { toast.error(errText(e)); } finally { busy.value = false; }
}
onMounted(load);
</script>
<style>
.bhm-row{color:inherit;text-decoration:none}
.bhm-row:hover{background:var(--tile-2)}
</style>
