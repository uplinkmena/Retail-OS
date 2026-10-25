<template>
  <div class="stack lg">
    <PageHeader :title="$t('إعداد القاعة')" :description="$t('القاعات وفتراتها، الباقات، الإضافات، وقواعد الحجز.')" />
    <UiTabs v-model="tab" :tabs="tabs" />
    <UiSkeleton v-if="!s" :lines="8" />

    <!-- halls -->
    <template v-else-if="tab === 'spaces'">
      <div class="row between"><span class="sm t-2">{{ $t('كل قاعة: سعتها، فتراتها (صباحي / مسائي)، وسعر الإيجار.') }}</span>
        <UiButton v-if="can('events.manage')" variant="primary" icon="plus" @click="openSpace()">{{ $t('قاعة جديدة') }}</UiButton></div>
      <UiEmpty v-if="!s.spaces.length" icon="building" :title="$t('لسه مفيش قاعات')" :text="$t('مثال: القاعة الكبيرة، الجاردن، قاعة الخطوبة.')" />
      <div class="es-cards">
        <article v-for="x in s.spaces" :key="x.id" class="panel">
          <div class="panel-body stack sm-gap">
            <div class="row between"><span class="ec-key" :style="{ '--c': x.color || '#5B8DEF' }"><strong>{{ x.name }}</strong></span>
              <UiButton v-if="can('events.manage')" size="sm" variant="ghost" icon="edit" :aria-label="$t('تعديل')" @click="openSpace(x)" /></div>
            <span class="sm">{{ $t('لحد {0} ضيف', [x.capacity]) }} · <strong class="num">{{ fmtMoney(x.price, cur) }}</strong></span>
            <div class="row" style="gap:6px;flex-wrap:wrap"><span v-for="p in x.sessions" :key="p.key" class="es-chip">{{ p.name }} <span class="num t-3">{{ p.from }}–{{ p.to }}</span></span></div>
            <span v-if="s.branches.length > 1" class="caption t-3">{{ s.branches.find((b: any) => b.id === x.branch_id)?.name }}</span>
          </div>
        </article>
      </div>
    </template>

    <!-- packages -->
    <template v-else-if="tab === 'packages'">
      <div class="row between"><span class="sm t-2">{{ $t('الباقة: سعر ثابت و/أو سعر للفرد، وبتشمل إيه.') }}</span>
        <UiButton v-if="can('events.manage')" variant="primary" icon="plus" @click="openPkg()">{{ $t('باقة جديدة') }}</UiButton></div>
      <UiEmpty v-if="!s.packages.length" icon="gift" :title="$t('لسه مفيش باقات')" :text="$t('مثال: باقة فضية (عشا + كوشة)، باقة ذهبية (عشا + كوشة + دي جي + تصوير).')" />
      <div class="es-cards">
        <article v-for="x in s.packages" :key="x.id" class="panel">
          <div class="panel-body stack sm-gap">
            <div class="row between"><strong>{{ x.name }}</strong><UiButton v-if="can('events.manage')" size="sm" variant="ghost" icon="edit" :aria-label="$t('تعديل')" @click="openPkg(x)" /></div>
            <span class="sm num">{{ [x.fixed > 0 ? fmtMoney(x.fixed, cur) : '', x.per_guest > 0 ? $t('{0} للفرد', [fmtMoney(x.per_guest, cur)]) : ''].filter(Boolean).join(' + ') || $t('مجانًا') }}</span>
            <span v-if="x.includes.length" class="caption t-2">{{ x.includes.join('، ') }}</span>
            <span v-if="x.min_guests" class="caption t-3">{{ $t('أقل عدد {0} ضيف', [x.min_guests]) }}</span>
          </div>
        </article>
      </div>
    </template>

    <!-- extras -->
    <template v-else-if="tab === 'extras'">
      <div class="row between"><span class="sm t-2">{{ $t('حاجات بتتضاف على الحجز: دي جي، تصوير، زفة، تورتة…') }}</span>
        <UiButton v-if="can('events.manage')" variant="primary" icon="plus" @click="openExtra()">{{ $t('إضافة جديدة') }}</UiButton></div>
      <UiTable :columns="extraCols" :rows="s.extras" clickable @row-click="(x: any) => can('events.manage') && openExtra(x)" :empty-title="$t('لسه مفيش إضافات')">
        <template #cell-price="{ row }"><span class="num">{{ fmtMoney(row.price, cur) }}</span></template>
        <template #cell-per_guest="{ row }">{{ row.per_guest ? $t('للفرد') : $t('مرة واحدة') }}</template>
      </UiTable>
    </template>

    <!-- rules -->
    <template v-else-if="tab === 'rules'">
      <section class="panel">
        <div class="panel-head"><h2>{{ $t('قواعد الحجز') }}</h2></div>
        <div class="panel-body stack">
          <div class="form-grid">
            <UiField :label="$t('الحجز المبدئي يفضل كام يوم؟')" :hint="$t('لو العربون ماتدفعش في المدة دي، اليوم بيفضى لوحده')" v-slot="x"><UiInput :id="x.id" v-model="r.hold_days" type="number" dir="ltr" /></UiField>
            <UiField :label="$t('العربون (% من الإجمالي)')" :hint="$t('لما يتدفع، الحجز بيتأكد لوحده')" v-slot="x"><UiInput :id="x.id" v-model="r.deposit_pct" type="number" dir="ltr" /></UiField>
          </div>
          <UiSwitch v-model="r.reminders" :label="$t('ابعت تذكير للعميل على واتساب')" :hint="$t('قبل المناسبة بأسبوع وبيوم، وبالباقي لو لسه عليه')" />
          <UiField :label="$t('شروط العقد')" :hint="$t('كل شرط في سطر — بتتطبع في العقد')" v-slot="x"><UiTextarea :id="x.id" v-model="r.terms" :rows="6" /></UiField>
        </div>
      </section>
      <div><UiButton v-if="can('events.manage')" variant="primary" icon="check" :loading="busy === 'rules'" @click="saveRules">{{ $t('حفظ') }}</UiButton></div>
    </template>

    <!-- a hall -->
    <UiModal :open="spOpen" :title="sp.id ? $t('تعديل القاعة') : $t('قاعة جديدة')" @close="spOpen = false">
      <div class="stack">
        <div class="form-grid">
          <UiField :label="$t('اسم القاعة')" v-slot="x"><UiInput :id="x.id" v-model="sp.name" :placeholder="$t('القاعة الكبيرة')" /></UiField>
          <UiField v-if="s && s.branches.length > 1" :label="$t('الفرع')" v-slot="x"><UiSelect :id="x.id" v-model="sp.branch_id" :options="s.branches.map((b: any) => ({ value: b.id, label: b.name }))" /></UiField>
          <UiField :label="$t('بتشيل كام ضيف')" v-slot="x"><UiInput :id="x.id" v-model="sp.capacity" type="number" dir="ltr" /></UiField>
          <UiField :label="$t('سعر الإيجار للفترة')" v-slot="x"><UiInput :id="x.id" v-model="sp.price" type="number" dir="ltr" /></UiField>
          <UiField :label="$t('اللون في التقويم')" v-slot="x"><UiInput :id="x.id" v-model="sp.color" type="color" /></UiField>
        </div>
        <div class="stack sm-gap">
          <div class="row between"><span class="sm t-2">{{ $t('الفترات') }}</span><UiButton size="sm" variant="ghost" icon="plus" :disabled="sp.sessions.length >= 6" @click="addSession">{{ $t('فترة') }}</UiButton></div>
          <div v-for="(p, i) in sp.sessions" :key="i" class="es-session">
            <UiInput v-model="p.name" :placeholder="$t('فترة مسائية')" :aria-label="$t('اسم الفترة')" />
            <UiInput v-model="p.from" type="time" dir="ltr" :aria-label="$t('من')" />
            <UiInput v-model="p.to" type="time" dir="ltr" :aria-label="$t('لحد')" />
            <UiButton size="sm" variant="ghost" icon="trash" :disabled="sp.sessions.length <= 1" :aria-label="$t('شيل')" @click="sp.sessions.splice(i, 1)" />
          </div>
          <p class="caption t-3" style="margin:0">{{ $t('لو الفترة بتخلص بعد نص الليل، اكتب الساعة عادي (مثلًا من 20:00 لحد 01:00).') }}</p>
        </div>
        <UiButton v-if="sp.id" variant="ghost" icon="trash" @click="saveSpace(true)">{{ $t('أرشفة القاعة') }}</UiButton>
      </div>
      <template #footer><UiButton variant="primary" icon="check" :disabled="!spReady" :loading="busy === 'space'" @click="saveSpace(false)">{{ $t('حفظ') }}</UiButton></template>
    </UiModal>

    <!-- a package -->
    <UiModal :open="pkOpen" :title="pk.id ? $t('تعديل الباقة') : $t('باقة جديدة')" size="sm" @close="pkOpen = false">
      <div class="stack">
        <UiField :label="$t('اسم الباقة')" v-slot="x"><UiInput :id="x.id" v-model="pk.name" :placeholder="$t('الباقة الذهبية')" /></UiField>
        <div class="form-grid">
          <UiField :label="$t('سعر ثابت')" v-slot="x"><UiInput :id="x.id" v-model="pk.fixed" type="number" dir="ltr" /></UiField>
          <UiField :label="$t('سعر للفرد')" v-slot="x"><UiInput :id="x.id" v-model="pk.per_guest" type="number" dir="ltr" /></UiField>
        </div>
        <UiField :label="$t('بتشمل')" :hint="$t('افصل بفاصلة: عشا، كوشة، دي جي')" v-slot="x"><UiInput :id="x.id" v-model="pk.includes" /></UiField>
        <UiField :label="$t('أقل عدد ضيوف (اختياري)')" v-slot="x"><UiInput :id="x.id" v-model="pk.min_guests" type="number" dir="ltr" /></UiField>
      </div>
      <template #footer>
        <UiButton variant="primary" icon="check" :disabled="pk.name.trim().length < 2" :loading="busy === 'pkg'" @click="savePkg(false)">{{ $t('حفظ') }}</UiButton>
        <UiButton v-if="pk.id" variant="ghost" icon="trash" @click="savePkg(true)">{{ $t('أرشفة') }}</UiButton>
      </template>
    </UiModal>

    <!-- an extra -->
    <UiModal :open="exOpen" :title="ex.id ? $t('تعديل الإضافة') : $t('إضافة جديدة')" size="sm" @close="exOpen = false">
      <div class="stack">
        <UiField :label="$t('الاسم')" v-slot="x"><UiInput :id="x.id" v-model="ex.name" :placeholder="$t('دي جي')" /></UiField>
        <UiField :label="$t('السعر')" v-slot="x"><UiInput :id="x.id" v-model="ex.price" type="number" dir="ltr" /></UiField>
        <UiSwitch v-model="ex.per_guest" :label="$t('السعر للفرد')" :hint="$t('بيتضرب في عدد الضيوف')" />
      </div>
      <template #footer>
        <UiButton variant="primary" icon="check" :disabled="ex.name.trim().length < 2 || ex.price === ''" :loading="busy === 'extra'" @click="saveExtra(false)">{{ $t('حفظ') }}</UiButton>
        <UiButton v-if="ex.id" variant="ghost" icon="trash" @click="saveExtra(true)">{{ $t('أرشفة') }}</UiButton>
      </template>
    </UiModal>
  </div>
