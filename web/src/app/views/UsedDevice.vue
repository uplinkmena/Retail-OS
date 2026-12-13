<template>
  <div class="stack lg">
    <UiSkeleton v-if="!d" :lines="10" />
    <template v-else>
      <PageHeader :title="deviceName(dev)" :description="[UG_CATEGORY[dev.category], dev.details].filter(Boolean).join(' · ')">
        <template #status><UiBadge :tone="UG_TONE[dev.status]" dot>{{ UG_STATUS[dev.status] }}</UiBadge></template>
        <template #actions>
          <UiButton variant="ghost" icon="barcode" @click="labelList = [dev]">{{ $t('اطبع ملصقه') }}</UiButton>
          <UiButton v-if="sellable && can('used.sell')" variant="primary" icon="cart" :to="`/used/sell?device=${dev.id}`">{{ $t('بيعه') }}</UiButton>
        </template>
      </PageHeader>

      <div class="ug-grid">
        <div class="stack lg" style="min-width:0">
          <!-- where it goes next -->
          <section v-if="d.moves.length && can('used.inspect')" class="panel">
            <div class="panel-head"><h2>{{ $t('الخطوة الجاية') }}</h2></div>
            <div class="panel-body row wrap">
              <UiButton v-for="m in d.moves" :key="m" :variant="m === 'ready' ? 'primary' : m === 'written_off' ? 'danger' : 'outline'" :loading="busy === m" @click="move(m)">{{ UG_MOVE[m] }}</UiButton>
              <UiButton variant="outline" icon="check" @click="openInspect">{{ $t('سجّل الفحص') }}</UiButton>
              <UiButton variant="outline" icon="tool" @click="openCost">{{ $t('ضيف تكلفة') }}</UiButton>
              <UiButton v-if="can('used.return') && ['purchased', 'inspection', 'maintenance', 'ready'].includes(dev.status)" variant="outline" icon="refresh" @click="openBack">{{ $t('رجّعه للبائع') }}</UiButton>
            </div>
          </section>

          <section class="panel">
            <div class="panel-head"><h2>{{ $t('بيانات الجهاز') }}</h2><UiButton v-if="active && (can('used.inspect') || can('used.buy'))" size="sm" variant="ghost" icon="edit" @click="openEdit">{{ $t('تعديل') }}</UiButton></div>
            <div class="panel-body">
              <dl class="kv">
                <dt>{{ $t('كود الجهاز') }}</dt><dd class="mono ltr">{{ dev.code }}</dd>
                <template v-if="dev.imei1"><dt>IMEI 1</dt><dd class="mono ltr">{{ dev.imei1 }}</dd></template>
                <template v-if="dev.imei2"><dt>IMEI 2</dt><dd class="mono ltr">{{ dev.imei2 }}</dd></template>
                <template v-if="dev.serial"><dt>{{ $t('السيريال') }}</dt><dd class="mono ltr">{{ dev.serial }}</dd></template>
                <dt>{{ $t('الحالة') }}</dt><dd>{{ UG_GRADE[dev.grade] }}</dd>
                <dt>{{ $t('الإكسسوارات') }}</dt><dd>{{ dev.accessories || '—' }}</dd>
                <template v-if="dev.note"><dt>{{ $t('ملاحظة') }}</dt><dd>{{ dev.note }}</dd></template>
                <dt>{{ $t('الفرع') }}</dt><dd>{{ dev.branch_name || '—' }}</dd>
                <dt>{{ $t('اتشترى من') }}</dt><dd><RouterLink v-if="d.purchase" :to="`/used/print/purchase/${d.purchase.id}`">{{ d.purchase.seller_name }} · <span class="mono ltr">{{ d.purchase.code }}</span></RouterLink></dd>
                <template v-if="d.sale && d.sale.warranty_until"><dt>{{ $t('الضمان') }}</dt><dd><UiBadge :tone="d.sale.in_warranty ? 'success' : 'neutral'" dot>{{ d.sale.in_warranty ? $t('في الضمان لحد {0}', [fmtDate(d.sale.warranty_until)]) : $t('الضمان خلص {0}', [fmtDate(d.sale.warranty_until)]) }}</UiBadge></dd></template>
                <template v-if="d.sale"><dt>{{ $t('اتباع لـ') }}</dt><dd><RouterLink :to="`/used/print/sale/${d.sale.id}`">{{ d.sale.customer_name || $t('مشتري') }} · <span class="mono ltr">{{ d.sale.code }}</span></RouterLink></dd></template>
              </dl>
            </div>
          </section>

          <section v-if="photos.length || canPhoto" class="panel">
            <div class="panel-head"><h2>{{ $t('صور الجهاز') }}</h2><span class="caption t-3">{{ $t('{0} من 8', [photos.length]) }}</span></div>
            <div class="panel-body"><PhotoShots v-model="photos" upload="/api/v1/used/photos?kind=device" :max="8" :removable="false" :can-add="canPhoto" :title="$t('صوّر الجهاز')" @added="savePhoto" /></div>
          </section>

          <section v-if="checkList.length || dev.inspection?.battery != null" class="panel">
            <div class="panel-head"><h2>{{ $t('آخر فحص') }}</h2><span class="caption t-3">{{ dev.inspected_by }} · {{ fmtDate(dev.inspected_at, true) }}</span></div>
            <div class="panel-body stack">
              <div class="ug-checks">
                <span v-for="[k, v] in checkList" :key="k" class="ug-check" :class="v ? 'ok' : 'bad'"><UiIcon :name="v ? 'check' : 'alert'" :size="14" />{{ UG_CHECKS[k] || k }}</span>
              </div>
              <p v-if="dev.inspection?.battery != null" class="sm">{{ $t('صحة البطارية {0}%', [dev.inspection.battery]) }}</p>
              <p v-if="dev.inspection?.result" class="sm">{{ dev.inspection.result }}</p>
              <p v-if="dev.inspection?.notes" class="sm t-2">{{ dev.inspection.notes }}</p>
            </div>
          </section>

          <section class="panel">
            <div class="panel-head"><h2>{{ $t('تاريخ الجهاز') }}</h2></div>
            <div class="panel-body"><UiTimeline :items="timeline" /></div>
          </section>
        </div>

        <aside class="stack lg">
          <section class="panel">
            <div class="panel-head"><h2>{{ $t('الفلوس') }}</h2></div>
            <div class="panel-body">
              <template v-if="dev.cost != null">
                <div class="ug-line"><span>{{ $t('اتشترى بـ') }}</span><span class="num">{{ fmtMoney(dev.cost, cur) }}</span></div>
                <div class="ug-line"><span>{{ $t('اتصرف عليه بعد كده') }}</span><span class="num">{{ fmtMoney(dev.extra_cost, cur) }}</span></div>
                <div class="ug-line total"><span>{{ $t('تكلفته كلها') }}</span><span class="num">{{ fmtMoney(dev.total_cost, cur) }}</span></div>
              </template>
              <div class="ug-line"><span>{{ $t('سعر البيع') }}</span>
                <span class="row" style="gap:6px"><strong class="num">{{ dev.asking != null ? fmtMoney(dev.asking, cur) : '—' }}</strong><UiButton v-if="active && (can('used.inspect') || can('used.buy'))" size="sm" variant="ghost" icon="edit" :aria-label="$t('غيّر سعر البيع')" @click="openPrice" /></span></div>
              <div v-if="dev.cost != null && dev.asking != null && active" class="ug-line"><span>{{ $t('الربح لو اتباع بالسعر ده') }}</span><span class="num" :class="dev.asking - dev.total_cost >= 0 ? 'ug-in' : 'ug-out'">{{ fmtMoney(dev.asking - dev.total_cost, cur) }}</span></div>
              <div v-if="dev.sold_price != null" class="ug-line total"><span>{{ $t('اتباع بـ') }}</span><span class="num">{{ fmtMoney(dev.sold_price, cur) }}</span></div>
              <div v-if="dev.sold_price != null && dev.cost != null" class="ug-line"><span>{{ $t('الربح') }}</span><span class="num" :class="dev.sold_price - dev.total_cost >= 0 ? 'ug-in' : 'ug-out'">{{ fmtMoney(dev.sold_price - dev.total_cost, cur) }}</span></div>
            </div>
          </section>
        </aside>
      </div>
    </template>

    <!-- the bench's verdict -->
    <UiModal :open="inspectOpen" :title="$t('فحص الجهاز')" size="lg" @close="inspectOpen = false">
      <div class="stack">
        <p class="caption t-2">{{ $t('دوس على كل حاجة مرة لو سليمة، ومرتين لو فيها مشكلة. اللي ماتدوسش عليه ماتفحصش.') }}</p>
        <div class="ug-checks">
          <button v-for="(lbl, k) in UG_CHECKS" :key="k" type="button" class="ug-check" :class="ins.checks[k] === true ? 'ok' : ins.checks[k] === false ? 'bad' : ''" :aria-pressed="ins.checks[k] !== undefined" @click="cycle(k)">
            <UiIcon :name="ins.checks[k] === true ? 'check' : ins.checks[k] === false ? 'alert' : 'minus'" :size="14" />{{ lbl }}
          </button>
        </div>
        <div class="form-grid">
          <UiField :label="$t('حالة الجهاز')" v-slot="x"><UiSelect :id="x.id" v-model="ins.grade" :options="options(UG_GRADE)" /></UiField>
          <UiField :label="$t('صحة البطارية %')" v-slot="x"><UiInput :id="x.id" v-model.number="ins.battery" type="number" min="0" max="100" inputmode="numeric" /></UiField>
        </div>
        <UiField :label="$t('النتيجة')" v-slot="x"><UiInput :id="x.id" v-model="ins.result" :placeholder="$t('سليم ويتباع / محتاج شاشة …')" /></UiField>
        <UiField :label="$t('ملاحظات')" v-slot="x"><UiInput :id="x.id" v-model="ins.notes" /></UiField>
      </div>
      <template #footer>
        <UiButton variant="primary" :loading="busy === 'inspect'" @click="saveInspect">{{ $t('احفظ الفحص') }}</UiButton>
        <UiButton variant="ghost" @click="inspectOpen = false">{{ $t('إلغاء') }}</UiButton>
      </template>
    </UiModal>

    <!-- a cost -->
    <UiModal :open="costOpen" :title="$t('تكلفة على الجهاز')" @close="costOpen = false">
      <div class="stack">
        <div class="form-grid">
          <UiField :label="$t('نوعها')" v-slot="x"><UiSelect :id="x.id" v-model="cost.kind" :options="options(UG_COST)" /></UiField>
          <UiField :label="$t('المبلغ')" required v-slot="x"><UiInput :id="x.id" v-model.number="cost.amount" type="number" min="0" inputmode="decimal" /></UiField>
        </div>
        <UiField :label="$t('اتدفعت منين؟')" v-slot="x">
          <UiSelect :id="x.id" v-model="cost.paid" :options="[...(can('used.cash') ? [{ value: 'box', label: $t('من خزنة المستعمل') }] : []), { value: 'none', label: $t('مش هتطلع من الخزنة (اتدفعت قبل كده أو شغل المحل)') }]" />
        </UiField>
        <UiField :label="$t('تفاصيل')" v-slot="x"><UiInput :id="x.id" v-model="cost.note" :placeholder="$t('شاشة أصلي، بطارية …')" /></UiField>
        <p class="caption t-3">{{ $t('التكلفة بتتضاف على تكلفة الجهاز، وسعر شرائه الأصلي مابيتغيرش.') }}</p>
      </div>
      <template #footer>
        <UiButton variant="primary" :loading="busy === 'cost'" :disabled="!(cost.amount > 0)" @click="saveCost">{{ $t('ضيف التكلفة') }}</UiButton>
        <UiButton variant="ghost" @click="costOpen = false">{{ $t('إلغاء') }}</UiButton>
      </template>
    </UiModal>

    <UiModal :open="backOpen" :title="$t('رجّع الجهاز للبائع')" @close="backOpen = false">
      <div class="stack">
        <p class="caption t-2">{{ $t('الجهاز بيطلع من المحل «رجع لصاحبه». اكتب البائع هيرجّع كام، واللي ماترجعش بيتحسب خسارة.') }}</p>
        <div class="form-grid">
          <UiField :label="$t('البائع رجّع كام')" v-slot="x"><UiInput :id="x.id" v-model.number="back.amount" type="number" min="0" inputmode="decimal" /></UiField>
          <UiField :label="$t('الفلوس')" v-slot="x"><UiSelect :id="x.id" v-model="back.settle" :options="[{ value: 'cash', label: $t('دخلت خزنة المستعمل') }, { value: 'account', label: $t('تتخصم من اللي ليه عندنا') }]" /></UiField>
        </div>
        <UiField :label="$t('السبب')" required v-slot="x"><UiInput :id="x.id" v-model="back.reason" :placeholder="$t('الجهاز طلع عليه حساب، مش بتاعه…')" /></UiField>
        <div v-if="dev.total_cost != null" class="ug-line"><span>{{ $t('الخسارة') }}</span><strong class="num ug-out">{{ fmtMoney(Math.max(0, dev.total_cost - (Number(back.amount) || 0)), cur) }}</strong></div>
      </div>
      <template #footer>
        <UiButton variant="primary" :loading="busy === 'back'" :disabled="back.reason.trim().length < 3" @click="saveBack">{{ $t('رجّعه') }}</UiButton>
        <UiButton variant="ghost" @click="backOpen = false">{{ $t('إلغاء') }}</UiButton>
      </template>
    </UiModal>

    <UiModal :open="editOpen" :title="$t('تعديل بيانات الجهاز')" @close="editOpen = false">
      <div class="form-grid">
        <UiField :label="$t('الماركة')" v-slot="x"><UiInput :id="x.id" v-model="ed.brand" /></UiField>
        <UiField :label="$t('الموديل')" v-slot="x"><UiInput :id="x.id" v-model="ed.model" /></UiField>
        <UiField :label="$t('تفاصيل (المساحة، اللون)')" v-slot="x"><UiInput :id="x.id" v-model="ed.details" /></UiField>
        <UiField :label="$t('الإكسسوارات')" v-slot="x"><UiInput :id="x.id" v-model="ed.accessories" /></UiField>
        <UiField :label="$t('ملاحظة')" v-slot="x"><UiInput :id="x.id" v-model="ed.note" /></UiField>
      </div>
      <p class="caption t-3" style="margin-top:10px">{{ $t('الـ IMEI والسعر اللي اتشترى بيه مابيتعدلوش. لو فيه غلط، الغي فاتورة الشراء واعملها من جديد.') }}</p>
      <template #footer>
        <UiButton variant="primary" :loading="busy === 'edit'" @click="saveEdit">{{ $t('احفظ') }}</UiButton>
        <UiButton variant="ghost" @click="editOpen = false">{{ $t('إلغاء') }}</UiButton>
      </template>
    </UiModal>
    <UsedLabelDialog :devices="labelList" @close="labelList = null" />
  </div>
