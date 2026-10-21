<template>
  <div class="stack lg">
    <PageHeader :title="$t('المنتجات والخدمات')" :description="$t('كل صنف بسعره وباركوده وصورته. الصورة بتترفع مرة واحدة وتظهر في الكاشير وتطبيق العميل والبحث.')">
      <template #actions>
        <UiMenu :items="moreMenu" align="end"><template #trigger><UiButton icon="dots">{{ $t('المزيد') }}</UiButton></template></UiMenu>
        <UiButton v-if="can('product.manage')" variant="primary" icon="plus" to="/products/new">{{ $t('إضافة صنف') }}</UiButton>
      </template>
    </PageHeader>

    <button v-if="missing > 0 && f.image !== 'missing'" type="button" class="missing-bar" @click="f.image = 'missing'">
      <UiIcon name="image" :size="18" /><span class="grow">{{ $t('{0} صنف لسه من غير صورة. اضغط على الصنف في الشبكة وارفع صورته من الموبايل أو الكمبيوتر.', [missing]) }}</span><span class="link-btn sm">{{ $t('اعرضهم') }}</span>
    </button>

    <div class="filters">
      <UiInput v-model="f.q" icon="search" :placeholder="$t('ابحث بالاسم أو الكود أو امسح الباركود')" class="grow" @enter="scanOpen" />
      <UiSelect v-model="f.category_id" :options="[{ value: '', label: $t('كل التصنيفات') }, ...catOptions]" />
      <UiSelect v-if="meta?.brands.length" v-model="f.brand_id" :options="[{ value: '', label: $t('كل الماركات') }, ...meta.brands.map((b: any) => ({ value: b.id, label: b.name }))]" />
      <UiSelect v-if="meta?.modules.includes('services')" v-model="f.kind" :options="[{ value: '', label: $t('منتجات وخدمات') }, { value: 'product', label: $t('منتجات') }, { value: 'service', label: $t('خدمات') }]" />
      <UiSelect v-model="f.status" :options="[{ value: '', label: $t('النشطة والمسودات') }, { value: 'active', label: $t('نشط') }, { value: 'draft', label: $t('مسودة') }, { value: 'archived', label: $t('مؤرشف') }]" />
      <UiSelect v-model="f.image" :options="[{ value: '', label: $t('بصورة ومن غير') }, { value: 'missing', label: $t('من غير صورة') }, { value: 'has', label: $t('بصورة') }]" />
      <div class="seg" role="group" :aria-label="$t('طريقة العرض')">
        <button type="button" :class="{ on: view === 'grid' }" :aria-pressed="view === 'grid'" :title="$t('شبكة صور')" @click="setView('grid')"><UiIcon name="overview" :size="16" /></button>
        <button type="button" :class="{ on: view === 'table' }" :aria-pressed="view === 'table'" :title="$t('جدول')" @click="setView('table')"><UiIcon name="menu" :size="16" /></button>
      </div>
    </div>

    <UiError v-if="error" :request-id="error?.body?.request_id" @retry="load" />

    <template v-else-if="view === 'grid'">
      <div v-if="loading" class="pgrid"><div v-for="i in 8" :key="i" class="pcard"><UiSkeleton :lines="3" /></div></div>
      <UiEmpty v-else-if="!items.length" icon="box" :title="f.q || f.category_id || f.image ? $t('مفيش أصناف بالبحث ده') : $t('لسه مفيش أصناف')" :text="$t('ضيف أول صنف أو استورد قائمة أصنافك من ملف CSV.')">
        <div class="row"><UiButton v-if="can('product.manage')" variant="primary" icon="plus" to="/products/new">{{ $t('إضافة صنف') }}</UiButton><UiButton v-if="can('product.manage')" icon="upload" @click="importOpen = true">{{ $t('استيراد CSV') }}</UiButton></div>
      </UiEmpty>
      <div v-else class="pgrid">
        <article v-for="p in items" :key="p.id" class="pcard settle" :class="{ sel: selected.has(p.variant_id) }">
          <label class="pcard-check" :title="$t('تحديد')"><input type="checkbox" :checked="selected.has(p.variant_id)" @change="toggle(p.variant_id)" :aria-label="$t('تحديد {0}', [p.name])" /></label>
          <div class="pcard-img">
            <router-link v-if="p.image_url" :to="`/products/${p.id}`" class="pcard-photo" :aria-label="p.name"><img :src="p.image_url" :alt="p.name" loading="lazy" /></router-link>
            <label v-else-if="can('media.manage') && p.kind === 'product'" class="pcard-add" :class="{ busy: uploading === p.id }">
              <input type="file" accept="image/*" class="sr-only" :disabled="!!uploading" @change="(e) => quickPhoto(p, e)" />
              <UiIcon :name="uploading === p.id ? 'spinner' : 'image'" :size="26" :class="{ spin: uploading === p.id }" />
              <strong>{{ uploading === p.id ? $t('جارٍ الرفع…') : $t('أضف صورة') }}</strong>
              <span class="caption t-3">{{ $t('مرة واحدة وتظهر في كل مكان') }}</span>
            </label>
            <router-link v-else :to="`/products/${p.id}`" class="pcard-photo"><ProductThumb :name="p.name" size="lg" /></router-link>
          </div>
          <router-link :to="`/products/${p.id}`" class="pcard-body">
            <strong class="pcard-name">{{ p.name }}</strong>
            <span class="row between">
              <span class="caption t-3">{{ p.kind === 'service' ? $t('خدمة · {0} دقيقة', [p.duration_minutes || '—']) : p.sold_by_weight ? $t('بالوزن · لكل {0}', [p.unit_symbol]) : p.unit_symbol }}</span>
              <span class="num pcard-price">{{ priceText(p) }}</span>
            </span>
            <span class="row between caption t-3"><span class="mono ltr truncate">{{ p.barcode || p.sku }}</span><UiBadge v-if="p.status !== 'active'" :tone="p.status === 'draft' ? 'warning' : 'neutral'">{{ STATUS[p.status] }}</UiBadge><span v-else-if="p.variant_count > 1">{{ $t('{0} نسخ', [p.variant_count]) }}</span></span>
          </router-link>
        </article>
      </div>
      <UiPagination v-if="items.length" :offset="f.offset" :limit="60" :count="items.length" :total="total" @change="(o: number) => (f.offset = o)" />
    </template>

    <section v-else class="panel">
      <UiTable :columns="columns" :rows="items" :loading="loading" clickable @row-click="(r: any) => router.push(`/products/${r.id}`)" :empty-title="$t('مفيش أصناف')">
        <template #cell-name="{ row }"><span class="hstack"><ProductThumb :src="row.thumb" :name="row.name" size="sm" /><span class="stack" style="gap:0"><strong>{{ row.name }}</strong><span class="caption t-3 mono ltr" style="text-align:start">{{ row.sku }}</span></span></span></template>
        <template #cell-category_name="{ row }"><span class="sm t-2">{{ row.category_name || '—' }}</span></template>
        <template #cell-barcode="{ row }"><span class="mono ltr sm">{{ row.barcode || '—' }}</span></template>
        <template #cell-price="{ row }"><span class="num">{{ priceText(row) }}</span></template>
        <template #cell-status="{ row }"><UiBadge :tone="row.status === 'active' ? 'success' : row.status === 'draft' ? 'warning' : 'neutral'" dot>{{ STATUS[row.status] }}</UiBadge></template>
      </UiTable>
      <div class="panel-foot"><UiPagination :offset="f.offset" :limit="60" :count="items.length" :total="total" @change="(o: number) => (f.offset = o)" /></div>
    </section>

    <Transition name="ui-fade">
      <div v-if="selected.size" class="bulkbar" role="region" :aria-label="$t('إجراءات على المحدد')">
        <strong class="num">{{ $t('{0} محدد', [selected.size]) }}</strong>
        <UiButton v-if="hasModule('labels')" variant="primary" icon="barcode" @click="router.push({ path: '/labels', query: { v: Array.from(selected).join(',') } })">{{ $t('طباعة ملصقات') }}</UiButton>
        <UiButton variant="ghost" @click="selected.clear()">{{ $t('إلغاء التحديد') }}</UiButton>
      </div>
    </Transition>

    <UiDrawer :open="importOpen" :title="$t('استيراد الأصناف من CSV')" :subtitle="$t('من Excel: احفظ الملف بصيغة CSV UTF-8')" width="640px" @close="closeImport">
      <div class="stack">
        <UiAlert tone="info">{{ $t('الأعمدة المطلوبة: الاسم والسعر. الاختيارية: الباركود، الكود، التكلفة، سعر الجملة، التصنيف، الماركة، الوحدة، النوع، الاسم بالإنجليزي. لو الباركود أو الكود موجود هنعدّل الصنف، غير كده هنضيفه.') }}</UiAlert>
        <div class="row"><label class="ui-btn secondary"><UiIcon name="upload" :size="16" />{{ importFile ? importFile.name : $t('اختار ملف CSV') }}<input type="file" accept=".csv,text/csv" class="sr-only" @change="pickImport" /></label><UiButton variant="ghost" icon="download" @click="downloadTemplate">{{ $t('نموذج جاهز') }}</UiButton></div>
        <UiSkeleton v-if="importBusy && !preview" :lines="3" />
        <template v-if="preview">
          <div class="grid auto-3">
            <UiStat :label="$t('أصناف جديدة')" :value="preview.created" tone="success" />
            <UiStat :label="$t('أصناف هتتعدّل')" :value="preview.updated" />
            <UiStat :label="$t('صفوف فيها أخطاء')" :value="preview.errors.length" :tone="preview.errors.length ? 'danger' : 'neutral'" />
          </div>
          <div v-if="preview.errors.length" class="stack sm-gap"><span class="label">{{ $t('الأخطاء (صلّحها في الملف وارفعه تاني)') }}</span><div class="err-list"><div v-for="e in preview.errors.slice(0, 50)" :key="e.row" class="sm"><span class="num t-3">{{ $t('صف {0}', [e.row]) }}</span> — {{ e.message }}</div></div></div>
          <div v-if="preview.preview.length" class="stack sm-gap"><span class="label">{{ $t('معاينة') }}</span>
            <div class="err-list"><div v-for="r in preview.preview" :key="r.row" class="row between sm"><span>{{ r.name }} <span class="mono ltr t-3 caption">{{ r.barcode }}</span></span><span class="hstack"><span class="num">{{ fmtNum(r.price, 2) }}</span><UiBadge :tone="r.action === 'create' ? 'success' : 'neutral'">{{ r.action === 'create' ? $t('جديد') : $t('تعديل') }}</UiBadge></span></div></div>
          </div>
        </template>
      </div>
      <template #footer>
        <UiButton variant="primary" :loading="importBusy" :disabled="!preview || preview.errors.length > 0 || !(preview.created + preview.updated)" @click="runImport">{{ $t('استيراد {0} صنف', [(preview?.created || 0) + (preview?.updated || 0)]) }}</UiButton>
        <UiButton variant="ghost" @click="closeImport">{{ $t('إلغاء') }}</UiButton>
      </template>
    </UiDrawer>
  </div>
