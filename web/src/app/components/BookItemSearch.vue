<template>
  <div class="bis">
    <UiInput ref="inp" v-model="q" icon="search" :placeholder="placeholder || $t('اسم الصنف أو الباركود')" :aria-label="placeholder || $t('دوّر على صنف')" autocomplete="off" @enter="hits[0] && pick(hits[0])" />
    <div v-if="hits.length" class="bk-hits bis-hits" role="listbox">
      <button v-for="h in hits" :key="h.variant_id" type="button" role="option" @click="pick(h)">
        <span class="grow">{{ h.name }}</span>
        <span v-if="h.free != null" class="caption" :class="h.free > 0 ? 't-3' : 't-bad'">{{ h.free > 0 ? $t('عندك {0}', [fmtNum(h.free)]) : $t('خلصان') }}</span>
        <span class="num sm">{{ fmtNum(h.price) }}</span>
      </button>
    </div>
    <p v-else-if="searched && q.trim().length >= 2" class="caption t-3 bis-none">{{ $t('مفيش صنف بالاسم ده.') }}</p>
  </div>
</template>
<script setup lang="ts">
import { ref, watch } from 'vue';
import { UiInput, fmtNum } from '../../ui';
import { api } from '../../api';
import '../bookings.css';
/** Finds an item on the shelf by name or barcode, with its price and what is free, and hands it back. */
defineProps<{ placeholder?: string }>();
const emit = defineEmits<{ (e: 'pick', item: any): void }>();
const q = ref(''); const hits = ref<any[]>([]); const searched = ref(false); const inp = ref<any>(null);
let timer: any = null;
watch(q, (v) => { clearTimeout(timer); searched.value = false; if (v.trim().length < 2) { hits.value = []; return; }
  timer = setTimeout(async () => { try { hits.value = (await api.get(`/api/v1/book/catalog?q=${encodeURIComponent(v.trim())}`)).items; } catch { hits.value = []; } searched.value = true; }, 250); });
function pick(h: any) { emit('pick', h); q.value = ''; hits.value = []; }
defineExpose({ focus: () => inp.value?.$el?.querySelector?.('input')?.focus?.() });
</script>
<style>
.bis{position:relative}
.bis-hits{position:absolute;inset-inline:0;top:calc(100% + 4px);z-index:6;box-shadow:var(--shadow-pop)}
.bis-hits button{display:flex;gap:10px;align-items:center}
.bis-none{margin:6px 0 0}
</style>
