<template>
  <div class="stack lg">
    <PageHeader :title="$t('التركيب')" :description="$t('اختار الريحة والحجم والتركيز، والسعر بيطلع لوحده.')" />
    <UiSkeleton v-if="!s" :lines="10" />
    <div v-else class="pc-grid">
      <div class="stack lg">
        <!-- the customer and their past mixes -->
        <section class="panel">
          <div class="panel-head"><h2>{{ $t('العميل') }}</h2><span class="caption t-3">{{ $t('اختياري — عشان تتحفظ تركيبته') }}</span></div>
          <div class="panel-body stack">
            <UiInput v-model="cq" icon="search" :placeholder="$t('دوّر بالموبايل أو الاسم')" :aria-label="$t('بحث عن عميل')" />
            <div v-if="hits.length" class="bk-hits"><button v-for="h in hits" :key="h.id" type="button" @click="pick(h)"><strong class="sm grow">{{ h.name }}</strong><span class="caption mono ltr t-3">{{ h.phone }}</span></button></div>
            <div v-if="cust" class="row between"><strong>{{ cust.name }} <span class="caption mono ltr t-3">{{ cust.phone }}</span></strong><UiButton size="sm" variant="ghost" icon="close" @click="cust = null; past = []">{{ $t('شيل') }}</UiButton></div>
            <div v-if="past.length" class="stack sm-gap">
              <span class="sm t-2">{{ $t('تركيباته قبل كده — اضغط عشان تكررها') }}</span>
              <div class="pc-past"><button v-for="m in past.slice(0, 6)" :key="m.id" type="button" class="pc-again" @click="again(m)"><UiIcon name="refresh" :size="14" /> {{ m.scent_name }} · {{ m.size_ml }} {{ $t('مل') }} · {{ m.level_name }}</button></div>
            </div>
          </div>
        </section>

        <!-- the scent -->
        <section class="panel">
          <div class="panel-head"><h2>{{ $t('الريحة') }}</h2><UiInput v-model="q" icon="search" :placeholder="$t('اسم أو مستوحى من…')" style="width:220px" :aria-label="$t('بحث')" /></div>
          <div class="panel-body stack">
            <div class="se-tabs" style="overflow-x:auto;flex-wrap:wrap">
              <button type="button" class="bk-chip" :class="{ on: !fam }" @click="fam = ''">{{ $t('الكل') }}</button>
              <button v-for="f in s.families" :key="f" type="button" class="bk-chip" :class="{ on: fam === f }" @click="fam = f">{{ $t(f) }}</button>
              <span class="grow"></span>
              <button v-for="g in GENDERS" :key="g.key" type="button" class="bk-chip" :class="{ on: gender === g.key }" @click="gender = gender === g.key ? '' : g.key">{{ g.label }}</button>
            </div>
            <UiEmpty v-if="!s.scents.length" icon="sparkle" :title="$t('لسه مفيش روايح')" :text="$t('ضيف الروايح وزيوتها من «الروايح والأسعار».')" />
            <div class="pc-scents">
              <button v-for="x in shownScents" :key="x.id" type="button" class="pc-scent" :class="{ on: sel.scent === x.id, low: x.oil_ml < 30 }" @click="sel.scent = x.id">
                <strong class="sm">{{ x.name }} <UiIcon v-if="x.popular" name="star" :size="12" class="t-warn" /></strong>
                <span v-if="x.inspired_by" class="caption t-3"><bdi>{{ x.inspired_by }}</bdi></span>
                <span class="caption" :class="x.oil_ml < 30 ? 't-bad' : 't-3'">{{ $t('الزيت: {0} مل', [fmtNum(x.oil_ml, 0)]) }}</span>
              </button>
            </div>
          </div>
        </section>

        <!-- size and strength -->
        <section class="panel">
          <div class="panel-head"><h2>{{ $t('الحجم والتركيز') }}</h2></div>
          <div class="panel-body stack">
            <div class="bk-picks" style="grid-template-columns:repeat(auto-fill,minmax(110px,1fr))">
              <button v-for="z in s.sizes" :key="z.id" type="button" class="bk-pick" :class="{ on: sel.size === z.id }" @click="sel.size = z.id">
                <strong>{{ z.name }}</strong><span class="caption" :class="z.bottles < 3 ? 't-bad' : 't-3'">{{ $t('{0} إزازة', [fmtNum(z.bottles, 0)]) }}</span>
              </button>
            </div>
            <div class="bk-picks" style="grid-template-columns:repeat(auto-fill,minmax(140px,1fr))">
              <button v-for="l in s.levels" :key="l.id" type="button" class="bk-pick" :class="{ on: sel.level === l.id }" @click="sel.level = l.id">
                <strong>{{ l.name }}</strong><span class="caption t-3">{{ $t('زيت {0}%', [l.oil_pct]) }}</span>
                <span v-if="sel.size" class="caption num">{{ priceOf(sel.size, l.id) }}</span>
              </button>
            </div>
            <UiSwitch v-model="sel.refill" :label="$t('تعبئة في إزازته (خصم {0}%)', [s.settings.refill_discount_pct])" />
            <div class="row" style="gap:8px">
              <UiButton variant="primary" icon="plus" :disabled="!sel.scent || !sel.size || !sel.level" @click="add">{{ $t('ضيف للفاتورة') }}</UiButton>
              <span v-if="preview" class="sm t-2">{{ preview.label }} — <strong class="num">{{ fmtMoney(preview.price, cur) }}</strong> · {{ $t('زيت {0} مل + كحول {1} مل', [preview.oil_ml, preview.alcohol_ml]) }}</span>
            </div>
          </div>
        </section>
      </div>

      <!-- the invoice -->
      <aside class="pc-side stack">
        <section v-if="requests.length" class="panel">
          <div class="panel-head"><h2>{{ $t('طلبات من التطبيق') }}</h2><span class="caption t-3">{{ requests.length }}</span></div>
          <div class="panel-body flush">
            <div v-for="r in requests" :key="r.id" class="nf-row">
              <span class="grow stack" style="gap:0"><strong class="sm">{{ r.customer_label }}</strong><span class="caption t-3">{{ r.scent_name }} · {{ r.size_ml }} {{ $t('مل') }} · {{ r.level_name }}</span></span>
              <UiButton size="sm" icon="plus" @click="takeRequest(r)">{{ $t('اعمله') }}</UiButton>
            </div>
          </div>
        </section>
        <section class="panel">
          <div class="panel-head"><h2>{{ $t('الفاتورة') }}</h2><span class="caption t-3">{{ $t('{0} تركيبة', [cart.length]) }}</span></div>
          <div class="panel-body stack">
            <p v-if="!cart.length" class="sm t-3" style="margin:0">{{ $t('ضيف تركيبة عشان تظهر هنا.') }}</p>
            <div v-for="(c, i) in quoted" :key="i" class="bk-line"><span class="grow">{{ c.label }}</span><span class="num">{{ fmtMoney(c.price, cur) }}</span><button type="button" class="lc-x" :aria-label="$t('شيل')" @click="cart.splice(i, 1)"><UiIcon name="close" :size="14" /></button></div>
            <div v-if="cart.length" class="bk-sum big"><span>{{ $t('الإجمالي') }}</span><span class="num">{{ fmtMoney(total, cur) }}</span></div>
            <template v-if="cart.length">
              <UiSelect v-model="pay.method" :options="METHODS()" :aria-label="$t('طريقة الدفع')" />
              <UiSelect v-if="registers.length > 1" v-model="pay.register_id" :options="registers.map((r: any) => ({ value: r.id, label: r.name }))" :aria-label="$t('الخزنة')" />
              <UiButton variant="primary" icon="check" block :disabled="!pay.register_id || !quoted.length" :loading="busy" @click="sell">{{ $t('حصّل {0}', [fmtMoney(total, cur)]) }}</UiButton>
            </template>
          </div>
        </section>
      </aside>
    </div>
  </div>
