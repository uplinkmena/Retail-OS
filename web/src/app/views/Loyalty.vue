<template>
  <div class="stack lg">
    <PageHeader :title="$t('النقط والمستويات')" :description="$t('النقط فلوس على المحل، فبتتسجل في دفتر مايتعدلش. حدد العميل بياخد كام على كل جنيه، والنقطة بتساوي كام لما يصرفها.')">
      <template #actions>
        <UiButton v-if="can('promotion.manage')" to="/coupons" variant="outline" icon="tag">{{ $t('الكوبونات') }}</UiButton>
        <UiButton v-if="canManage" variant="primary" :loading="busy === 'save'" @click="save">{{ $t('حفظ') }}</UiButton>
      </template>
    </PageHeader>

    <UiError v-if="error" :text="errText(error)" @retry="load" />
    <UiSkeleton v-else-if="loading" :lines="10" />
    <template v-else>
      <div class="grid auto-4">
        <UiStat :label="$t('عملاء عندهم نقط')" :value="fmtNum(stats.members)" tone="primary" />
        <UiStat :label="$t('نقط مستحقة')" :value="fmtNum(stats.outstanding)" :hint="$t('قيمتها {0}', [fmtMoney(stats.value, currency)])" tone="warning" />
        <UiStat :label="$t('نقط اتوزعت من البداية')" :value="fmtNum(stats.lifetime)" />
        <UiStat :label="$t('الحالة')" :value="s.enabled ? $t('شغّال') : $t('متوقف')" :tone="s.enabled ? 'success' : 'neutral'" />
      </div>

      <section class="panel">
        <div class="panel-head"><h2>{{ $t('القواعد') }}</h2></div>
        <div class="panel-body stack lg">
          <UiSwitch v-model="s.enabled" :label="$t('برنامج النقط شغّال')" :hint="$t('لو قفلته، مفيش نقط بتتكسب ولا تتصرف — والأرصدة القديمة بتفضل زي ما هي.')" :disabled="!canManage" />
          <div class="form-grid">
            <UiField :label="$t('نقط لكل جنيه')" :hint="$t('١ يعني نقطة على كل جنيه. ٠٫٥ يعني نقطة على كل جنيهين.')" v-slot="x">
              <UiInput :id="x.id" v-model.number="s.earn_per_currency" type="number" min="0" step="0.1" inputmode="decimal" :disabled="!canManage" />
            </UiField>
            <UiField :label="$t('النقطة بتساوي كام')" :hint="$t('٠٫١ يعني كل ١٠ نقط بجنيه.')" v-slot="x">
              <UiInput :id="x.id" v-model.number="s.point_value" type="number" min="0" step="0.01" inputmode="decimal" :disabled="!canManage" />
            </UiField>
            <UiField :label="$t('أقل استبدال')" :hint="$t('العميل مايقدرش يصرف أقل من كده مرة واحدة.')" v-slot="x">
              <UiInput :id="x.id" v-model.number="s.min_redeem" type="number" min="0" :disabled="!canManage" />
            </UiField>
            <UiField :label="$t('أقصى نسبة تتدفع بالنقط')" :hint="$t('النقط مش هتدفع أكتر من النسبة دي من الفاتورة.')" v-slot="x">
              <UiInput :id="x.id" v-model.number="s.max_redeem_pct" type="number" min="0" max="100" :disabled="!canManage" />
            </UiField>
            <UiField :label="$t('النقط تنتهي بعد (شهر)')" :hint="$t('صفر يعني النقط مابتنتهيش.')" v-slot="x">
              <UiInput :id="x.id" v-model.number="s.expiry_months" type="number" min="0" max="120" :disabled="!canManage" />
            </UiField>
          </div>
          <p class="caption t-3">{{ $t('يعني: فاتورة بـ{0} هتدي {1} نقطة، و{2} نقطة بتساوي {3}.', [fmtMoney(100, currency), fmtNum(Math.floor(100 * (Number(s.earn_per_currency) || 0))), fmtNum(s.min_redeem), fmtMoney((Number(s.min_redeem) || 0) * (Number(s.point_value) || 0), currency)]) }}</p>
        </div>
      </section>

      <section class="panel">
        <div class="panel-head">
          <h2>{{ $t('المستويات') }}</h2>
          <UiButton v-if="canManage" size="sm" variant="ghost" icon="plus" :disabled="s.tiers.length >= 8" @click="addTier">{{ $t('مستوى جديد') }}</UiButton>
        </div>
        <div class="panel-body flush">
          <div v-for="(tr, i) in s.tiers" :key="i" class="p-row ly-tier">
            <UiInput v-model="tr.name" :placeholder="$t('الاسم')" style="max-width:150px" :disabled="!canManage" />
            <UiInput v-model="tr.key" mono :placeholder="'gold'" style="max-width:120px" :disabled="!canManage" />
            <UiField :label="$t('من نقطة')" v-slot="x"><UiInput :id="x.id" v-model.number="tr.min_points" type="number" min="0" style="max-width:120px" :disabled="!canManage" /></UiField>
            <UiField :label="$t('مضاعف الكسب')" v-slot="x"><UiInput :id="x.id" v-model.number="tr.earn_multiplier" type="number" min="0" step="0.25" style="max-width:110px" :disabled="!canManage" /></UiField>
            <UiField :label="$t('خصم دائم ٪')" v-slot="x"><UiInput :id="x.id" v-model.number="tr.discount_pct" type="number" min="0" max="100" style="max-width:110px" :disabled="!canManage" /></UiField>
            <span class="caption t-3">{{ $t('{0} عميل', [tierCount(tr.key)]) }}</span>
            <UiButton v-if="canManage && s.tiers.length > 1" size="sm" variant="ghost" icon="trash" :aria-label="$t('حذف المستوى')" @click="s.tiers.splice(i, 1)" />
          </div>
        </div>
        <div class="panel-body">
          <p class="caption t-3">{{ $t('المستوى بيتحدد بإجمالي النقط اللي العميل كسبها من أول يوم — الصرف مابيرجعوش لورا.') }}</p>
          <UiButton v-if="canManage" size="sm" variant="ghost" :loading="busy === 'retier'" @click="retier">{{ $t('أعد حساب مستويات كل العملاء') }}</UiButton>
        </div>
      </section>

      <section class="panel">
        <div class="panel-head"><h2>{{ $t('الإحالة') }}</h2></div>
        <div class="panel-body stack">
          <UiSwitch v-model="s.referral.enabled" :label="$t('كل عميل ليه كود يدعو بيه')" :hint="$t('المكافأة مابتتصرفش غير بعد أول شراء حقيقي من المدعو.')" :disabled="!canManage" />
          <div class="form-grid">
            <UiField :label="$t('نقط للداعي')" v-slot="x"><UiInput :id="x.id" v-model.number="s.referral.referrer_points" type="number" min="0" :disabled="!canManage" /></UiField>
            <UiField :label="$t('نقط للمدعو')" v-slot="x"><UiInput :id="x.id" v-model.number="s.referral.referee_points" type="number" min="0" :disabled="!canManage" /></UiField>
            <UiField :label="$t('أقل قيمة لأول شراء')" v-slot="x"><UiInput :id="x.id" v-model.number="s.referral.min_first_order" type="number" min="0" inputmode="decimal" :disabled="!canManage" /></UiField>
          </div>
        </div>
      </section>

      <section class="panel">
        <div class="panel-head"><h2>{{ $t('أكتر العملاء نقطًا') }}</h2></div>
        <div class="panel-body flush">
          <p v-if="!top.length" class="p-row caption t-3">{{ $t('لسه محدش كسب نقط.') }}</p>
          <div v-for="cu in top" :key="cu.id" class="p-row">
            <span class="grow"><strong class="sm">{{ cu.name }}</strong><span class="caption t-3 mono ltr"> {{ cu.phone }}</span></span>
            <UiBadge v-if="cu.tier" tone="primary">{{ tierName(cu.tier) }}</UiBadge>
            <span class="num">{{ fmtNum(cu.points) }}</span>
          </div>
        </div>
      </section>
    </template>
  </div>