</template>
<script setup lang="ts">
import { computed, onMounted, reactive, ref, watch } from 'vue';
import { useRouter } from 'vue-router';
import PageHeader from '../../shell/PageHeader.vue';
import ProductThumb from '../components/ProductThumb.vue';
import { UiButton, UiInput, UiSelect, UiTable, UiBadge, UiIcon, UiMenu, UiPagination, UiEmpty, UiError, UiSkeleton, UiDrawer, UiAlert, UiStat, fmtNum, fmtMoney, toast } from '../../ui';
import { api, errText, qs } from '../../api';
import { can, hasModule, me } from '../session';
import { useQueryState } from '../../shell/useQuery';
import { prepareImage } from '../../lib/image';
import { theme } from '../../theme';
import { t } from '../../i18n';

const router = useRouter();
const STATUS: Record<string, string> = { active: t('نشط'), draft: t('مسودة'), archived: t('مؤرشف') };
const f = useQueryState({ q: '', category_id: '', brand_id: '', kind: '', status: '', image: '', offset: 0 });
const items = ref<any[]>([]); const total = ref(0); const missing = ref(0); const loading = ref(true); const error = ref<any>(null);
const meta = ref<any>(null);
const view = ref<'grid' | 'table'>((localStorage.getItem('ros.products.view') as any) || (theme.look === 'wardiya' ? 'table' : 'grid'));
function setView(v: 'grid' | 'table') { view.value = v; try { localStorage.setItem('ros.products.view', v); } catch {} }
const catOptions = computed(() => {
  const cats = meta.value?.categories || [];
  return cats.filter((c: any) => !c.parent_id).flatMap((c: any) => [{ value: c.id, label: c.name }, ...cats.filter((s: any) => s.parent_id === c.id).map((s: any) => ({ value: s.id, label: `— ${s.name}` }))]);
});
const columns = computed(() => [{ key: 'name', label: t('الصنف') }, { key: 'category_name', label: t('التصنيف') }, { key: 'barcode', label: t('الباركود') }, { key: 'price', label: t('السعر') }, { key: 'status', label: t('الحالة') }]);
const cur = computed(() => me.value?.tenant.currency || 'EGP');
function priceText(p: any) {
  const a = Number(p.min_price), b = Number(p.max_price);
  return a !== b ? `${fmtNum(a, 2)} – ${fmtMoney(b, cur.value)}` : fmtMoney(a, cur.value);
}
async function load() {
  error.value = null;
  try { const r = await api.get(`/api/v1/products${qs({ ...f.value, limit: 60 })}`); items.value = r.items; total.value = r.total; missing.value = r.missing_images; }
  catch (e) { error.value = e; } finally { loading.value = false; }
}
let tm: any; watch(f, () => { clearTimeout(tm); tm = setTimeout(load, 250); }, { deep: true });

