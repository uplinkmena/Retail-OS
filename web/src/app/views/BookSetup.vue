<template>
  <div class="stack lg">
    <PageHeader :title="$t('إعداد المكتبة')" :description="$t('خصم القوايم، أيام حجز الكتب، وأسعار التصوير.')" />
    <UiSkeleton v-if="!r" :lines="8" />
    <template v-else>
      <section class="panel">
        <div class="panel-head"><h2>{{ $t('القوايم والكتب') }}</h2></div>
        <div class="panel-body form-grid">
          <UiField :label="$t('خصم القايمة %')" :hint="$t('بيتخصم من كل صنف لما القايمة تتباع أو تتطلب كقايمة')" v-slot="x"><UiInput :id="x.id" v-model="r.list_discount_pct" type="number" dir="ltr" :disabled="!edit" /></UiField>
          <UiField :label="$t('الكتاب المحجوز يستنى كام يوم')" :hint="$t('بعدها بيرجع للرف ويروح للي بعده في الدور')" v-slot="x"><UiInput :id="x.id" v-model="r.hold_days" type="number" dir="ltr" :disabled="!edit" /></UiField>
        </div>
      </section>
      <section class="panel">
        <div class="panel-head"><h2>{{ $t('أسعار التصوير') }}</h2><span class="caption t-3">{{ cur }}</span></div>
        <div class="panel-body form-grid">
          <UiField :label="$t('الوش أبيض وأسود')" v-slot="x"><UiInput :id="x.id" v-model="r.print.bw" type="number" step="0.25" dir="ltr" :disabled="!edit" /></UiField>
          <UiField :label="$t('الوش ألوان')" v-slot="x"><UiInput :id="x.id" v-model="r.print.color" type="number" step="0.25" dir="ltr" :disabled="!edit" /></UiField>
          <UiField :label="$t('A3 بكام ضعف')" v-slot="x"><UiInput :id="x.id" v-model="r.print.a3_factor" type="number" step="0.5" dir="ltr" :disabled="!edit" /></UiField>
          <UiField :label="$t('خصم الوشين %')" :hint="$t('0 = نفس سعر الوش')" v-slot="x"><UiInput :id="x.id" v-model="r.print.duplex_pct" type="number" dir="ltr" :disabled="!edit" /></UiField>
          <UiField :label="$t('دبوس')" v-slot="x"><UiInput :id="x.id" v-model="r.print.staple" type="number" dir="ltr" :disabled="!edit" /></UiField>
          <UiField :label="$t('تجليد سلك')" v-slot="x"><UiInput :id="x.id" v-model="r.print.spiral" type="number" dir="ltr" :disabled="!edit" /></UiField>
          <UiField :label="$t('تجليد حراري')" v-slot="x"><UiInput :id="x.id" v-model="r.print.thermal" type="number" dir="ltr" :disabled="!edit" /></UiField>
          <UiField :label="$t('تغليف الفرخ')" v-slot="x"><UiInput :id="x.id" v-model="r.print.lamination" type="number" dir="ltr" :disabled="!edit" /></UiField>
          <UiField :label="$t('أقل حساب')" v-slot="x"><UiInput :id="x.id" v-model="r.print.min" type="number" dir="ltr" :disabled="!edit" /></UiField>
        </div>
        <p class="caption t-3" style="margin:0;padding:0 18px 16px">{{ $t('الورق بيتخصم من صنف «ورق تصوير A4 (فرخ)» في المخزون — زوّد رصيده من المشتريات.') }}</p>
      </section>
      <div v-if="edit"><UiButton variant="primary" icon="check" :loading="busy" @click="save">{{ $t('حفظ') }}</UiButton></div>
    </template>
  </div>
</template>
<script setup lang="ts">
import { computed, onMounted, ref } from 'vue';
import PageHeader from '../../shell/PageHeader.vue';
import { UiButton, UiField, UiInput, UiSkeleton, toast } from '../../ui';
import { api, errText } from '../../api';
import { can, me } from '../session';
import { t } from '../../i18n';

/** What a bookshop decides once: its list discount, how long a book waits for its parent, and what a copy costs. */
const cur = computed(() => me.value?.tenant.currency || 'EGP');
const edit = computed(() => can('book.manage'));
const r = ref<any>(null); const busy = ref(false);
async function load() { try { const s = (await api.get('/api/v1/book/setup')).settings; r.value = { ...s, print: { ...s.print } }; } catch (e) { toast.error(errText(e)); } }
async function save() {
  busy.value = true;
  const n = (v: any) => Number(v) || 0;
  try { await api.put('/api/v1/book/settings', { list_discount_pct: n(r.value.list_discount_pct), hold_days: Math.max(1, n(r.value.hold_days)),
      print: Object.fromEntries(Object.entries(r.value.print).map(([k, v]) => [k, k === 'a3_factor' ? Math.max(1, n(v)) : n(v)])) });
    toast.success(t('اتحفظ')); await load(); }
  catch (e) { toast.error(errText(e)); } finally { busy.value = false; }
}
onMounted(load);
</script>
