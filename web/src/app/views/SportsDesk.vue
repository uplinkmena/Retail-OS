<template>
  <div class="stack lg">
    <PageHeader :title="$t('الاستقبال')" :description="$t('امسح كارت العضو أو اكتب رقمه أو اسمه: الباب بيقول يدخل ولا لأ وليه، ومن هنا بتبيع وتجدد وتجمّد.')">
      <template #actions>
        <UiSelect v-if="setup && setup.branches.length > 1" v-model="branchId" :options="setup.branches.map((b: any) => ({ value: b.id, label: b.name }))" />
        <UiButton icon="plus" @click="openNew">{{ $t('عضو جديد') }}</UiButton>
      </template>
    </PageHeader>

    <form class="dk-search" @submit.prevent="search">
      <UiInput ref="searchBox" v-model="q" icon="search" :placeholder="$t('امسح الكارت أو اكتب الموبايل أو الاسم')" :aria-label="$t('بحث عن عضو')" autofocus />
      <UiButton type="submit" variant="primary" :loading="busy === 'find'">{{ $t('دوّر') }}</UiButton>
    </form>
    <div v-if="found.length > 1" class="dk-found">
      <button v-for="f in found" :key="f.id" type="button" class="dk-hit" @click="open(f.id)">
        <strong class="sm">{{ f.name }}</strong><span class="caption t-3 mono ltr">{{ f.card || f.phone }}</span>
        <UiBadge v-if="f.live" tone="success" dot>{{ $t('مشترك') }}</UiBadge>
      </button>
    </div>
    <UiAlert v-else-if="searched && !found.length" tone="warning">{{ $t('مفيش عضو بالبيانات دي') }} — <a href="#" @click.prevent="openNew(true)">{{ $t('سجّله عضو جديد') }}</a></UiAlert>

    <div class="dk-grid">
      <section class="stack">
        <UiEmpty v-if="!m && !loadingMember" icon="dumbbell" :title="$t('امسح كارت أو دوّر على عضو')" :text="$t('الكارت بيوصل العضو على الواتساب أول ما يشترك، ويتفتح على موبايله بباركود.')" />
        <UiSkeleton v-else-if="loadingMember && !m" :lines="6" />
        <template v-else-if="m">
          <!-- the door -->
          <article class="panel dk-member">
            <div class="panel-body stack">
              <div class="row between wrap" style="gap:12px">
                <div class="stack" style="gap:2px;min-width:0">
                  <h2 class="dk-name">{{ m.member.name }}</h2>
                  <span class="caption t-3"><span class="mono ltr">{{ m.member.phone }}</span><template v-if="m.member.card"> · <span class="mono ltr">{{ m.member.card }}</span></template><template v-if="age"> · {{ $t('{0} سنة', [age]) }}</template></span>
                </div>
                <div class="row" style="gap:6px">
                  <UiBadge v-if="m.member.balance > 0" tone="danger">{{ $t('عليه {0}', [fmtMoney(m.member.balance, currency)]) }}</UiBadge>
                  <UiMenu :items="memberMenu"><template #trigger><UiButton variant="ghost" icon="dots" :aria-label="$t('إجراءات')" /></template></UiMenu>
                </div>
              </div>
              <UiAlert v-if="m.member.medical_notes" tone="warning">{{ m.member.medical_notes }}</UiAlert>
              <div class="dk-sports">
                <button type="button" class="dk-chip" :class="{ on: !sportId }" @click="sportId = ''">{{ $t('أي لعبة') }}</button>
                <button v-for="s in setup?.sports || []" :key="s.id" type="button" class="dk-chip" :class="{ on: sportId === s.id }" :style="s.color ? { '--chip': s.color } : {}" @click="sportId = s.id">{{ s.name }}</button>
              </div>
              <UiButton variant="primary" icon="check" class="dk-enter" :loading="busy === 'in'" @click="enter">{{ $t('دخول') }}</UiButton>
              <div v-if="door" class="dk-door" :class="door.allowed ? 'ok' : 'no'" role="status">
                <UiIcon :name="door.allowed ? 'check' : 'ban'" :size="28" />
                <div class="stack" style="gap:2px">
                  <strong>{{ door.allowed ? $t('يدخل') : $t('مايدخلش') }}</strong>
                  <span class="sm">
                    <template v-if="door.allowed">{{ door.membership.name }}<template v-if="door.days_left != null"> · {{ $t('فاضل {0} يوم', [door.days_left]) }}</template><template v-if="door.sessions_left != null"> · {{ $t('فاضل {0} حصة', [door.sessions_left]) }}</template></template>
                    <template v-else>{{ door.reason }}</template>
                  </span>
                  <span v-if="door.owes > 0" class="caption">{{ $t('عليه فلوس {0}', [fmtMoney(door.owes, currency)]) }}</span>
                </div>
                <UiButton v-if="!door.allowed && can('pos.sell')" size="sm" variant="accent" icon="cash" @click="openSell">{{ $t('جدّد') }}</UiButton>
              </div>
            </div>
          </article>

          <!-- subscriptions -->
          <section class="panel">
            <div class="panel-head"><h2>{{ $t('الاشتراكات') }}</h2><UiButton v-if="can('pos.sell')" size="sm" variant="primary" icon="plus" @click="openSell">{{ $t('اشتراك جديد') }}</UiButton></div>
            <div class="panel-body flush">
              <UiEmpty v-if="!m.subscriptions.length" :title="$t('مالوش اشتراكات لسه')" />
              <div v-for="s in m.subscriptions" :key="s.id" class="dk-sub" :class="s.status">
                <div class="grow stack" style="gap:2px;min-width:0">
                  <span class="sm"><strong>{{ s.name }}</strong> <UiBadge :tone="SUB_TONE[s.status]" dot>{{ SUB_STATUS[s.status] }}</UiBadge></span>
                  <span class="caption t-3">
                    {{ $t('من {0}', [fmtDate(s.starts_on)]) }}<template v-if="s.expires_on"> {{ $t('لحد {0}', [fmtDate(s.expires_on)]) }}</template>
                    <template v-if="s.sessions_left != null"> · {{ $t('فاضل {0} من {1}', [s.sessions_left, s.sessions_total]) }}</template>
                    <template v-if="s.status === 'active' && s.days_left != null && s.days_left <= 7"> · <span class="t-bad">{{ $t('فاضل {0} يوم', [s.days_left]) }}</span></template>
                    <template v-if="s.trainer"> · {{ $t('مع {0}', [s.trainer]) }}</template>
                    <template v-if="s.status === 'frozen'"> · {{ $t('متجمّد من {0}', [fmtDate(s.frozen_from)]) }}</template>
                  </span>
                </div>
                <UiButton v-if="s.status === 'active' && s.kind === 'period' && s.freeze_left > 0" size="sm" variant="ghost" icon="pause" :loading="busy === s.id" @click="freeze(s)">{{ $t('تجميد ({0} يوم)', [s.freeze_left]) }}</UiButton>
                <UiButton v-if="s.status === 'frozen'" size="sm" icon="play" :loading="busy === s.id" @click="unfreeze(s)">{{ $t('فك التجميد') }}</UiButton>
              </div>
            </div>
          </section>

          <div class="dk-two">
            <section class="panel">
              <div class="panel-head"><h2>{{ $t('المستوى') }}</h2><UiButton v-if="can('class.manage')" size="sm" variant="ghost" icon="star" @click="levelOpen = true">{{ $t('ترقية') }}</UiButton></div>
              <div class="panel-body">
                <span v-if="!m.levels.length" class="caption t-3">{{ $t('لسه مالوش مستوى') }}</span>
                <div v-for="l in m.levels" :key="l.sport_id" class="row between sm"><span>{{ l.sport }}</span><span><strong>{{ l.level }}</strong> <span class="caption t-3">· {{ fmtDate(l.promoted_on) }}</span></span></div>
                <div v-if="m.groups.length" class="caption t-3" style="margin-top:8px">{{ $t('في: {0}', [m.groups.map((g: any) => g.name).join('، ')]) }}</div>
              </div>
            </section>
            <section class="panel">
              <div class="panel-head"><h2>{{ $t('آخر زيارات') }}</h2></div>
              <div class="panel-body flush">
                <span v-if="!m.visits.length" class="caption t-3" style="padding:12px 16px;display:block">{{ $t('ماجاش لسه') }}</span>
                <div v-for="(v, i) in m.visits" :key="i" class="dk-visit">
                  <UiIcon :name="v.result === 'allowed' ? 'check' : 'ban'" :size="14" :class="v.result === 'allowed' ? 't-ok' : 't-bad'" />
                  <span class="grow caption">{{ fmtDate(v.at, true) }}<template v-if="v.sport"> · {{ v.sport }}</template><template v-if="v.reason"> · {{ v.reason }}</template></span>
                </div>
              </div>
            </section>
          </div>
        </template>
      </section>

      <!-- the day at the door -->
      <aside class="stack">
        <div class="dk-stats">
          <UiStat :label="$t('دخلوا النهارده')" :value="fmtNum(today?.counts.people || 0)" icon="users" />
          <UiStat :label="$t('اترفضوا')" :value="fmtNum(today?.counts.denied || 0)" icon="ban" />
        </div>
        <section class="panel">
          <div class="panel-head"><h2>{{ $t('على الباب') }}</h2><UiButton size="sm" variant="ghost" icon="refresh" :aria-label="$t('تحديث')" @click="loadToday" /></div>
          <div class="panel-body flush dk-feed">
            <span v-if="!today?.visits.length" class="caption t-3" style="padding:12px 16px;display:block">{{ $t('لسه محدش دخل') }}</span>
            <button v-for="v in today?.visits || []" :key="v.id" type="button" class="dk-visit" @click="open(v.customer_id)">
              <UiIcon :name="v.result === 'allowed' ? 'check' : 'ban'" :size="14" :class="v.result === 'allowed' ? 't-ok' : 't-bad'" />
              <span class="grow sm" style="text-align:start">{{ v.name }}<span class="caption t-3"><template v-if="v.sport"> · {{ v.sport }}</template><template v-if="v.reason"> · {{ v.reason }}</template></span></span>
              <span class="caption t-3 num">{{ fmtTime(v.at) }}</span>
            </button>
          </div>
        </section>
        <section v-if="today?.ending.length" class="panel">
          <div class="panel-head"><h2>{{ $t('بتخلص الأسبوع ده') }}</h2></div>
          <div class="panel-body flush">
            <button v-for="e in today.ending" :key="e.id" type="button" class="dk-visit" @click="open(e.customer_id)">
              <span class="grow sm" style="text-align:start">{{ e.customer }} <span class="caption t-3">· {{ e.name }}</span></span>
              <span class="caption t-bad">{{ fmtDate(e.expires_on) }}</span>
            </button>
          </div>
        </section>
      </aside>
    </div>

    <!-- selling a subscription -->
    <UiModal :open="sellOpen" :title="$t('اشتراك لـ {0}', [m?.member.name || ''])" size="md" @close="sellOpen = false">
      <div class="stack">
        <UiEmpty v-if="!plans.length" :title="$t('مفيش باقات')" :text="$t('ضيف الباقات من «إعداد الصالة».')" />
        <div v-else class="dk-plans">
          <button v-for="p in plans" :key="p.id" type="button" class="dk-plan" :class="{ on: sell.plan_id === p.id }" @click="pickPlan(p)">
            <strong class="sm">{{ p.name }}</strong>
            <span class="caption t-3">{{ planKind(p) }}</span>
            <strong class="num">{{ fmtMoney(p.price, currency) }}</strong>
          </button>
        </div>
        <UiField v-if="registers.length > 1" :label="$t('الكاشير')" v-slot="x"><UiSelect :id="x.id" v-model="sell.register_id" :options="registers.map((r: any) => ({ value: r.id, label: r.name }))" /></UiField>
        <UiField :label="$t('يبدأ من')" :hint="$t('سيبه فاضي يبدأ النهارده')" v-slot="x"><UiInput :id="x.id" v-model="sell.starts_on" type="date" dir="ltr" /></UiField>
        <div class="dk-methods"><button v-for="pm in PAY_METHODS" :key="pm.key" type="button" class="dk-chip" :class="{ on: sell.method === pm.key }" @click="sell.method = pm.key">{{ pm.label }}</button></div>
        <UiField :label="$t('المدفوع')" v-slot="x"><UiInput :id="x.id" v-model="sell.amount" dir="ltr" inputmode="decimal" /></UiField>
      </div>
      <template #footer>
        <UiButton variant="primary" icon="check" :disabled="!sell.plan_id || !sell.register_id" :loading="busy === 'sell'" @click="doSell">{{ $t('ادفع واشترك') }}</UiButton>
        <UiButton variant="ghost" @click="sellOpen = false">{{ $t('إلغاء') }}</UiButton>
      </template>
    </UiModal>

    <!-- a new member, or their details -->
    <UiModal :open="profileOpen" :title="profile.id ? $t('بيانات {0}', [m?.member.name || '']) : $t('عضو جديد')" size="md" @close="profileOpen = false">
      <div class="dk-form">
        <template v-if="!profile.id">
          <UiField :label="$t('الاسم')" required v-slot="x"><UiInput :id="x.id" v-model="profile.name" /></UiField>
          <UiField :label="$t('الموبايل')" required v-slot="x"><UiInput :id="x.id" v-model="profile.phone" dir="ltr" inputmode="tel" /></UiField>
        </template>
        <UiField :label="$t('تاريخ الميلاد')" v-slot="x"><UiInput :id="x.id" v-model="profile.birthdate" type="date" dir="ltr" /></UiField>
        <UiField :label="$t('النوع')" v-slot="x"><UiSelect :id="x.id" v-model="profile.gender" :options="[{ value: '', label: '—' }, { value: 'm', label: $t('ذكر') }, { value: 'f', label: $t('أنثى') }]" /></UiField>
        <UiField :label="$t('ولي الأمر')" :hint="$t('للأطفال في الأكاديميات')" v-slot="x"><UiInput :id="x.id" v-model="profile.guardian_name" /></UiField>
        <UiField :label="$t('موبايل ولي الأمر')" v-slot="x"><UiInput :id="x.id" v-model="profile.guardian_phone" dir="ltr" inputmode="tel" /></UiField>
        <UiField :label="$t('ملاحظات صحية')" :hint="$t('بتظهر للاستقبال والمدرب: ربو، إصابة، حساسية…')" class="span2" v-slot="x"><UiTextarea :id="x.id" v-model="profile.medical_notes" :rows="2" /></UiField>
      </div>
      <template #footer>
        <UiButton variant="primary" icon="check" :loading="busy === 'profile'" @click="saveProfile">{{ $t('حفظ') }}</UiButton>
        <UiButton variant="ghost" @click="profileOpen = false">{{ $t('إلغاء') }}</UiButton>
      </template>
    </UiModal>

    <!-- a new level -->
    <UiModal :open="levelOpen" :title="$t('ترقية {0}', [m?.member.name || ''])" size="sm" @close="levelOpen = false">
      <div class="stack">
        <UiField :label="$t('اللعبة')" v-slot="x"><UiSelect :id="x.id" v-model="level.sport_id" :options="(setup?.sports || []).map((s: any) => ({ value: s.id, label: s.name }))" /></UiField>
        <UiField :label="$t('المستوى / الحزام')" v-slot="x">
          <UiSelect v-if="levelNames.length" :id="x.id" v-model="level.level" :options="levelNames.map((n: string) => ({ value: n, label: n }))" />
          <UiInput v-else :id="x.id" v-model="level.level" />
        </UiField>
        <UiField :label="$t('ملاحظة')" v-slot="x"><UiInput :id="x.id" v-model="level.note" :placeholder="$t('اختبار شهر…')" /></UiField>
      </div>
      <template #footer>
        <UiButton variant="primary" icon="star" :disabled="!level.sport_id || !level.level" :loading="busy === 'level'" @click="promote">{{ $t('سجّل') }}</UiButton>
      </template>
    </UiModal>
  </div>
