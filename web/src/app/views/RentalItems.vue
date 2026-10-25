<template>
  <div class="stack lg">
    <PageHeader :title="$t('قطع التأجير')" :description="$t('كل موديل وصورته وسعره، وكل قطعة منه بمقاسها.')">
      <template #actions><UiButton v-if="can('rental.manage') && tab === 'items'" variant="primary" icon="plus" @click="openItem()">{{ $t('موديل جديد') }}</UiButton></template>
    </PageHeader>
    <UiTabs v-model="tab" :tabs="tabs" />
    <UiSkeleton v-if="!s" :lines="8" />

    <template v-else-if="tab === 'items'">
      <div class="row between wrap" style="gap:12px">
        <UiInput v-model="q" icon="search" :placeholder="$t('دوّر على موديل أو كود')" style="width:260px" :aria-label="$t('بحث')" />
        <span class="caption t-3">{{ $t('{0} موديل · {1} قطعة', [s.items.length, s.items.reduce((n: number, i: any) => n + i.pieces, 0)]) }}</span>
      </div>
      <UiEmpty v-if="!s.items.length" icon="shirt" :title="$t('لسه مفيش قطع')" :text="$t('مثال: فستان سواريه أسود — مقاسات 36، 38، 40. كل مقاس قطعة لوحدها بكود.')" />
      <div class="ri-cards">
        <article v-for="x in shown" :key="x.id" class="panel ri-card">
          <button type="button" class="ri-photo" :disabled="!can('rental.manage')" :aria-label="$t('غيّر الصورة')" @click="pickPhoto(x)">
            <img v-if="x.photo_url" :src="x.photo_url" alt="" /><span v-else class="ri-ph"><UiIcon name="camera" :size="22" /><span class="caption">{{ $t('ضيف صورة') }}</span></span>
          </button>
          <div class="panel-body stack sm-gap">
            <div class="row between" style="gap:6px"><strong class="sm">{{ x.name }}</strong><UiButton v-if="can('rental.manage')" size="sm" variant="ghost" icon="edit" :aria-label="$t('تعديل')" @click="openItem(x)" /></div>
            <span v-if="x.category" class="caption t-3">{{ x.category }}</span>
            <span class="sm num">{{ x.pricing === 'per_day' ? $t('{0} لليوم', [fmtMoney(x.price, cur)]) : $t('{0} للمرة', [fmtMoney(x.price, cur)]) }}<span v-if="x.security" class="t-3"> · {{ $t('تأمين {0}', [fmtMoney(x.security, cur)]) }}</span></span>
            <div class="rn-units">
              <button v-for="u in x.units" :key="u.id" type="button" class="rn-unit" :class="{ off: u.status !== 'available' }" :title="u.condition || ''" :disabled="!can('rental.manage')" @click="openUnit(x, u)">
                <strong>{{ u.size || '—' }}</strong><span v-if="u.color">{{ u.color }}</span><span class="caption">{{ u.status === 'available' ? u.code : UNIT_STATUS()[u.status] }}</span>
              </button>
              <button v-if="can('rental.manage')" type="button" class="rn-unit ri-add" @click="openUnits(x)"><UiIcon name="plus" :size="16" /><span class="caption">{{ $t('قطعة') }}</span></button>
            </div>
            <span v-if="!x.online" class="caption t-3">{{ $t('مش ظاهر في التطبيق') }}</span>
          </div>
        </article>
      </div>
      <input ref="fileEl" type="file" accept="image/*" hidden @change="upload" />
    </template>

    <template v-else-if="tab === 'rules'">
      <section class="panel">
        <div class="panel-head"><h2>{{ $t('قواعد التأجير') }}</h2></div>
        <div class="panel-body stack">
          <UiField :label="$t('العربون (% من الإيجار)')" v-slot="x"><UiInput :id="x.id" v-model="r.deposit_pct" type="number" dir="ltr" style="max-width:200px" /></UiField>
          <UiSwitch v-model="r.reminders" :label="$t('ابعت تذكير للعميل على واتساب')" :hint="$t('قبل البروفة والاستلام والرجوع بيوم، ورسالة لو اتأخر')" />
          <UiField :label="$t('الشروط')" :hint="$t('كل شرط في سطر — بتتطبع في الإيصال')" v-slot="x"><UiTextarea :id="x.id" v-model="r.terms" :rows="5" /></UiField>
        </div>
      </section>
      <div><UiButton v-if="can('rental.manage')" variant="primary" icon="check" :loading="busy === 'rules'" @click="saveRules">{{ $t('حفظ') }}</UiButton></div>
    </template>

    <!-- a model -->
    <UiModal :open="itOpen" :title="it.id ? $t('تعديل الموديل') : $t('موديل جديد')" @close="itOpen = false">
      <div class="stack">
        <div class="form-grid">
          <UiField :label="$t('الاسم')" v-slot="x"><UiInput :id="x.id" v-model="it.name" :placeholder="$t('فستان سواريه أسود')" /></UiField>
          <UiField :label="$t('القسم (اختياري)')" v-slot="x"><UiInput :id="x.id" v-model="it.category" :placeholder="$t('فساتين سواريه')" list="ri-cats" /></UiField>
          <UiField :label="$t('السعر')" v-slot="x"><UiInput :id="x.id" v-model="it.price" type="number" dir="ltr" /></UiField>
          <UiField :label="$t('السعر بيتحسب')" v-slot="x"><UiSelect :id="x.id" v-model="it.pricing" :options="[{ value: 'per_rental', label: $t('للمرة (كام يوم ثابت)') }, { value: 'per_day', label: $t('باليوم') }]" /></UiField>
          <UiField :label="$t('التأمين')" :hint="$t('بيتاخد وقت الاستلام ويرجع وقت الرجوع')" v-slot="x"><UiInput :id="x.id" v-model="it.security" type="number" dir="ltr" /></UiField>
          <UiField :label="$t('غرامة التأخير لليوم')" v-slot="x"><UiInput :id="x.id" v-model="it.late_fee" type="number" dir="ltr" /></UiField>
          <UiField :label="$t('مدة الإيجار العادية (أيام)')" v-slot="x"><UiInput :id="x.id" v-model="it.rental_days" type="number" dir="ltr" /></UiField>
          <UiField :label="$t('أيام تنضيف بعد الرجوع')" :hint="$t('القطعة مش بتتحجز فيها')" v-slot="x"><UiInput :id="x.id" v-model="it.buffer_days" type="number" dir="ltr" /></UiField>
        </div>
        <UiField v-if="!it.id" :label="$t('المقاسات')" :hint="$t('افصل بفاصلة — كل مقاس قطعة بكود. مثال: 36، 38، 38، 40')" v-slot="x"><UiInput :id="x.id" v-model="it.sizes" /></UiField>
        <UiField :label="$t('وصف (اختياري)')" v-slot="x"><UiTextarea :id="x.id" v-model="it.description" :rows="2" /></UiField>
        <UiSwitch v-model="it.online" :label="$t('يظهر للعملاء في التطبيق')" />
        <UiButton v-if="it.id" variant="ghost" icon="trash" @click="saveItem(true)">{{ $t('أرشفة الموديل') }}</UiButton>
      </div>
      <datalist id="ri-cats"><option v-for="c in s?.categories || []" :key="c" :value="c" /></datalist>
      <template #footer><UiButton variant="primary" icon="check" :disabled="it.name?.trim().length < 2 || it.price === ''" :loading="busy === 'item'" @click="saveItem(false)">{{ $t('حفظ') }}</UiButton></template>
    </UiModal>

    <!-- more pieces -->
    <UiModal :open="unitsOpen" :title="$t('قطع جديدة — {0}', [un.item?.name || ''])" size="sm" @close="unitsOpen = false">
      <div class="stack">
        <UiField :label="$t('المقاسات')" :hint="$t('افصل بفاصلة — كل رقم قطعة')" v-slot="x"><UiInput :id="x.id" v-model="un.sizes" placeholder="36، 38، 40" /></UiField>
        <UiField :label="$t('اللون (اختياري)')" v-slot="x"><UiInput :id="x.id" v-model="un.color" /></UiField>
      </div>
      <template #footer><UiButton variant="primary" icon="check" :disabled="!sizeList(un.sizes).length" :loading="busy === 'units'" @click="saveUnits">{{ $t('ضيف {0} قطعة', [sizeList(un.sizes).length]) }}</UiButton></template>
    </UiModal>

    <!-- one piece -->
    <UiModal :open="unitOpen" :title="$t('القطعة {0}', [u1.code || ''])" size="sm" @close="unitOpen = false">
      <div class="stack">
        <div class="form-grid">
          <UiField :label="$t('المقاس')" v-slot="x"><UiInput :id="x.id" v-model="u1.size" /></UiField>
          <UiField :label="$t('اللون')" v-slot="x"><UiInput :id="x.id" v-model="u1.color" /></UiField>
        </div>
        <UiField :label="$t('الحالة')" v-slot="x"><UiSelect :id="x.id" v-model="u1.status" :options="Object.entries(UNIT_STATUS()).map(([value, label]) => ({ value, label }))" /></UiField>
        <UiField :label="$t('حالتها')" :hint="$t('بتتكتب لوحدها لما القطعة ترجع')" v-slot="x"><UiInput :id="x.id" v-model="u1.condition" /></UiField>
        <UiField :label="$t('ملاحظات')" v-slot="x"><UiInput :id="x.id" v-model="u1.notes" /></UiField>
      </div>
      <template #footer><UiButton variant="primary" icon="check" :loading="busy === 'unit'" @click="saveUnit">{{ $t('حفظ') }}</UiButton></template>
    </UiModal>
  </div>
