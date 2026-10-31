<template>
  <div class="stack lg">
    <PageHeader :title="$t('القطع والتوافق')" :description="$t('لكل قطعة: ماركتها ومنشأها، أرقامها (الأصلي وأرقام الماركات)، والعربيات اللي بتركب عليها. القطع اللي ليها نفس الرقم بتطلع بدايل لبعض.')">
      <template #actions><UiButton v-if="can('product.manage')" variant="outline" icon="plus" to="/products/new">{{ $t('قطعة جديدة') }}</UiButton></template>
    </PageHeader>
    <div class="vps-bar">
      <UiInput v-model="q" icon="search" :placeholder="$t('اسم القطعة أو رقمها')" :aria-label="$t('بحث')" style="flex:1 1 260px;max-width:420px" />
      <div class="vci-chips" role="group" :aria-label="$t('فلتر')">
        <button v-for="m in MISSING" :key="m.value" type="button" class="bk-chip" :class="{ on: missing === m.value }" :aria-pressed="missing === m.value" @click="missing = m.value">{{ m.label }}</button>
      </div>
    </div>
    <section class="panel">
      <UiSkeleton v-if="!items" :lines="8" style="padding:18px" />
      <UiEmpty v-else-if="!items.length" icon="tool" :title="missing ? $t('كله متسجل') : $t('مفيش قطع')" :text="missing ? $t('مفيش قطع ناقصها حاجة من دي.') : $t('ضيف القطع من «المنتجات والخدمات» الأول، وبعدين سجّل أرقامها وتوافقها هنا.')" />
      <ul v-else class="blx">
        <li v-for="x in items" :key="x.variant_id">
          <button type="button" class="pcg-row" @click="openItem(x.variant_id)">
            <span class="stack" style="gap:2px;min-width:0"><strong class="sm">{{ x.name }}</strong>
              <span class="caption t-3 row" style="gap:8px"><span class="pf-origin" :class="x.origin">{{ ORIGIN()[x.origin] }}</span><bdi v-if="x.brand">{{ x.brand }}</bdi><span v-if="x.category">{{ x.category }}</span></span></span>
            <span class="blx-c"><span class="blx-l">{{ $t('الأرقام') }}</span><span class="num" :class="x.numbers ? '' : 't-warn'">{{ x.numbers || $t('مفيش') }}</span></span>
            <span class="blx-c"><span class="blx-l">{{ $t('بتركب على') }}</span><span :class="x.universal || x.fits ? 'num' : 't-warn'">{{ x.universal ? $t('أي عربية') : x.fits ? $t('{0} عربية', [x.fits]) : $t('مش متسجل') }}</span></span>
            <span class="blx-c"><span class="blx-l">{{ $t('السعر') }}</span><span class="num">{{ fmtMoney(x.price, cur) }}</span></span>
          </button>
        </li>
      </ul>
    </section>

    <UiDrawer :open="!!ed" :title="ed?.part.name || ''" :subtitle="ed ? fmtMoney(ed.part.price, cur) : ''" width="600px" @close="ed = null">
      <div v-if="ed" class="stack">
        <div class="form-grid">
          <UiField :label="$t('الماركة')" v-slot="x"><UiInput :id="x.id" v-model="ed.f.brand" placeholder="Bosch" /></UiField>
          <UiField :label="$t('المنشأ')" v-slot="x"><UiSelect :id="x.id" v-model="ed.f.origin" :options="ORIGIN_KEYS.map((k) => ({ value: k, label: ORIGIN()[k] }))" /></UiField>
          <UiField :label="$t('المكان')" :hint="$t('قدام، ورا، يمين، شمال…')" v-slot="x"><UiInput :id="x.id" v-model="ed.f.position" :placeholder="$t('قدام')" /></UiField>
        </div>

        <fieldset class="pcg-set">
          <legend>{{ $t('أرقام القطعة') }}</legend>
          <p class="caption t-3" style="margin:0">{{ $t('اكتب الرقم زي ما هو، بالشرط أو المسافات — البحث بيلاقيه بأي شكل.') }}</p>
          <div v-for="(n, i) in ed.f.numbers" :key="n.k" class="pcg-no">
            <UiInput v-model="n.number" mono :aria-label="$t('الرقم {0}', [i + 1])" placeholder="04465-0D010" />
            <UiSelect v-model="n.kind" :aria-label="$t('نوع الرقم {0}', [i + 1])" :options="[{ value: 'oem', label: $t('رقم أصلي') }, { value: 'brand', label: $t('رقم ماركة') }]" />
            <button type="button" class="vv-x" :aria-label="$t('شيل الرقم {0}', [i + 1])" @click="ed.f.numbers.splice(i, 1)"><UiIcon name="trash" :size="14" /></button>
          </div>
          <UiButton size="sm" icon="plus" @click="ed.f.numbers.push({ k: k++, number: '', kind: ed.f.numbers.length ? 'brand' : 'oem' })">{{ $t('رقم') }}</UiButton>
          <p v-if="ed.alternatives.length" class="caption t-2" style="margin:0">{{ $t('ليها {0} بديل بنفس الأرقام: {1}', [ed.alternatives.length, ed.alternatives.slice(0, 3).map((a: any) => a.name).join('، ')]) }}</p>
        </fieldset>

        <fieldset class="pcg-set">
          <legend>{{ $t('بتركب على') }}</legend>
          <UiSwitch v-model="ed.f.universal" :label="$t('أي عربية (زيت، لمبة، مساحات بمقاس…)')" />
          <template v-if="!ed.f.universal">
            <div class="row" style="gap:8px;flex-wrap:wrap">
              <UiInput v-model="vq" icon="search" :placeholder="$t('دوّر على موديل')" :aria-label="$t('دوّر على موديل')" style="flex:1 1 200px" />
              <span class="caption t-2">{{ $t('مختار {0}', [ed.f.vehicle_ids.length]) }}</span>
            </div>
            <div v-for="m in shownTree" :key="m.make" class="pcg-make">
              <div class="pcg-mh"><strong class="sm">{{ m.make }}</strong>
                <button type="button" class="pcg-all" @click="toggleMake(m)">{{ makeAllOn(m) ? $t('شيل الكل') : $t('الكل') }}</button></div>
              <div class="pcg-chips">
                <template v-for="mo in m.models" :key="mo.model">
                  <button v-for="r in mo.ranges" :key="r.id" type="button" class="bk-chip" :class="{ on: picked.has(r.id) }" :aria-pressed="picked.has(r.id)" @click="toggle(r.id)">
                    <bdi>{{ mo.model }}</bdi>&nbsp;<bdi dir="ltr" class="num">{{ r.year_from }}–{{ r.year_to }}</bdi><template v-if="r.engine">&nbsp;<span class="t-3">·</span>&nbsp;<bdi dir="ltr" class="t-3">{{ r.engine }}</bdi></template>
                  </button>
                </template>
              </div>
            </div>
            <p class="caption t-3" style="margin:0">{{ $t('موديل مش موجود؟ ضيفه من «إعداد قطع الغيار».') }}</p>
          </template>
        </fieldset>
        <UiField :label="$t('ملاحظات')" v-slot="x"><UiInput :id="x.id" v-model="ed.f.notes" :placeholder="$t('بتركب على الفتيس الأوتوماتيك بس')" /></UiField>
      </div>
      <template #footer>
        <div v-if="ed" class="row" style="gap:8px;width:100%">
          <UiButton v-if="can('product.manage')" variant="ghost" icon="edit" :to="`/products/${ed.product_id || ''}`" :disabled="!ed.product_id">{{ $t('الاسم والسعر') }}</UiButton>
          <span class="grow"></span>
          <UiButton v-if="can('parts.manage')" variant="primary" icon="check" :loading="busy" @click="save">{{ $t('حفظ') }}</UiButton>
        </div>
      </template>
    </UiDrawer>
  </div>