/** Enter in the search box with a scanned code jumps straight to that product. */
async function scanOpen() {
  const code = f.value.q.trim();
  if (!/^[0-9A-Za-z-]{4,}$/.test(code)) return;
  try { const r = await api.get(`/api/v1/catalog/scan?code=${encodeURIComponent(code)}`); router.push(`/products/${r.product_id}`); } catch { /* not a code: keep the text search */ }
}

const selected = reactive(new Set<string>());
function toggle(id: string) { selected.has(id) ? selected.delete(id) : selected.add(id); }

const uploading = ref('');
async function quickPhoto(p: any, e: Event) {
  const file = (e.target as HTMLInputElement).files?.[0]; (e.target as HTMLInputElement).value = '';
  if (!file) return;
  uploading.value = p.id;
  try {
    const blob = await prepareImage(file);
    if (blob.size > 8 * 1024 * 1024) throw new Error(t('الصورة أكبر من 8 ميجا'));
    const r = await api.upload(`/api/v1/products/${p.id}/images`, blob, file.name);
    p.image_url = r.product.image_url; p.thumb = r.product.image_url; missing.value = Math.max(0, missing.value - 1);
    toast.success(r.submitted_to_catalog?.length ? t('الصورة اتحفظت، واتبعتت لكتالوج UPLINKO عشان تفيد باقي المحلات بعد المراجعة') : t('الصورة اتحفظت وهتظهر في الكاشير وتطبيق العميل'));
  } catch (err) { toast.error(errText(err)); } finally { uploading.value = ''; }
}

