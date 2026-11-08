<template>
  <div class="stack lg">
    <PageHeader :title="$t('المقاولين')" :description="$t('كل مقاول أو نجار بحسابه الآجل ومواقعه. الفاتورة بتتكتب على الموقع، والكشف بيقول إيه راح فين.')">
      <template #actions><UiButton v-if="can('contractor.manage')" variant="primary" icon="plus" @click="newOpen = true">{{ $t('مقاول جديد') }}</UiButton></template>
    </PageHeader>
    <UiInput v-model="q" icon="search" :placeholder="$t('دوّر بالاسم أو الموبايل')" @update:model-value="debounced" />
    <section class="panel">
      <UiSkeleton v-if="!items" :lines="6" style="padding:18px" />
      <UiEmpty v-else-if="!items.length" icon="users" :title="$t('لسه مفيش مقاولين')" :text="$t('ضيف المقاول بحد الآجل بتاعه، وبعدين مواقعه.')">
        <UiButton v-if="can('contractor.manage')" variant="primary" icon="plus" @click="newOpen = true">{{ $t('مقاول جديد') }}</UiButton>
      </UiEmpty>
      <ul v-else class="tr-list">
        <li v-for="x in items" :key="x.id"><RouterLink :to="`/contractors/${x.id}`" class="tr-row link">
          <span class="tr-main"><strong class="sm">{{ x.name }}</strong><span class="caption t-3"><span v-if="x.phone" dir="ltr">{{ x.phone }}</span><template v-if="x.sites">، {{ $t('{0} موقع', [x.sites]) }}</template><template v-if="x.last_at">، {{ $t('آخر شراء {0}', [fmtRel(x.last_at)]) }}</template></span></span>
          <span v-if="can('customer.credit')" class="sm tr-num" :class="x.balance > 0 ? 't-bad' : 't-2'">{{ x.balance > 0 ? $t('عليه {0}', [fmtMoney(x.balance, cur)]) : $t('خالص') }}</span>
        </RouterLink></li>
      </ul>
    </section>
    <UiModal :open="newOpen" :title="$t('مقاول جديد')" @close="newOpen = false">
      <div class="stack">
        <UiField :label="$t('الاسم')" required><UiInput v-model="f.name" :placeholder="$t('المقاول محمود عبد الله')" /></UiField>
        <UiField :label="$t('الموبايل')"><UiInput v-model="f.phone" inputmode="tel" dir="ltr" /></UiField>
        <UiField :label="$t('حد الآجل')" :hint="$t('أقصى مبلغ يتسحب عليه بالآجل. صفر يعني كاش بس')"><UiInput v-model="f.credit_limit" inputmode="decimal" /></UiField>
      </div>
      <template #footer><UiButton variant="primary" icon="check" :loading="busy" :disabled="f.name.trim().length < 2" @click="save">{{ $t('احفظ') }}</UiButton></template>
    </UiModal>
  </div>
</template>
<script setup lang="ts">
import { computed, onMounted, reactive, ref } from 'vue';
import { useRouter } from 'vue-router';
import PageHeader from '../../shell/PageHeader.vue';
import { UiButton, UiEmpty, UiField, UiInput, UiModal, UiSkeleton, fmtMoney, fmtRel, toast } from '../../ui';
import { api, errText, qs } from '../../api';
import { can, me } from '../session';
import { toNum } from '../contractors';
import '../nursery.css';
import '../trades.css';

/** Contractors: customers on account or with sites, their balance and their sites. */
const router = useRouter();
const cur = computed(() => me.value?.tenant.currency || 'EGP');
const q = ref(''); const items = ref<any[] | null>(null); const newOpen = ref(false); const busy = ref(false);
const f = reactive({ name: '', phone: '', credit_limit: '' });
async function load() { try { items.value = (await api.get('/api/v1/contractors' + qs({ q: q.value }))).items; } catch (e) { toast.error(errText(e)); items.value = []; } }
let tm: any = null;
function debounced() { clearTimeout(tm); tm = setTimeout(load, 300); }
async function save() {
  busy.value = true;
  try { const r = await api.post('/api/v1/contractors', { name: f.name.trim(), phone: f.phone.trim() || null, credit_limit: toNum(f.credit_limit) }); newOpen.value = false; router.push(`/contractors/${r.id}`); }
  catch (e) { toast.error(errText(e)); } finally { busy.value = false; }
}
onMounted(load);
</script>