</template>
<script setup lang="ts">
import { computed, onMounted, reactive, ref, watch } from 'vue';
import { useRoute, useRouter } from 'vue-router';
import PageHeader from '../../shell/PageHeader.vue';
import { UiButton, UiEmpty, UiField, UiInput, UiModal, UiSelect, UiSkeleton, UiSwitch, UiTable, UiTabs, UiTextarea, confirm, fmtMoney, toast } from '../../ui';
import { api, errText } from '../../api';
import { can, me } from '../session';
import { t } from '../../i18n';
import '../bookings.css';

/** What a hall decides once: its rooms and sessions, the packages it sells, the extras, and the booking rules. */
const route = useRoute(); const router = useRouter();
const s = ref<any>(null); const busy = ref(''); const tab = ref(String(route.query.tab || 'spaces'));
const cur = computed(() => me.value?.tenant.currency || 'EGP');
const tabs = computed(() => [
  { key: 'spaces', label: t('القاعات'), count: s.value?.spaces.length }, { key: 'packages', label: t('الباقات'), count: s.value?.packages.length },
  { key: 'extras', label: t('الإضافات'), count: s.value?.extras.length }, { key: 'rules', label: t('قواعد الحجز') },
]);
const extraCols = computed(() => [{ key: 'name', label: t('الإضافة') }, { key: 'price', label: t('السعر'), num: true, width: '140px' }, { key: 'per_guest', label: t('بتتحسب'), width: '140px' }]);
watch(tab, (v) => router.replace({ query: { tab: v } }));
const r = reactive<any>({});
async function load() {
  try { s.value = await api.get('/api/v1/events/setup'); Object.assign(r, s.value.settings); } catch (e) { toast.error(errText(e)); }
}
async function saveRules() {
  busy.value = 'rules';
  try { await api.put('/api/v1/events/settings', { hold_days: Math.max(1, Number(r.hold_days) || 3), deposit_pct: Math.min(100, Math.max(0, Number(r.deposit_pct) || 0)), reminders: !!r.reminders, terms: String(r.terms || '') }); toast.success(t('اتحفظ')); }
  catch (e) { toast.error(errText(e)); } finally { busy.value = ''; }
}

