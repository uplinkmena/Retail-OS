<template>
  <div class="stack lg">
    <UiError v-if="loadError" :request-id="loadError?.body?.request_id" @retry="init" />
    <UiSkeleton v-else-if="!meta" :lines="12" />
    <template v-else>
      <PageHeader :title="isNew ? (form.kind === 'service' ? $t('خدمة جديدة') : $t('صنف جديد')) : form.name || $t('صنف')" :description="isNew ? $t('ابدأ بالباركود لو موجود: لو الصنف في كتالوج UPLINKO هنجيب اسمه وصورته.') : `${original?.sku || ''}`">
        <template #status><UiBadge v-if="!isNew" :tone="form.status === 'active' ? 'success' : form.status === 'draft' ? 'warning' : 'neutral'" dot>{{ STATUS[form.status] }}</UiBadge></template>
        <template #actions>
          <UiButton icon="arrow-right" variant="ghost" to="/products">{{ $t('رجوع') }}</UiButton>
          <UiMenu v-if="!isNew && can('product.manage')" :items="menu" align="end"><template #trigger><UiButton icon="dots" :aria-label="$t('إجراءات أخرى')" /></template></UiMenu>
          <UiButton v-if="can('product.manage')" variant="primary" icon="check" :loading="saving" @click="save">{{ isNew ? $t('حفظ الصنف') : $t('حفظ التعديلات') }}</UiButton>
        </template>
      </PageHeader>
      <UiAlert v-if="formErr" tone="danger">{{ formErr }}</UiAlert>

      <div class="pe-grid">
        <div class="stack lg">
          <!-- barcode first (new products) -->
          <section v-if="isNew && form.kind === 'product'" class="panel">
            <div class="panel-head"><h2>{{ $t('الباركود') }}</h2><span class="caption t-3">{{ $t('امسحه بالسكانر أو اكتبه') }}</span></div>
            <div class="panel-body stack">
              <div class="hstack">
                <UiInput v-model="scanCode" icon="barcode" mono class="grow" :placeholder="$t('امسح أو اكتب الباركود واضغط Enter')" @enter="lookupFirst" />
                <UiButton @click="lookupFirst" :loading="looking">{{ $t('بحث') }}</UiButton>
                <UiButton variant="ghost" @click="genInternal">{{ $t('باركود داخلي') }}</UiButton>
              </div>
              <UiAlert v-if="lookup?.local" tone="warning" :title="$t('الصنف ده موجود عندك بالفعل')"><router-link :to="`/products/${lookup.local.id}`">{{ lookup.local.name }}</router-link></UiAlert>
              <div v-else-if="lookup?.global" class="gsug">
                <ProductThumb :src="lookup.global.image_url" :name="lookup.global.name" size="md" />
                <span class="grow stack" style="gap:2px"><span class="caption t-3">{{ $t('لقيناه في كتالوج UPLINKO') }}</span><strong>{{ lookup.global.name }}</strong><span v-if="lookup.global.brand_name" class="caption t-3">{{ lookup.global.brand_name }}</span></span>
                <UiButton variant="primary" size="sm" @click="useGlobal">{{ $t('استخدم الاسم') }}</UiButton>
              </div>
              <p v-else-if="lookup" class="caption t-3">{{ lookup.valid_gtin ? $t('باركود صحيح ومش موجود في الكتالوج. أول ما ترفع صورة هتتبعت للمراجعة وتفيد باقي المحلات.') : $t('كود داخلي أو غير قياسي، هيتسجل عندك بس.') }}</p>
            </div>
          </section>

          <!-- basics -->
          <section class="panel">
            <div class="panel-head"><h2>{{ $t('البيانات الأساسية') }}</h2>
              <div v-if="meta.modules.includes('services') && isNew" class="seg" role="radiogroup" :aria-label="$t('النوع')">
                <button type="button" role="radio" :aria-checked="form.kind === 'product'" :class="{ on: form.kind === 'product' }" @click="setKind('product')">{{ $t('منتج') }}</button>
                <button type="button" role="radio" :aria-checked="form.kind === 'service'" :class="{ on: form.kind === 'service' }" @click="setKind('service')">{{ $t('خدمة') }}</button>
              </div>
            </div>
            <div class="panel-body stack">
              <div class="form-grid">
                <UiField :label="$t('الاسم')" required v-slot="x"><UiInput :id="x.id" v-model="form.name" /></UiField>
                <UiField :label="$t('الاسم بالإنجليزي')" v-slot="x"><UiInput :id="x.id" v-model="form.name_en" dir="ltr" /></UiField>
                <UiField :label="$t('التصنيف')" v-slot="x"><UiSelect :id="x.id" v-model="form.category_id" :options="[{ value: '', label: $t('بدون تصنيف') }, ...catOptions]" /></UiField>
                <UiField :label="$t('الماركة')" v-slot="x">
                  <div class="hstack"><UiSelect :id="x.id" v-model="form.brand_id" :options="[{ value: '', label: $t('بدون ماركة') }, ...meta.brands.map((b: any) => ({ value: b.id, label: b.name }))]" /><UiButton v-if="can('product.manage')" icon="plus" :aria-label="$t('ماركة جديدة')" @click="addBrand" /></div>
                </UiField>
                <UiField :label="$t('كود الصنف (SKU)')" :hint="$t('سيبه فاضي ونعمله تلقائي')" v-slot="x"><UiInput :id="x.id" v-model="form.sku" mono /></UiField>
                <UiField v-if="form.kind === 'service'" :label="$t('مدة الخدمة (دقيقة)')" v-slot="x"><UiInput :id="x.id" v-model="form.duration_minutes" mono inputmode="numeric" /></UiField>
              </div>
              <UiField :label="$t('الوصف')" v-slot="x"><UiTextarea :id="x.id" v-model="form.description" :rows="2" /></UiField>
            </div>
          </section>

          <!-- price & variants -->
          <section class="panel">
            <div class="panel-head"><h2>{{ $t('السعر') }}</h2>
              <UiSwitch v-if="meta.modules.includes('variants') && form.kind === 'product'" v-model="form.hasVariants" :label="$t('مقاسات أو ألوان')" />
            </div>
            <div class="panel-body stack">
              <template v-if="!form.hasVariants">
                <div class="form-grid">
                  <UiField :label="form.sold_by_weight ? $t('السعر لكل {0}', [unitSymbol]) : $t('سعر البيع')" required v-slot="x"><UiInput :id="x.id" v-model="v0.price" mono inputmode="decimal" :disabled="!isNew && !can('product.price')" /></UiField>
                  <UiField v-if="can('product.cost')" :label="$t('التكلفة')" :hint="marginText(v0)" v-slot="x"><UiInput :id="x.id" v-model="v0.cost" mono inputmode="decimal" /></UiField>
                  <UiField v-if="meta.modules.includes('wholesale')" :label="$t('سعر الجملة')" v-slot="x"><UiInput :id="x.id" v-model="v0.wholesale_price" mono inputmode="decimal" /></UiField>
                  <UiField :label="$t('الضريبة')" :hint="meta.settings.tax?.enabled ? '' : $t('الضريبة مش مفعّلة في الإعدادات')" v-slot="x"><UiSelect :id="x.id" v-model="form.tax_rate_id" :options="[{ value: '', label: $t('الافتراضي') }, ...meta.tax_rates.map((r: any) => ({ value: r.id, label: `${r.name} (${Number(r.rate)}%)` }))]" /></UiField>
                </div>
                <div v-if="form.kind === 'product'" class="stack sm-gap">
                  <span class="label">{{ $t('الباركود') }}</span>
                  <BarcodeChips v-model="v0.barcodes" @generate="genInto(v0)" />
                </div>
              </template>
              <template v-else>
                <div v-for="(o, oi) in form.variant_options" :key="oi" class="opt-row">
                  <UiInput v-model="o.name" :placeholder="$t('اسم الخاصية: المقاس، اللون…')" style="max-width:180px" />
                  <ChipsInput v-model="o.values" :placeholder="$t('اكتب قيمة واضغط Enter')" class="grow" />
                  <UiButton icon="trash" variant="ghost" :aria-label="$t('حذف')" @click="form.variant_options.splice(oi, 1)" />
                </div>
                <div class="row">
                  <UiButton v-if="form.variant_options.length < 3" icon="plus" size="sm" @click="form.variant_options.push({ name: '', values: [] })">{{ $t('خاصية') }}</UiButton>
                  <UiButton size="sm" variant="primary" icon="refresh" :disabled="!optionsReady" @click="buildVariants">{{ $t('توليد النسخ ({0})', [comboCount]) }}</UiButton>
                  <span class="grow"></span>
                  <UiButton size="sm" variant="ghost" @click="samePrice">{{ $t('نفس السعر للكل') }}</UiButton>
                </div>
                <div class="vtable-wrap">
                  <table class="vtable">
                    <thead><tr><th>{{ $t('النسخة') }}</th><th>{{ $t('السعر') }}</th><th v-if="can('product.cost')">{{ $t('التكلفة') }}</th><th>{{ $t('الباركود') }}</th><th>{{ $t('الكود') }}</th><th></th></tr></thead>
                    <tbody>
                      <tr v-for="(v, vi) in form.variants" :key="v.key">
                        <td><strong class="sm">{{ v.name || $t('نسخة {0}', [vi + 1]) }}</strong></td>
                        <td><input class="ui-control mono" v-model="v.price" inputmode="decimal" :aria-label="$t('السعر')" :disabled="!!v.id && !can('product.price')" /></td>
                        <td v-if="can('product.cost')"><input class="ui-control mono" v-model="v.cost" inputmode="decimal" :aria-label="$t('التكلفة')" /></td>
                        <td><input class="ui-control mono" :value="v.barcodes[0] || ''" @change="(e) => (v.barcodes = [(e.target as HTMLInputElement).value.trim()].filter(Boolean))" :aria-label="$t('الباركود')" /></td>
                        <td><input class="ui-control mono" v-model="v.sku" :aria-label="$t('الكود')" /></td>
                        <td><UiButton icon="barcode" size="sm" variant="ghost" :aria-label="$t('باركود داخلي')" :title="$t('باركود داخلي')" @click="genInto(v)" /></td>
                      </tr>
                    </tbody>
                  </table>
                </div>
              </template>
            </div>
          </section>

          <!-- a dish: its choices and its recipe -->
          <DishPanel v-if="!isNew && (hasModule('modifiers') || hasModule('recipes'))" :product-id="String(route.params.id)" :price="Number(v0?.price || 0)" />

          <!-- units & weight -->
          <section v-if="form.kind === 'product'" class="panel">
            <div class="panel-head"><h2>{{ $t('الوحدة والتعبئة') }}</h2></div>
            <div class="panel-body stack">
              <div class="form-grid">
                <UiField :label="$t('الوحدة الأساسية')" v-slot="x"><UiSelect :id="x.id" v-model="form.base_unit_id" :options="unitOptions" /></UiField>
                <template v-if="meta.modules.includes('weights')">
                  <UiField :label="$t('بيع بالوزن')" v-slot="x"><UiSwitch :id="x.id" v-model="form.sold_by_weight" :label="form.sold_by_weight ? $t('نعم، الكمية بالكيلو') : $t('لا')" /></UiField>
                  <UiField v-if="form.sold_by_weight" :label="$t('كود الميزان (PLU)')" :hint="$t('الرقم اللي متسجل للصنف على الميزان')" v-slot="x"><UiInput :id="x.id" v-model="form.scale_plu" mono inputmode="numeric" /></UiField>
                </template>
              </div>
              <div class="stack sm-gap">
                <span class="label">{{ $t('وحدات تعبئة (كرتونة، علبة…)') }}</span>
                <div v-for="(u, ui) in form.units" :key="ui" class="unit-row">
                  <UiSelect v-model="u.unit_id" :options="unitOptions.filter((o: any) => o.value !== form.base_unit_id)" />
                  <span class="caption t-3">=</span>
                  <UiInput v-model="u.factor" mono inputmode="decimal" style="max-width:110px" :aria-label="$t('العدد')" />
                  <span class="caption t-3">{{ unitSymbol }}</span>
                  <UiInput v-model="u.price" mono inputmode="decimal" :placeholder="$t('سعرها (اختياري)')" style="max-width:150px" />
                  <UiInput v-model="u.barcode" mono :placeholder="$t('باركود الكرتونة')" class="grow" />
                  <UiButton icon="trash" variant="ghost" :aria-label="$t('حذف')" @click="form.units.splice(ui, 1)" />
                </div>
                <div><UiButton size="sm" icon="plus" @click="form.units.push({ unit_id: unitOptions.find((o: any) => o.value !== form.base_unit_id)?.value || '', factor: 12, price: '', barcode: '' })">{{ $t('وحدة تعبئة') }}</UiButton></div>
              </div>
            </div>
          </section>

          <!-- behaviour -->
          <section v-if="form.kind === 'product' && (meta.modules.includes('batches_expiry') || meta.modules.includes('serials') || meta.modules.includes('warranty'))" class="panel">
            <div class="panel-head"><h2>{{ $t('التتبع والضمان') }}</h2><span class="caption t-3">{{ $t('للأصناف اللي ليها تاريخ صلاحية أو رقم لكل قطعة') }}</span></div>
            <div class="panel-body form-grid">
              <UiSwitch v-if="meta.modules.includes('batches_expiry')" v-model="form.track_expiry" :label="$t('تتبع الصلاحية والتشغيلات')" />
              <UiField v-if="meta.modules.includes('serials')" :label="$t('رقم مميز لكل قطعة')" v-slot="x"><UiSelect :id="x.id" v-model="form.serial_kind" :options="[{ value: 'none', label: $t('لا') }, { value: 'serial', label: $t('سيريال') }, { value: 'imei', label: 'IMEI' }]" /></UiField>
              <UiField v-if="meta.modules.includes('warranty') || meta.modules.includes('serials')" :label="$t('الضمان (شهور)')" v-slot="x"><UiInput :id="x.id" v-model="form.warranty_months" mono inputmode="numeric" /></UiField>
            </div>
          </section>

          <!-- custom fields -->
          <section v-if="fields.length" class="panel">
            <div class="panel-head"><h2>{{ $t('حقول إضافية') }}</h2></div>
            <div class="panel-body form-grid">
              <template v-for="fd in fields" :key="fd.key">
                <UiSwitch v-if="fd.type === 'boolean'" v-model="form.attributes[fd.key]" :label="fd.label" />
                <UiField v-else :label="fd.label" :required="fd.required" v-slot="x">
                  <UiSelect v-if="fd.type === 'select'" :id="x.id" v-model="form.attributes[fd.key]" :options="[{ value: '', label: '—' }, ...fd.options.map((o: string) => ({ value: o, label: o }))]" />
                  <UiInput v-else :id="x.id" v-model="form.attributes[fd.key]" :mono="fd.type === 'number'" :inputmode="fd.type === 'number' ? 'decimal' : undefined" />
                </UiField>
              </template>
            </div>
          </section>
        </div>

        <aside class="stack lg">
          <section class="panel">
            <div class="panel-head"><h2>{{ $t('الصور') }}</h2><span class="caption t-3">{{ $t('{0} صورة', [images.length]) }}</span></div>
            <div class="panel-body stack">
              <div class="pe-main"><ProductThumb :src="mainImage" :name="form.name || '?'" size="lg" /></div>
              <div v-if="images.length" class="pe-thumbs">
                <div v-for="m in images" :key="m.key" class="pe-thumb" :class="{ on: m.primary }">
                  <img :src="m.thumb" alt="" />
                  <div class="pe-thumb-actions">
                    <button v-if="!m.primary && m.media_id" type="button" :title="$t('اجعلها الأساسية')" :aria-label="$t('اجعلها الأساسية')" @click="makePrimary(m)"><UiIcon name="star" :size="14" /></button>
                    <button type="button" :title="$t('حذف')" :aria-label="$t('حذف')" @click="removeImage(m)"><UiIcon name="trash" :size="14" /></button>
                  </div>
                  <span v-if="m.source === 'global'" class="pe-src">UPLINKO</span>
                </div>
              </div>
              <label v-if="can('media.manage')" class="ui-btn secondary block" :class="{ loading: uploading }"><UiIcon :name="uploading ? 'spinner' : 'upload'" :size="16" :class="{ spin: uploading }" />{{ $t('إضافة صور') }}<input type="file" accept="image/*" multiple class="sr-only" :disabled="uploading" @change="pickImages" /></label>
              <p class="caption t-3">{{ $t('الصورة بتظهر في الكاشير وتطبيق العميل والبحث. لو الصنف عليه باركود حقيقي، اسمه وصورته (من غير السعر) بيتبعتوا لكتالوج UPLINKO بعد المراجعة.') }}</p>
            </div>
          </section>
          <section class="panel">
            <div class="panel-head"><h2>{{ $t('الحالة') }}</h2></div>
            <div class="panel-body stack">
              <UiSelect v-model="form.status" :options="[{ value: 'active', label: $t('نشط، بيظهر في البيع') }, { value: 'draft', label: $t('مسودة، مش ظاهر') }, ...(isNew ? [] : [{ value: 'archived', label: $t('مؤرشف') }])]" />
              <UiSwitch v-if="form.kind === 'product'" v-model="form.track_inventory" :label="$t('متابعة المخزون')" :hint="$t('كل بيعة بتخصم من الكمية اللي في المخزن')" />
              <!-- a new item comes with what is on the shelf, so it can be sold straight away (posted as its opening stock) -->
              <UiField v-if="askOpening" :label="$t('الكمية اللي عندك دلوقتي')" :hint="$t('بتتسجّل في المخزن عشان تبيعه على طول. سيبها فاضية لو مفيش.')" v-slot="x">
                <UiInput :id="x.id" v-model="opening" mono inputmode="decimal" :placeholder="unitSymbol ? $t('مثلًا 10 {0}', [unitSymbol]) : $t('مثلًا 10')" />
              </UiField>
            </div>
          </section>
          <section v-if="original?.price_history?.length" class="panel">
            <div class="panel-head"><h2>{{ $t('تاريخ الأسعار') }}</h2></div>
            <div class="panel-body"><ul class="act">
              <li v-for="(h, i) in original.price_history" :key="i"><span class="grow sm">{{ FIELD[h.field] }}: <span class="num t-3">{{ h.old_value != null ? fmtNum(h.old_value, 2) : '—' }}</span> ← <span class="num"><strong>{{ fmtNum(h.new_value, 2) }}</strong></span><span class="caption t-3"> · {{ h.by }}</span></span><time class="caption t-3">{{ fmtRel(h.at) }}</time></li>
            </ul></div>
          </section>
        </aside>
      </div>
    </template>
  </div>