</template>
<script setup lang="ts">
import { computed, onBeforeUnmount, onMounted, reactive, ref, watch } from 'vue';
import { useRoute } from 'vue-router';
import PageHeader from '../../shell/PageHeader.vue';
import { UiAlert, UiBadge, UiButton, UiEmpty, UiField, UiIcon, UiInput, UiMenu, UiModal, UiSelect, UiSkeleton, UiStat, UiTextarea, confirm, fmtDate, fmtMoney, fmtNum, fmtTime, storeDay, toast } from '../../ui';
import { api, errText, qs } from '../../api';
import { can, me } from '../session';
import { t } from '../../i18n';
import { PAY_METHODS, SUB_STATUS, SUB_TONE, planKind } from '../sports';
import '../sports.css';

/** The front desk of a sports complex: who is this, may they come in, and what do they need. */
const route = useRoute();
const setup = ref<any>(null); const today = ref<any>(null);
const branchId = ref(''); const q = ref(''); const found = ref<any[]>([]); const searched = ref(false);
const m = ref<any>(null); const loadingMember = ref(false); const busy = ref('');
const sportId = ref(''); const door = ref<any>(null);
const searchBox = ref<any>(null);
const currency = computed(() => me.value?.tenant.currency || 'EGP');
const tz = computed(() => me.value?.tenant.timezone || 'Africa/Cairo');
const plans = computed(() => (setup.value?.plans || []).filter((p: any) => p.status === 'active'));
const age = computed(() => {
  const b = m.value?.member.birthdate; if (!b) return null;
  const [y, mo, d] = b.split('-').map(Number); const [ty, tm, td] = storeDay(tz.value).split('-').map(Number);
  return ty - y - (tm < mo || (tm === mo && td < d) ? 1 : 0);
});