</template>
<script setup lang="ts">
import { computed, onMounted, reactive, ref, watch } from 'vue';
import { useRoute, useRouter } from 'vue-router';
import PageHeader from '../../shell/PageHeader.vue';
import { UiButton, UiEmpty, UiField, UiIcon, UiInput, UiModal, UiSelect, UiSkeleton, UiSwitch, UiTabs, UiTextarea, confirm, fmtMoney, toast } from '../../ui';
import { api, errText } from '../../api';
import { can, me } from '../session';
import { t } from '../../i18n';
import { UNIT_STATUS } from '../bookings';
import '../bookings.css';

/** The stock of a rental shop: each model with its photo and price, and each piece of it by size, with its own code. */
const route = useRoute(); const router = useRouter();
const s = ref<any>(null); const busy = ref(''); const tab = ref(String(route.query.tab || 'items')); const q = ref('');
const cur = computed(() => me.value?.tenant.currency || 'EGP');
const tabs = computed(() => [{ key: 'items', label: t('الموديلات'), count: s.value?.items.length }, { key: 'rules', label: t('قواعد التأجير') }]);
watch(tab, (v) => router.replace({ query: { tab: v } }));
const shown = computed(() => {
  const n = q.value.trim().toLowerCase();
  return (s.value?.items || []).filter((x: any) => !n || `${x.name} ${x.category || ''} ${x.units.map((u: any) => `${u.code} ${u.size || ''}`).join(' ')}`.toLowerCase().includes(n));
});
const sizeList = (v: string) => String(v || '').split(/[،,]/).map((x) => x.trim()).filter(Boolean).slice(0, 200);
const r = reactive<any>({});
async function load() { try { s.value = await api.get('/api/v1/rental/setup'); Object.assign(r, s.value.settings); } catch (e) { toast.error(errText(e)); } }
async function saveRules() {
  busy.value = 'rules';
  try { await api.put('/api/v1/rental/settings', { deposit_pct: Math.min(100, Math.max(0, Number(r.deposit_pct) || 0)), reminders: !!r.reminders, terms: String(r.terms || '') }); toast.success(t('اتحفظ')); }
  catch (e) { toast.error(errText(e)); } finally { busy.value = ''; }
}

