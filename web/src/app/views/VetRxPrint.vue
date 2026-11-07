<template>
  <main class="vpr-page">
    <div class="lp-bar no-print">
      <strong>{{ kind === 'card' ? $t('الكارنيه') : $t('الروشتة') }}</strong>
      <span class="grow"></span>
      <label v-if="kind === 'rx'" class="row sm" style="gap:6px"><input v-model="withDx" type="checkbox" /> {{ $t('التشخيص') }}</label>
      <UiButton variant="ghost" icon="close" @click="back">{{ $t('رجوع') }}</UiButton>
      <UiButton variant="primary" icon="printer" :disabled="!d" @click="print">{{ $t('اطبع') }}</UiButton>
    </div>
    <p v-if="error" class="vpr-sheet">{{ error }}</p>

    <article v-if="d" class="vpr-sheet" :class="kind">
      <header class="vpr-head">
        <div><h1>{{ me?.tenant.name }}</h1><p>{{ kind === 'card' ? $t('كارنيه التطعيمات') : $t('روشتة') }}</p></div>
        <div class="vpr-date">{{ dayText(kind === 'card' ? d.today : dayOf(v.finished_at || v.arrived_at), true) }}</div>
      </header>

      <dl class="vpr-id">
        <div><dt>{{ $t('الاسم') }}</dt><dd>{{ pet.name }}</dd></div>
        <div><dt>{{ $t('النوع') }}</dt><dd>{{ SPECIES()[pet.species] }}<template v-if="pet.breed">، {{ pet.breed }}</template></dd></div>
        <div><dt>{{ $t('العمر') }}</dt><dd>{{ ageText(pet.birth_date, d.today) || '—' }}</dd></div>
        <div><dt>{{ $t('الجنس') }}</dt><dd>{{ SEX()[pet.sex] }}</dd></div>
        <div><dt>{{ $t('الوزن') }}</dt><dd>{{ (kind === 'rx' ? v.weight_kg : pet.weight_kg) != null ? `${kg(kind === 'rx' ? v.weight_kg : pet.weight_kg)} ${$t('كجم')}` : '—' }}</dd></div>
        <div><dt>{{ $t('صاحبه') }}</dt><dd>{{ d.owner?.name }}</dd></div>
        <div v-if="kind === 'card'"><dt>{{ $t('رقم الملف') }}</dt><dd dir="ltr">{{ pet.code }}</dd></div>
        <div v-if="kind === 'card' && pet.microchip"><dt>{{ $t('الشريحة') }}</dt><dd dir="ltr">{{ pet.microchip }}</dd></div>
      </dl>

      <template v-if="kind === 'rx'">
        <p v-if="withDx && v.diagnosis" class="vpr-dx"><strong>{{ $t('التشخيص:') }}</strong> {{ v.diagnosis }}</p>
        <div class="vpr-rx-sym" aria-hidden="true">℞</div>
        <ol v-if="v.rx.length" class="vpr-rx">
          <li v-for="(r, i) in v.rx" :key="i">
            <strong>{{ r.name }}</strong>
            <span>{{ [r.dose, r.times, r.days ? $t('لمدة {0} يوم', [r.days]) : ''].filter(Boolean).join('، ') }}</span>
            <span v-if="r.notes" class="vpr-n">{{ r.notes }}</span>
          </li>
        </ol>
        <p v-else class="vpr-n">{{ $t('مفيش أدوية.') }}</p>
        <p v-if="v.next_visit_on" class="vpr-next"><strong>{{ $t('الميعاد الجاي:') }}</strong> {{ dayText(v.next_visit_on, true) }}<template v-if="v.next_visit_note"> — {{ v.next_visit_note }}</template></p>
        <footer class="vpr-sign"><span>{{ v.vet_label || '' }}</span><span class="vpr-line">{{ $t('التوقيع') }}</span></footer>
      </template>

      <template v-else>
        <table class="vpr-vx">
          <thead><tr><th>{{ $t('التطعيم') }}</th><th>{{ $t('اتاخد') }}</th><th>{{ $t('الجرعة الجاية') }}</th><th>{{ $t('الدكتور / التشغيلة') }}</th></tr></thead>
          <tbody>
            <tr v-for="x in given" :key="x.id"><td>{{ x.name }}</td><td>{{ dayText(x.given_on) }}</td><td>{{ x.next_due_on ? dayText(x.next_due_on) : '—' }}</td>
              <td>{{ x.elsewhere ? $t('عيادة تانية') : [x.given_by, x.batch_no].filter(Boolean).join('، ') }}</td></tr>
            <tr v-for="n in Math.max(0, 6 - given.length)" :key="`e${n}`" class="vpr-blank"><td></td><td></td><td></td><td></td></tr>
          </tbody>
        </table>
        <p class="vpr-n">{{ $t('هات الكارنيه ده معاك في كل زيارة.') }}</p>
      </template>
    </article>
  </main>