// a hall
const spOpen = ref(false); const sp = reactive<any>({ sessions: [] });
const spReady = computed(() => sp.name?.trim().length >= 2 && Number(sp.capacity) > 0 && sp.price !== '' && sp.sessions.length > 0 && sp.sessions.every((p: any) => p.name?.trim() && p.from && p.to));
function openSpace(x?: any) {
  Object.assign(sp, x ? { id: x.id, name: x.name, branch_id: x.branch_id, capacity: String(x.capacity), price: String(x.price), color: x.color || '#5B8DEF', sessions: x.sessions.map((p: any) => ({ ...p })) }
    : { id: '', name: '', branch_id: s.value.branches[0]?.id, capacity: '300', price: '', color: '#5B8DEF', sessions: [{ key: 'day', name: t('فترة صباحي'), from: '13:00', to: '18:00' }, { key: 'night', name: t('فترة مسائي'), from: '20:00', to: '01:00' }] });
  spOpen.value = true;
}
function addSession() { sp.sessions.push({ key: `s${Date.now().toString(36).slice(-5)}`, name: '', from: '', to: '' }); }
async function saveSpace(archive: boolean) {
  if (archive && !(await confirm({ title: t('أرشفة {0}؟', [sp.name]), message: t('الحجوزات اللي عليها بتفضل زي ما هي، بس مش هتقدر تحجز عليها تاني.'), danger: true }))) return;
  busy.value = 'space';
  const body = { branch_id: sp.branch_id, name: sp.name.trim(), capacity: Number(sp.capacity), price: Number(sp.price) || 0, color: sp.color || null, status: archive ? 'archived' : 'active',
    sessions: sp.sessions.map((p: any, i: number) => ({ key: p.key || `s${i}`, name: p.name.trim(), from: p.from, to: p.to })) };
  try { if (sp.id) await api.put(`/api/v1/events/spaces/${sp.id}`, body); else await api.post('/api/v1/events/spaces', body); spOpen.value = false; toast.success(t('اتحفظ')); await load(); }
  catch (e) { toast.error(errText(e)); } finally { busy.value = ''; }
}