</template>
<script setup lang="ts">
import { computed, onMounted, reactive, ref, watch } from 'vue';
import { useRoute, useRouter } from 'vue-router';
import PageHeader from '../../shell/PageHeader.vue';
import ProductThumb from '../components/ProductThumb.vue';
import BarcodeChips from '../components/BarcodeChips.vue';
import ChipsInput from '../components/ChipsInput.vue';
import DishPanel from '../components/DishPanel.vue';
import { UiButton, UiBadge, UiField, UiInput, UiSelect, UiTextarea, UiSwitch, UiAlert, UiIcon, UiMenu, UiSkeleton, UiError, fmtNum, fmtRel, toast, confirm, prompt } from '../../ui';
import { api, errText } from '../../api';
import { can, hasModule } from '../session';
import { prepareImage } from '../../lib/image';
import { t } from '../../i18n';

const route = useRoute(); const router = useRouter();
const STATUS: Record<string, string> = { active: t('نشط'), draft: t('مسودة'), archived: t('مؤرشف') };
const FIELD: Record<string, string> = { price: t('السعر'), cost: t('التكلفة'), wholesale_price: t('الجملة') };
const isNew = computed(() => !route.params.id);
const meta = ref<any>(null); const original = ref<any>(null); const loadError = ref<any>(null);
const saving = ref(false); const formErr = ref(''); const uploading = ref(false);
let vk = 0;
const blankVariant = (o: any = {}) => ({ key: ++vk, id: null as string | null, name: '', options: {} as Record<string, string>, sku: '', price: '' as any, cost: '' as any, wholesale_price: '' as any, barcodes: [] as string[], ...o });
const form = reactive<any>({ kind: 'product', name: '', name_en: '', description: '', sku: '', category_id: '', brand_id: '', base_unit_id: '', tax_rate_id: '',
  track_inventory: true, sold_by_weight: false, scale_plu: '', track_expiry: false, serial_kind: 'none', warranty_months: '', duration_minutes: '', status: 'active', attributes: {},
  hasVariants: false, variant_options: [] as any[], variants: [blankVariant()], units: [] as any[] });