// a model
const itOpen = ref(false); const it = reactive<any>({ name: '' });
function openItem(x?: any) {
  Object.assign(it, x ? { id: x.id, name: x.name, category: x.category || '', description: x.description || '', pricing: x.pricing, price: String(x.price), security: String(x.security), late_fee: String(x.late_fee), rental_days: String(x.rental_days), buffer_days: String(x.buffer_days), online: x.online, sizes: '' }
    : { id: '', name: '', category: '', description: '', pricing: 'per_rental', price: '', security: '', late_fee: '', rental_days: '2', buffer_days: '1', online: true, sizes: '' });
  itOpen.value = true;
}
async function saveItem(archive: boolean) {
  if (archive && !(await confirm({ title: t('أرشفة {0}؟', [it.name]), message: t('الحجوزات اللي عليه بتفضل، بس مش هيتحجز تاني.'), danger: true }))) return;
  busy.value = 'item';
  const body: any = { name: it.name.trim(), category: it.category.trim() || null, description: it.description.trim() || null, pricing: it.pricing, price: Number(it.price) || 0, security: Number(it.security) || 0,
    late_fee: Number(it.late_fee) || 0, rental_days: Math.max(1, Number(it.rental_days) || 1), buffer_days: Math.max(0, Number(it.buffer_days) || 0), online: !!it.online, status: archive ? 'archived' : 'active' };
  try {
    if (it.id) await api.put(`/api/v1/rental/items/${it.id}`, body);
    else await api.post('/api/v1/rental/items', { ...body, units: sizeList(it.sizes).map((size) => ({ size })) });
    itOpen.value = false; toast.success(t('اتحفظ')); await load();
  } catch (e) { toast.error(errText(e)); } finally { busy.value = ''; }
}

