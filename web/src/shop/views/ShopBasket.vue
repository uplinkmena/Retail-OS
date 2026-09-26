<template>
  <div class="stack lg">
    <h1 class="sh-h1">{{ $t('السلة الأسبوعية') }}</h1>
    <p class="caption t-3">{{ $t('اللي بتجيبه كل أسبوع، محفوظ. هنسألك في معادك، وتوافق برسالة واحدة — والأسعار بتتحسب يوم الطلب مش يوم الحفظ.') }}</p>

    <UiSkeleton v-if="loading" :lines="6" />
    <template v-else>
      <UiEmpty v-if="!items.length" icon="cart" :title="$t('مفيش سلة محفوظة')" :text="$t('املأ سلتك بالعادة بتاعتك، وبعدين احفظها من هنا.')" />

      <div v-for="b in items" :key="b.id" class="sh-card stack">
        <div class="row between">
          <strong class="sm">{{ b.name || $t('سلتي') }}</strong>
          <UiBadge :tone="b.status === 'active' ? 'success' : 'neutral'" dot>{{ b.status === 'active' ? $t('شغالة') : $t('واقفة') }}</UiBadge>
        </div>
        <span class="caption t-3">
          {{ $t('كل {0} الساعة {1}', [WEEKDAYS[b.weekday], String(b.at_time).slice(0, 5)]) }} ·
          {{ b.type === 'pickup' ? $t('استلام') : $t('توصيل') }} · {{ $t('{0} صنف', [b.items.length]) }}
        </span>
        <div class="stack sm-gap">
          <div v-for="l in b.items" :key="l.variant_id" class="row between">
            <span class="sm truncate">{{ l.name }}</span>
            <span class="caption t-3"><span class="num">{{ l.qty }}</span> × {{ fmtMoney(l.price, currency) }}</span>
          </div>
        </div>
        <div class="row between">
          <strong class="num">{{ fmtMoney(sum(b), currency) }}</strong>
          <div class="row">
            <UiButton size="sm" icon="cart" @click="fill(b)">{{ $t('املأ السلة') }}</UiButton>
            <UiButton size="sm" variant="ghost" :icon="b.status === 'active' ? 'pause' : 'play'" :loading="busy === b.id" @click="toggle(b)">
              {{ b.status === 'active' ? $t('وقّفها') : $t('شغّلها') }}
            </UiButton>
            <UiButton size="sm" variant="ghost" icon="trash" :aria-label="$t('حذف')" @click="drop(b)" />
          </div>
        </div>
      </div>

      <section v-if="cart.lines.length" class="sh-card stack">
        <span class="label">{{ $t('احفظ اللي في سلتك دلوقتي') }}</span>
        <span class="caption t-3">{{ $t('{0} صنف في سلتك.', [cart.lines.length]) }}</span>
        <div class="form-grid">
          <UiField :label="$t('اسم السلة')" v-slot="x"><UiInput :id="x.id" v-model="form.name" :placeholder="$t('سلة الأسبوع')" /></UiField>
          <UiField :label="$t('يوم الأسبوع')" v-slot="x"><UiSelect :id="x.id" v-model.number="form.weekday" :options="WEEKDAYS.map((label, value) => ({ value, label }))" /></UiField>
          <UiField :label="$t('الساعة')" v-slot="x"><UiInput :id="x.id" v-model="form.at_time" type="time" /></UiField>
          <UiField :label="$t('توصيل ولا استلام')" v-slot="x">
            <UiSelect :id="x.id" v-model="form.type" :options="typeOptions" />
          </UiField>
          <UiField v-if="branches.length > 1" :label="$t('الفرع')" v-slot="x"><UiSelect :id="x.id" v-model="form.branch_id" :options="branchOptions" /></UiField>
          <UiField v-if="form.type === 'delivery' && addresses.length" :label="$t('العنوان')" v-slot="x"><UiSelect :id="x.id" v-model="form.address_id" :options="addressOptions" /></UiField>
        </div>
        <UiButton variant="primary" icon="check" :loading="busy === 'save'" :disabled="!form.branch_id" @click="save">{{ $t('خليها تتكرر كل أسبوع') }}</UiButton>
      </section>
      <UiButton v-else variant="outline" icon="cart" :to="`/s/${slug}`">{{ $t('ابدأ التسوق') }}</UiButton>
    </template>
  </div>