const v0 = computed(() => form.variants[0]);
// «الكمية اللي عندك دلوقتي»: a new plain stocked item, by someone who may enter stock (the server posts it as the opening stock)
const opening = ref('');
const askOpening = computed(() => isNew.value && form.kind === 'product' && form.track_inventory && !form.hasVariants && !form.track_expiry && form.serial_kind === 'none'
  && hasModule('inventory') && can('inventory.adjust'));
const fields = computed<any[]>(() => meta.value?.settings.product_fields || []);
const unitOptions = computed(() => (meta.value?.units || []).filter((u: any) => u.status === 'active').map((u: any) => ({ value: u.id, label: u.name })));
const unitSymbol = computed(() => meta.value?.units.find((u: any) => u.id === form.base_unit_id)?.symbol || '');
const catOptions = computed(() => { const c = meta.value?.categories || []; return c.filter((x: any) => !x.parent_id).flatMap((x: any) => [{ value: x.id, label: x.name }, ...c.filter((s: any) => s.parent_id === x.id).map((s: any) => ({ value: s.id, label: `— ${s.name}` }))]); });
function marginText(v: any) { const p = Number(v.price), c = Number(v.cost); return p > 0 && v.cost !== '' && c >= 0 ? t('هامش الربح {0}%', [Math.round(((p - c) / p) * 1000) / 10]) : ''; }