// a package
const pkOpen = ref(false); const pk = reactive<any>({ name: '' });
function openPkg(x?: any) {
  Object.assign(pk, x ? { id: x.id, name: x.name, fixed: String(x.fixed), per_guest: String(x.per_guest), includes: x.includes.join('، '), min_guests: x.min_guests ? String(x.min_guests) : '' }
    : { id: '', name: '', fixed: '', per_guest: '', includes: '', min_guests: '' });
  pkOpen.value = true;
}
async function savePkg(archive: boolean) {
  if (archive && !(await confirm({ title: t('أرشفة {0}؟', [pk.name]), danger: true }))) return;
  busy.value = 'pkg';
  const body = { name: pk.name.trim(), fixed: Number(pk.fixed) || 0, per_guest: Number(pk.per_guest) || 0, includes: String(pk.includes).split(/[،,]/).map((x) => x.trim()).filter(Boolean), min_guests: Number(pk.min_guests) || 0, status: archive ? 'archived' : 'active' };
  try { if (pk.id) await api.put(`/api/v1/events/packages/${pk.id}`, body); else await api.post('/api/v1/events/packages', body); pkOpen.value = false; toast.success(t('اتحفظ')); await load(); }
  catch (e) { toast.error(errText(e)); } finally { busy.value = ''; }
}

// an extra
const exOpen = ref(false); const ex = reactive<any>({ name: '' });
function openExtra(x?: any) { Object.assign(ex, x ? { id: x.id, name: x.name, price: String(x.price), per_guest: x.per_guest } : { id: '', name: '', price: '', per_guest: false }); exOpen.value = true; }
async function saveExtra(archive: boolean) {
  if (archive && !(await confirm({ title: t('أرشفة {0}؟', [ex.name]), danger: true }))) return;
  busy.value = 'extra';
  const body = { name: ex.name.trim(), price: Number(ex.price) || 0, per_guest: !!ex.per_guest, status: archive ? 'archived' : 'active' };
  try { if (ex.id) await api.put(`/api/v1/events/extras/${ex.id}`, body); else await api.post('/api/v1/events/extras', body); exOpen.value = false; toast.success(t('اتحفظ')); await load(); }
  catch (e) { toast.error(errText(e)); } finally { busy.value = ''; }
}
onMounted(load);
</script>
<style>
.es-cards{display:grid;grid-template-columns:repeat(auto-fill,minmax(270px,1fr));gap:12px}
.es-chip{font-size:12px;padding:3px 10px;border-radius:99px;background:var(--tile-2);border:1px solid var(--line)}
.es-session{display:grid;grid-template-columns:minmax(0,1fr) 120px 120px auto;gap:8px;align-items:center}
@media (max-width:560px){.es-session{grid-template-columns:1fr 1fr auto}.es-session > :first-child{grid-column:1 / -1}}
</style>