// photo
const fileEl = ref<HTMLInputElement | null>(null); let photoFor: any = null;
function pickPhoto(x: any) { photoFor = x; fileEl.value?.click(); }
async function upload(e: Event) {
  const file = (e.target as HTMLInputElement).files?.[0]; (e.target as HTMLInputElement).value = '';
  if (!file || !photoFor) return;
  try { const res = await api.upload(`/api/v1/rental/items/${photoFor.id}/photo`, file); photoFor.photo_url = res.photo_url; toast.success(t('الصورة اتحطت')); } catch (err) { toast.error(errText(err)); }
}

// pieces
const unitsOpen = ref(false); const un = reactive<any>({ item: null, sizes: '', color: '' });
function openUnits(x: any) { Object.assign(un, { item: x, sizes: '', color: '' }); unitsOpen.value = true; }
async function saveUnits() {
  busy.value = 'units';
  try { const res = await api.post(`/api/v1/rental/items/${un.item.id}/units`, { units: sizeList(un.sizes).map((size) => ({ size, color: un.color.trim() || null })) }); unitsOpen.value = false; toast.success(t('اتضاف {0} قطعة', [res.units.length])); await load(); }
  catch (e) { toast.error(errText(e)); } finally { busy.value = ''; }
}
const unitOpen = ref(false); const u1 = reactive<any>({});
function openUnit(_x: any, u: any) { Object.assign(u1, { id: u.id, code: u.code, size: u.size || '', color: u.color || '', status: u.status, condition: u.condition || '', notes: u.notes || '' }); unitOpen.value = true; }
async function saveUnit() {
  if (u1.status === 'retired' && !(await confirm({ title: t('شيل القطعة {0}؟', [u1.code]), message: t('مش هتظهر تاني، والحجوزات القديمة بتفضل.'), danger: true }))) return;
  busy.value = 'unit';
  try { await api.put(`/api/v1/rental/units/${u1.id}`, { size: u1.size || null, color: u1.color || null, status: u1.status, condition: u1.condition || null, notes: u1.notes || null }); unitOpen.value = false; toast.success(t('اتحفظ')); await load(); }
  catch (e) { toast.error(errText(e)); } finally { busy.value = ''; }
}
onMounted(load);
</script>
<style>
.ri-cards{display:grid;grid-template-columns:repeat(auto-fill,minmax(min(100%,300px),1fr));gap:14px;align-items:start}
.ri-card{overflow:hidden}
.ri-photo{display:block;width:100%;aspect-ratio:4/3;padding:0;border:0;background:var(--tile-2);cursor:pointer}
.ri-photo:disabled{cursor:default}
.ri-photo img{width:100%;height:100%;object-fit:cover;display:block}
.ri-ph{display:flex;flex-direction:column;align-items:center;justify-content:center;gap:6px;height:100%;color:var(--ink-3)}
.ri-add{border-style:dashed;color:var(--ink-3);justify-content:center}
</style>