function setKind(k: string) {
  form.kind = k;
  const svc = meta.value.units.find((u: any) => u.code === 'service') || meta.value.units.find((u: any) => u.kind === 'service');
  const piece = meta.value.units.find((u: any) => u.code === 'piece');
  form.base_unit_id = (k === 'service' ? svc : piece)?.id || form.base_unit_id;
  if (k === 'service') { form.hasVariants = false; form.units = []; }
}

// ---- barcode-first
const scanCode = ref(''); const lookup = ref<any>(null); const looking = ref(false);
async function lookupFirst() {
  const code = scanCode.value.trim(); if (code.length < 3) return;
  looking.value = true;
  try { lookup.value = await api.get(`/api/v1/catalog/lookup?barcode=${encodeURIComponent(code)}`); if (!lookup.value.local && !v0.value.barcodes.includes(lookup.value.code)) v0.value.barcodes.push(lookup.value.code); }
  catch (e) { toast.error(errText(e)); } finally { looking.value = false; }
}
function useGlobal() { form.name = lookup.value.global.name; if (lookup.value.global.name_en) form.name_en = lookup.value.global.name_en; toast.info(t('الصورة هتتضاف تلقائيًا من الكتالوج أول ما تحفظ')); }
async function genInternal() { const r = await api.post('/api/v1/catalog/internal-barcode'); scanCode.value = r.code; if (!v0.value.barcodes.includes(r.code)) v0.value.barcodes.push(r.code); lookup.value = null; }
async function genInto(v: any) { const r = await api.post('/api/v1/catalog/internal-barcode'); v.barcodes = [...(v.barcodes || []), r.code]; }

