<template>
  <div class="stack lg pn">
    <UiSkeleton v-if="!c" :lines="6" />
    <template v-else>
      <header class="row" style="gap:14px">
        <ChildAvatar :name="k.name" :src="familyPhoto(slug, k.photo_media_id, 'md')" size="lg" />
        <div class="stack grow" style="gap:2px;min-width:0"><h1 class="pn-hi">{{ k.nickname || k.name }}</h1><span class="caption t-3">{{ [k.age, k.room].filter(Boolean).join(' · ') }}</span>
          <span v-if="c.teachers.length" class="caption t-2">{{ $t('مع {0}', [c.teachers.map((x: any) => x.name).join(' و ')]) }}</span></div>
      </header>
      <div class="row" style="gap:8px">
        <UiButton variant="secondary" icon="calendar" @click="absenceOpen = true">{{ $t('مش هييجي') }}</UiButton>
        <UiButton variant="ghost" icon="pill" @click="medOpen = true">{{ $t('اطلب دوا') }}</UiButton>
      </div>
      <UiAlert v-for="i in openIncidents" :key="i.id" tone="warning" :title="$t('حصل موقف — {0}', [stamp(i.at)])">
        <div class="stack sm-gap"><span>{{ i.description }}</span><span class="caption">{{ $t('اللي اتعمل: {0}', [i.action_taken]) }}</span>
          <UiTextarea v-model="ackText[i.id]" :rows="2" :placeholder="$t('تعليقك (اختياري)')" />
          <UiButton size="sm" variant="primary" icon="check" :loading="busy === i.id" @click="ack(i)">{{ $t('شفت الرسالة') }}</UiButton></div>
      </UiAlert>

      <UiTabs v-model="tab" :tabs="tabs" />

      <!-- the day -->
      <section v-if="tab === 'day'" class="stack">
        <div class="pn-daynav">
          <UiButton variant="ghost" icon="chevron" class="pn-prev" :aria-label="$t('اليوم اللي قبله')" @click="move(-1)" />
          <strong class="sm">{{ dayLabel }}</strong>
          <UiButton variant="ghost" icon="chevron" :disabled="day >= today" :aria-label="$t('اليوم اللي بعده')" @click="move(1)" />
        </div>
        <UiSkeleton v-if="!dayData" :lines="4" />
        <template v-else>
          <div v-if="dayData.attendance" class="row" style="gap:6px">
            <UiBadge v-if="dayData.attendance.in_at" tone="success" dot>{{ $t('وصل {0}', [tm(dayData.attendance.in_at)]) }}</UiBadge>
            <UiBadge v-if="dayData.attendance.out_at" tone="neutral" dot>{{ $t('اتسلّم {0} — {1}', [tm(dayData.attendance.out_at), dayData.attendance.picked_by_label || '']) }}</UiBadge>
            <UiBadge v-if="dayData.attendance.excuse" tone="info">{{ dayData.attendance.excuse }}</UiBadge>
          </div>
          <UiEmpty v-if="!dayData.entries.length" icon="smile" :title="$t('لسه مفيش تحديثات اليوم ده')" />
          <div v-if="photos.length" class="pn-photos">
            <button v-for="m in photos" :key="m" type="button" class="pn-ph" @click="viewer = m"><img :src="familyPhoto(slug, m)!" alt="" loading="lazy" /></button>
          </div>
          <ol class="rm-tl">
            <li v-for="x in dayData.entries" :key="x.id">
              <span class="num caption t-3">{{ tm(x.at) }}</span>
              <UiIcon :name="ENTRY_KINDS().find((e) => e.key === x.kind)?.icon || 'note'" :size="16" />
              <span class="grow stack" style="gap:2px"><span class="sm">{{ entryText(x) }}</span><span v-if="x.text && x.kind !== 'note'" class="caption t-2">{{ x.text }}</span></span>
            </li>
          </ol>
        </template>
      </section>

      <!-- health -->
      <section v-else-if="tab === 'health'" class="stack">
        <UiAlert v-if="k.allergies?.length" tone="danger" :title="$t('الحساسية المسجّلة')">{{ allergyNames(k.allergies) }}</UiAlert>
        <div class="panel"><div class="panel-head"><h2>{{ $t('الأدوية') }}</h2></div><div class="panel-body flush">
          <p v-if="!c.meds.length" class="nf-none">{{ $t('مفيش أدوية') }}</p>
          <div v-for="m in c.meds" :key="m.id" class="nf-row"><span class="grow stack" style="gap:0"><strong class="sm">{{ m.name }} — {{ m.dose }}</strong><span class="caption t-3">{{ $t('الساعة {0} · لحد {1}', [m.times.join('، '), dayText(m.ends_on)]) }}</span></span><UiBadge :tone="m.status === 'active' ? 'success' : 'neutral'" dot>{{ m.status === 'active' ? $t('شغّال') : $t('اتوقف') }}</UiBadge></div>
        </div></div>
        <div v-if="c.doses.length" class="panel"><div class="panel-head"><h2>{{ $t('الجرعات') }}</h2></div><div class="panel-body flush">
          <div v-for="(x, i) in c.doses" :key="i" class="nf-row"><span class="caption t-3">{{ stamp(x.at) }}</span><span class="grow sm">{{ x.name }}</span><UiBadge :tone="x.given ? 'success' : 'neutral'" dot>{{ x.given ? $t('اتدّت') : $t('ماتدّتش') }}</UiBadge></div>
        </div></div>
        <div class="panel"><div class="panel-head"><h2>{{ $t('المواقف') }}</h2></div><div class="panel-body flush">
          <p v-if="!c.incidents.length" class="nf-none">{{ $t('مفيش مواقف — الحمد لله') }}</p>
          <div v-for="i in c.incidents" :key="i.id" class="nf-row"><span class="grow stack" style="gap:2px"><span class="sm">{{ i.description }}</span><span class="caption t-3">{{ stamp(i.at) }}</span></span><UiBadge :tone="i.parent_ack_at ? 'success' : 'warning'" dot>{{ i.parent_ack_at ? $t('اتأكد') : $t('محتاج تأكيدك') }}</UiBadge></div>
        </div></div>
      </section>

      <!-- attendance -->
      <section v-else-if="tab === 'att'" class="panel"><div class="panel-body flush">
        <p v-if="!c.attendance.length" class="nf-none">{{ $t('لسه مفيش حضور') }}</p>
        <div v-for="a in c.attendance" :key="a.day" class="nf-row"><span class="sm" style="min-width:120px">{{ dayText(a.day) }}</span><UiBadge :tone="a.status === 'present' ? 'success' : a.status === 'excused' ? 'info' : 'danger'" dot>{{ a.status === 'present' ? $t('حضر') : a.status === 'excused' ? $t('إذن') : $t('غياب') }}</UiBadge><span class="grow caption t-3"><template v-if="a.in_at">{{ tm(a.in_at) }} → {{ a.out_at ? tm(a.out_at) : '—' }}</template></span></div>
      </div></section>

      <!-- fees -->
      <section v-else-if="tab === 'fees'" class="stack">
        <p v-if="!c.bills.length" class="nf-none">{{ $t('مفيش مطالبات') }}</p>
        <div v-for="b in c.bills" :key="b.id" class="panel">
          <div class="panel-head"><h2>{{ b.period_text }}</h2><UiBadge :tone="BILL_TONE[b.status]" dot>{{ BILL_STATUS()[b.status] }}</UiBadge></div>
          <div class="panel-body flush">
            <div v-for="(l, i) in b.lines" :key="i" class="nf-row"><span class="grow sm">{{ l.name }}</span><span class="num sm">{{ fmtMoney(l.amount - (l.discount || 0), cur) }}</span></div>
            <div class="nf-row"><strong class="grow">{{ $t('الإجمالي') }}</strong><strong class="num">{{ fmtMoney(b.total, cur) }}</strong></div>
            <div v-if="b.total - b.paid > 0" class="nf-row"><span class="grow sm t-bad">{{ $t('الباقي — آخر ميعاد {0}', [dayText(b.due_on)]) }}</span><strong class="num t-bad">{{ fmtMoney(b.total - b.paid, cur) }}</strong></div>
          </div>
        </div>
      </section>
    </template>

    <UiModal :open="!!viewer" :title="$t('صورة')" size="lg" @close="viewer = ''">
      <img v-if="viewer" :src="familyPhoto(slug, viewer, 'md')!" alt="" class="pn-full" />
      <template #footer><a v-if="viewer" :href="familyPhoto(slug, viewer, 'md')!" download class="ui-btn secondary">{{ $t('حفظ الصورة') }}</a></template>
    </UiModal>

    <UiModal :open="absenceOpen" :title="$t('{0} مش هييجي', [k?.nickname || k?.name || ''])" size="sm" @close="absenceOpen = false">
      <div class="stack">
        <div class="row" style="gap:6px"><button type="button" class="gt-chip" :class="{ on: abs.day === today }" @click="abs.day = today">{{ $t('النهارده') }}</button><button type="button" class="gt-chip" :class="{ on: abs.day === tomorrow }" @click="abs.day = tomorrow">{{ $t('بكرة') }}</button></div>
        <UiField :label="$t('السبب')" v-slot="x"><UiInput :id="x.id" v-model="abs.reason" :placeholder="$t('عنده برد، مسافرين…')" /></UiField>
      </div>
      <template #footer><UiButton variant="primary" :disabled="abs.reason.trim().length < 2" :loading="busy === 'abs'" @click="sendAbsence">{{ $t('ابعت للحضانة') }}</UiButton></template>
    </UiModal>

    <UiModal :open="medOpen" :title="$t('اطلب دوا لـ {0}', [k?.nickname || k?.name || ''])" @close="medOpen = false">
      <div class="stack">
        <UiAlert tone="info">{{ $t('طلبك ده هو موافقتك المكتوبة. الحضانة هتدّيه في المواعيد دي وتسجّل كل جرعة.') }}</UiAlert>
        <div class="form-grid">
          <UiField :label="$t('اسم الدوا')" v-slot="x"><UiInput :id="x.id" v-model="mf.name" /></UiField>
          <UiField :label="$t('الجرعة')" v-slot="x"><UiInput :id="x.id" v-model="mf.dose" :placeholder="$t('5 مل')" /></UiField>
          <UiField :label="$t('الساعة')" v-slot="x"><UiInput :id="x.id" v-model="mf.time" type="time" dir="ltr" /></UiField>
          <UiField :label="$t('لحد يوم')" v-slot="x"><UiInput :id="x.id" v-model="mf.ends_on" type="date" dir="ltr" /></UiField>
        </div>
        <UiField :label="$t('تعليمات')" v-slot="x"><UiInput :id="x.id" v-model="mf.instructions" /></UiField>
      </div>
      <template #footer><UiButton variant="primary" :disabled="!mf.name || !mf.dose || !mf.time" :loading="busy === 'med'" @click="requestMed">{{ $t('ابعت الطلب') }}</UiButton></template>
    </UiModal>
  </div>