</template>
<script setup lang="ts">
import { computed, onMounted, ref, watch } from 'vue';
import { useRoute, useRouter } from 'vue-router';
import PageHeader from '../../shell/PageHeader.vue';
import { UiButton, UiDrawer, UiEmpty, UiField, UiIcon, UiInput, UiSelect, UiSkeleton, UiSwitch, fmtMoney, toast } from '../../ui';
import { api, errText } from '../../api';
import { can, me } from '../session';
import { t } from '../../i18n';
import { ORIGIN, ORIGIN_KEYS } from '../parts';
import '../bookings.css';
import '../books.css';
import '../vet.css';
import '../parts.css';

/** Each part's maker, origin, numbers and the cars it fits — what makes the finder and the alternatives work. */
const route = useRoute(); const router = useRouter();
const cur = computed(() => me.value?.tenant.currency || 'EGP');
const MISSING = [{ value: '', label: t('الكل') }, { value: 'numbers', label: t('من غير أرقام') }, { value: 'fit', label: t('من غير توافق') }];
const q = ref(''); const missing = ref(['numbers', 'fit'].includes(String(route.query.missing)) ? String(route.query.missing) : ''); const items = ref<any[] | null>(null);
const tree = ref<any[]>([]); const busy = ref(false);
let timer: any = null;
async function load() { try { items.value = (await api.get(`/api/v1/parts/catalog?q=${encodeURIComponent(q.value.trim())}${missing.value ? `&missing=${missing.value}` : ''}`)).items; } catch (e) { toast.error(errText(e)); items.value = []; } }
watch([q, missing], () => { clearTimeout(timer); timer = setTimeout(load, 250); });