</template>
<script setup lang="ts">
import { computed, onMounted, reactive, ref, watch } from 'vue';
import PageHeader from '../../shell/PageHeader.vue';
import { UiButton, UiEmpty, UiIcon, UiInput, UiSelect, UiSkeleton, UiSwitch, fmtMoney, fmtNum, toast } from '../../ui';
import { api, errText, qs } from '../../api';
import { me } from '../session';
import { t } from '../../i18n';
import '../nursery.css';
import '../bookings.css';

/**
 * The mixing counter: a scent, a size, a strength — the price from the shop's grid, the formula by the
 * millilitre — onto one invoice. A known customer's past mixes are one tap away; app requests wait on the side.
 */
const cur = computed(() => me.value?.tenant.currency || 'EGP');
const METHODS = () => [{ value: 'cash', label: t('كاش') }, { value: 'card', label: t('فيزا') }, { value: 'wallet', label: t('محفظة') }, { value: 'transfer', label: t('تحويل / إنستاباي') }];
const GENDERS = computed(() => [{ key: 'men', label: t('رجالي') }, { key: 'women', label: t('حريمي') }, { key: 'unisex', label: t('للاتنين') }]);
const s = ref<any>(null); const q = ref(''); const fam = ref(''); const gender = ref('');
const sel = reactive({ scent: '', size: '', level: '', refill: false });
const shownScents = computed(() => (s.value?.scents || []).filter((x: any) => (!fam.value || x.family === fam.value) && (!gender.value || x.gender === gender.value)
  && (!q.value.trim() || `${x.name} ${x.inspired_by || ''}`.toLowerCase().includes(q.value.trim().toLowerCase()))));
const priceOf = (sizeId: string, levelId: string) => {
  const z = s.value?.sizes.find((x: any) => x.id === sizeId); const sc = s.value?.scents.find((x: any) => x.id === sel.scent);
  const base = z?.prices?.[levelId]; if (base == null) return '—';
  let p = Number(base) * (1 + Number(sc?.premium_pct || 0) / 100); if (sel.refill) p *= 1 - s.value.settings.refill_discount_pct / 100;
  const step = s.value.settings.round_to; return fmtMoney(step > 0 ? Math.round(p / step) * step : p, cur.value);
};

