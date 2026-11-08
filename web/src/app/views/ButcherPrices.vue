<template>
  <div class="stack lg">
    <PageHeader :title="$t('أسعار النهارده')" :description="$t('اكتب سعر الكيلو لكل صنف واحفظ مرة واحدة. الكاشير والميزان وشاشة الأسعار بياخدوا السعر الجديد على طول، وكل تغيير بيتسجل.')">
      <template #actions>
        <UiButton variant="outline" icon="clock" @click="openHistory">{{ $t('سجل الأسعار') }}</UiButton>
        <UiButton variant="outline" icon="external" to="/butcher/board">{{ $t('شاشة الأسعار') }}</UiButton>
        <UiButton v-if="can('butcher.price')" variant="primary" icon="check" :loading="busy" :disabled="!changes.length" @click="save">{{ changes.length ? $t('احفظ {0} سعر', [changes.length]) : $t('احفظ الأسعار') }}</UiButton>
      </template>
    </PageHeader>
    <section class="panel">
      <UiSkeleton v-if="!items" :lines="8" style="padding:18px" />
      <UiEmpty v-else-if="!items.length" icon="tag" :title="$t('مفيش أصناف بالكيلو')" :text="$t('ضيف القطعيات من «إعداد الجزارة»، أو ضيف صنف بيتباع بالوزن.')">
        <UiButton variant="primary" icon="plus" to="/butcher/setup">{{ $t('إعداد الجزارة') }}</UiButton>
      </UiEmpty>
      <template v-else>
        <template v-for="g in groups" :key="g.name">
          <div class="tr-cat">
            <span class="grow">{{ g.name }}</span>
            <template v-if="can('butcher.price')">
              <span class="caption t-2">{{ $t('زوّد أو قلّل الكل') }}</span>
              <UiButton size="sm" variant="ghost" :aria-label="$t('قلّل أسعار {0} 5 جنيه', [g.name])" @click="shift(g, -5)">−5</UiButton>
              <UiButton size="sm" variant="ghost" :aria-label="$t('زوّد أسعار {0} 5 جنيه', [g.name])" @click="shift(g, 5)">+5</UiButton>
            </template>
          </div>
          <ul class="tr-list">
            <li v-for="p in g.items" :key="p.variant_id" class="tr-row" :class="{ 'tr-changed': isChanged(p) }">
              <span class="tr-main">
                <strong class="sm">{{ p.name }}</strong>
                <span class="caption t-3">
                  {{ $t('في المخزن {0} {1}', [fmtNum(p.on_hand, 2), p.unit]) }}
                  <template v-if="p.last">، {{ $t('اتغيّر {0}', [fmtRel(p.last.at)]) }}<template v-if="p.last.old_price != null">، {{ $t('كان {0}', [fmtNum(p.last.old_price, 2)]) }}</template></template>
                </span>
              </span>
              <span v-if="p.cost_kg != null" class="tr-chip" :class="marginTone(p)" :title="$t('الكيلو قايم بـ {0}', [fmtNum(p.cost_kg, 2)])">{{ marginText(p) }}</span>
              <UiInput v-model="p.draft" class="tr-input-num" inputmode="decimal" :disabled="!can('butcher.price')" :aria-label="$t('سعر كيلو {0}', [p.name])" :invalid="bad(p)" @enter="save" />
            </li>
          </ul>
        </template>
      </template>
    </section>

    <UiDrawer :open="histOpen" :title="$t('سجل الأسعار')" :subtitle="$t('كل تغيير في السعر، الأحدث الأول')" @close="histOpen = false">
      <UiSkeleton v-if="!history" :lines="8" />
      <p v-else-if="!history.length" class="nf-none">{{ $t('لسه مفيش تغييرات.') }}</p>
      <ul v-else class="tr-list">
        <li v-for="h in history" :key="h.id" class="tr-row">
          <span class="tr-main"><strong class="sm">{{ h.name }}</strong><span class="caption t-3">{{ fmtDate(h.at, true) }}، {{ h.by_label }}</span></span>
          <span class="tr-num sm"><span class="t-3">{{ h.old_price != null ? fmtNum(h.old_price, 2) : '—' }}</span> ← <b>{{ fmtNum(h.new_price, 2) }}</b></span>
        </li>
      </ul>
    </UiDrawer>
  </div>
</template>
<script setup lang="ts">
import { computed, onMounted, ref } from 'vue';
import PageHeader from '../../shell/PageHeader.vue';
import { UiButton, UiDrawer, UiEmpty, UiInput, UiSkeleton, fmtDate, fmtNum, fmtRel, toast } from '../../ui';
import { api, errText } from '../../api';
import { can } from '../session';
import { t } from '../../i18n';
import '../nursery.css';
import '../trades.css';

/** The morning's prices: every kilo price on one page, typed fast and saved once; each change kept in the price book. */
const items = ref<any[] | null>(null); const busy = ref(false);
const num = (s: any) => Number(String(s ?? '').replace(/[٠-٩]/g, (d) => String('٠١٢٣٤٥٦٧٨٩'.indexOf(d))).replace(',', '.'));
async function load() {
  try { items.value = (await api.get('/api/v1/butchery/prices')).items.map((p: any) => ({ ...p, draft: p.price ? String(p.price) : '' })); }
  catch (e) { toast.error(errText(e)); items.value = []; }
}
const groups = computed(() => {
  const m = new Map<string, any[]>();
  for (const p of items.value || []) { const k = p.category || t('من غير قسم'); (m.get(k) || m.set(k, []).get(k)!).push(p); }
  return [...m].map(([name, list]) => ({ name, items: list }));
});
const bad = (p: any) => p.draft !== '' && !(num(p.draft) >= 0);
const isChanged = (p: any) => p.draft !== '' && !bad(p) && Math.round(num(p.draft) * 100) !== Math.round(p.price * 100);
const changes = computed(() => (items.value || []).filter(isChanged).map((p) => ({ variant_id: p.variant_id, price: num(p.draft) })));
function shift(g: any, by: number) { for (const p of g.items) { const v = (p.draft === '' ? p.price : num(p.draft)) + by; if (v > 0) p.draft = String(Math.round(v * 100) / 100); } }
const marginOf = (p: any) => { const price = p.draft === '' ? p.price : num(p.draft); return price > 0 ? Math.round(((price - p.cost_kg) / price) * 1000) / 10 : null; };
const marginTone = (p: any) => { const m = marginOf(p); return m == null ? '' : m >= 15 ? 'ok' : m >= 5 ? 'warn' : 'bad'; };
const marginText = (p: any) => { const m = marginOf(p); return m == null ? t('قايم بـ {0}', [fmtNum(p.cost_kg, 2)]) : t('مكسب {0}٪', [fmtNum(m, 1)]); };
async function save() {
  if (!changes.value.length || busy.value) return;
  busy.value = true;
  try { const r = await api.put('/api/v1/butchery/prices', { items: changes.value }); toast.success(t('اتغيّر سعر {0} صنف', [r.changed])); await load(); }
  catch (e) { toast.error(errText(e)); } finally { busy.value = false; }
}
const histOpen = ref(false); const history = ref<any[] | null>(null);
async function openHistory() { histOpen.value = true; history.value = null; try { history.value = (await api.get('/api/v1/butchery/prices/history')).items; } catch (e) { toast.error(errText(e)); history.value = []; } }
onMounted(load);
</script>