const moreMenu = computed(() => [
  ...(can('product.manage') ? [{ label: t('استيراد من CSV'), icon: 'upload', action: () => (importOpen.value = true) }] : []),
  { label: t('تصدير CSV'), icon: 'download', action: () => (location.href = '/api/v1/products/export.csv') },
  ...(hasModule('labels') ? [{ label: t('طباعة ملصقات وأسعار'), icon: 'barcode', action: () => router.push('/labels') }] : []),
  ...(can('product.manage') ? [{ sep: true }, { label: t('التصنيفات والماركات والوحدات'), icon: 'layers', action: () => router.push('/catalog') }] : []),
]);

// ---- CSV import
const importOpen = ref(false); const importFile = ref<File | null>(null); const importText = ref(''); const preview = ref<any>(null); const importBusy = ref(false);
async function pickImport(e: Event) {
  const file = (e.target as HTMLInputElement).files?.[0]; (e.target as HTMLInputElement).value = '';
  if (!file) return;
  if (file.size > 3 * 1024 * 1024) return toast.error(t('الملف أكبر من 3 ميجا'));
  importFile.value = file; importText.value = await file.text(); preview.value = null; importBusy.value = true;
  try { preview.value = await sendCsv(true); } catch (err) { toast.error(errText(err)); } finally { importBusy.value = false; }
}
async function sendCsv(dry: boolean) {
  const r = await fetch(`/api/v1/products/import?dry_run=${dry ? 1 : 0}`, { method: 'POST', headers: { 'Content-Type': 'text/csv' }, body: importText.value, credentials: 'same-origin' });
  const d = await r.json().catch(() => ({}));
  if (!r.ok) throw Object.assign(new Error(d.message), { messageAr: d.message_ar });
  return d;
}
async function runImport() {
  importBusy.value = true;
  try { const r = await sendCsv(false); toast.success(t('تم: {0} جديد و{1} تعديل', [r.created, r.updated])); closeImport(); load(); }
  catch (err) { toast.error(errText(err)); } finally { importBusy.value = false; }
}
function closeImport() { importOpen.value = false; importFile.value = null; preview.value = null; importText.value = ''; }
function downloadTemplate() {
  const csv = '﻿الاسم,الباركود,السعر,التكلفة,التصنيف,الماركة,الوحدة\nأرز مصري فاخر 1 كجم,6221000011122,38,31.5,بقالة جافة,الضحى,قطعة\n';
  const a = document.createElement('a'); a.href = URL.createObjectURL(new Blob([csv], { type: 'text/csv' })); a.download = 'products-template.csv'; a.click(); setTimeout(() => URL.revokeObjectURL(a.href), 1000);
}

