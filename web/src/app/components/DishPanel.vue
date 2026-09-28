<template>
  <section class="panel">
    <div class="panel-body">
      <UiSwitch :model-value="menu.shown" :disabled="!editable" :label="$t('يظهر في المنيو')"
                :hint="menu.shown ? $t('الويتر والكاشير والعميل على التطبيق بيشوفوه.') : $t('مكوّن للمطبخ بس — مش ظاهر في المنيو ولا التطبيق، والكاشير لسه يقدر يبيعه.')" @update:model-value="setMenu" />
    </div>
  </section>

  <section v-if="hasModule('modifiers')" class="panel">
    <div class="panel-head"><h2>{{ $t('الاختيارات والإضافات') }}</h2><span class="caption t-3">{{ $t('الكاشير والويتر والعميل هيختاروا منها') }}</span></div>
    <div class="panel-body stack">
      <p v-if="!groups.length" class="sm t-3">{{ $t('مفيش مجموعات اختيارات لسه — اعملها من «إعداد المطعم».') }} <router-link to="/restaurant?tab=choices" class="t-brand">{{ $t('إعداد المطعم') }}</router-link></p>
      <label v-for="g in groups" :key="g.id" class="dp-check">
        <input type="checkbox" :checked="attached.includes(g.id)" :disabled="!editable" @change="toggleGroup(g.id)" />
        <span class="grow"><strong class="sm">{{ g.name }}</strong> <span class="caption t-3">· {{ g.options.map((o: any) => o.name + (o.price_delta ? ` +${fmtDec(o.price_delta)}` : '')).join('، ') }}</span></span>
      </label>
      <UiButton v-if="editable && groups.length" size="sm" class="self-start" :loading="busy === 'groups'" :disabled="!groupsDirty" @click="saveGroups">{{ $t('حفظ الاختيارات') }}</UiButton>
    </div>
  </section>

  <section v-if="hasModule('recipes')" class="panel">
    <div class="panel-head"><h2>{{ $t('الوصفة') }}</h2><span class="caption t-3">{{ life.track_inventory ? $t('لوحدة واحدة — بتتخصم وقت الإنتاج') : $t('الطبق بيخصم الخامات دي من المخزن كل ما يتباع') }}</span></div>
    <div class="panel-body stack">
      <div v-if="hasModule('production') && life.track_inventory" class="row wrap" style="align-items:flex-end">
        <UiField :label="$t('بيعيش كام يوم بعد ما يتعمل؟')" :hint="life.track_expiry ? $t('الإنتاج بيحط تاريخ الانتهاء لوحده.') : $t('فعّل متابعة الصلاحية للصنف عشان التاريخ يتسجّل.')" v-slot="x">
          <UiInput :id="x.id" v-model="lifeDays" class="dp-qty" dir="ltr" inputmode="numeric" :disabled="!editable" />
        </UiField>
        <UiButton v-if="editable" size="sm" :disabled="lifeDays === String(life.shelf_life_days ?? '')" @click="saveLife">{{ $t('حفظ') }}</UiButton>
      </div>
      <div v-for="(l, i) in lines" :key="l.ingredient_variant_id" class="dp-line">
        <span class="grow sm">{{ l.name }}</span>
        <UiInput v-model="l.qty" class="dp-qty" dir="ltr" inputmode="decimal" :disabled="!editable" :aria-label="$t('الكمية')" />
        <span class="caption t-3 dp-unit">{{ l.unit || '' }}</span>
        <span v-if="canCost" class="num sm dp-cost">{{ fmtMoney(Number(l.qty || 0) * (l.cost || 0), currency) }}</span>
        <UiButton v-if="editable" size="sm" variant="ghost" icon="trash" :aria-label="$t('شيل')" @click="lines.splice(i, 1)" />
      </div>
      <p v-if="!lines.length" class="sm t-3">{{ $t('مفيش خامات. ضيف مثلاً: عيش 1، فراخ 0.15 كيلو.') }}</p>
      <ItemPicker v-if="editable" :placeholder="$t('ضيف خامة — اسمها أو الباركود')" :exclude="lines.map((l) => l.ingredient_variant_id)" @pick="addIngredient" />
      <div v-if="canCost && lines.length" class="dp-sum">
        <span>{{ $t('تكلفة الطبق') }} <strong class="num">{{ fmtMoney(cost, currency) }}</strong></span>
        <span v-if="price > 0">{{ $t('نسبة الخامات') }} <UiBadge :tone="pct > 40 ? 'danger' : pct > 35 ? 'warning' : 'success'">{{ pct }}%</UiBadge></span>
      </div>
      <UiButton v-if="editable" size="sm" class="self-start" :loading="busy === 'recipe'" :disabled="!recipeDirty || lines.some((l) => !(Number(l.qty) > 0))" @click="saveRecipe">{{ $t('حفظ الوصفة') }}</UiButton>
    </div>
  </section>
</template>
<script setup lang="ts">
import { computed, onMounted, ref } from 'vue';
import ItemPicker from './ItemPicker.vue';
import { UiBadge, UiButton, UiField, UiInput, UiSwitch, fmtDec, fmtMoney, toast } from '../../ui';
import { api, errText } from '../../api';
import { can, hasModule, me } from '../session';
import { t } from '../../i18n';

