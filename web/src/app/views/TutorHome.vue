<template>
  <div class="stack lg">
    <PageHeader :title="$t('السنتر النهارده')" :description="d ? dayText(d.today, true) : ''">
      <template #actions>
        <UiButton v-if="can('tutor.fees')" variant="outline" icon="user" to="/tutor/students?new=1">{{ $t('طالب جديد') }}</UiButton>
        <UiButton v-if="can('tutor.attend')" variant="primary" icon="barcode" to="/tutor/attend">{{ $t('الحضور بالكارنيه') }}</UiButton>
      </template>
    </PageHeader>
    <UiEmpty v-if="d && !d.counts.groups" icon="school" :title="$t('ابدأ بالمجموعات')" :text="$t('ضيف المدرسين والمجموعات بمواعيدها وسعر الشهر، وبعدين الطلاب.')">
      <UiButton v-if="can('tutor.manage')" variant="primary" icon="plus" to="/tutor/groups">{{ $t('المجموعات') }}</UiButton>
    </UiEmpty>
    <dl class="vh-sum" :aria-busy="!d">
      <div><dt>{{ $t('مجموعات النهارده') }}</dt><dd>{{ d ? d.counts.today : '–' }}</dd></div>
      <div><dt>{{ $t('الحضور النهارده') }}</dt><dd>{{ d ? `${d.counts.present} / ${d.counts.enrolled}` : '–' }}</dd></div>
      <div><dt>{{ $t('الطلاب') }}</dt><dd>{{ d ? d.counts.students : '–' }}</dd></div>
      <div v-if="can('tutor.fees')"><dt>{{ $t('اشتراكات الشهر') }}</dt><dd>{{ d ? fmtMoney(d.counts.fees, cur) : '–' }}<span class="bh-dd2">{{ d ? $t('{0} اشتراك', [d.counts.fees_n]) : '' }}</span></dd></div>
      <div v-if="can('tutor.fees')"><dt>{{ $t('لسه مادفعوش') }}</dt><dd :class="{ 't-warn': d?.counts.owed }">{{ d ? d.counts.owed : '–' }}<span v-if="d?.counts.owed_total" class="bh-dd2">{{ fmtMoney(d.counts.owed_total, cur) }}</span></dd></div>
    </dl>
    <section class="panel">
      <div class="panel-head"><h2>{{ $t('مجموعات النهارده') }}</h2><UiButton size="sm" variant="ghost" to="/tutor/groups">{{ $t('كل المجموعات') }}</UiButton></div>
      <div class="panel-body flush">
        <UiSkeleton v-if="!d" :lines="4" style="padding:18px" />
        <p v-else-if="!d.groups.length" class="nf-none">{{ $t('مفيش مجموعات النهارده.') }}</p>
        <ul class="tr-list">
          <li v-for="g in d?.groups || []" :key="g.id" class="tr-row" :class="{ 'th-now': isNow(g) }">
            <span class="th-time">{{ g.starts_at }}</span>
            <span class="tr-main"><strong class="sm">{{ g.name }}</strong><span class="caption t-3">{{ [g.teacher_name, g.room, $t('{0} دقيقة', [g.minutes])].filter(Boolean).join('، ') }}</span></span>
            <span v-if="isNow(g)" class="tr-chip ok">{{ $t('دلوقتي') }}</span>
            <span class="sm tr-num" :class="g.present < g.enrolled ? 't-2' : 't-ok'">{{ g.present }} / {{ g.enrolled }}</span>
            <UiButton size="sm" variant="outline" :to="`/tutor/attend?group=${g.id}`">{{ $t('الحضور') }}</UiButton>
          </li>
        </ul>
      </div>
    </section>
  </div>
</template>
<script setup lang="ts">
import { computed, onBeforeUnmount, onMounted, ref } from 'vue';
import PageHeader from '../../shell/PageHeader.vue';
import { UiButton, UiEmpty, UiSkeleton, fmtMoney, toast } from '../../ui';
import { api, errText } from '../../api';
import { can, me } from '../session';
import { dayText } from '../bookings';
import '../nursery.css';
import '../day.css';
import '../trades.css';

/** The centre's day: the groups meeting today in order, who came, and the month's fees. */
const d = ref<any>(null);
const cur = computed(() => me.value?.tenant.currency || 'EGP');
const minutesOf = (t: string) => { const [h, m] = t.split(':').map(Number); return h * 60 + m; };
const isNow = (g: any) => d.value && d.value.minutes >= minutesOf(g.starts_at) - 30 && d.value.minutes <= minutesOf(g.starts_at) + g.minutes;
async function load() { try { d.value = await api.get('/api/v1/tutoring/today'); } catch (e) { if (!d.value) toast.error(errText(e)); } }
let poll: any = null;
onMounted(() => { load(); poll = setInterval(load, 60000); });
onBeforeUnmount(() => clearInterval(poll));
</script>
<style>
.bh-dd2{display:block;font-size:var(--fs-sm);font-weight:400;color:var(--ink-2)}
.th-time{font-family:var(--mono, monospace);font-weight:700;font-size:var(--fs-h3);min-width:64px;font-variant-numeric:tabular-nums}
.th-now{background:color-mix(in srgb,var(--brand) 9%,transparent)}
</style>