</template>
<script setup lang="ts">
import { computed, onMounted, reactive, ref, watch } from 'vue';
import { useRoute } from 'vue-router';
import ChildAvatar from '../../app/components/ChildAvatar.vue';
import { UiAlert, UiBadge, UiButton, UiEmpty, UiField, UiIcon, UiInput, UiModal, UiSkeleton, UiTabs, UiTextarea, fmtMoney, storeDay, toast } from '../../ui';
import { api, errText } from '../../api';
import { shop, slug } from '../store';
import { t, dateLocale } from '../../i18n';
import { BILL_STATUS, BILL_TONE, ENTRY_KINDS, allergyNames, entryText, familyPhoto, timeIn, stampIn, dayText } from '../../app/nursery';
import '../../app/nursery.css';

/** A parent's view of one child: the day with its photos, health, attendance, and — for the payer — the bills. */
const route = useRoute();
const c = ref<any>(null); const busy = ref(''); const tab = ref('day');
const k = computed(() => c.value?.child);
const cur = computed(() => shop.value?.currency || 'EGP');
const tz = computed(() => shop.value?.timezone || 'Africa/Cairo');
const tm = (s: any) => timeIn(s, tz.value);
const stamp = (s: any) => stampIn(s, tz.value);
const today = computed(() => storeDay(tz.value)); const tomorrow = computed(() => storeDay(tz.value, 1));
const tabs = computed(() => [{ key: 'day', label: t('اليوم') }, { key: 'health', label: t('الصحة') }, { key: 'att', label: t('الحضور') }, ...(c.value?.is_payer ? [{ key: 'fees', label: t('المصروفات') }] : [])]);
const openIncidents = computed(() => (c.value?.incidents || []).filter((i: any) => !i.parent_ack_at));

