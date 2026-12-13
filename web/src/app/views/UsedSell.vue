<template>
  <div class="stack lg">
    <PageHeader :title="$t('بيع جهاز مستعمل')" :description="$t('فاتورة بيع بترقيم المستعمل، مش فاتورة كاشير. الفلوس بتدخل خزنة المستعمل.')" />

    <div class="ug-grid">
      <div class="stack lg" style="min-width:0">
        <section class="panel">
          <div class="panel-body ug-find">
            <label class="ug-scan" data-scan>
              <UiIcon name="barcode" :size="22" />
              <input ref="box" v-model="code" type="text" dir="ltr" autocomplete="off" :aria-label="$t('امسح باركود الجهاز أو الـ IMEI')" :placeholder="$t('امسح باركود الجهاز أو الـ IMEI، أو اكتب الموديل…')" @keydown.enter.prevent="add" />
            </label>
          </div>
          <div v-if="found.length" class="panel-body ug-who" style="padding-top:0">
            <button v-for="f in found" :key="f.id" type="button" class="chip" @click="put(f)">{{ deviceName(f) }} · <span class="mono ltr">{{ f.imei1 || f.code }}</span><span v-if="f.asking != null" class="num"> · {{ fmtDec(f.asking) }}</span></button>
          </div>
        </section>

        <section class="panel">
          <div class="panel-head"><h2>{{ $t('الأجهزة في الفاتورة') }}</h2><span class="caption t-3">{{ lines.length }}</span></div>
          <div class="panel-body">
            <UiEmpty v-if="!lines.length" icon="phone" :title="$t('مفيش أجهزة لسه')" :text="$t('امسح باركود الجهاز اللي على الملصق، أو الـ IMEI اللي على العلبة.')" />
            <div v-for="(l, i) in lines" :key="l.device.id" class="ug-sell-line">
              <span class="stack" style="gap:0;min-width:0">
                <strong class="sm">{{ deviceName(l.device) }}<span v-if="l.device.details" class="t-3"> · {{ l.device.details }}</span></strong>
                <span class="caption t-3"><span class="mono ltr">{{ l.device.code }}</span> · <span class="mono ltr">{{ l.device.imei1 || l.device.serial || '—' }}</span> · {{ UG_GRADE[l.device.grade] }}</span>
                <span v-if="l.device.total_cost != null && Number(l.price) > 0" class="caption" :class="Number(l.price) >= l.device.total_cost ? 'ug-in' : 'ug-out'">{{ $t('الربح {0}', [fmtMoney(Number(l.price) - l.device.total_cost, cur)]) }}</span>
              </span>
              <UiInput v-model.number="l.price" type="number" min="0" inputmode="decimal" :aria-label="$t('سعر {0}', [deviceName(l.device)])" />
              <UiButton variant="ghost" icon="trash" :aria-label="$t('شيل {0}', [deviceName(l.device)])" @click="lines.splice(i, 1)" />
            </div>
          </div>
        </section>

        <section class="panel">
          <div class="panel-head"><h2>{{ $t('المشتري') }}</h2><span class="caption t-3">{{ rest > 0 ? $t('لازم، عشان الباقي هيتسجل عليه') : $t('اختياري') }}</span></div>
          <div class="panel-body stack">
            <div v-if="picked" class="row between">
              <span class="stack" style="gap:0"><strong>{{ picked.name }}</strong><span class="caption t-3 mono ltr" style="text-align:start">{{ picked.phone || '—' }}</span></span>
              <UiButton size="sm" variant="ghost" @click="picked = null">{{ $t('غيّر') }}</UiButton>
            </div>
            <template v-else>
              <div class="form-grid">
                <UiField :label="$t('موبايل المشتري')" v-slot="x"><UiInput :id="x.id" v-model="buyer.phone" type="tel" mono inputmode="tel" @update:model-value="lookPerson" /></UiField>
                <UiField :label="$t('اسم المشتري')" v-slot="x"><UiInput :id="x.id" v-model="buyer.name" @update:model-value="lookPerson" /></UiField>
              </div>
              <div v-if="hits.length" class="ug-who"><button v-for="h in hits" :key="h.id" type="button" class="chip" @click="picked = h; hits = []">{{ h.name }}<span v-if="h.phone" class="mono ltr"> · {{ h.phone }}</span></button></div>
            </template>
          </div>
        </section>
      </div>

      <aside class="stack lg">
        <section class="panel">
          <div class="panel-head"><h2>{{ $t('الحساب') }}</h2></div>
          <div class="panel-body stack">
            <div class="ug-line"><span>{{ $t('الأجهزة') }}</span><span class="num">{{ fmtMoney(subtotal, cur) }}</span></div>
            <div class="form-grid">
              <UiField :label="$t('خصم')" v-slot="x"><UiInput :id="x.id" v-model.number="discount" type="number" min="0" inputmode="decimal" /></UiField>
              <UiField :label="$t('إضافات')" :hint="$t('جراب، اسكرينة…')" v-slot="x"><UiInput :id="x.id" v-model.number="extra" type="number" min="0" inputmode="decimal" /></UiField>
            </div>
            <div class="ug-line total"><span>{{ $t('الإجمالي') }}</span><span class="num">{{ fmtMoney(total, cur) }}</span></div>
            <UiField :label="$t('الضمان')" :hint="$t('بيتكتب على الفاتورة، والبرنامج يعرف لو الجهاز رجع وهو في الضمان')" v-slot="x"><UiSelect :id="x.id" v-model="warranty" :options="UG_WARRANTY.map((d) => ({ value: d, label: warrantyLabel(d) }))" /></UiField>
            <UiField :label="$t('طريقة الدفع')" v-slot="x"><UiSelect :id="x.id" v-model="method" :options="options(UG_METHOD)" /></UiField>
            <UiField :label="$t('دفع')" v-slot="x"><UiInput :id="x.id" v-model.number="paid" type="number" min="0" inputmode="decimal" @update:model-value="paidTouched = true" /></UiField>
            <div v-if="rest > 0" class="ug-line"><span>{{ $t('الباقي عليه') }}</span><strong class="num">{{ fmtMoney(rest, cur) }}</strong></div>
            <UiSelect v-if="branchOptions.length > 1" v-model="branchId" :options="branchOptions" :aria-label="$t('الفرع')" />
            <UiField :label="$t('ملاحظة على الفاتورة')" v-slot="x"><UiInput :id="x.id" v-model="note" /></UiField>
            <UiAlert v-if="problem && lines.length" tone="warning">{{ problem }}</UiAlert>
            <UiButton variant="primary" block icon="check" :loading="busy" :disabled="!!problem" @click="save">{{ $t('سجّل فاتورة البيع') }}</UiButton>
          </div>
        </section>
      </aside>
    </div>
  </div>