onMounted(async () => { meta.value = await api.get('/api/v1/catalog/meta').catch(() => null); load(); });
</script>
<style>
.missing-bar{display:flex;align-items:center;gap:12px;padding:12px 16px;border:1px dashed var(--line-strong);border-radius:var(--r-3);background:var(--tile);color:var(--ink);text-align:start}
.missing-bar:hover{border-color:var(--brand)}
.missing-bar .ui-icon{color:var(--brand-text)}
.seg{display:inline-flex;border:1px solid var(--line-strong);border-radius:var(--r-2);overflow:hidden;flex:none}
.seg button{width:40px;height:38px;display:grid;place-items:center;color:var(--ink-3)}
.seg button.on{background:var(--brand-soft);color:var(--ink)}
.pgrid{display:grid;grid-template-columns:repeat(auto-fill,minmax(min(100%,190px),1fr));gap:14px}
.pcard{position:relative;display:flex;flex-direction:column;background:var(--tile);border:1px solid var(--line);border-radius:var(--r-3);overflow:hidden;transition:border-color var(--t-fast),transform var(--t-fast)}
.pcard:hover{border-color:var(--line-strong);transform:translateY(-1px)}
.pcard.sel{border-color:var(--brand);box-shadow:0 0 0 1px var(--brand)}
.pcard-check{position:absolute;top:8px;inset-inline-start:8px;z-index:2;width:30px;height:30px;display:grid;place-items:center;border-radius:var(--r-1);background:color-mix(in srgb,var(--tile) 85%,transparent);cursor:pointer}
.pcard-check input{width:16px;height:16px;accent-color:var(--brand)}
.pcard-img{aspect-ratio:1/1;background:var(--tile-2)}
.pcard-photo{display:block;width:100%;height:100%}
.pcard-photo img{width:100%;height:100%;object-fit:cover;display:block}
.pcard-photo .pthumb.lg{border-radius:0;height:100%}
.pcard-add{width:100%;height:100%;display:flex;flex-direction:column;align-items:center;justify-content:center;gap:4px;padding:12px;text-align:center;cursor:pointer;color:var(--brand-text);border:2px dashed var(--line-strong);border-radius:0;background:var(--tile-2);transition:border-color var(--t-fast),background var(--t-fast)}
.pcard-add:hover{border-color:var(--brand);background:var(--brand-soft)}
.pcard-add.busy{cursor:progress;opacity:.8}
.pcard-body{display:flex;flex-direction:column;gap:6px;padding:10px 12px 12px;color:var(--ink);text-decoration:none!important}
.pcard-name{font-size:var(--fs-sm);line-height:1.45;display:-webkit-box;-webkit-line-clamp:2;-webkit-box-orient:vertical;overflow:hidden;min-height:2.9em}
.pcard-price{font-weight:700;font-size:15px;white-space:nowrap}
:root[data-look="souq"] .pcard-price{font-family:var(--display);font-weight:400;font-size:18px}
.bulkbar{position:sticky;bottom:16px;z-index:var(--z-sticky);display:flex;align-items:center;gap:12px;flex-wrap:wrap;margin-inline:auto;padding:10px 14px;background:var(--tile);border:1px solid var(--line-strong);border-radius:var(--r-3);box-shadow:var(--shadow-pop)}
@media (max-width:520px){.pgrid{grid-template-columns:repeat(2,minmax(0,1fr));gap:10px}.pcard-body{padding:8px 10px 10px}.pcard-add span.caption{display:none}}
.err-list{max-height:260px;overflow:auto;display:flex;flex-direction:column;gap:6px;padding:10px 12px;border:1px solid var(--line);border-radius:var(--r-2);background:var(--tile-2)}
</style>
