<template>
  <div class="stack lg">
    <PageHeader :title="$t('كتالوج UPLINKO')" :description="$t('لما محل يصوّر صنف عليه باركود حقيقي، الاسم والصورة بييجوا هنا للمراجعة. بعد الموافقة، كل محل عنده نفس الباركود ومن غير صورة بياخدها تلقائيًا. الأسعار والمخزون عمرها ما بتتشارك.')">
      <template #actions><UiSwitch v-if="platformMe?.role === 'owner'" :model-value="settings.auto_approve" :label="$t('موافقة تلقائية')" @update:model-value="setAuto" /></template>
    </PageHeader>
    <UiTabs v-model="tab" :tabs="tabs" />
    <div class="filters"><UiInput v-model="q" icon="search" :placeholder="$t('ابحث بالاسم أو الباركود')" class="grow" /></div>

    <template v-if="tab !== 'catalog'">
      <UiSkeleton v-if="loading" :lines="6" />
      <UiEmpty v-else-if="!items.length" icon="image" :title="tab === 'pending' ? $t('مفيش اقتراحات مستنية المراجعة') : $t('مفيش حاجة هنا')" />
      <div v-else class="gc-grid">
        <article v-for="k in items" :key="k.id" class="panel gc-card settle">
          <div class="gc-img"><img v-if="k.image_url" :src="k.image_url" :alt="k.name" /><span v-else class="caption t-3">{{ $t('من غير صورة') }}</span></div>
          <div class="panel-body stack sm-gap">
            <span class="mono ltr caption t-3" style="text-align:start">{{ k.barcode }}</span>
            <UiInput v-if="tab === 'pending'" v-model="edits[k.id]" :aria-label="$t('الاسم')" />
            <strong v-else>{{ k.name }}</strong>
            <span class="caption t-3">{{ $t('من: {0}', [k.store_name || '—']) }} · {{ fmtRel(k.created_at) }}</span>
            <div v-if="k.current_image_url" class="hstack caption t-3"><img :src="k.current_image_url" alt="" class="gc-cur" />{{ $t('الكتالوج فيه صورة بالفعل: «{0}»', [k.current_name]) }}</div>
            <p v-if="k.reason" class="caption t-bad">{{ k.reason }}</p>
          </div>
          <div v-if="tab === 'pending'" class="panel-foot">
            <UiButton variant="primary" size="sm" icon="check" :loading="busy === k.id" @click="approve(k)">{{ $t('موافقة') }}</UiButton>
            <UiButton size="sm" variant="danger" @click="reject(k)">{{ $t('رفض') }}</UiButton>
          </div>
        </article>
      </div>
    </template>
    <section v-else class="panel">
      <UiTable :columns="columns" :rows="items" :loading="loading" :empty-title="$t('الكتالوج فاضي لسه')">
        <template #cell-name="{ row }"><span class="hstack"><img v-if="row.image_url" :src="row.image_url" alt="" class="gc-cur" /><span class="stack" style="gap:0"><strong>{{ row.name }}</strong><span class="caption t-3">{{ row.brand_name }}</span></span></span></template>
        <template #cell-barcode="{ row }"><span class="mono ltr sm">{{ row.barcode }}</span></template>
        <template #cell-status="{ row }"><UiBadge :tone="row.status === 'approved' ? 'success' : 'neutral'" dot>{{ row.status === 'approved' ? $t('ظاهر') : $t('مخفي') }}</UiBadge></template>
        <template #actions="{ row }"><button type="button" class="link-btn caption" @click="toggleHidden(row)">{{ row.status === 'approved' ? $t('إخفاء') : $t('إظهار') }}</button></template>
      </UiTable>
    </section>
    <UiPagination v-if="items.length" :offset="offset" :limit="40" :count="items.length" :total="total" @change="(o: number) => { offset = o; load(); }" />
  </div>
