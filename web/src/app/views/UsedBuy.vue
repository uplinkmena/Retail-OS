<template>
  <div class="stack lg">
    <PageHeader :title="$t('شراء جهاز مستعمل')" :description="$t('فاتورة شراء واحدة من نفس الشخص، فيها جهاز أو أكتر. كل جهاز بياخد كود لوحده، والفلوس بتطلع من خزنة المستعمل.')" />

    <div class="ug-grid">
      <div class="stack lg" style="min-width:0">
        <!-- the seller -->
        <section class="panel">
          <div class="panel-head"><h2>{{ $t('البائع') }}</h2><span v-if="picked" class="caption t-3">{{ $t('مسجّل عندنا') }}</span></div>
          <div class="panel-body stack">
            <div v-if="picked" class="row between">
              <span class="stack" style="gap:0"><strong>{{ picked.name }}</strong><span class="caption t-3 mono ltr" style="text-align:start">{{ picked.phone || '—' }}</span></span>
              <span class="row"><UiBadge v-if="picked.balance" :tone="picked.balance > 0 ? 'warning' : 'info'">{{ picked.balance > 0 ? $t('عليه {0}', [fmtMoney(picked.balance, cur)]) : $t('ليه {0}', [fmtMoney(-picked.balance, cur)]) }}</UiBadge>
                <UiButton size="sm" variant="ghost" @click="picked = null">{{ $t('غيّر') }}</UiButton></span>
            </div>
            <template v-else>
              <div class="form-grid">
                <UiField :label="$t('موبايل البائع')" v-slot="x"><UiInput :id="x.id" v-model="seller.phone" type="tel" mono inputmode="tel" @update:model-value="lookPerson" /></UiField>
                <UiField :label="$t('اسم البائع')" required v-slot="x"><UiInput :id="x.id" v-model="seller.name" @update:model-value="lookPerson" /></UiField>
                <UiField :label="$t('رقم البطاقة')" :hint="$t('اختياري، بيتحفظ مع حساب البائع')" v-slot="x"><UiInput :id="x.id" v-model="seller.national_id" mono inputmode="numeric" /></UiField>
              </div>
              <div v-if="hits.length" class="ug-who">
                <button v-for="h in hits" :key="h.id" type="button" class="chip" @click="pick(h)">{{ h.name }}<span v-if="h.phone" class="mono ltr"> · {{ h.phone }}</span></button>
              </div>
            </template>
            <div class="ug-photos">
              <span class="ui-field-label">{{ $t('صورة البطاقة') }} <span class="t-3 caption">{{ $t('(اختياري)') }}</span></span>
              <PhotoShots v-model="idPhotos" upload="/api/v1/used/photos?kind=id" :max="2" :title="$t('صوّر بطاقة البائع')" />
              <p class="ui-field-msg">{{ $t('الوش والضهر. بتحميك لو الجهاز طلع مسروق، ومحدش يشوفها غير اللي له صلاحية الشراء.') }}</p>
            </div>
          </div>
        </section>

        <!-- the devices -->
        <section v-for="(dv, i) in devices" :key="dv.key" class="ug-device-card" :aria-label="$t('جهاز {0}', [i + 1])">
          <div class="ug-card-head">
            <strong>{{ $t('جهاز {0}', [i + 1]) }}<span v-if="dv.brand || dv.model" class="t-3"> · {{ dv.brand }} {{ dv.model }}</span></strong>
            <UiButton v-if="devices.length > 1" size="sm" variant="ghost" icon="trash" :aria-label="$t('شيل الجهاز ده')" @click="devices.splice(i, 1)" />
          </div>
          <div class="form-grid">
            <UiField :label="$t('النوع')" v-slot="x"><UiSelect :id="x.id" v-model="dv.category" :options="options(UG_CATEGORY)" /></UiField>
            <UiField :label="$t('الماركة')" required v-slot="x"><UiInput :id="x.id" v-model="dv.brand" :placeholder="$t('سامسونج، آيفون، شاومي …')" /></UiField>
            <UiField :label="$t('الموديل')" required v-slot="x"><UiInput :id="x.id" v-model="dv.model" :placeholder="$t('A55، 13 Pro …')" /></UiField>
            <UiField :label="$t('تفاصيل')" v-slot="x"><UiInput :id="x.id" v-model="dv.details" :placeholder="$t('256 جيجا، أسود')" /></UiField>
            <UiField label="IMEI 1" :error="imeiProblem(dv.imei1)" v-slot="x"><UiInput :id="x.id" v-model="dv.imei1" mono inputmode="numeric" :invalid="!!imeiProblem(dv.imei1)" data-scan /></UiField>
            <UiField label="IMEI 2" :error="imeiProblem(dv.imei2)" v-slot="x"><UiInput :id="x.id" v-model="dv.imei2" mono inputmode="numeric" :invalid="!!imeiProblem(dv.imei2)" /></UiField>
            <UiField :label="$t('السيريال')" :hint="$t('للأجهزة اللي مالهاش IMEI')" v-slot="x"><UiInput :id="x.id" v-model="dv.serial" mono /></UiField>
            <UiField :label="$t('حالة الجهاز')" v-slot="x"><UiSelect :id="x.id" v-model="dv.grade" :options="options(UG_GRADE)" /></UiField>
            <UiField :label="$t('الإكسسوارات اللي معاه')" v-slot="x"><UiInput :id="x.id" v-model="dv.accessories" :placeholder="$t('علبة، شاحن، جراب')" /></UiField>
            <UiField :label="$t('التقييم الأول')" :hint="$t('اختياري: السعر اللي قلته قبل الاتفاق')" v-slot="x"><UiInput :id="x.id" v-model.number="dv.evaluated" type="number" min="0" inputmode="decimal" /></UiField>
            <UiField :label="$t('اشتريته بكام')" required :error="dv.touched && !(Number(dv.cost) > 0) ? $t('اكتب سعر الشراء') : ''" v-slot="x"><UiInput :id="x.id" v-model.number="dv.cost" type="number" min="0" inputmode="decimal" @blur="dv.touched = true" /></UiField>
            <UiField :label="$t('هيتباع بكام')" :hint="$t('اختياري، تقدر تحطه بعد الفحص')" v-slot="x"><UiInput :id="x.id" v-model.number="dv.asking" type="number" min="0" inputmode="decimal" /></UiField>
          </div>
          <UiField :label="$t('ملاحظة')" v-slot="x"><UiInput :id="x.id" v-model="dv.note" /></UiField>
          <div class="ug-photos">
            <span class="ui-field-label">{{ $t('صور الجهاز') }} <span class="t-3 caption">{{ $t('(اختياري)') }}</span></span>
            <PhotoShots v-model="dv.photos" upload="/api/v1/used/photos?kind=device" :max="8" :title="$t('صوّر الجهاز')" />
            <p class="ui-field-msg">{{ $t('الشاشة والضهر وأي خدش أو كسر، عشان محدش يقول الجهاز اتسلّم سليم.') }}</p>
          </div>
        </section>
        <div><UiButton icon="plus" @click="addDevice">{{ $t('ضيف جهاز تاني من نفس البائع') }}</UiButton></div>
      </div>

      <!-- the money -->
      <aside class="stack lg">
        <section class="panel">
          <div class="panel-head"><h2>{{ $t('الحساب') }}</h2></div>
          <div class="panel-body stack">
            <div class="ug-line total"><span>{{ $t('الإجمالي ({0} جهاز)', [devices.length]) }}</span><span class="num">{{ fmtMoney(total, cur) }}</span></div>
            <UiField :label="$t('طريقة الدفع')" v-slot="x"><UiSelect :id="x.id" v-model="method" :options="options(UG_METHOD)" /></UiField>
            <UiField :label="$t('دفعت للبائع')" v-slot="x"><UiInput :id="x.id" v-model.number="paid" type="number" min="0" inputmode="decimal" @update:model-value="paidTouched = true" /></UiField>
            <div v-if="rest > 0" class="ug-line"><span>{{ $t('الباقي ليه عندك') }}</span><strong class="num">{{ fmtMoney(rest, cur) }}</strong></div>
            <p v-if="method === 'cash' && box != null" class="caption" :class="paidNum > box ? 'ug-warn' : 't-3'">
              {{ paidNum > box ? $t('خزنة المستعمل فيها {0} بس. حوّل فلوس من درج المحل الأول من «خزنة المستعمل».', [fmtMoney(box, cur)]) : $t('في خزنة المستعمل {0}', [fmtMoney(box, cur)]) }}
            </p>
            <UiSelect v-if="branchOptions.length > 1" v-model="branchId" :options="branchOptions" :aria-label="$t('الفرع')" />
            <UiField :label="$t('ملاحظة على الفاتورة')" v-slot="x"><UiInput :id="x.id" v-model="note" /></UiField>
            <UiAlert v-if="problem" tone="warning">{{ problem }}</UiAlert>
            <UiButton variant="primary" block icon="check" :loading="busy" :disabled="!!problem" @click="save">{{ $t('سجّل فاتورة الشراء') }}</UiButton>
          </div>
        </section>
      </aside>
    </div>
  </div>
