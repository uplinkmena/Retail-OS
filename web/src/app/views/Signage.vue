<template>
  <div class="stack lg">
    <PageHeader :title="$t('شاشة الأسعار والبوسترات')" :description="$t('تليفزيون في المحل بيعرض أسعار النهارده لوحده، وبوسترات أسعار بشعار المحل للطباعة.')" />

    <section class="panel">
      <div class="panel-head"><h2>{{ $t('شاشات الأسعار') }}</h2><UiButton v-if="can('product.manage')" size="sm" variant="primary" icon="plus" @click="openBoard(null)">{{ $t('شاشة جديدة') }}</UiButton></div>
      <div class="panel-body flush">
        <p v-if="d && !d.boards.length" class="nf-none">{{ $t('أي تليفزيون سمارت فيه متصفح: اعمل شاشة، وافتح رابطها عليه مرة واحدة، والأسعار بتتغيّر عليها لوحدها كل ما تغيّرها هنا.') }}</p>
        <div v-for="b in d?.boards || []" :key="b.id" class="tr-row">
          <UiIcon name="laptop" :size="18" />
          <span class="tr-main"><strong class="sm">{{ b.name }}</strong><span class="caption t-3">{{ b.category_ids.length ? b.category_ids.map(catName).join('، ') : $t('كل الأصناف') }}، {{ b.last_seen_at ? $t('شغالة من {0}', [fmtRel(b.last_seen_at)]) : $t('لسه متفتحتش') }}</span></span>
          <UiButton v-if="can('product.manage')" size="sm" variant="ghost" icon="edit" @click="openBoard(b)">{{ $t('عدّل') }}</UiButton>
          <UiButton v-if="can('product.manage')" size="sm" variant="ghost" icon="trash" :aria-label="$t('افصل {0}', [b.name])" @click="revoke(b)">{{ $t('افصل') }}</UiButton>
        </div>
      </div>
    </section>

    <section class="panel">
      <div class="panel-head"><h2>{{ $t('بوسترات الأسعار') }}</h2></div>
      <div class="panel-body stack">
        <ItemPicker :placeholder="$t('اختار الأصناف اللي هتتطبع')" :exclude="picked.map((p) => p.variant_id)" @pick="pick" />
        <div v-if="picked.length" class="sg-picked"><span v-for="(p, i) in picked" :key="p.variant_id" class="bk-chip on">{{ p.name }} <button type="button" class="sg-x" :aria-label="$t('شيل {0}', [p.name])" @click="picked.splice(i, 1)">×</button></span></div>
        <div class="stack" style="gap:6px"><span class="sm t-2">{{ $t('المقاس') }}</span>
          <div class="vci-chips"><button v-for="s in sizes" :key="s.key" type="button" class="bk-chip" :class="{ on: size === s.key }" @click="size = s.key">{{ s.label }}</button></div></div>
        <div class="row" style="justify-content:flex-end"><UiButton variant="primary" icon="printer" :disabled="!picked.length" :to="posterLink">{{ $t('جهّز {0} بوستر', [picked.length]) }}</UiButton></div>
      </div>
    </section>

    <UiModal :open="boardOpen" :title="made ? $t('افتح «{0}» على التليفزيون', [made.board.name]) : bf.id ? $t('تعديل الشاشة') : $t('شاشة جديدة')" size="md" @close="closeBoard">
      <form v-if="!made" class="stack" @submit.prevent="saveBoard">
        <div class="tr-grid2">
          <UiField :label="$t('اسم الشاشة')" required><UiInput v-model="bf.name" :placeholder="$t('شاشة الكاشير')" /></UiField>
          <UiField :label="$t('العنوان اللي فوق')"><UiInput v-model="bf.title" :placeholder="$t('أسعار النهارده')" /></UiField>
        </div>
        <div class="stack" style="gap:6px"><span class="sm t-2">{{ $t('التصنيفات اللي تظهر (فاضي = الكل)') }}</span>
          <div class="vci-chips"><button v-for="c in d?.categories || []" :key="c.id" type="button" class="bk-chip" :class="{ on: bf.category_ids.includes(c.id) }" @click="toggleCat(c.id)">{{ c.name }}</button></div></div>
        <UiSwitch v-model="bf.show_photos" :label="$t('اعرض صور الأصناف')" />
        <UiField :label="$t('سطر تحت')"><UiInput v-model="bf.note" :placeholder="$t('التوصيل مجاناً فوق 500 جنيه')" /></UiField>
        <div class="row" style="justify-content:flex-end;gap:8px"><UiButton variant="ghost" @click="closeBoard">{{ $t('إلغاء') }}</UiButton><UiButton type="submit" variant="primary" icon="check" :loading="busy" :disabled="bf.name.trim().length < 2">{{ bf.id ? $t('احفظ') : $t('اعمل الرابط') }}</UiButton></div>
      </form>
      <div v-else class="stack">
        <UiAlert tone="warning">{{ $t('الرابط ده بيظهر مرة واحدة. افتحه على التليفزيون دلوقتي، أو انسخه.') }}</UiAlert>
        <div class="ws-link">
          <img :src="`/api/v1/qr?text=${encodeURIComponent(boardUrl)}`" :alt="$t('كود الرابط')" width="148" height="148" />
          <div class="stack" style="gap:8px;min-width:0"><code class="ws-code" dir="ltr">{{ boardUrl }}</code>
            <div class="row" style="gap:8px"><UiButton size="sm" variant="outline" icon="copy" @click="copy(boardUrl)">{{ $t('انسخ') }}</UiButton><a :href="boardUrl" target="_blank" rel="noopener" class="ui-btn ghost sm">{{ $t('جرّبها هنا') }}</a></div></div>
        </div>
        <ol class="ws-steps">
          <li>{{ $t('افتح المتصفح على التليفزيون، واكتب الرابط أو امسح الكود بموبايل وابعته للتليفزيون.') }}</li>
          <li>{{ $t('خلّي الصفحة ملء الشاشة. الأسعار بتتحدّث كل دقيقة، والصفحات بتقلب لوحدها لو الأصناف كتير.') }}</li>
        </ol>
        <div class="row" style="justify-content:flex-end"><UiButton variant="primary" @click="closeBoard">{{ $t('تمام') }}</UiButton></div>
      </div>
    </UiModal>
  </div>