async function loadSetup() {
  setup.value = await api.get('/api/v1/sports/setup');
  if (!branchId.value) branchId.value = setup.value.branches[0]?.id || '';
}
async function loadToday() { try { today.value = await api.get(`/api/v1/sports/today${qs({ branch_id: branchId.value || undefined })}`); } catch { /* the side panel can wait */ } }

async function search() {
  const s = q.value.trim(); if (!s) return;
  busy.value = 'find'; searched.value = false;
  m.value = null; door.value = null;
  try {
    found.value = (await api.get(`/api/v1/sports/find${qs({ q: s })}`)).items; searched.value = true;
    if (found.value.length === 1) {
      const scanned = /^m-?\d{6}$/i.test(s);
      await open(found.value[0].id);
      // a card at the door is a person at the door: let them in (or say why not) straight away
      if (scanned) await enter();
      q.value = ''; found.value = [];
    }
  } catch (e) { toast.error(errText(e)); } finally { busy.value = ''; }
}
async function open(id: string) {
  loadingMember.value = true; door.value = null;
  try { m.value = await api.get(`/api/v1/sports/members/${id}`); found.value = []; searched.value = false; }
  catch (e) { toast.error(errText(e)); } finally { loadingMember.value = false; }
}
async function reload() { if (m.value) m.value = await api.get(`/api/v1/sports/members/${m.value.member.id}`); }