</template>
<script setup lang="ts">
import { computed, reactive, ref } from 'vue';
import { UiBadge, UiButton, UiEmpty, UiField, UiInput, UiSelect, UiSkeleton, confirm, fmtMoney, toast } from '../../ui';
import { api, errText } from '../../api';
import { add, cart, clearCart, shop, slug } from '../store';
import { t } from '../../i18n';

const WEEKDAYS = [t('الأحد'), t('الاتنين'), t('التلات'), t('الأربع'), t('الخميس'), t('الجمعة'), t('السبت')];

const items = ref<any[]>([]); const loading = ref(true); const busy = ref('');
const addresses = ref<any[]>([]);
const form = reactive<any>({ name: '', weekday: 5, at_time: '10:00', type: 'delivery', branch_id: '', address_id: '' });

const currency = computed(() => shop.value?.currency || 'EGP');
const branches = computed(() => shop.value?.branches || []);
const branchOptions = computed(() => branches.value.map((b: any) => ({ value: b.id, label: b.name })));
const addressOptions = computed(() => addresses.value.map((a: any) => ({ value: a.id, label: `${a.street}${a.landmark ? ' · ' + a.landmark : ''}` })));
const typeOptions = computed(() => [
  ...(shop.value?.delivery ? [{ value: 'delivery', label: t('توصيل') }] : []),
  ...(shop.value?.pickup ? [{ value: 'pickup', label: t('استلام') }] : []),
]);

function sum(b: any) { return b.items.reduce((n: number, l: any) => n + Number(l.qty) * Number(l.price), 0); }

async function load() {
  loading.value = true;
  try { items.value = (await api.get(`/api/v1/shop/${slug.value}/baskets`)).items; }
  catch (e) { toast.error(errText(e)); } finally { loading.value = false; }
}
async function loadMine() {
  try {
    const r = await api.get(`/api/v1/shop/${slug.value}/me`);
    addresses.value = r.addresses || [];
    form.address_id = addresses.value.find((a: any) => a.is_default)?.id || addresses.value[0]?.id || '';
  } catch { addresses.value = []; }
}
async function save() {
  busy.value = 'save';
  try {
    await api.put(`/api/v1/shop/${slug.value}/baskets`, {
      branch_id: form.branch_id, name: form.name.trim() || null, type: form.type,
      address_id: form.type === 'delivery' ? form.address_id || null : null,
      weekday: Number(form.weekday), at_time: form.at_time,
      lines: cart.lines.map((l) => ({ variant_id: l.variant_id, qty: Number(l.qty) })),
    });
    toast.success(t('اتحفظت')); await load();
  } catch (e) { toast.error(errText(e)); } finally { busy.value = ''; }
}
async function toggle(b: any) {
  busy.value = b.id;
  try { await api.post(`/api/v1/shop/${slug.value}/baskets/${b.id}/status`, { status: b.status === 'active' ? 'paused' : 'active' }); await load(); }
  catch (e) { toast.error(errText(e)); } finally { busy.value = ''; }
}
async function drop(b: any) {
  if (!(await confirm({ title: t('تحذف السلة دي؟'), message: t('مش هنسألك عنها تاني.'), danger: true }))) return;
  try { await api.del(`/api/v1/shop/${slug.value}/baskets/${b.id}`); await load(); }
  catch (e) { toast.error(errText(e)); }
}
function fill(b: any) {
  clearCart();
  for (const l of b.items) add({ variant_id: l.variant_id, name: l.name, price: l.price }, Number(l.qty));
  toast.success(t('سلتك اتملت'));
}
async function boot() {
  form.branch_id = branches.value[0]?.id || '';
  if (!shop.value?.delivery) form.type = 'pickup';
  await Promise.all([load(), loadMine()]);
}
boot();
</script>