// ---- variants
const optionsReady = computed(() => form.variant_options.length > 0 && form.variant_options.every((o: any) => o.name.trim() && o.values.length));
const comboCount = computed(() => form.variant_options.reduce((n: number, o: any) => n * Math.max(1, o.values.length), 1));
watch(() => form.hasVariants, (on) => { if (on && !form.variant_options.length) form.variant_options.push({ name: t('المقاس'), values: [] }); });
function buildVariants() {
  let combos: Record<string, string>[] = [{}];
  for (const o of form.variant_options) combos = combos.flatMap((c) => o.values.map((val: string) => ({ ...c, [o.name.trim()]: val })));
  if (combos.length > 200) return toast.error(t('الحد 200 نسخة'));
  const same = (a: any, b: any) => JSON.stringify(Object.entries(a).sort()) === JSON.stringify(Object.entries(b).sort());
  form.variants = combos.map((c) => { const old = form.variants.find((v: any) => same(v.options || {}, c)); return old ? { ...old, name: Object.values(c).join(' / ') } : blankVariant({ options: c, name: Object.values(c).join(' / '), price: v0.value?.price ?? '', cost: v0.value?.cost ?? '' }); });
}
function samePrice() { const p = form.variants[0]?.price; form.variants.forEach((v: any) => (v.price = p)); }

