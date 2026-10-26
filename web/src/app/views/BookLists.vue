<template>
  <div class="stack lg">
    <PageHeader :title="$t('قوايم المدارس')" :description="d ? $t('{0} قايمة في {1} مدرسة', [d.items.length, schools.length]) : ''">
      <template #actions><UiButton v-if="can('book.manage')" variant="primary" icon="plus" @click="openNew()">{{ $t('قايمة جديدة') }}</UiButton></template>
    </PageHeader>
    <UiInput v-model="q" icon="search" :placeholder="$t('اسم المدرسة أو الصف')" :aria-label="$t('بحث')" style="max-width:420px" />
    <UiSkeleton v-if="!d" :lines="8" />
    <UiEmpty v-else-if="!d.items.length" icon="book" :title="q ? $t('مفيش قوايم بالاسم ده') : $t('لسه مفيش قوايم')" :text="q ? '' : $t('ضيف المدرسة والصف، واكتب بنود القايمة زي ورقة المدرسة. بعد كده تتباع بضغطة.')">
      <UiButton v-if="!q && can('book.manage')" variant="primary" icon="plus" @click="openNew()">{{ $t('أول قايمة') }}</UiButton>
    </UiEmpty>
    <section v-for="s in schools" :key="s.name" class="panel">
      <div class="panel-head"><h2>{{ s.name }}</h2><UiButton v-if="can('book.manage')" size="sm" variant="ghost" icon="plus" @click="openNew(s.name)">{{ $t('صف') }}</UiButton></div>
      <ul class="blx">
        <li v-for="l in s.lists" :key="l.id">
          <RouterLink :to="`/lists/${l.id}`" class="blx-row">
            <span class="blx-g"><strong>{{ l.grade }}</strong><span class="caption t-3">{{ $t('{0} بند', [l.items]) }}<template v-if="l.year">، {{ l.year }}</template><template v-if="!l.online">، {{ $t('مش ظاهرة في التطبيق') }}</template></span></span>
            <span class="blx-c"><span class="blx-l">{{ $t('السعر') }}</span><span class="num">{{ fmtMoney(l.total, cur) }}</span></span>
            <span class="blx-c"><span class="blx-l">{{ $t('شنط من الرف') }}</span><span class="num" :class="l.bags ? '' : 't-bad'">{{ l.bags }}</span></span>
            <span class="blx-c blx-st">
              <span v-if="l.short" class="t-bad"><UiIcon name="alert" :size="13" />{{ $t('{0} ناقص', [l.short]) }}</span>
              <span v-if="l.unmapped" class="t-warn">{{ $t('{0} مش متحدد', [l.unmapped]) }}</span>
              <span v-if="!l.short && !l.unmapped" class="t-ok"><UiIcon name="check" :size="13" />{{ $t('كاملة') }}</span>
            </span>
          </RouterLink>
        </li>
      </ul>
    </section>

    <UiModal :open="nwOpen" :title="$t('قايمة جديدة')" @close="nwOpen = false">
      <div class="stack">
        <UiField :label="$t('المدرسة')" v-slot="x"><UiInput :id="x.id" v-model="nw.school" list="bl-schools" :placeholder="$t('مدرسة النصر الخاصة')" /></UiField>
        <datalist id="bl-schools"><option v-for="s in schools" :key="s.name" :value="s.name" /></datalist>
        <div class="form-grid">
          <UiField :label="$t('الصف')" v-slot="x"><UiInput :id="x.id" v-model="nw.grade" :placeholder="$t('تالتة ابتدائي')" /></UiField>
          <UiField :label="$t('السنة الدراسية')" v-slot="x"><UiInput :id="x.id" v-model="nw.year" dir="ltr" placeholder="2026/2027" /></UiField>
        </div>
        <UiField :label="$t('طلبات المدرسة (اختياري)')" v-slot="x"><UiInput :id="x.id" v-model="nw.notes" :placeholder="$t('كل الكشاكيل بجلاد أزرق واسم الطالب')" /></UiField>
        <UiSwitch v-model="nw.online" :label="$t('تظهر لأولياء الأمور في التطبيق')" />
      </div>
      <template #footer><UiButton variant="primary" icon="check" :disabled="nw.school.trim().length < 2 || !nw.grade.trim()" :loading="busy" @click="create">{{ $t('اعمل القايمة') }}</UiButton></template>
    </UiModal>
  </div>
</template>
<script setup lang="ts">
import { computed, onMounted, reactive, ref, watch } from 'vue';
import { useRouter } from 'vue-router';
import PageHeader from '../../shell/PageHeader.vue';
import { UiButton, UiEmpty, UiField, UiIcon, UiInput, UiModal, UiSkeleton, UiSwitch, fmtMoney, toast } from '../../ui';
import { api, errText } from '../../api';
import { can, me } from '../session';
import { t } from '../../i18n';

/** Every school's lists, school by school: each grade with its price, the bags the shelf can make, and what is missing. */
const router = useRouter();
const cur = computed(() => me.value?.tenant.currency || 'EGP');
const d = ref<any>(null); const q = ref(''); const busy = ref(false);
const schools = computed(() => { const m = new Map<string, any[]>(); for (const l of d.value?.items || []) (m.get(l.school) || m.set(l.school, []).get(l.school)!).push(l); return [...m].map(([name, lists]) => ({ name, lists })); });
let timer: any = null;
async function load() { try { d.value = await api.get(`/api/v1/book/lists?q=${encodeURIComponent(q.value.trim())}`); } catch (e) { toast.error(errText(e)); } }
watch(q, () => { clearTimeout(timer); timer = setTimeout(load, 250); });
const nwOpen = ref(false); const nw = reactive({ school: '', grade: '', year: '', notes: '', online: true });
function openNew(school = '') { Object.assign(nw, { school, grade: '', year: nw.year || '', notes: '', online: true }); nwOpen.value = true; }
async function create() {
  busy.value = true;
  try { const r = await api.post('/api/v1/book/lists', { school: nw.school.trim(), grade: nw.grade.trim(), year: nw.year.trim() || null, notes: nw.notes.trim() || null, online: nw.online });
    nwOpen.value = false; router.push(`/lists/${r.id}`); }
  catch (e) { toast.error(errText(e)); } finally { busy.value = false; }
}
onMounted(load);
import '../books.css';
</script>
<style>
.blx-row{display:grid;grid-template-columns:minmax(160px,1.4fr) 120px 110px minmax(140px,1fr);gap:16px;align-items:center;padding:12px 18px;color:inherit;text-decoration:none}
.blx-row:hover{background:var(--tile-2)}
.blx-row:focus-visible{outline:2px solid var(--focus, var(--brand));outline-offset:-2px}
.blx-g{display:flex;flex-direction:column}
.blx-c{display:flex;flex-direction:column;font-size:var(--fs-sm)}
.blx-l{font-size:11px;color:var(--ink-3)}
.blx-c .num{font-size:var(--fs-body);font-variant-numeric:tabular-nums}
.blx-st span{display:inline-flex;align-items:center;gap:4px;font-weight:600;font-size:12px}
@media (max-width:720px){.blx-row{grid-template-columns:minmax(0,1fr) auto;row-gap:6px}.blx-row > :nth-child(3){display:none}.blx-st{grid-column:1 / -1}}
</style>