</template>
<script setup lang="ts">
import { computed, reactive, ref } from 'vue';
import { useRoute } from 'vue-router';
import PageHeader from '../../shell/PageHeader.vue';
import { UiBadge, UiButton, UiField, UiIcon, UiInput, UiModal, UiSelect, UiSkeleton, UiTimeline, fmtDate, fmtMoney, prompt, toast } from '../../ui';
import { api, errText } from '../../api';
import { can, me } from '../session';
import { t } from '../../i18n';
import { UG_CATEGORY, UG_CHECKS, UG_COST, UG_GRADE, UG_MOVE, UG_STATUS, UG_TONE, deviceName, options } from '../used';
import UsedLabelDialog from '../components/UsedLabelDialog.vue';
import PhotoShots from '../components/PhotoShots.vue';
import '../used.css';
const labelList = ref<any[] | null>(null);

/** One used device: what it is, its inspection, what it cost and may sell for, and everything that happened to it. */
const route = useRoute();
const d = ref<any>(null); const busy = ref('');
const dev = computed(() => d.value?.device || {});
const cur = computed(() => me.value?.tenant.currency || 'EGP');
const active = computed(() => ['purchased', 'inspection', 'maintenance', 'ready', 'reserved'].includes(dev.value.status));
const sellable = computed(() => ['ready', 'reserved'].includes(dev.value.status));
const photos = ref<any[]>([]);
const canPhoto = computed(() => active.value && (can('used.inspect') || can('used.buy')));
const checkList = computed(() => Object.entries(dev.value.inspection?.checks || {}));
const timeline = computed(() => [...(d.value?.events || [])].reverse().map((e: any) => ({ at: e.created_at, ...eventText(e) })));
function eventText(e: any): { title: string; text?: string; tone?: any } {
  const by = e.by_label ? ` — ${e.by_label}` : '';
  const money = e.amount != null ? fmtMoney(e.amount, cur.value) : '';
  switch (e.kind) {
    case 'bought': return { title: t('اتشترى {0}', [money]).trim(), text: [e.note, e.doc_code].filter(Boolean).join(' · ') + by, tone: 'primary' };
    case 'sold': return { title: t('اتباع {0}', [money]).trim(), text: [e.note, e.doc_code].filter(Boolean).join(' · ') + by, tone: 'success' };
    case 'returned': return { title: e.to_status === 'inspection' ? t('رجع من المشتري {0}', [money]).trim() : t('رجع لصاحبه {0}', [money]).trim(), text: [e.doc_code, e.note].filter(Boolean).join(' · ') + by, tone: 'warning' };
    case 'counted': return { title: e.to_status === 'written_off' ? t('عجز في الجرد') : t('اتلقى في الجرد'), text: (e.note || '') + by, tone: e.to_status === 'written_off' ? 'danger' : undefined };
    case 'cost': return { title: t('{0}: {1}', [UG_COST[e.cost_kind] || t('تكلفة'), money || '—']), text: (e.note || '') + by, tone: 'warning' };
    case 'inspection': return { title: t('اتفحص'), text: inspectionText(e.note) + by };
    case 'price': return { title: t('سعر البيع بقى {0}', [money || '—']), text: (e.note || '') + by };
    default: return { title: `${UG_STATUS[e.from_status] || ''} ← ${UG_STATUS[e.to_status] || ''}`, text: (e.note || '') + by, tone: e.to_status === 'written_off' ? 'danger' : undefined };
  }
}
function inspectionText(n?: string | null) {
  return String(n || '').split(' · ').map((p) => {
    if (p.startsWith('grade:')) return UG_GRADE[p.slice(6)] || p;
    if (p.startsWith('battery:')) return t('بطارية {0}', [p.slice(8)]);
    if (p.startsWith('issues:')) return t('مشاكل: {0}', [p.slice(7).split(',').map((k) => UG_CHECKS[k] || k).join('، ')]);
    return p;
  }).filter(Boolean).join(' · ');
}