/* the customer */
const cq = ref(''); const hits = ref<any[]>([]); const cust = ref<any>(null); const past = ref<any[]>([]); let ctimer: any = null;
watch(cq, (v) => { clearTimeout(ctimer); if (v.trim().length < 2) { hits.value = []; return; } ctimer = setTimeout(async () => { try { hits.value = (await api.get(`/api/v1/customers/search${qs({ q: v.trim() })}`)).items; } catch { hits.value = []; } }, 250); });
async function pick(h: any) { cust.value = h; hits.value = []; cq.value = ''; try { past.value = (await api.get(`/api/v1/perfume/customers/${h.id}/history`)).items; } catch { past.value = []; } }
function again(m: any) { Object.assign(sel, { scent: m.scent_id, size: m.size_id, level: m.level_id, refill: m.refill }); add(); }

/* the invoice */
const cart = ref<any[]>([]); const quoted = ref<any[]>([]); const preview = ref<any>(null);
const total = computed(() => quoted.value.reduce((n, x) => n + x.price, 0));
function add() { if (!sel.scent || !sel.size || !sel.level) return; cart.value.push({ scent_id: sel.scent, size_id: sel.size, level_id: sel.level, refill: sel.refill, request_id: null }); sel.refill = false; }
async function requote() {
  try { quoted.value = cart.value.length ? (await api.post('/api/v1/perfume/quote', { items: cart.value })).items : []; } catch (e) { toast.error(errText(e)); }
}
watch(cart, requote, { deep: true });
watch(() => [sel.scent, sel.size, sel.level, sel.refill], async () => {
  if (!sel.scent || !sel.size || !sel.level) { preview.value = null; return; }
  try { preview.value = (await api.post('/api/v1/perfume/quote', { items: [{ scent_id: sel.scent, size_id: sel.size, level_id: sel.level, refill: sel.refill }] })).items[0]; } catch { preview.value = null; }
});

/* app requests */
const requests = ref<any[]>([]);
async function loadRequests() { try { requests.value = (await api.get('/api/v1/perfume/requests')).items; } catch { requests.value = []; } }
function takeRequest(r: any) {
  cart.value.push({ scent_id: r.scent_id, size_id: r.size_id, level_id: r.level_id, refill: r.refill, request_id: r.id });
  if (r.customer_id) { cust.value = { id: r.customer_id, name: r.customer_label, phone: r.customer_phone }; }
  requests.value = requests.value.filter((x) => x.id !== r.id);
}

/* paying */
const registers = ref<any[]>([]); const pay = reactive({ method: 'cash', register_id: '' }); const busy = ref(false);
async function sell() {
  busy.value = true;
  try {
    const r = await api.post('/api/v1/perfume/sell', { register_id: pay.register_id, items: cart.value, customer_id: cust.value?.id || null, customer_label: cust.value?.name || null, phone: cust.value?.phone || null,
      payments: [{ method: pay.method, amount: Math.round(total.value * 100) / 100 }] });
    toast.success(t('اتباعت — فاتورة {0}', [r.sale.code]));
    window.open(`/receipt/${r.sale.id}`, '_blank');
    cart.value = []; quoted.value = [];
    if (cust.value) await pick(cust.value);
    s.value = await api.get('/api/v1/perfume/setup');
    await loadRequests();
  } catch (e) { toast.error(errText(e)); } finally { busy.value = false; }
}
onMounted(async () => {
  try {
    s.value = await api.get('/api/v1/perfume/setup');
    sel.level = s.value.levels[1]?.id || s.value.levels[0]?.id || '';
    registers.value = (await api.get('/api/v1/pos/boot')).registers;
    pay.register_id = registers.value.find((r: any) => r.open_shifts > 0)?.id || registers.value[0]?.id || '';
  } catch (e) { toast.error(errText(e)); }
  loadRequests();
});
</script>
<style>
.pc-grid{display:grid;grid-template-columns:minmax(0,1fr) 380px;gap:20px;align-items:start}
.pc-side{position:sticky;top:16px}
.pc-scents{display:grid;grid-template-columns:repeat(auto-fill,minmax(150px,1fr));gap:8px}
.pc-scent{display:flex;flex-direction:column;align-items:flex-start;gap:3px;padding:12px;border-radius:var(--r-2);border:1px solid var(--line);background:var(--tile);color:var(--ink);text-align:start}
.pc-scent:hover{border-color:var(--line-strong)}
.pc-scent.on{border-color:var(--brand);box-shadow:0 0 0 1px var(--brand) inset;background:color-mix(in srgb,var(--brand) 6%,var(--tile))}
.pc-past{display:flex;gap:6px;flex-wrap:wrap}
.pc-again{display:inline-flex;gap:6px;align-items:center;font-size:var(--fs-sm);padding:6px 12px;border-radius:99px;border:1px dashed var(--brand);background:transparent;color:var(--brand)}
.lc-x{width:28px;height:28px;border:0;border-radius:50%;background:transparent;color:var(--ink-3);display:grid;place-items:center}
@media (max-width:1100px){.pc-grid{grid-template-columns:1fr}.pc-side{position:static}}
</style>