// ---- images
const pending = ref<{ key: string; file: File; url: string }[]>([]);
const images = computed(() => [
  ...(original.value?.media || []).map((m: any) => ({ ...m, key: m.media_id })),
  ...pending.value.map((p, i) => ({ key: p.key, thumb: p.url, url: p.url, primary: !original.value?.media?.length && i === 0, source: 'pending', pending: p })),
]);
const mainImage = computed(() => original.value?.image_url || pending.value[0]?.url || null);
async function pickImages(e: Event) {
  const files = Array.from((e.target as HTMLInputElement).files || []); (e.target as HTMLInputElement).value = '';
  if (isNew.value) { for (const f of files) pending.value.push({ key: `p${Math.random()}`, file: f, url: URL.createObjectURL(f) }); return; }
  await uploadFiles(original.value.id, files);
}
async function uploadFiles(id: string, files: File[]) {
  uploading.value = true; let shared = false;
  try {
    for (const f of files) {
      const blob = await prepareImage(f);
      if (blob.size > 8 * 1024 * 1024) { toast.error(t('«{0}» أكبر من 8 ميجا', [f.name])); continue; }
      const r = await api.upload(`/api/v1/products/${id}/images`, blob, f.name);
      original.value = r.product; shared = shared || !!r.submitted_to_catalog?.length;
    }
    toast.success(shared ? t('الصور اتحفظت، واتبعتت لكتالوج UPLINKO للمراجعة') : t('الصور اتحفظت'));
  } catch (e) { toast.error(errText(e)); } finally { uploading.value = false; }
}
async function makePrimary(m: any) { try { await api.put(`/api/v1/products/${original.value.id}/images/${m.media_id}/primary`); original.value = await api.get(`/api/v1/products/${original.value.id}`); } catch (e) { toast.error(errText(e)); } }
async function removeImage(m: any) {
  if (m.pending) { pending.value = pending.value.filter((p) => p.key !== m.key); return; }
  if (!(await confirm({ title: t('حذف الصورة؟'), message: m.source === 'global' ? t('الصورة جاية من كتالوج UPLINKO، هتتشال من صنفك بس.') : undefined, confirmLabel: t('حذف'), danger: true }))) return;
  try { await api.del(`/api/v1/products/${original.value.id}/images/${m.media_id}`); original.value = await api.get(`/api/v1/products/${original.value.id}`); } catch (e) { toast.error(errText(e)); }
}