</template>
<script setup lang="ts">
import { computed, reactive, ref } from 'vue';
import PageHeader from '../../shell/PageHeader.vue';
import { UiBadge, UiButton, UiError, UiField, UiInput, UiSkeleton, UiStat, UiSwitch, confirm, fmtMoney, fmtNum, toast } from '../../ui';
import { api, errText } from '../../api';
import { can, me } from '../session';
import { t } from '../../i18n';

const loading = ref(true); const error = ref<any>(null); const busy = ref('');
const s = reactive<any>({ enabled: false, earn_per_currency: 1, point_value: 0.1, min_redeem: 100, max_redeem_pct: 50, expiry_months: 12, tiers: [], referral: { enabled: true, referrer_points: 0, referee_points: 0, min_first_order: 0 } });
const stats = ref<any>({ members: 0, outstanding: 0, lifetime: 0, value: 0 });
const tiers = ref<any[]>([]); const top = ref<any[]>([]);

const currency = computed(() => me.value?.tenant.currency || 'EGP');
const canManage = computed(() => can('loyalty.manage'));
const tierCount = (key: string) => tiers.value.find((x) => x.key === key)?.customers ?? 0;
const tierName = (key: string) => s.tiers.find((x: any) => x.key === key)?.name || key;

async function load() {
  error.value = null;
  try {
    const r = await api.get('/api/v1/loyalty');
    Object.assign(s, r.settings); stats.value = r.stats; tiers.value = r.tiers; top.value = r.top;
  } catch (e) { error.value = e; } finally { loading.value = false; }
}
function addTier() { s.tiers.push({ key: `tier${s.tiers.length + 1}`, name: '', min_points: 0, earn_multiplier: 1, discount_pct: 0 }); }
async function save() {
  busy.value = 'save';
  try { await api.put('/api/v1/settings/loyalty', s); toast.success(t('اتحفظت')); await load(); }
  catch (e) { toast.error(errText(e)); } finally { busy.value = ''; }
}
async function retier() {
  if (!(await confirm({ title: t('إعادة حساب المستويات'), message: t('هيتراجع مستوى كل عميل حسب القواعد الحالية.'), confirmLabel: t('احسب') }))) return;
  busy.value = 'retier';
  try { const r = await api.post('/api/v1/loyalty/retier'); toast.success(t('اتغيّر مستوى {0} عميل', [r.moved])); await load(); }
  catch (e) { toast.error(errText(e)); } finally { busy.value = ''; }
}
load();
</script>
<style>
.ly-tier{gap:10px;flex-wrap:wrap;align-items:flex-end}
.ly-tier .ui-field{gap:2px}
</style>
