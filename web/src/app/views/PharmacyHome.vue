<template>
  <div class="stack lg">
    <PageHeader :title="$t('الصيدلية النهارده')" :description="d ? dayText(d.today, true) : ''">
      <template #actions>
        <UiButton v-if="can('pharmacy.dispense')" variant="outline" icon="note" to="/pharmacy/shortages">{{ $t('النواقص') }}</UiButton>
        <UiButton v-if="can('pharmacy.dispense')" variant="primary" icon="plus" to="/pharmacy/rx/new">{{ $t('روشتة جديدة') }}</UiButton>
      </template>
    </PageHeader>

    <!-- the counter's own question: «عندك …؟» by the name on the box or by the active ingredient -->
    <section class="ph-look" :aria-busy="looking">
      <label class="ph-look-bar">
        <UiIcon name="search" :size="22" />
        <input ref="box" v-model="q" class="ph-look-in" type="search" :placeholder="$t('دوّر على دوا: الاسم اللي على العلبة، أو المادة الفعالة، أو الباركود')" :aria-label="$t('دوّر على دوا')" @input="look" @keydown.esc="q = ''; hits = []" />
      </label>
      <ul v-if="hits.length" class="ph-hits">
        <li v-for="h in hits" :key="h.product_id" class="ph-hit">
          <span class="ph-hit-main">
            <strong>{{ h.name }}</strong>
            <span class="caption t-2"><template v-if="h.ingredient">{{ h.ingredient }}<template v-if="h.strength">، {{ h.strength }}</template><template v-if="h.form">، {{ h.form }}</template></template><template v-else>{{ $t('مادته الفعالة مش متسجلة') }}</template></span>
            <span class="ph-hit-tags">
              <span v-if="h.controlled" class="tr-chip bad">{{ $t('مراقب') }}</span><span v-else-if="h.rx" class="tr-chip warn">{{ $t('بروشتة') }}</span>
              <span v-if="h.shelf" class="tr-chip">{{ h.shelf }}</span>
              <span v-if="h.expires_on" class="tr-chip" :class="{ warn: daysBetween(d?.today || h.expires_on, h.expires_on) < 90 }">{{ $t('أقرب صلاحية {0}', [h.expires_on.slice(0, 7)]) }}</span>
            </span>
          </span>
          <span class="ph-hit-side">
            <b class="num">{{ fmtMoney(h.price, cur) }}</b>
            <span class="caption" :class="h.available > 0 ? 't-ok' : 't-bad'">{{ h.available > 0 ? $t('متاح {0} {1}', [fmtNum(h.available, 3), h.unit_label]) : $t('خلصان') }}</span>
            <span v-for="k in h.packs" :key="k.id" class="caption t-3">{{ k.name }}: {{ fmtMoney(k.price ?? h.price * k.factor, cur) }}</span>
          </span>
          <span class="ph-hit-act">
            <UiButton v-if="h.ingredient" size="sm" :variant="h.available > 0 ? 'ghost' : 'primary'" @click="altFor = h.product_id">{{ h.alternatives ? $t('البدائل ({0})', [h.alternatives]) : $t('البدائل') }}</UiButton>
            <UiButton v-if="h.available <= 0 && can('pharmacy.dispense')" size="sm" variant="ghost" icon="note" @click="shortageOf(h)">{{ $t('نواقص') }}</UiButton>
          </span>
        </li>
      </ul>
      <p v-else-if="q.trim().length >= 2 && !looking" class="nf-none">{{ $t('مفيش حاجة بالاسم ده ولا بالمادة دي. سجّلها في النواقص لو حد طلبها.') }}</p>
    </section>

    <dl class="vh-sum" :aria-busy="!d">
      <div><dt>{{ $t('فواتير النهارده') }}</dt><dd>{{ d ? d.counts.sales : '–' }}<span v-if="d?.counts.total && can('report.view')" class="bh-dd2">{{ fmtMoney(d.counts.total, cur) }}</span></dd></div>
      <div><dt>{{ $t('روشتات اتصرفت') }}</dt><dd>{{ d ? d.counts.rx_today : '–' }}</dd></div>
      <div><dt>{{ $t('صرف شهري عليه الدور') }}</dt><dd :class="{ 't-warn': d?.counts.refills_due }">{{ d ? d.counts.refills_due : '–' }}<span v-if="d && d.counts.refills_soon > d.counts.refills_due" class="bh-dd2">{{ $t('و{0} قريب', [d.counts.refills_soon - d.counts.refills_due]) }}</span></dd></div>
      <div><dt>{{ $t('نواقص وصلت') }}</dt><dd :class="{ 't-ok': d?.counts.arrived }">{{ d ? d.counts.arrived : '–' }}<span v-if="d?.counts.waiting" class="bh-dd2">{{ $t('{0} لسه مستني', [d.counts.waiting]) }}</span></dd></div>
      <div><dt>{{ $t('قرب ينتهي') }}</dt><dd :class="{ 't-bad': d?.counts.expired }">{{ d ? d.counts.expiring : '–' }}<span v-if="d?.counts.expired" class="bh-dd2 t-bad">{{ $t('{0} انتهى', [d.counts.expired]) }}</span></dd></div>
    </dl>

    <UiAlert v-if="d?.counts.no_data && can('pharmacy.manage')" tone="info" :title="$t('{0} صنف من غير مادة فعالة', [d.counts.no_data])">
      <p style="margin:0 0 8px">{{ $t('البدائل والبحث بالمادة بيشتغلوا بالمادة الفعالة. كمّلها مرة واحدة، أو نزّلها من شيت إكسل.') }}</p>
      <UiButton size="sm" variant="outline" to="/pharmacy/drugs?missing=1">{{ $t('كمّل بيانات الأدوية') }}</UiButton>
    </UiAlert>

    <UiSkeleton v-if="!d" :lines="6" />
    <div v-else class="ph-grid">
      <section class="panel">
        <div class="panel-head"><h2>{{ $t('صرف شهري عليه الدور') }}</h2><UiButton size="sm" variant="ghost" to="/pharmacy/rx?kind=chronic">{{ $t('كل المزمن') }}</UiButton></div>
        <div class="panel-body flush">
          <p v-if="!d.refills.length" class="nf-none">{{ $t('مفيش حد عليه الدور الأيام دي. الروشتة المزمنة بتيجي هنا قبل ميعادها بـ 3 أيام.') }}</p>
          <div v-for="r in d.refills" :key="r.id" class="nf-row">
            <span class="grow stack" style="gap:2px">
              <strong class="sm">{{ r.patient_name }}</strong>
              <span class="caption t-2">{{ r.items.map((i: any) => i.name).join('، ') }}</span>
            </span>
            <span class="caption" :class="r.next_refill_on <= d.today ? 't-warn' : 't-2'">{{ daysWord(daysBetween(d.today, r.next_refill_on)) }}</span>
            <a v-if="r.phone || r.customer_phone" :href="refillMsg(r)" target="_blank" rel="noopener" class="ui-btn ghost sm" @click="reminded(r)">{{ r.last_reminded_on === d.today ? $t('اتفكّر') : $t('فكّره') }}</a>
            <UiButton size="sm" variant="outline" :to="`/pharmacy/rx/${r.id}`">{{ $t('اصرف') }}</UiButton>
          </div>
        </div>
      </section>

      <section class="panel">
        <div class="panel-head"><h2>{{ $t('نواقص') }}</h2><UiButton size="sm" variant="ghost" to="/pharmacy/shortages">{{ $t('الكل') }}</UiButton></div>
        <div class="panel-body flush">
          <p v-if="!d.shortages.length" class="nf-none">{{ $t('لما حد يطلب حاجة مش عندك، سجّلها هنا ونبلّغه أول ما توصل.') }}</p>
          <div v-for="s in d.shortages.slice(0, 8)" :key="s.id" class="nf-row">
            <span class="grow stack" style="gap:2px"><strong class="sm">{{ s.name }}</strong><span class="caption t-2">{{ s.customer_name || $t('من غير اسم') }}<template v-if="s.phone">، <span dir="ltr">{{ s.phone }}</span></template></span></span>
            <span v-if="s.status === 'notified'" class="tr-chip ok">{{ $t('اتبلّغ') }}</span>
            <span v-else-if="s.arrived" class="tr-chip ok">{{ $t('وصل') }}</span>
            <span v-else class="tr-chip warn">{{ $t('مستني') }}</span>
            <a v-if="s.arrived && s.phone && s.status !== 'notified'" :href="arrivedMsg(s)" target="_blank" rel="noopener" class="ui-btn primary sm" @click="notified(s)">{{ $t('بلّغه') }}</a>
          </div>
        </div>
      </section>

      <section class="panel">
        <div class="panel-head"><h2>{{ $t('قرب ينتهي') }}</h2><span class="caption t-3">{{ $t('خلال {0} يوم', [d.near_days]) }}</span></div>
        <div class="panel-body flush">
          <p v-if="!d.expiring.length" class="nf-none">{{ $t('مفيش تشغيلة قربت تنتهي. الصلاحية بتتسجل مع كل استلام بضاعة.') }}</p>
          <div v-for="e in d.expiring.slice(0, 10)" :key="e.id" class="nf-row">
            <span class="grow stack" style="gap:2px"><strong class="sm">{{ e.name }}</strong><span class="caption t-3">{{ e.batch_no ? $t('تشغيلة {0}', [e.batch_no]) : '' }} {{ $t('الكمية {0}', [fmtNum(e.qty, 3)]) }}</span></span>
            <span class="tr-chip" :class="e.days_left < 0 ? 'bad' : e.days_left <= 30 ? 'warn' : ''">{{ e.days_left < 0 ? $t('انتهى من {0} يوم', [-e.days_left]) : $t('فاضل {0} يوم', [e.days_left]) }}</span>
          </div>
        </div>
      </section>

      <section v-if="can('pharmacy.controlled')" class="panel">
        <div class="panel-head"><h2>{{ $t('دفتر الأدوية المراقبة') }}</h2><UiButton size="sm" variant="ghost" to="/pharmacy/controlled">{{ $t('الدفتر') }}</UiButton></div>
        <div class="panel-body flush">
          <p v-if="!d.controlled_pending.length" class="nf-none">{{ $t('كل اللي اتباع من الأدوية المراقبة متسجل في الدفتر.') }}</p>
          <RouterLink v-for="k in d.controlled_pending.slice(0, 6)" :key="k.sale_id + k.product_id" to="/pharmacy/controlled" class="nf-row tr-row link">
            <span class="grow stack" style="gap:2px"><strong class="sm">{{ k.product_name }}</strong><span class="caption t-3">{{ k.sale_code }}، {{ dayText(k.day) }}</span></span>
            <span class="tr-chip warn">{{ $t('محتاج يتسجل') }}</span>
          </RouterLink>
        </div>
      </section>
    </div>

    <DrugAlternatives :product-id="altFor" @close="altFor = null" @shortage="(i: any) => { altFor = null; shortageOf(i); }" />
  </div>