// ---- load / save
function fill(p: any) {
  original.value = p;
  Object.assign(form, { kind: p.kind, name: p.name, name_en: p.name_en || '', description: p.description || '', sku: p.sku || '', category_id: p.category_id || '', brand_id: p.brand_id || '', base_unit_id: p.base_unit_id, tax_rate_id: p.tax_rate_id || '',
    track_inventory: p.track_inventory, sold_by_weight: p.sold_by_weight, scale_plu: p.scale_plu || '', track_expiry: p.track_expiry, serial_kind: p.serial_kind, warranty_months: p.warranty_months ?? '', duration_minutes: p.duration_minutes ?? '', status: p.status, attributes: { ...(p.attributes || {}) },
    hasVariants: p.variants.length > 1 || (p.variant_options || []).length > 0, variant_options: JSON.parse(JSON.stringify(p.variant_options || [])),
    variants: p.variants.map((v: any) => blankVariant({ id: v.id, name: v.name || '', options: v.options || {}, sku: v.sku || '', price: v.price, cost: v.cost ?? '', wholesale_price: v.wholesale_price ?? '', barcodes: [...(v.barcodes || [])] })),
    units: p.units.map((u: any) => ({ unit_id: u.unit_id, factor: Number(u.factor), price: u.price ?? '', barcode: u.barcode || '' })) });
}
const num = (v: any) => (v === '' || v === null || v === undefined ? null : Number(v));
function payload() {
  const variants = (form.hasVariants ? form.variants : [form.variants[0]]).map((v: any) => ({ id: v.id || undefined, name: form.hasVariants ? v.name : null, options: form.hasVariants ? v.options : {}, sku: form.hasVariants ? v.sku || null : null,
    price: Number(v.price || 0), cost: can('product.cost') ? num(v.cost) : undefined, wholesale_price: hasModule('wholesale') ? num(v.wholesale_price) : null, barcodes: form.kind === 'product' ? v.barcodes.filter(Boolean) : [] }));
  return { kind: form.kind, name: form.name.trim(), name_en: form.name_en || null, description: form.description || null, sku: form.sku || null, category_id: form.category_id || null, brand_id: form.brand_id || null,
    base_unit_id: form.base_unit_id, tax_rate_id: form.tax_rate_id || null, track_inventory: form.kind === 'product' && form.track_inventory, sold_by_weight: form.sold_by_weight, scale_plu: form.sold_by_weight ? form.scale_plu || null : null,
    track_expiry: form.track_expiry, serial_kind: form.serial_kind, warranty_months: num(form.warranty_months), duration_minutes: form.kind === 'service' ? num(form.duration_minutes) : null, status: form.status,
    attributes: form.attributes, variant_options: form.hasVariants ? form.variant_options.filter((o: any) => o.name.trim() && o.values.length) : [], variants,
    units: form.kind === 'product' ? form.units.filter((u: any) => u.unit_id && Number(u.factor) > 0).map((u: any) => ({ unit_id: u.unit_id, factor: Number(u.factor), price: num(u.price), barcode: u.barcode || null })) : [] };
}
async function save() {
  formErr.value = '';
  if (!form.name.trim()) { formErr.value = t('اكتب اسم الصنف'); return; }
  if (form.variants.some((v: any) => v.price === '')) { formErr.value = t('اكتب سعر لكل نسخة'); return; }
  if (form.variants.some((v: any) => isNaN(Number(v.price)))) { formErr.value = t('السعر لازم يكون رقم، زي 50 أو 12.5'); return; }
  // the server refuses a barcode under three characters; say which one, rather than «بيانات الطلب غير صحيحة»
  const shortCode = form.variants.flatMap((v: any) => v.barcodes || []).find((c: any) => String(c).trim().length < 3);
  if (shortCode !== undefined) { formErr.value = t('الباركود «{0}» قصير، لازم 3 حروف أو أرقام على الأقل', [shortCode]); return; }
  const openingQty = askOpening.value && String(opening.value).trim() !== '' ? Number(opening.value) : null;
  if (openingQty !== null && (!Number.isFinite(openingQty) || openingQty < 0)) { formErr.value = t('الكمية لازم تكون رقم، زي 10 أو 2.5'); return; }
  saving.value = true;
  try {
    if (isNew.value) {
      const p = await api.post('/api/v1/products', { ...payload(), ...(openingQty ? { opening_qty: openingQty } : {}) });
      if (pending.value.length) { original.value = p; await uploadFiles(p.id, pending.value.map((x) => x.file)); pending.value = []; }
      if (p.opening === 'pending') toast.info(t('الصنف اتحفظ، والكمية مستنية موافقة المدير'));
      else toast.success(p.opening === 'posted' ? t('الصنف اتحفظ، والكمية اتسجّلت في المخزن') : t('تم حفظ الصنف'));
      opening.value = '';
      router.replace(`/products/${p.id}`);
    } else {
      fill(await api.put(`/api/v1/products/${route.params.id}`, payload()));
      toast.success(t('تم حفظ التعديلات'));
    }
  } catch (e: any) { formErr.value = errText(e); window.scrollTo({ top: 0, behavior: 'smooth' }); } finally { saving.value = false; }
}
const menu = computed(() => [
  ...(hasModule('labels') && original.value ? [{ label: t('طباعة ملصق'), icon: 'barcode', action: () => router.push({ path: '/labels', query: { v: original.value.variants.map((v: any) => v.id).join(',') } }) }] : []),
  { label: form.status === 'archived' ? t('استرجاع من الأرشيف') : t('أرشفة الصنف'), icon: form.status === 'archived' ? 'refresh' : 'file', danger: form.status !== 'archived', action: toggleArchive },
]);
async function toggleArchive() {
  const archive = form.status !== 'archived';
  if (archive && !(await confirm({ title: t('أرشفة «{0}»؟', [form.name]), message: t('الصنف هيختفي من البيع والبحث، وتاريخه بيفضل محفوظ. تقدر ترجّعه في أي وقت.'), confirmLabel: t('أرشفة'), danger: true }))) return;
  try { await api.post(`/api/v1/products/${route.params.id}/status`, { status: archive ? 'archived' : 'active' }); fill(await api.get(`/api/v1/products/${route.params.id}`)); } catch (e) { toast.error(errText(e)); }
}
async function addBrand() {
  const name = await prompt({ title: t('ماركة جديدة'), label: t('اسم الماركة'), confirmLabel: t('إضافة') });
  if (!name?.trim()) return;
  try { const b = await api.post('/api/v1/brands', { name: name.trim() }); meta.value.brands.push(b); form.brand_id = b.id; } catch (e) { toast.error(errText(e)); }
}
async function init() {
  loadError.value = null;
  try {
    meta.value = await api.get('/api/v1/catalog/meta');
    if (isNew.value) {
      const piece = meta.value.units.find((u: any) => u.code === 'piece') || meta.value.units[0];
      form.base_unit_id = piece?.id || '';
      if (route.query.barcode) { scanCode.value = String(route.query.barcode); lookupFirst(); }
    } else fill(await api.get(`/api/v1/products/${route.params.id}`));
  } catch (e) { loadError.value = e; }
}
watch(() => route.params.id, () => { original.value = null; pending.value = []; lookup.value = null; if (route.path.startsWith('/products')) init(); });
onMounted(init);
</script>
<style>
.pe-grid{display:grid;grid-template-columns:minmax(0,1fr) 340px;gap:20px;align-items:start}
@media (max-width:1100px){.pe-grid{grid-template-columns:1fr}.pe-grid > aside{order:-1}}
.gsug{display:flex;align-items:center;gap:14px;padding:12px;border:1px solid var(--brand);border-radius:var(--r-2);background:var(--brand-soft)}
.opt-row{display:flex;gap:10px;align-items:flex-start;flex-wrap:wrap}
.vtable-wrap{overflow-x:auto;border:1px solid var(--line);border-radius:var(--r-2)}
.vtable{width:100%;border-collapse:collapse;font-size:var(--fs-sm)}
.vtable th{text-align:start;font-weight:500;color:var(--ink-3);font-size:12px;padding:8px 10px;border-bottom:1px solid var(--line);background:var(--tile-2);white-space:nowrap}
.vtable td{padding:6px 8px;border-bottom:1px solid var(--line)}
.vtable tr:last-child td{border-bottom:0}
.vtable .ui-control{height:34px;min-width:96px}
.unit-row{display:flex;gap:8px;align-items:center;flex-wrap:wrap}
.unit-row > select.ui-control{width:auto;min-width:130px}
.pe-main .pthumb.lg{border:1px solid var(--line)}
.pe-thumbs{display:grid;grid-template-columns:repeat(4,1fr);gap:8px}
.pe-thumb{position:relative;aspect-ratio:1/1;border-radius:var(--r-1);overflow:hidden;border:2px solid transparent;background:var(--tile-2)}
.pe-thumb.on{border-color:var(--brand)}
.pe-thumb img{width:100%;height:100%;object-fit:cover}
.pe-thumb-actions{position:absolute;inset-inline-end:3px;top:3px;display:flex;gap:3px}
.pe-thumb-actions button{width:24px;height:24px;display:grid;place-items:center;border-radius:6px;background:rgba(0,0,0,.55);color:#fff}
.pe-src{position:absolute;bottom:3px;inset-inline-start:3px;font-size:9px;font-weight:700;padding:1px 5px;border-radius:4px;background:rgba(0,0,0,.6);color:#fff;direction:ltr}
</style>