async function enter() {
  if (!m.value) return;
  busy.value = 'in';
  try {
    door.value = await api.post('/api/v1/sports/checkin', { customer_id: m.value.member.id, branch_id: branchId.value, sport_id: sportId.value || null });
    await Promise.all([reload(), loadToday()]);
  } catch (e) { toast.error(errText(e)); } finally { busy.value = ''; }
}

async function freeze(s: any) {
  if (!(await confirm({ title: t('تجميد «{0}»؟', [s.name]), message: t('مش هيدخل بيه لحد ما تفك التجميد، والأيام اللي اتجمّدت بتتضاف على آخره (لحد {0} يوم).', [s.freeze_left]) }))) return;
  busy.value = s.id;
  try { await api.post(`/api/v1/sports/memberships/${s.id}/freeze`, {}); await reload(); } catch (e) { toast.error(errText(e)); } finally { busy.value = ''; }
}
async function unfreeze(s: any) {
  busy.value = s.id;
  try { const r = await api.post(`/api/v1/sports/memberships/${s.id}/unfreeze`, {}); toast.success(t('رجع شغّال — اتضاف {0} يوم', [r.days_added])); await reload(); }
  catch (e) { toast.error(errText(e)); } finally { busy.value = ''; }
}

// selling
const sellOpen = ref(false); const registers = ref<any[]>([]);
const sell = reactive({ plan_id: '', register_id: '', method: 'cash', amount: '', starts_on: '' });
async function openSell() {
  try {
    if (!registers.value.length) registers.value = (await api.get('/api/v1/pos/boot')).registers.filter((r: any) => r.branch_id === branchId.value);
    if (!registers.value.length) return toast.error(t('مفيش كاشير في الفرع ده — ضيف نقطة بيع الأول'));
    Object.assign(sell, { plan_id: '', register_id: registers.value.find((r: any) => r.open_shifts > 0)?.id || registers.value[0].id, method: 'cash', amount: '', starts_on: '' });
    sellOpen.value = true;
  } catch (e) { toast.error(errText(e)); }
}
function pickPlan(p: any) { sell.plan_id = p.id; sell.amount = String(p.price); }
async function doSell() {
  busy.value = 'sell';
  try {
    const r = await api.post('/api/v1/sports/subscriptions', { register_id: sell.register_id, plan_id: sell.plan_id, customer_id: m.value.member.id, starts_on: sell.starts_on || null, payments: [{ method: sell.method, amount: Number(sell.amount) }] });
    sellOpen.value = false;
    toast.success(r.card ? (r.card.sent ? t('اشترك — والكارنيه {0} اتبعت على واتساب', [r.card.code]) : t('اشترك — كارنيه {0}', [r.card.code])) : r.sale.change_given > 0 ? t('اشترك — الباقي {0}', [fmtMoney(r.sale.change_given, currency.value)]) : t('اشترك {0}', [r.membership.code]));
    door.value = null; await reload();
  } catch (e) { toast.error(errText(e)); } finally { busy.value = ''; }
}

