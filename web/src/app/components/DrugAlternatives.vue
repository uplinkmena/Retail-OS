<template>
  <UiModal :open="!!productId" :title="d ? $t('بدائل «{0}»', [d.item.name]) : $t('البدائل')" size="md" @close="$emit('close')">
    <UiSkeleton v-if="!d" :lines="4" />
    <div v-else class="stack">
      <div class="da-head">
        <UiBadge :tone="d.item.available > 0 ? 'success' : 'danger'" dot>{{ d.item.available > 0 ? $t('متاح {0}', [fmtNum(d.item.available, 3)]) : $t('خلصان') }}</UiBadge>
        <span v-if="d.item.ingredient" class="sm">{{ $t('المادة الفعالة: {0}', [d.item.ingredient]) }}<template v-if="d.item.strength">، {{ d.item.strength }}</template><template v-if="d.item.form">، {{ d.item.form }}</template></span>
      </div>
      <UiEmpty v-if="!d.item.ingredient" icon="pill" :title="$t('الدوا ده مالوش مادة فعالة متسجلة')" :text="$t('اكتب مادته الفعالة في «بيانات الأدوية» عشان بدايله تظهر هنا.')" />
      <UiEmpty v-else-if="!d.items.length" icon="pill" :title="$t('مفيش بديل بنفس المادة الفعالة')" :text="$t('سجّله في النواقص، ونبلّغ العميل أول ما يوصل.')" />
      <ul v-else class="da-list">
        <li v-for="a in d.items" :key="a.product_id" class="da-row" :class="{ out: a.available <= 0 }">
          <span class="da-main">
            <strong class="sm">{{ a.name }}</strong>
            <span class="da-tags">
              <span class="da-tag" :class="{ same: a.same_strength }">{{ a.strength || $t('تركيز مش مكتوب') }}</span>
              <span v-if="a.form" class="da-tag" :class="{ same: a.same_form }">{{ a.form }}</span>
              <span v-if="a.company" class="caption t-3">{{ a.company }}</span>
            </span>
          </span>
          <span class="da-side">
            <span class="num">{{ fmtMoney(a.price, cur) }}</span>
            <span class="caption" :class="a.available > 0 ? 't-ok' : 't-3'">{{ a.available > 0 ? $t('متاح {0}', [fmtNum(a.available, 3)]) : $t('خلصان') }}</span>
          </span>
          <UiButton v-if="pickable" size="sm" :variant="a.available > 0 && a.same_strength ? 'primary' : 'outline'" :disabled="a.available <= 0" icon="plus" @click="$emit('pick', a)">{{ $t('ضيفه') }}</UiButton>
        </li>
      </ul>
      <p v-if="d.items.some((a: any) => !a.same_strength)" class="caption t-3">{{ $t('اللي تركيزه مختلف محتاج رأي الصيدلي قبل ما يتصرف.') }}</p>
      <div v-if="canShort" class="row" style="justify-content:flex-end">
        <UiButton variant="ghost" icon="note" @click="$emit('shortage', d.item)">{{ $t('سجّله في النواقص') }}</UiButton>
      </div>
    </div>
  </UiModal>
</template>
<script setup lang="ts">
import { computed, ref, watch } from 'vue';
import { UiBadge, UiButton, UiEmpty, UiModal, UiSkeleton, fmtMoney, fmtNum, toast } from '../../ui';
import { api, errText } from '../../api';
import { can, me } from '../session';

/** What else has the same active ingredient: on the shelf first, the same strength and form first. The till adds one with a tap. */
const props = defineProps<{ productId: string | null; pickable?: boolean }>();
defineEmits<{ (e: 'close'): void; (e: 'pick', a: any): void; (e: 'shortage', item: any): void }>();
const cur = computed(() => me.value?.tenant.currency || 'EGP');
const canShort = computed(() => can('pharmacy.dispense'));
const d = ref<any>(null);
watch(() => props.productId, async (id) => {
  d.value = null;
  if (!id) return;
  try { d.value = await api.get(`/api/v1/pharmacy/alternatives/${id}`); } catch (e) { toast.error(errText(e)); }
}, { immediate: true });
</script>
<style>
.da-head{display:flex;flex-wrap:wrap;gap:10px;align-items:center}
.da-list{list-style:none;margin:0;padding:0;display:flex;flex-direction:column;gap:8px}
.da-row{display:flex;align-items:center;gap:12px;padding:10px 12px;border:1px solid var(--line);border-radius:var(--r-2);background:var(--tile)}
.da-row.out{opacity:.62}
.da-main{display:flex;flex-direction:column;gap:4px;flex:1;min-width:0}
.da-tags{display:flex;flex-wrap:wrap;gap:6px;align-items:center}
.da-tag{font-size:var(--fs-xs, 12px);padding:2px 8px;border-radius:999px;border:1px solid var(--line);color:var(--ink-2)}
.da-tag.same{border-color:color-mix(in srgb,var(--brand) 45%,transparent);color:var(--brand-text, var(--ink));background:color-mix(in srgb,var(--brand) 9%,transparent)}
.da-side{display:flex;flex-direction:column;align-items:flex-end;gap:2px;white-space:nowrap}
@media (max-width:560px){.da-row{flex-wrap:wrap}.da-side{align-items:flex-start}}
</style>
