<template>
  <div class="stack sm-gap">
    <div class="hstack">
      <UiInput v-model="q" icon="search" class="grow" :placeholder="placeholder || $t('ابحث عن صنف أو امسح الباركود')" @enter="search" />
      <UiButton :loading="busy" @click="search">{{ $t('إضافة') }}</UiButton>
    </div>
    <div v-if="results.length" class="res">
      <button v-for="r in results" :key="r.id" type="button" class="res-item" @click="choose(r)">
        <ProductThumb :src="r.thumb" :name="r.name" size="sm" />
        <span class="grow">{{ r.name }}<span v-if="r.variant_count > 1" class="caption t-3"> · {{ $t('{0} نسخ', [r.variant_count]) }}</span></span>
        <span class="caption t-3 mono ltr">{{ r.sku }}</span>
        <UiIcon name="plus" :size="16" />
      </button>
    </div>
    <UiModal :open="!!variants.length" :title="$t('اختار النسخة')" size="sm" @close="variants = []">
      <div class="stack sm-gap">
        <button v-for="v in variants" :key="v.id" type="button" class="pick" @click="add(v.id)"><strong class="sm">{{ v.name || $t('الأساسي') }}</strong><span class="caption t-3 mono ltr">{{ v.sku || '' }}</span></button>
      </div>
    </UiModal>
  </div>
</template>
<script setup lang="ts">
import { ref } from 'vue';
import ProductThumb from './ProductThumb.vue';
import { UiInput, UiButton, UiIcon, UiModal, toast } from '../../ui';
import { api, errText, qs } from '../../api';
import { t } from '../../i18n';

/** Finds an item by name, SKU or barcode (pack barcodes included) and hands the parent everything stock needs. */
const props = defineProps<{ placeholder?: string; exclude?: string[] }>();
const emit = defineEmits<{ (e: 'pick', item: any, qty: number): void }>();
const q = ref(''); const results = ref<any[]>([]); const variants = ref<any[]>([]); const busy = ref(false);

async function search() {
  const code = q.value.trim();
  if (!code) return;
  busy.value = true;
  try {
    const hit = /^[0-9A-Za-z-]{6,}$/.test(code) ? await api.get(`/api/v1/catalog/scan?code=${encodeURIComponent(code)}`).catch(() => null) : null;
    if (hit) { await add(hit.variant_id, hit.quantity || 1); q.value = ''; results.value = []; return; }
    results.value = (await api.get('/api/v1/products' + qs({ q: code, limit: 12, kind: 'product' }))).items;
    if (!results.value.length) toast.error(t('مفيش صنف بالاسم أو الكود ده'));
  } catch (e) { toast.error(errText(e)); } finally { busy.value = false; }
}
async function choose(r: any) {
  if (r.variant_count > 1) { const p = await api.get(`/api/v1/products/${r.id}`); variants.value = p.variants; return; }
  await add(r.variant_id);
}
/** One extra read per line, so the form knows the balance, the unit and whether lots or serials are needed. */
async function add(variantId: string, qty = 1) {
  if (props.exclude?.includes(variantId)) { toast.error(t('الصنف ده موجود في القائمة')); variants.value = []; return; }
  busy.value = true;
  try {
    const d = await api.get(`/api/v1/inventory/stock/${variantId}`);
    emit('pick', { ...d.item, levels: d.levels }, qty);
    q.value = ''; results.value = []; variants.value = [];
  } catch (e) { toast.error(errText(e)); } finally { busy.value = false; }
}
</script>
