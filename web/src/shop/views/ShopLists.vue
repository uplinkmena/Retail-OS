<template>
  <div class="stack lg">
    <h1 class="sh-h1">{{ $t('قوايم المدارس') }}</h1>
    <div class="se-tabs" role="tablist">
      <button type="button" role="tab" class="bk-chip" :aria-selected="tab === 'lists'" :class="{ on: tab === 'lists' }" @click="tab = 'lists'">{{ $t('القوايم') }}</button>
      <button type="button" role="tab" class="bk-chip" :aria-selected="tab === 'books'" :class="{ on: tab === 'books' }" @click="tab = 'books'">{{ $t('الكتب الخارجية') }}</button>
      <button type="button" role="tab" class="bk-chip" :aria-selected="tab === 'mine'" :class="{ on: tab === 'mine' }" @click="tab = 'mine'">{{ $t('طلباتي') }}</button>
    </div>

    <!-- the lists -->
    <template v-if="tab === 'lists'">
      <UiSkeleton v-if="!lists" :lines="5" />
      <UiEmpty v-else-if="!lists.items.length" icon="book" :title="$t('لسه مفيش قوايم')" :text="$t('المكتبة لسه مانزلتش قوايم المدارس. ابعتلها صورة القايمة على واتساب.')" />
      <template v-else-if="!sheet">
        <UiField :label="$t('المدرسة')" v-slot="x"><UiSelect :id="x.id" v-model="school" :options="[{ value: '', label: $t('اختار المدرسة') }, ...schools.map((s) => ({ value: s, label: s }))]" /></UiField>
        <div v-if="school" class="stack" style="gap:8px">
          <button v-for="l in lists.items.filter((x: any) => x.school === school)" :key="l.id" type="button" class="sh-card sl-grade" @click="openList(l.id)">
            <span class="grow stack" style="gap:2px"><strong>{{ l.grade }}</strong><span class="caption t-3">{{ $t('{0} بند', [l.items]) }}<template v-if="l.year">، {{ l.year }}</template></span></span>
            <strong class="num">{{ fmtMoney(lists.discount_pct ? l.total * (1 - lists.discount_pct / 100) : l.total, cur) }}</strong>
            <UiIcon name="chevron-left" :size="18" class="t-3" />
          </button>
        </div>
      </template>
      <template v-else>
        <button type="button" class="vv-back" @click="closeList"><UiIcon name="chevron-right" :size="16" />{{ $t('كل القوايم') }}</button>
        <p v-if="sheet.list.notes" class="bl-notes"><UiIcon name="info" :size="15" />{{ sheet.list.notes }}</p>
        <ListSheet :school="sheet.list.school" :grade="sheet.list.grade" :year="sheet.list.year" :lines="sheet.lines">
          <template #foot>
            <div class="stack" style="gap:4px">
              <div class="sl-sum"><span>{{ $t('القايمة') }}</span><span class="num">{{ fmtMoney(sheet.total, cur) }}</span></div>
              <div v-if="sheet.discount_pct" class="sl-sum"><span>{{ $t('خصم القايمة {0}%', [sheet.discount_pct]) }}</span><span class="num">− {{ fmtMoney(sheet.total - sheet.pay, cur) }}</span></div>
              <div class="sl-sum big"><span>{{ $t('تدفع') }}</span><strong class="num">{{ fmtMoney(sheet.pay, cur) }}</strong></div>
            </div>
          </template>
        </ListSheet>
        <p v-if="sheet.lines.some((l: any) => l.state !== 'ok')" class="caption t-2" style="margin:0">{{ $t('البنود اللي مكتوب قدامها «ناقص» هنحط بدالها أقرب حاجة ونقولك قبل ما تستلم.') }}</p>
        <section class="sh-card stack">
          <UiField :label="$t('ملاحظة (اختياري)')" v-slot="x"><UiInput :id="x.id" v-model="f.notes" :placeholder="$t('اسم الطالب على الكشاكيل')" /></UiField>
          <UiSwitch v-if="sheet.lines.some((l: any) => l.optional)" v-model="f.optional" :label="$t('ضيف البنود الاختيارية')" />
          <UiButton variant="primary" icon="check" block :loading="busy" @click="order">{{ shopper ? $t('جهّزوهالي') : $t('سجّل دخول واطلب') }}</UiButton>
          <span class="caption t-3">{{ $t('هنجهزها ونبعتلك على واتساب، وتدفع وإنت بتستلم.') }}</span>
        </section>
      </template>
    </template>

    <!-- outside books -->
    <template v-else-if="tab === 'books'">
      <UiSkeleton v-if="!books" :lines="5" />
      <template v-else>
        <div v-if="books.grades.length" class="sp-chips" role="group" :aria-label="$t('الصف')">
          <button v-for="g in books.grades" :key="g" type="button" class="bk-chip" :class="{ on: grade === g }" :aria-pressed="grade === g" @click="grade = g">{{ g }}</button>
        </div>
        <UiEmpty v-if="!shownBooks.length" icon="book" :title="$t('مفيش كتب للصف ده')" />
        <div v-for="b in shownBooks" :key="b.id" class="sh-card sl-book">
          <span class="grow stack" style="gap:2px"><strong class="sm">{{ b.name }}</strong><span class="caption t-3">{{ [b.subject, b.term ? TERM()[b.term] : '', b.publisher].filter(Boolean).join('، ') }}</span>
            <span class="caption" :class="b.available ? 't-ok' : 't-2'">{{ b.available ? $t('موجود') : b.came ? $t('النسخ اللي وصلت اتحجزت — احجز للشحنة الجاية') : b.expected_on ? $t('متوقع {0}', [dayText(b.expected_on)]) : $t('لسه مانزلش') }}</span></span>
          <span class="stack" style="gap:6px;align-items:flex-end">
            <strong class="num sm">{{ fmtMoney(b.price, cur) }}</strong>
            <UiButton v-if="b.holdable" size="sm" :variant="b.available ? 'outline' : 'primary'" :loading="busy && holding === b.id" @click="hold(b)">{{ b.available ? $t('احجزهولي') : $t('احجزلي') }}</UiButton>
          </span>
        </div>
      </template>
    </template>

    <!-- mine -->
    <template v-else>
      <UiEmpty v-if="!shopper" icon="user" :title="$t('سجّل دخول تشوف طلباتك')"><UiButton variant="primary" :to="`/s/${slug}/login?next=${encodeURIComponent(`/s/${slug}/lists?tab=mine`)}`">{{ $t('دخول') }}</UiButton></UiEmpty>
      <UiSkeleton v-else-if="!mine" :lines="4" />
      <template v-else>
        <UiEmpty v-if="!mine.lists.length && !mine.books.length" icon="book" :title="$t('مفيش طلبات لسه')" />
        <div v-for="o in mine.lists" :key="o.id" class="sh-card stack" style="gap:4px">
          <div class="row between"><strong class="sm">{{ o.school }} — {{ o.grade }}</strong><UiBadge :tone="ORDER_TONE[o.status]" dot>{{ ORDER_STATUS()[o.status] }}</UiBadge></div>
          <div class="row between caption t-2"><span>{{ o.code }}</span><span class="num">{{ fmtMoney(o.total, cur) }}</span></div>
        </div>
        <div v-for="h in mine.books" :key="h.id" class="sh-card stack" style="gap:4px">
          <div class="row between"><strong class="sm">{{ h.name }}</strong><UiBadge :tone="HOLD_TONE[h.status]" dot>{{ HOLD_STATUS()[h.status] }}</UiBadge></div>
          <span class="caption t-2">{{ h.status === 'held' && h.held_until ? $t('محجوز باسمك لحد {0}', [stampIn(h.held_until, tz)]) : h.code }}</span>
        </div>
      </template>
    </template>
  </div>