</template>
<script setup lang="ts">
import { computed, onMounted, reactive, ref } from 'vue';
import PageHeader from '../../shell/PageHeader.vue';
import ItemPicker from '../components/ItemPicker.vue';
import { UiAlert, UiButton, UiField, UiIcon, UiInput, UiModal, UiSwitch, confirm, fmtRel, toast } from '../../ui';
import { api, errText } from '../../api';
import { can } from '../session';
import { t } from '../../i18n';
import '../bookings.css';
import '../nursery.css';
import '../trades.css';

/** TV price screens (a link each, shown once) and price posters printed with the shop's logo and decor. */
const d = ref<any>(null); const busy = ref(false); const lanBase = ref('');
const catName = (id: string) => d.value?.categories.find((c: any) => c.id === id)?.name || '';
async function load() { try { d.value = await api.get('/api/v1/signage/boards'); } catch (e) { toast.error(errText(e)); } }
const boardOpen = ref(false); const made = ref<any>(null); const bf = reactive<any>({ id: null, name: '', title: '', category_ids: [] as string[], show_photos: true, note: '' });
function openBoard(b: any) { made.value = null; Object.assign(bf, b ? { id: b.id, name: b.name, title: b.title || '', category_ids: [...b.category_ids], show_photos: b.show_photos, note: b.note || '' } : { id: null, name: t('شاشة الأسعار'), title: '', category_ids: [], show_photos: true, note: '' }); boardOpen.value = true; }
function toggleCat(id: string) { const i = bf.category_ids.indexOf(id); if (i >= 0) bf.category_ids.splice(i, 1); else bf.category_ids.push(id); }
async function saveBoard() {
  busy.value = true;
  const body = { name: bf.name.trim(), title: bf.title.trim() || null, category_ids: bf.category_ids, show_photos: bf.show_photos, note: bf.note.trim() || null };
  try {
    if (bf.id) { await api.put(`/api/v1/signage/boards/${bf.id}`, body); boardOpen.value = false; toast.success(t('الشاشة اتحفظت، والتليفزيون هيتغيّر في خلال دقيقة')); }
    else made.value = await api.post('/api/v1/signage/boards', body);
    await load();
  } catch (e) { toast.error(errText(e)); } finally { busy.value = false; }
}
function closeBoard() { boardOpen.value = false; made.value = null; }
const boardUrl = computed(() => (made.value ? `${lanBase.value || location.origin}/board/${made.value.token}` : ''));
async function revoke(b: any) {
  if (!(await confirm({ title: t('تفصل «{0}»؟', [b.name]), message: t('التليفزيون هيبطّل يعرض الأسعار لحد ما تعمل رابط جديد.'), confirmLabel: t('افصل'), danger: true }))) return;
  try { await api.post(`/api/v1/signage/boards/${b.id}/revoke`); await load(); } catch (e) { toast.error(errText(e)); }
}
async function copy(s: string) { try { await navigator.clipboard.writeText(s); toast.success(t('اتنسخ')); } catch { toast.error(t('انسخه بإيدك')); } }

const picked = ref<any[]>([]); const size = ref('a4');
const sizes = computed(() => [{ key: 'a4', label: t('A4 بوستر كبير') }, { key: 'a5', label: t('A5 نص ورقة') }, { key: 'a6', label: t('A6 كارت رف (4 في الورقة)') }]);
function pick(i: any) { picked.value.push({ variant_id: i.variant_id, product_id: i.product_id, name: i.name }); }
const posterLink = computed(() => `/signage/print?size=${size.value}&ids=${picked.value.map((p) => p.product_id).join(',')}`);
onMounted(async () => { await load(); try { const n = await api.get('/api/v1/network'); if (n?.lan_url) lanBase.value = n.lan_url; } catch { /* the web edition */ } });
</script>
<style>
.vci-chips{display:flex;flex-wrap:wrap;gap:8px}
.sg-picked{display:flex;flex-wrap:wrap;gap:8px}
.sg-x{background:none;border:0;color:inherit;font:inherit;cursor:pointer;padding:0 2px;min-width:24px;min-height:24px}
.ws-link{display:flex;gap:16px;align-items:center;flex-wrap:wrap;padding:12px;border:1px solid var(--line);border-radius:var(--r-2);background:var(--tile-2)}
.ws-link img{background:#fff;border-radius:6px;padding:6px;flex:none}
.ws-code{display:block;font-family:var(--mono, monospace);font-size:12px;word-break:break-all;background:var(--tile);border:1px solid var(--line);border-radius:6px;padding:6px 8px}
.ws-steps{margin:0;padding-inline-start:20px;display:flex;flex-direction:column;gap:8px;font-size:var(--fs-sm);line-height:1.7}
</style>