let k = 0;
const ed = ref<any>(null); const vq = ref('');
const picked = computed(() => new Set<string>(ed.value?.f.vehicle_ids || []));
async function openItem(id: string) {
  try {
    const r = await api.get(`/api/v1/parts/item/${id}`);
    ed.value = { ...r, product_id: r.part.product_id, f: { brand: r.meta.brand || '', origin: r.meta.origin || 'other', position: r.meta.position || '', universal: !!r.meta.universal, notes: r.meta.notes || '',
      numbers: r.numbers.map((n: any) => ({ k: k++, number: n.number, kind: n.kind })), vehicle_ids: [...r.vehicle_ids] } };
    if (!ed.value.f.numbers.length) ed.value.f.numbers.push({ k: k++, number: '', kind: 'oem' });
    vq.value = ''; router.replace({ query: { ...route.query, item: id } });
  } catch (e) { toast.error(errText(e)); }
}
watch(ed, (v) => { if (!v && route.query.item) { const { item, ...rest } = route.query; router.replace({ query: rest }); } });
const shownTree = computed(() => {
  const s = vq.value.trim();
  if (!s) return tree.value;
  return tree.value.map((m) => (m.make.includes(s) ? m : { ...m, models: m.models.filter((mo: any) => mo.model.toLowerCase().includes(s.toLowerCase())) })).filter((m) => m.models.length);
});
function toggle(id: string) { const ids = ed.value.f.vehicle_ids as string[]; const i = ids.indexOf(id); if (i >= 0) ids.splice(i, 1); else ids.push(id); }
const rangesOf = (m: any) => m.models.flatMap((mo: any) => mo.ranges.map((r: any) => r.id));
const makeAllOn = (m: any) => rangesOf(m).every((id: string) => picked.value.has(id));
function toggleMake(m: any) {
  const ids = rangesOf(m); const on = makeAllOn(m);
  ed.value.f.vehicle_ids = on ? ed.value.f.vehicle_ids.filter((x: string) => !ids.includes(x)) : [...new Set([...ed.value.f.vehicle_ids, ...ids])];
}
async function save() {
  busy.value = true;
  const f = ed.value.f; const nz = (s: string) => (s || '').trim() || null;
  try {
    await api.put(`/api/v1/parts/item/${ed.value.part.variant_id}`, { brand: nz(f.brand), origin: f.origin, position: nz(f.position), universal: f.universal, notes: nz(f.notes),
      numbers: f.numbers.filter((n: any) => n.number.trim().length >= 3).map((n: any) => ({ number: n.number.trim(), kind: n.kind })), vehicle_ids: f.universal ? [] : f.vehicle_ids });
    toast.success(t('اتحفظت')); ed.value = null; await load();
  } catch (e) { toast.error(errText(e)); } finally { busy.value = false; }
}
onMounted(async () => {
  load();
  try { tree.value = (await api.get('/api/v1/parts/setup')).tree; } catch (e) { toast.error(errText(e)); }
  if (route.query.item) openItem(String(route.query.item));
});
</script>
<style>
.vps-bar{display:flex;flex-wrap:wrap;gap:12px;align-items:center}
.vci-chips{display:flex;flex-wrap:wrap;gap:8px}
.pcg-row{display:grid;grid-template-columns:minmax(200px,1.8fr) 90px 120px 110px;gap:16px;align-items:center;width:100%;padding:12px 18px;border:0;background:transparent;color:inherit;text-align:start;cursor:pointer}
.pcg-row:hover{background:var(--tile-2)}
.blx-c{display:flex;flex-direction:column;font-size:var(--fs-sm)}
.blx-l{font-size:11px;color:var(--ink-3)}
.blx-c .num{font-variant-numeric:tabular-nums}
.pcg-set{border:1px solid var(--line);border-radius:var(--r-2);padding:12px 14px 14px;margin:0;display:flex;flex-direction:column;gap:10px;min-width:0}
.pcg-set legend{padding:0 6px;font-weight:600;font-size:var(--fs-sm)}
.pcg-no{display:grid;grid-template-columns:minmax(0,1fr) 140px 32px;gap:8px;align-items:center}
.pcg-make{display:flex;flex-direction:column;gap:6px}
.pcg-mh{display:flex;align-items:center;gap:10px}
.pcg-all{border:0;background:none;color:var(--brand-text);font-size:12px;cursor:pointer;padding:2px 4px}
.pcg-chips{display:flex;flex-wrap:wrap;gap:6px}
.pcg-chips .bk-chip{font-size:12.5px}
@media (max-width:820px){.pcg-row{grid-template-columns:minmax(0,1fr) 80px}.pcg-row > :nth-child(2),.pcg-row > :nth-child(4){display:none}}
</style>