</template>
<script setup lang="ts">
import { computed, onMounted, ref } from 'vue';
import { useRoute, useRouter } from 'vue-router';
import { UiButton } from '../../ui';
import { api, errText } from '../../api';
import { printIfCopy, printPage } from '../printing';
import { me } from '../session';
import { dayText } from '../bookings';
import { SEX, SPECIES, ageText, kg } from '../vet';

/** The paper the owner takes home: the prescription (A5), or the pet's vaccine card. */
const route = useRoute(); const router = useRouter();
const kind = computed(() => (route.path.endsWith('/card') ? 'card' : 'rx'));
const d = ref<any>(null); const error = ref(''); const withDx = ref(true);
const tz = computed(() => me.value?.tenant.timezone || 'Africa/Cairo');
const dayOf = (s: string) => new Date(s).toLocaleDateString('en-CA', { timeZone: tz.value });
const v = computed(() => d.value?.visit || {});
const pet = computed(() => d.value?.pet || {});
const given = computed(() => (d.value?.vaccinations || []).filter((x: any) => x.status === 'given').slice().reverse());
function print() { void printPage('a5'); }
function back() { if (window.history.length > 1) router.back(); else router.push(kind.value === 'card' ? `/pets/${route.params.id}` : `/visits/${route.params.id}`); }
onMounted(async () => {
  try { d.value = await api.get(kind.value === 'card' ? `/api/v1/vet/pets/${route.params.id}` : `/api/v1/vet/visits/${route.params.id}`); }
  catch (e) { error.value = errText(e); }
  printIfCopy('a5', { failed: error.value || null });
});
</script>
<style>
.vpr-page{min-height:100vh;background:var(--ground);padding-bottom:30px}
.lp-bar{position:sticky;top:0;z-index:2;display:flex;gap:12px;align-items:center;padding:10px 16px;background:var(--tile);border-bottom:1px solid var(--line);flex-wrap:wrap}
.vpr-sheet{width:148mm;min-height:200mm;margin:20px auto;padding:12mm;background:#fff;color:#111;font-size:13px;line-height:1.6;box-shadow:0 6px 24px rgba(0,0,0,.12);direction:rtl;box-sizing:border-box}
.vpr-head{display:flex;justify-content:space-between;align-items:flex-start;padding-bottom:8px;border-bottom:2px solid #111}
.vpr-head h1{margin:0;font-size:20px}
.vpr-head p{margin:0;color:#444}
.vpr-date{font-size:12px;color:#444}
.vpr-id{display:grid;grid-template-columns:repeat(3,1fr);gap:6px 14px;margin:12px 0;padding:10px 0;border-bottom:1px solid #ccc}
.vpr-id dt{font-size:11px;color:#666}
.vpr-id dd{margin:0;font-weight:600}
.vpr-dx{margin:6px 0}
.vpr-rx-sym{font-size:34px;font-weight:700;line-height:1;margin:10px 0 4px}
.vpr-rx{margin:0;padding-inline-start:22px}
.vpr-rx li{margin-bottom:10px;padding-bottom:6px;border-bottom:1px dotted #bbb}
.vpr-rx li strong{display:block;font-size:14px}
.vpr-n{color:#555;font-size:12px}
.vpr-next{margin-top:14px;padding:8px 10px;border:1px solid #111}
.vpr-sign{display:flex;justify-content:space-between;align-items:flex-end;margin-top:40px}
.vpr-line{min-width:140px;padding-top:6px;border-top:1px solid #111;text-align:center;font-size:12px}
.vpr-vx{width:100%;border-collapse:collapse;margin-top:6px}
.vpr-vx th,.vpr-vx td{border:1px solid #999;padding:6px 8px;text-align:start;font-size:12px}
.vpr-vx th{background:#f0f0f0}
.vpr-blank td{height:26px}
@media print{
  @page{size:A5;margin:0}
  .vpr-page{background:#fff;padding:0}
  .vpr-sheet{margin:0;box-shadow:none;width:auto;min-height:0}
}
@media (max-width:620px){.vpr-sheet{width:auto;margin:12px;padding:16px}.vpr-id{grid-template-columns:repeat(2,1fr)}}
</style>