</template>
<script setup lang="ts">
import { computed, onMounted, reactive, ref, watch } from 'vue';
import PageHeader from '../../shell/PageHeader.vue';
import { UiTabs, UiInput, UiButton, UiBadge, UiSwitch, UiTable, UiEmpty, UiSkeleton, UiPagination, fmtRel, toast, prompt } from '../../ui';
import { api, errText, qs } from '../../api';
import { platformMe } from '../session';
import { t } from '../../i18n';
const tab = ref('pending'); const q = ref(''); const offset = ref(0);
const items = ref<any[]>([]); const total = ref(0); const pendingCount = ref(0); const loading = ref(true); const busy = ref('');
const edits = reactive<Record<string, string>>({});
const settings = ref<any>({ auto_approve: false });
const tabs = computed(() => [{ key: 'pending', label: t('مستنية المراجعة'), count: pendingCount.value }, { key: 'approved', label: t('اتقبلت') }, { key: 'rejected', label: t('اترفضت') }, { key: 'catalog', label: t('الكتالوج') }]);
const columns = computed(() => [{ key: 'name', label: t('الصنف') }, { key: 'barcode', label: t('الباركود') }, { key: 'stores_using', label: t('محلات بتستخدمه'), num: true }, { key: 'status', label: t('الحالة') }]);
async function load() {
  loading.value = true;
  try {
    if (tab.value === 'catalog') { const r = await api.get(`/api/v1/platform/catalog/products${qs({ q: q.value, offset: offset.value, limit: 40 })}`); items.value = r.items; total.value = r.total; }
    else { const r = await api.get(`/api/v1/platform/catalog/contributions${qs({ status: tab.value, q: q.value, offset: offset.value, limit: 40 })}`); items.value = r.items; total.value = r.total; pendingCount.value = r.pending; for (const k of r.items) edits[k.id] = k.name; }
  } catch (e) { toast.error(errText(e)); } finally { loading.value = false; }
}
let tm: any;
watch([tab, q], () => { clearTimeout(tm); offset.value = 0; tm = setTimeout(load, 200); });
async function approve(k: any) {
  busy.value = k.id;
  try { const r = await api.post(`/api/v1/platform/catalog/contributions/${k.id}/approve`, { name: edits[k.id] }); toast.success(r.stores_updated ? t('اتقبلت، والصورة وصلت لـ {0} محل', [r.stores_updated]) : t('اتقبلت، وهتوصل لأي محل يضيف الباركود ده')); load(); }
  catch (e) { toast.error(errText(e)); } finally { busy.value = ''; }
}
async function reject(k: any) {
  const reason = await prompt({ title: t('رفض الاقتراح؟'), label: t('السبب (مثال: الصورة مش للمنتج، جودة ضعيفة)'), confirmLabel: t('رفض'), danger: true });
  if (reason === null) return;
  if (reason.trim().length < 3) return toast.error(t('اكتب سبب واضح'));
  try { await api.post(`/api/v1/platform/catalog/contributions/${k.id}/reject`, { reason }); load(); } catch (e) { toast.error(errText(e)); }
}
async function toggleHidden(r: any) {
  try { await api.put(`/api/v1/platform/catalog/products/${r.id}`, { name: r.name, name_en: r.name_en, brand_name: r.brand_name, status: r.status === 'approved' ? 'hidden' : 'approved' }); load(); } catch (e) { toast.error(errText(e)); }
}
async function setAuto(v: boolean) { try { settings.value = await api.put('/api/v1/platform/catalog/settings', { auto_approve: v }); toast.success(v ? t('الموافقة التلقائية اشتغلت') : t('الموافقة التلقائية اتقفلت')); } catch (e) { toast.error(errText(e)); } }
onMounted(async () => { settings.value = await api.get('/api/v1/platform/catalog/settings').catch(() => ({ auto_approve: false })); load(); });
</script>
<style>
.gc-grid{display:grid;grid-template-columns:repeat(auto-fill,minmax(min(100%,240px),1fr));gap:14px}
.gc-card{display:flex;flex-direction:column}
.gc-img{aspect-ratio:1/1;background:var(--tile-2);display:grid;place-items:center;border-bottom:1px solid var(--line)}
.gc-img img{width:100%;height:100%;object-fit:contain;background:#fff}
.gc-cur{width:32px;height:32px;border-radius:6px;object-fit:cover;background:#fff}
</style>