async function load() { try { d.value = await api.get(`/api/v1/used/devices/${route.params.id}`); photos.value = [...(d.value.device.photos || [])]; } catch (e) { toast.error(errText(e)); } }
async function savePhoto(mediaId: string) {
  try { await api.post(`/api/v1/used/devices/${dev.value.id}/photos`, { media_id: mediaId }); toast.success(t('الصورة اتحفظت')); } catch (e) { toast.error(errText(e)); }
  await load();
}
async function move(to: string) {
  let note: string | null = null;
  if (to === 'written_off') { note = await prompt({ title: t('شطب الجهاز'), label: t('ليه هيتشطب؟'), placeholder: t('وقع واتكسر، طلع مسروق …'), confirmLabel: t('اشطبه') }); if (!note) return; }
  if (to === 'reserved') { note = await prompt({ title: t('حجز الجهاز'), label: t('محجوز لمين؟'), placeholder: t('الاسم والموبايل'), confirmLabel: t('احجزه') }); if (note === null) return; }
  busy.value = to;
  try { await api.post(`/api/v1/used/devices/${dev.value.id}/status`, { to, note }); toast.success(UG_STATUS[to]); await load(); }
  catch (e) { toast.error(errText(e)); } finally { busy.value = ''; }
}

const inspectOpen = ref(false);
const ins = reactive<any>({ checks: {}, grade: 'good', battery: null, result: '', notes: '' });
function openInspect() { Object.assign(ins, { checks: { ...(dev.value.inspection?.checks || {}) }, grade: dev.value.grade, battery: dev.value.inspection?.battery ?? null, result: dev.value.inspection?.result || '', notes: dev.value.inspection?.notes || '' }); inspectOpen.value = true; }
function cycle(k: string) { const v = ins.checks[k]; if (v === undefined) ins.checks[k] = true; else if (v === true) ins.checks[k] = false; else delete ins.checks[k]; }
async function saveInspect() {
  busy.value = 'inspect';
  try {
    await api.post(`/api/v1/used/devices/${dev.value.id}/inspect`, { grade: ins.grade, checks: ins.checks, battery: ins.battery === '' || ins.battery == null ? null : Number(ins.battery), result: ins.result || null, notes: ins.notes || null });
    inspectOpen.value = false; toast.success(t('الفحص اتسجل')); await load();
  } catch (e) { toast.error(errText(e)); } finally { busy.value = ''; }
}