</template>
<script setup lang="ts">
import { computed, onMounted, reactive, ref, watch } from 'vue';
import { useRouter } from 'vue-router';
import PageHeader from '../../shell/PageHeader.vue';
import { UiAlert, UiBadge, UiButton, UiField, UiInput, UiSelect, fmtMoney, toast } from '../../ui';
import { api, errText, qs } from '../../api';
import { me } from '../session';
import { t } from '../../i18n';
import { UG_CATEGORY, UG_GRADE, UG_METHOD, imeiProblem, options, useUsedBranch } from '../used';
import PhotoShots from '../components/PhotoShots.vue';
import '../used.css';

/** Buying devices from a person: who they are, each device with its numbers and price, and what was paid now. */
const router = useRouter();
const { branchId, branchOptions, ready } = useUsedBranch();
const cur = computed(() => me.value?.tenant.currency || 'EGP');
let n = 0;
const blank = () => reactive<any>({ key: ++n, category: 'phone', brand: '', model: '', details: '', imei1: '', imei2: '', serial: '', grade: 'good', accessories: '', evaluated: null, cost: null, asking: null, note: '', photos: [], touched: false });
const devices = ref<any[]>([blank()]);
const seller = reactive({ name: '', phone: '', national_id: '' });
const picked = ref<any>(null); const hits = ref<any[]>([]); const idPhotos = ref<{ id: string; sm: string; md?: string }[]>([]);
const method = ref('cash'); const paid = ref<any>(0); const paidTouched = ref(false); const note = ref('');
const busy = ref(false); const box = ref<number | null>(null);
const total = computed(() => Math.round(devices.value.reduce((s, d) => s + (Number(d.cost) || 0), 0) * 100) / 100);
const paidNum = computed(() => Number(paid.value) || 0);
const rest = computed(() => Math.max(0, Math.round((total.value - paidNum.value) * 100) / 100));
watch(total, (v) => { if (!paidTouched.value) paid.value = v; });
const problem = computed(() => {
  if (!picked.value && seller.name.trim().length < 2) return t('اكتب اسم البائع');
  for (const [i, d] of devices.value.entries()) {
    if (!d.brand.trim() || !d.model.trim()) return t('اكتب الماركة والموديل لجهاز {0}', [i + 1]);
    if (!(Number(d.cost) > 0)) return t('اكتب سعر شراء جهاز {0}', [i + 1]);
    if (imeiProblem(d.imei1) || imeiProblem(d.imei2)) return t('راجع الـ IMEI بتاع جهاز {0}', [i + 1]);
  }
  if (paidNum.value > total.value) return t('المدفوع أكبر من الإجمالي');
  return '';
});
function addDevice() { devices.value.push(blank()); }
let timer: any = null;
function lookPerson() {
  clearTimeout(timer);
  const q = (seller.phone.trim().length >= 4 ? seller.phone : seller.name).trim();
  if (q.length < 3) { hits.value = []; return; }
  timer = setTimeout(async () => { try { hits.value = (await api.get('/api/v1/used/people' + qs({ q, limit: 6 }))).items; } catch { hits.value = []; } }, 300);
}
function pick(h: any) { picked.value = h; hits.value = []; }
async function loadBox() { if (!branchId.value) return; try { box.value = (await api.get('/api/v1/used/cash' + qs({ branch_id: branchId.value, limit: 1 }))).cash; } catch { box.value = null; } }
async function save() {
  busy.value = true;
  try {
    const r = await api.post('/api/v1/used/purchases', {
      branch_id: branchId.value,
      seller: { ...(picked.value ? { account_id: picked.value.id, national_id: seller.national_id || null } : { name: seller.name.trim(), phone: seller.phone.trim() || null, national_id: seller.national_id.trim() || null }),
        id_photos: idPhotos.value.map((p) => p.id) },
      devices: devices.value.map((d) => ({ category: d.category, brand: d.brand.trim(), model: d.model.trim(), details: d.details || null, imei1: d.imei1 || null, imei2: d.imei2 || null, serial: d.serial || null,
        grade: d.grade, accessories: d.accessories || null, evaluated: d.evaluated === '' || d.evaluated == null ? null : Number(d.evaluated), cost: Number(d.cost), asking: d.asking === '' || d.asking == null ? null : Number(d.asking), note: d.note || null,
        photos: d.photos.map((p: any) => p.id) })),
      paid: paidNum.value, method: method.value, note: note.value || null,
    });
    toast.success(t('فاتورة الشراء {0} اتسجلت', [r.purchase.code]));
    router.push(`/used/print/purchase/${r.purchase.id}?new=1`);
  } catch (e) { toast.error(errText(e)); } finally { busy.value = false; }
}
watch(branchId, loadBox);
onMounted(async () => { await ready(); await loadBox(); });
</script>