// the card
async function sendCard(rotate = false) {
  if (rotate && !(await confirm({ title: t('كارنيه جديد؟'), message: t('اللينك القديم هيبطل يشتغل (لو الموبايل ضاع). الرقم نفسه مش هيتغير.'), danger: true }))) return;
  try {
    const r = await api.post(`/api/v1/sports/members/${m.value.member.id}/card`, { rotate });
    if (r.sent) toast.success(t('الكارنيه اتبعت على واتساب'));
    else { await navigator.clipboard?.writeText(r.link).catch(() => undefined); toast.info(t('الواتساب مش متوصّل — اللينك اتنسخ')); }
    await reload();
  } catch (e) { toast.error(errText(e)); }
}
const memberMenu = computed(() => [
  { label: t('ابعت الكارنيه على واتساب'), icon: 'whatsapp', action: () => sendCard(false) },
  { label: t('كارنيه جديد (الموبايل ضاع)'), icon: 'refresh', action: () => sendCard(true) },
  { label: t('البيانات والولي والملاحظات الصحية'), icon: 'edit', action: openProfile },
  { label: t('ملف العميل'), icon: 'user', action: () => window.open(`/customers?open=${m.value.member.id}`, '_self') },
]);

// profile
const profileOpen = ref(false);
const profile = reactive<any>({ id: '', name: '', phone: '', birthdate: '', gender: '', guardian_name: '', guardian_phone: '', medical_notes: '' });
function openNew(fromSearch: any = false) {
  const s = fromSearch === true ? q.value.trim() : '';
  Object.assign(profile, { id: '', name: /\d/.test(s) ? '' : s, phone: /\d/.test(s) ? s : '', birthdate: '', gender: '', guardian_name: '', guardian_phone: '', medical_notes: '' });
  profileOpen.value = true;
}
function openProfile() {
  const x = m.value.member;
  Object.assign(profile, { id: x.id, birthdate: x.birthdate || '', gender: x.gender || '', guardian_name: x.guardian_name || '', guardian_phone: x.guardian_phone || '', medical_notes: x.medical_notes || '' });
  profileOpen.value = true;
}
async function saveProfile() {
  busy.value = 'profile';
  const body = { birthdate: profile.birthdate || null, gender: profile.gender || null, guardian_name: profile.guardian_name || null, guardian_phone: profile.guardian_phone || null, medical_notes: profile.medical_notes || null };
  try {
    if (profile.id) { await api.put(`/api/v1/sports/members/${profile.id}/profile`, body); await reload(); }
    else { const r = await api.post('/api/v1/sports/members', { ...body, name: profile.name, phone: profile.phone }); await open(r.id); q.value = ''; }
    profileOpen.value = false;
  } catch (e) { toast.error(errText(e)); } finally { busy.value = ''; }
}