</template>
<script setup lang="ts">
import { computed, onMounted, reactive, ref, watch } from 'vue';
import { useRoute, useRouter } from 'vue-router';
import { UiBadge, UiButton, UiEmpty, UiField, UiIcon, UiInput, UiSelect, UiSkeleton, UiSwitch, fmtMoney, toast } from '../../ui';
import { api, errText } from '../../api';
import { shop, shopper, slug } from '../store';
import { t } from '../../i18n';
import { dayText, stampIn } from '../../app/bookings';
import { HOLD_STATUS, HOLD_TONE, ORDER_STATUS, ORDER_TONE, TERM } from '../../app/books';
import ListSheet from '../../app/components/ListSheet.vue';
import '../../app/bookings.css';
import '../../app/books.css';
import '../../app/vet.css';

/** The bookshop in the parent's pocket: the school's list with its price, «make it ready for me», and the outside books to queue for. */
const route = useRoute(); const router = useRouter();
const cur = computed(() => shop.value?.currency || 'EGP');
const tz = computed(() => shop.value?.timezone || 'Africa/Cairo');
const tab = ref(['books', 'mine'].includes(String(route.query.tab)) ? String(route.query.tab) : 'lists');
const lists = ref<any>(null); const sheet = ref<any>(null); const school = ref(''); const busy = ref(false);
const schools = computed(() => [...new Set((lists.value?.items || []).map((l: any) => l.school as string))]);
const f = reactive({ notes: '', optional: false });
async function openList(id: string) { try { sheet.value = await api.get(`/api/v1/shop/${slug.value}/lists/${id}`); router.replace({ query: { list: id } }); window.scrollTo(0, 0); } catch (e) { toast.error(errText(e)); } }
function closeList() { sheet.value = null; router.replace({ query: {} }); }
async function order() {
  if (!shopper.value) { router.push({ path: `/s/${slug.value}/login`, query: { next: `/s/${slug.value}/lists?list=${sheet.value.list.id}` } }); return; }
  busy.value = true;
  try { const r = await api.post(`/api/v1/shop/${slug.value}/lists/${sheet.value.list.id}/order`, { notes: f.notes.trim() || null, with_optional: f.optional });
    toast.success(t('طلبك وصل — رقمه {0}. هنبعتلك أول ما تجهز.', [r.code])); sheet.value = null; tab.value = 'mine'; }
  catch (e) { toast.error(errText(e)); } finally { busy.value = false; }
}
const books = ref<any>(null); const grade = ref(''); const holding = ref('');
const shownBooks = computed(() => (books.value?.items || []).filter((b: any) => !grade.value || b.grade === grade.value));
async function loadBooks() { try { books.value = await api.get(`/api/v1/shop/${slug.value}/books`); if (!grade.value) grade.value = books.value.grades[0] || ''; } catch (e) { toast.error(errText(e)); books.value = { grades: [], items: [] }; } }
async function hold(b: any) {
  if (!shopper.value) { router.push({ path: `/s/${slug.value}/login`, query: { next: `/s/${slug.value}/lists?tab=books` } }); return; }
  busy.value = true; holding.value = b.id;
  try { const r = await api.post(`/api/v1/shop/${slug.value}/books/${b.id}/hold`, {});
    toast.success(r.status === 'held' ? t('اتحجز باسمك — تقدر تعدّي تستلمه ({0})', [r.code]) : t('اتحجز — أول ما يوصل هنبعتلك ({0})', [r.code])); }
  catch (e) { toast.error(errText(e)); } finally { busy.value = false; holding.value = ''; }
}
const mine = ref<any>(null);
async function loadMine() { if (!shopper.value) return; mine.value = null; try { mine.value = await api.get(`/api/v1/shop/${slug.value}/school-orders`); } catch (e) { toast.error(errText(e)); mine.value = { lists: [], books: [] }; } }
watch(tab, (v) => { router.replace({ query: v === 'lists' ? {} : { tab: v } }); if (v === 'books' && !books.value) loadBooks(); if (v === 'mine') loadMine(); });
onMounted(async () => {
  try { lists.value = await api.get(`/api/v1/shop/${slug.value}/lists`); if (schools.value.length === 1) school.value = schools.value[0]; } catch (e) { toast.error(errText(e)); lists.value = { items: [] }; }
  if (route.query.list) openList(String(route.query.list));
  if (tab.value === 'books') loadBooks();
  if (tab.value === 'mine') loadMine();
});
</script>
<style>
.sl-grade{align-items:center;color:var(--ink);text-align:start;cursor:pointer;width:100%}
.sl-grade:hover{border-color:var(--line-strong)}
.sl-sum{display:flex;justify-content:space-between;font-size:var(--fs-sm);color:var(--ink-2)}
.sl-sum.big{font-size:var(--fs-h3);color:var(--ink)}
.sl-sum .num{font-variant-numeric:tabular-nums}
.sl-book{align-items:flex-start}
.sp-chips{display:flex;gap:8px;overflow-x:auto;padding-bottom:2px}
button.vv-back{border:0;background:none;padding:0;cursor:pointer}
</style>
