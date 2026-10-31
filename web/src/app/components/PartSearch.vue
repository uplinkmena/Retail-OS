<template>
  <div class="bis">
    <UiInput v-model="q" icon="search" :placeholder="placeholder || $t('اسم القطعة أو رقمها')" :aria-label="placeholder || $t('دوّر على قطعة')" autocomplete="off" @enter="hits[0] && pick(hits[0])" />
    <div v-if="hits.length" class="bk-hits bis-hits" role="listbox">
      <button v-for="h in hits" :key="h.variant_id" type="button" role="option" @click="pick(h)">
        <span class="grow stack" style="gap:0"><span>{{ h.name }}</span><span class="caption t-3">{{ ORIGIN()[h.origin] }}<template v-if="h.brand">، <bdi>{{ h.brand }}</bdi></template></span></span>
        <span v-if="h.free != null" class="caption" :class="h.free > 0 ? 't-3' : 't-bad'">{{ h.free > 0 ? $t('عندك {0}', [fmtNum(h.free)]) : $t('خلصان') }}</span>
        <span class="num sm">{{ fmtNum(h.price) }}</span>
      </button>
    </div>
    <p v-else-if="searched && q.trim().length >= 2" class="caption t-3 bis-none">{{ $t('مفيش قطعة كده.') }}</p>
  </div>
</template>
<script setup lang="ts">
import { ref, watch } from 'vue';
import { UiInput, fmtNum } from '../../ui';
import { api } from '../../api';
import { ORIGIN } from '../parts';
import '../bookings.css';
import '../books.css';
/** Finds a part by name, number or barcode and hands it back. */
defineProps<{ placeholder?: string }>();
const emit = defineEmits<{ (e: 'pick', item: any): void }>();
const q = ref(''); const hits = ref<any[]>([]); const searched = ref(false);
let timer: any = null;
watch(q, (v) => { clearTimeout(timer); searched.value = false; if (v.trim().length < 2) { hits.value = []; return; }
  timer = setTimeout(async () => { try { hits.value = (await api.get(`/api/v1/parts/find?q=${encodeURIComponent(v.trim())}`)).items.slice(0, 8); } catch { hits.value = []; } searched.value = true; }, 250); });
function pick(h: any) { emit('pick', h); q.value = ''; hits.value = []; }
</script>