// levels
const levelOpen = ref(false); const level = reactive({ sport_id: '', level: '', note: '' });
const levelNames = computed(() => (setup.value?.sports.find((s: any) => s.id === level.sport_id)?.levels || []).map((l: any) => l.name));
watch(levelOpen, (v) => { if (v) Object.assign(level, { sport_id: level.sport_id || setup.value?.sports[0]?.id || '', level: '', note: '' }); });
async function promote() {
  busy.value = 'level';
  try { await api.post('/api/v1/sports/levels', { customer_id: m.value.member.id, ...level }); levelOpen.value = false; toast.success(t('اتسجّل')); await reload(); }
  catch (e) { toast.error(errText(e)); } finally { busy.value = ''; }
}

watch(branchId, (v, old) => { if (old) { registers.value = []; loadToday(); } });
let timer: any = null;
onMounted(async () => {
  try { await loadSetup(); } catch (e) { toast.error(errText(e)); }
  await loadToday();
  if (route.query.member) await open(String(route.query.member));
  timer = setInterval(() => { if (!document.hidden) loadToday(); }, 30000);
});
onBeforeUnmount(() => clearInterval(timer));
</script>
<style>
.dk-search{display:flex;gap:8px}
.dk-search .ui-input-wrap{flex:1}
.dk-grid{display:grid;grid-template-columns:minmax(0,1fr) 340px;gap:20px;align-items:start}
.dk-name{margin:0;font-size:22px}
.dk-enter{width:100%;height:56px;font-size:18px}
.dk-door{display:flex;gap:14px;align-items:center;padding:16px;border-radius:var(--r-3);animation:dk-pop .18s ease-out}
.dk-door.ok{background:var(--ok-soft, #e6f6ec);color:var(--ok)}
.dk-door.no{background:var(--bad-soft, #fdecec);color:var(--bad)}
.dk-door strong{font-size:20px}
.dk-door .ui-btn{margin-inline-start:auto}
@keyframes dk-pop{from{transform:scale(.97);opacity:.4}to{transform:none;opacity:1}}
.dk-sub{display:flex;gap:10px;align-items:center;padding:12px 16px;border-bottom:1px solid var(--line)}
.dk-sub.expired,.dk-sub.cancelled,.dk-sub.used_up{opacity:.6}
.dk-two{display:grid;grid-template-columns:1fr 1fr;gap:16px}
.dk-visit{display:flex;gap:8px;align-items:center;width:100%;padding:9px 16px;border:0;border-bottom:1px solid var(--line);background:none;color:inherit}
button.dk-visit:hover{background:var(--tile-2)}
.dk-feed{max-height:420px;overflow-y:auto}
.dk-stats{display:grid;grid-template-columns:1fr 1fr;gap:12px}
.dk-plans{display:grid;grid-template-columns:repeat(auto-fill,minmax(160px,1fr));gap:8px}
.dk-plan{display:flex;flex-direction:column;gap:4px;align-items:flex-start;padding:12px;border-radius:var(--r-3);border:1px solid var(--line);background:var(--tile);text-align:start}
.dk-plan.on{border-color:var(--brand);box-shadow:0 0 0 2px var(--brand-soft)}
@media (max-width:980px){.dk-grid{grid-template-columns:1fr}}
@media (max-width:640px){.dk-two{grid-template-columns:1fr}}
</style>