/** What makes a product a dish: the questions it asks (size, extras) and what it takes out of the kitchen. */
const props = defineProps<{ productId: string; price: number }>();
const editable = computed(() => can('restaurant.manage'));
const canCost = computed(() => can('product.cost') || can('restaurant.manage'));
const currency = computed(() => me.value?.tenant.currency || 'EGP');
const groups = ref<any[]>([]); const attached = ref<string[]>([]); const savedGroups = ref(''); const busy = ref('');
const lines = ref<any[]>([]); const savedRecipe = ref('');
const menu = ref({ shown: true, decided: false });
const life = ref<any>({ track_inventory: false, track_expiry: false, shelf_life_days: null }); const lifeDays = ref('');
async function saveLife() {
  try { life.value = { ...life.value, ...(await api.put(`/api/v1/products/${props.productId}/shelf-life`, { days: lifeDays.value === '' ? null : Number(lifeDays.value) })) }; toast.success(t('اتحفظ')); }
  catch (e) { toast.error(errText(e)); }
}
async function setMenu(v: boolean) {
  try { menu.value = await api.put(`/api/v1/products/${props.productId}/menu`, { shown: v }); toast.success(v ? t('بقى ظاهر في المنيو') : t('اتشال من المنيو')); }
  catch (e) { toast.error(errText(e)); }
}
const groupsDirty = computed(() => attached.value.join(',') !== savedGroups.value);
const recipeDirty = computed(() => JSON.stringify(lines.value.map((l) => [l.ingredient_variant_id, Number(l.qty)])) !== savedRecipe.value);
const cost = computed(() => Math.round(lines.value.reduce((n, l) => n + Number(l.qty || 0) * (l.cost || 0), 0) * 100) / 100);
const pct = computed(() => (props.price > 0 ? Math.round((cost.value / props.price) * 1000) / 10 : 0));

async function load() {
  try {
    menu.value = await api.get(`/api/v1/products/${props.productId}/menu`);
    if (hasModule('production')) { life.value = await api.get(`/api/v1/products/${props.productId}/shelf-life`); lifeDays.value = life.value.shelf_life_days == null ? '' : String(life.value.shelf_life_days); }
    if (hasModule('modifiers')) {
      const [setup, mine] = await Promise.all([api.get('/api/v1/restaurant/setup').catch(() => ({ groups: [] })), api.get(`/api/v1/products/${props.productId}/modifiers`)]);
      groups.value = setup.groups || []; attached.value = mine.groups.map((g: any) => g.id); savedGroups.value = attached.value.join(',');
    }
    if (hasModule('recipes') && canCost.value) setRecipe(await api.get(`/api/v1/products/${props.productId}/recipe`));
  } catch (e) { toast.error(errText(e)); }
}
function setRecipe(r: any) {
  lines.value = r.lines.map((l: any) => ({ ingredient_variant_id: l.ingredient_variant_id, name: l.name, unit: l.unit, cost: l.cost, qty: String(l.qty) }));
  savedRecipe.value = JSON.stringify(lines.value.map((l) => [l.ingredient_variant_id, Number(l.qty)]));
}
function toggleGroup(id: string) { const i = attached.value.indexOf(id); if (i >= 0) attached.value.splice(i, 1); else attached.value.push(id); }
async function saveGroups() {
  busy.value = 'groups';
  try { const r = await api.put(`/api/v1/products/${props.productId}/modifiers`, { group_ids: attached.value }); attached.value = r.groups.map((g: any) => g.id); savedGroups.value = attached.value.join(','); toast.success(t('اتحفظ')); }
  catch (e) { toast.error(errText(e)); } finally { busy.value = ''; }
}
function addIngredient(item: any) {
  lines.value.push({ ingredient_variant_id: item.variant_id, name: item.variant_name ? `${item.name} — ${item.variant_name}` : item.name, unit: item.unit_symbol || item.unit || null, cost: Number(item.cost ?? item.avg_cost ?? 0) || 0, qty: '1' });
}
async function saveRecipe() {
  busy.value = 'recipe';
  try { setRecipe(await api.put(`/api/v1/products/${props.productId}/recipe`, { lines: lines.value.map((l) => ({ ingredient_variant_id: l.ingredient_variant_id, qty: Number(l.qty) })) })); toast.success(t('الوصفة اتحفظت — الخامات اللي عمرها ما اتباعت اتشالت من المنيو')); }
  catch (e) { toast.error(errText(e)); } finally { busy.value = ''; }
}
onMounted(load);
</script>
<style>
.dp-check{display:flex;align-items:center;gap:10px;padding:6px 0;cursor:pointer}
.dp-check input{width:16px;height:16px;accent-color:var(--brand)}
.dp-line{display:flex;align-items:center;gap:8px;padding:4px 0;border-bottom:1px solid var(--line)}
.dp-qty{width:90px}
.dp-unit{min-width:40px}
.dp-cost{min-width:80px;text-align:end}
.dp-sum{display:flex;gap:18px;flex-wrap:wrap;align-items:center;font-size:var(--fs-sm)}
</style>