async function load() { try { c.value = await api.get(`/api/v1/shop/${slug.value}/nursery/children/${route.params.id}`); } catch (e) { toast.error(errText(e)); } }

const day = ref(''); const dayData = ref<any>(null); const viewer = ref('');
const photos = computed(() => [...new Set((dayData.value?.entries || []).flatMap((e: any) => e.media_ids || []))] as string[]);
const dayLabel = computed(() => (day.value === today.value ? t('النهارده') : day.value ? new Date(`${day.value}T12:00:00Z`).toLocaleDateString(dateLocale(), { weekday: 'long', day: 'numeric', month: 'long' }) : ''));
function move(n: number) { const [y, m, d] = day.value.split('-').map(Number); day.value = new Date(Date.UTC(y, m - 1, d + n)).toISOString().slice(0, 10); }
async function loadDay() { dayData.value = null; try { dayData.value = await api.get(`/api/v1/shop/${slug.value}/nursery/children/${route.params.id}/day?day=${day.value}`); } catch (e) { toast.error(errText(e)); } }
watch(day, loadDay);

const ackText = reactive<Record<string, string>>({});
async function ack(i: any) { busy.value = i.id; try { await api.post(`/api/v1/shop/${slug.value}/nursery/incidents/${i.id}/ack`, { comment: ackText[i.id] || null }); toast.success(t('شكرًا — الحضانة شافت تأكيدك')); await load(); } catch (e) { toast.error(errText(e)); } finally { busy.value = ''; } }