</template>
<script setup lang="ts">
import { computed, onBeforeUnmount, onMounted, ref } from 'vue';
import PageHeader from '../../shell/PageHeader.vue';
import DrugAlternatives from '../components/DrugAlternatives.vue';
import { UiAlert, UiButton, UiIcon, UiSkeleton, fmtMoney, fmtNum, prompt, toast } from '../../ui';
import { api, errText, qs } from '../../api';
import { can, me } from '../session';
import { t } from '../../i18n';
import { dayText } from '../bookings';
import { waLink } from '../contractors';
import { daysBetween, daysWord } from '../pharmacy';
import '../nursery.css';
import '../day.css';
import '../trades.css';

/** The pharmacy's first screen: the drug lookup on top, then the day — refills due, shortages that came in, expiry, the register. */
const cur = computed(() => me.value?.tenant.currency || 'EGP');
const shop = computed(() => me.value?.tenant.name || '');
const d = ref<any>(null); const q = ref(''); const hits = ref<any[]>([]); const looking = ref(false); const altFor = ref<string | null>(null);
const box = ref<HTMLInputElement | null>(null);
async function load() { try { d.value = await api.get('/api/v1/pharmacy/today'); } catch (e) { if (!d.value) toast.error(errText(e)); } }
let lt: any = null;
function look() {
  clearTimeout(lt);
  lt = setTimeout(async () => {
    const s = q.value.trim();
    if (s.length < 2) { hits.value = []; return; }
    looking.value = true;
    try { hits.value = (await api.get('/api/v1/pharmacy/lookup' + qs({ q: s }))).items; } catch { hits.value = []; } finally { looking.value = false; }
  }, 220);
}
async function shortageOf(h: any) {
  const who = await prompt({ title: t('سجّل «{0}» في النواقص', [h.name]), label: t('اسم العميل وموبايله (اختياري)'), placeholder: t('أم يوسف 01012345678'), confirmLabel: t('سجّل') });
  if (who === null) return;
  const phone = (who.match(/0\d{10}/) || [])[0] || null;
  try { await api.post('/api/v1/pharmacy/shortages', { name: h.name, product_id: h.product_id, customer_name: who.replace(/0\d{10}/, '').trim() || null, phone }); toast.success(t('اتسجل في النواقص')); load(); }
  catch (e) { toast.error(errText(e)); }
}
const refillMsg = (r: any) => waLink(r.phone || r.customer_phone, t('أهلًا {0}، ميعاد صرف علاجك الشهري ({1}) {2}. تحب نجهّزهولك؟ — صيدلية {3}', [r.patient_name, r.items.map((i: any) => i.name).join('، '), daysWord(daysBetween(d.value.today, r.next_refill_on)), shop.value]));
const arrivedMsg = (s: any) => waLink(s.phone, t('أهلًا {0}، «{1}» اللي سألت عليه وصل. مستنيينك. — صيدلية {2}', [s.customer_name || '', s.product_name || s.name, shop.value]));
function reminded(r: any) { api.post(`/api/v1/pharmacy/prescriptions/${r.id}/reminded`).then(load).catch(() => undefined); }
function notified(s: any) { api.post(`/api/v1/pharmacy/shortages/${s.id}/notified`).then(load).catch(() => undefined); }
let poll: any = null;
onMounted(() => { load(); poll = setInterval(load, 90000); setTimeout(() => box.value?.focus(), 120); });
onBeforeUnmount(() => clearInterval(poll));
</script>
<style>
.bh-dd2{display:block;font-size:var(--fs-sm);font-weight:400;color:var(--ink-2)}
.ph-look{border:1px solid var(--line);border-radius:var(--r-3);background:var(--tile);box-shadow:var(--shadow-1);overflow:hidden}
.ph-look-bar{display:flex;align-items:center;gap:12px;padding:0 18px;min-height:64px;color:var(--ink-2);border-bottom:1px solid transparent}
.ph-look-bar:focus-within{box-shadow:inset 0 -3px 0 var(--brand)}
.ph-look-in{flex:1;min-width:0;border:0;background:none;font:inherit;font-size:var(--fs-h3);color:var(--ink);padding:14px 0;outline:none}
.ph-look-in::placeholder{color:var(--ink-3);font-size:var(--fs-body)}
.ph-hits{list-style:none;margin:0;padding:0;border-top:1px solid var(--line);max-height:min(60vh,520px);overflow:auto}
.ph-hit{display:grid;grid-template-columns:minmax(0,1fr) auto auto;gap:14px;align-items:center;padding:12px 18px;border-top:1px solid var(--line)}
.ph-hit:first-child{border-top:0}
.ph-hit-main{display:flex;flex-direction:column;gap:3px;min-width:0}
.ph-hit-tags{display:flex;flex-wrap:wrap;gap:6px;margin-top:2px}
.ph-hit-side{display:flex;flex-direction:column;align-items:flex-end;gap:1px;white-space:nowrap}
.ph-hit-act{display:flex;flex-direction:column;gap:6px;align-items:stretch}
.ph-grid{display:grid;grid-template-columns:repeat(auto-fit,minmax(min(100%,420px),1fr));gap:18px;align-items:start}
@media (max-width:640px){.ph-hit{grid-template-columns:minmax(0,1fr) auto}.ph-hit-act{grid-column:1 / -1;flex-direction:row;flex-wrap:wrap}}
</style>