const costOpen = ref(false);
const cost = reactive<any>({ kind: 'repair', amount: null, paid: 'box', note: '' });
function openCost() { Object.assign(cost, { kind: 'repair', amount: null, paid: can('used.cash') ? 'box' : 'none', note: '' }); costOpen.value = true; }
async function saveCost() {
  busy.value = 'cost';
  try { await api.post(`/api/v1/used/devices/${dev.value.id}/costs`, { kind: cost.kind, amount: Number(cost.amount), paid: cost.paid, note: cost.note || null }); costOpen.value = false; toast.success(t('التكلفة اتضافت')); await load(); }
  catch (e) { toast.error(errText(e)); } finally { busy.value = ''; }
}

async function openPrice() {
  const v = await prompt({ title: t('سعر البيع'), label: t('هيتباع بكام؟'), placeholder: dev.value.asking != null ? String(dev.value.asking) : '', confirmLabel: t('احفظ') });
  if (v === null) return;
  const n = v.trim() === '' ? null : Number(v.replace(/[٠-٩]/g, (x) => String(x.charCodeAt(0) - 0x0660)).replace(/,/g, ''));
  if (n !== null && !(n >= 0)) return toast.error(t('اكتب رقم'));
  try { await api.put(`/api/v1/used/devices/${dev.value.id}`, { asking: n }); await load(); } catch (e) { toast.error(errText(e)); }
}
const backOpen = ref(false); const back = reactive<any>({ amount: 0, settle: 'cash', reason: '' });
function openBack() { Object.assign(back, { amount: dev.value.cost ?? 0, settle: 'cash', reason: '' }); backOpen.value = true; }
async function saveBack() {
  busy.value = 'back';
  try { await api.post(`/api/v1/used/devices/${dev.value.id}/return-to-seller`, { amount: Number(back.amount) || 0, settle: back.settle, reason: back.reason.trim() }); backOpen.value = false; toast.success(t('الجهاز رجع للبائع')); await load(); }
  catch (e) { toast.error(errText(e)); } finally { busy.value = ''; }
}
const editOpen = ref(false);
const ed = reactive<any>({ brand: '', model: '', details: '', accessories: '', note: '' });
function openEdit() { Object.assign(ed, { brand: dev.value.brand, model: dev.value.model, details: dev.value.details || '', accessories: dev.value.accessories || '', note: dev.value.note || '' }); editOpen.value = true; }
async function saveEdit() {
  busy.value = 'edit';
  try { await api.put(`/api/v1/used/devices/${dev.value.id}`, { brand: ed.brand, model: ed.model, details: ed.details || null, accessories: ed.accessories || null, note: ed.note || null }); editOpen.value = false; await load(); }
  catch (e) { toast.error(errText(e)); } finally { busy.value = ''; }
}
load();
</script>