</template>
<script setup lang="ts">
import { computed, nextTick, onMounted, reactive, ref, watch } from 'vue';
import { useRoute, useRouter } from 'vue-router';
import PageHeader from '../../shell/PageHeader.vue';
import { UiAlert, UiButton, UiEmpty, UiField, UiIcon, UiInput, UiSelect, fmtDec, fmtMoney, toast } from '../../ui';
import { api, errText, qs } from '../../api';
import { me } from '../session';
import { t } from '../../i18n';
import { UG_GRADE, UG_METHOD, UG_STATUS, UG_WARRANTY, deviceName, options, useUsedBranch, warrantyLabel } from '../used';
import '../used.css';

/** Selling used devices: scan each one, its price, who buys it, and what they pay now. */
const route = useRoute(); const router = useRouter();
const { branchId, branchOptions, ready } = useUsedBranch();
const cur = computed(() => me.value?.tenant.currency || 'EGP');
const lines = ref<{ device: any; price: any }[]>([]);
const code = ref(''); const box = ref<HTMLInputElement | null>(null); const found = ref<any[]>([]);
const discount = ref<any>(0); const extra = ref<any>(0); const method = ref('cash'); const paid = ref<any>(0); const paidTouched = ref(false); const note = ref('');
const buyer = reactive({ name: '', phone: '' }); const picked = ref<any>(null); const hits = ref<any[]>([]);
const busy = ref(false);
// the warranty chosen last on this PC
const warranty = ref<number>((() => { try { return Number(localStorage.getItem('ros.used.warranty') || 0); } catch { return 0; } })());
watch(warranty, (v) => { try { localStorage.setItem('ros.used.warranty', String(v)); } catch { /* private mode */ } });
const r2 = (x: number) => Math.round(x * 100) / 100;
const subtotal = computed(() => r2(lines.value.reduce((s, l) => s + (Number(l.price) || 0), 0)));
const total = computed(() => r2(subtotal.value - (Number(discount.value) || 0) + (Number(extra.value) || 0)));
const paidNum = computed(() => Number(paid.value) || 0);
const rest = computed(() => Math.max(0, r2(total.value - paidNum.value)));
watch(total, (v) => { if (!paidTouched.value) paid.value = Math.max(0, v); });
const hasBuyer = computed(() => !!picked.value || buyer.name.trim().length >= 2);
const problem = computed(() => {
  if (!lines.value.length) return t('ضيف جهاز للفاتورة');
  const noPrice = lines.value.find((l) => !(Number(l.price) > 0));
  if (noPrice) return t('اكتب سعر {0}', [deviceName(noPrice.device)]);
  if ((Number(discount.value) || 0) > subtotal.value) return t('الخصم أكبر من الفاتورة');
  if (!(total.value > 0)) return t('الإجمالي لازم يكون أكبر من صفر');
  if (paidNum.value > total.value) return t('المدفوع أكبر من الإجمالي');
  if (rest.value > 0 && !hasBuyer.value) return t('الباقي هيتسجل على مين؟ اكتب اسم المشتري وموبايله.');
  return '';
});
function put(d: any) {
  found.value = [];
  if (lines.value.some((l) => l.device.id === d.id)) return toast.info(t('الجهاز ده في الفاتورة بالفعل'));
  if (!['ready', 'reserved'].includes(d.status)) return toast.error(t('الجهاز {0} «{1}»، مينفعش يتباع غير وهو جاهز للبيع.', [d.code, UG_STATUS[d.status]]));
  lines.value.push({ device: d, price: d.asking ?? null });
}
async function add() {
  const c = code.value.trim(); if (!c) return;
  code.value = '';
  try { put(await api.get('/api/v1/used/devices/find' + qs({ code: c }))); return; } catch { /* not a number: look by model */ }
  try {
    const r = await api.get('/api/v1/used/devices' + qs({ status: 'available', q: c, branch_id: branchId.value || undefined, limit: 12 }));
    if (r.items.length === 1) put(r.items[0]);
    else if (r.items.length) found.value = r.items;
    else toast.error(t('مفيش جهاز جاهز للبيع بـ «{0}»', [c]));
  } catch (e) { toast.error(errText(e)); }
}
let timer: any = null;
function lookPerson() {
  clearTimeout(timer);
  const q = (buyer.phone.trim().length >= 4 ? buyer.phone : buyer.name).trim();
  if (q.length < 3) { hits.value = []; return; }
  timer = setTimeout(async () => { try { hits.value = (await api.get('/api/v1/used/people' + qs({ q, limit: 6 }))).items; } catch { hits.value = []; } }, 300);
}
async function save() {
  busy.value = true;
  try {
    const customer = picked.value ? { account_id: picked.value.id } : hasBuyer.value || buyer.phone.trim() ? { name: buyer.name.trim() || null, phone: buyer.phone.trim() || null } : null;
    const s = await api.post('/api/v1/used/sales', {
      branch_id: branchId.value, customer, lines: lines.value.map((l) => ({ device_id: l.device.id, price: Number(l.price) })),
      discount: Number(discount.value) || 0, extra: Number(extra.value) || 0, paid: paidNum.value, method: method.value, note: note.value || null, warranty_days: Number(warranty.value) || 0,
    });
    toast.success(t('فاتورة البيع {0} اتسجلت', [s.code]));
    router.push(`/used/print/sale/${s.id}?new=1`);
  } catch (e) { toast.error(errText(e)); } finally { busy.value = false; }
}
onMounted(async () => {
  await ready();
  if (route.query.device) { try { const d = await api.get(`/api/v1/used/devices/${route.query.device}`); put(d.device); } catch (e) { toast.error(errText(e)); } }
  nextTick(() => box.value?.focus());
});
</script>