const absenceOpen = ref(false); const abs = reactive({ day: '', reason: '' });
watch(absenceOpen, (v) => { if (v) Object.assign(abs, { day: today.value, reason: '' }); });
async function sendAbsence() { busy.value = 'abs'; try { await api.post(`/api/v1/shop/${slug.value}/nursery/children/${route.params.id}/absence`, { day: abs.day, reason: abs.reason.trim() }); absenceOpen.value = false; toast.success(t('الحضانة اتبلّغت')); } catch (e) { toast.error(errText(e)); } finally { busy.value = ''; } }

const medOpen = ref(false); const mf = reactive({ name: '', dose: '', time: '', ends_on: '', instructions: '' });
watch(medOpen, (v) => { if (v) Object.assign(mf, { name: '', dose: '', time: '12:00', ends_on: storeDay(tz.value, 3), instructions: '' }); });
async function requestMed() {
  busy.value = 'med';
  try { await api.post(`/api/v1/shop/${slug.value}/nursery/children/${route.params.id}/medications`, { name: mf.name, dose: mf.dose, times: [mf.time], starts_on: today.value, ends_on: mf.ends_on || today.value, instructions: mf.instructions || null }); medOpen.value = false; toast.success(t('الطلب وصل للحضانة')); await load(); }
  catch (e) { toast.error(errText(e)); } finally { busy.value = ''; }
}
onMounted(async () => { await load(); day.value = today.value; });
</script>
<style>
.pn-daynav{display:flex;align-items:center;justify-content:space-between;padding:4px;border:1px solid var(--line);border-radius:var(--r-3)}
[dir=rtl] .pn-daynav .ui-btn:not(.pn-prev) svg{transform:scaleX(-1)}
[dir=ltr] .pn-daynav .pn-prev svg{transform:scaleX(-1)}
.pn-photos{display:grid;grid-template-columns:repeat(3,1fr);gap:4px}
.pn-ph{padding:0;border:0;background:none;aspect-ratio:1;border-radius:var(--r-2);overflow:hidden}
.pn-ph img{width:100%;height:100%;object-fit:cover}
.pn-full{width:100%;max-height:70vh;object-fit:contain;border-radius:var(--r-2)}
.gt-chip{padding:6px 12px;border-radius:99px;border:1px solid var(--line);background:var(--tile);color:var(--ink-2);font-size:var(--fs-sm)}
.gt-chip.on{border-color:var(--brand);background:color-mix(in srgb,var(--brand) 14%,transparent);color:var(--ink)}
</style>
