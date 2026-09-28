<template>
  <div class="ml">
    <!-- the door -->
    <div v-if="state === 'login'" class="ms-box">
      <h1>{{ $t('دخول إدارة المول') }}</h1>
      <UiField :label="$t('المول')" v-slot="x"><UiInput :id="x.id" v-model="login.mall" dir="ltr" mono autocomplete="organization" /></UiField>
      <UiField :label="$t('اسم الدخول')" v-slot="x"><UiInput :id="x.id" v-model="login.username" dir="ltr" mono autocomplete="username" /></UiField>
      <UiField :label="$t('كلمة السر')" v-slot="x"><UiInput :id="x.id" v-model="login.password" type="password" dir="ltr" autocomplete="current-password" @enter="doLogin" /></UiField>
      <UiAlert v-if="error" tone="danger">{{ error }}</UiAlert>
      <UiButton variant="primary" block :loading="busy === 'login'" :disabled="!login.mall || !login.username || !login.password" @click="doLogin">{{ $t('دخول') }}</UiButton>
    </div>

    <div v-else-if="state === 'password'" class="ms-box">
      <h1>{{ $t('غيّر كلمة السر المؤقتة') }}</h1>
      <p class="sm t-2">{{ $t('كلمة السر اللي اتبعتت لك بتتغيّر أول مرة. اختار واحدة 8 حروف أو أكتر.') }}</p>
      <UiField :label="$t('كلمة السر الحالية')" v-slot="x"><UiInput :id="x.id" v-model="pw.current" type="password" dir="ltr" autocomplete="current-password" /></UiField>
      <UiField :label="$t('كلمة السر الجديدة')" v-slot="x"><UiInput :id="x.id" v-model="pw.next" type="password" dir="ltr" autocomplete="new-password" /></UiField>
      <UiAlert v-if="error" tone="danger">{{ error }}</UiAlert>
      <UiButton variant="primary" block :loading="busy === 'pw'" :disabled="pw.next.length < 8 || !pw.current" @click="changePassword">{{ $t('حفظ') }}</UiButton>
    </div>

    <UiSkeleton v-else-if="state === 'boot'" :lines="4" style="max-width:520px;margin:10vh auto" />

    <template v-else>
      <header class="ml-head">
        <div class="grow">
          <strong class="ml-name">{{ me.mall.name }}</strong>
          <span class="caption t-3">{{ me.user.name }} · {{ me.user.role === 'manager' ? $t('مدير') : $t('مندوب') }}</span>
        </div>
        <UiButton size="sm" variant="ghost" icon="refresh" :loading="busy === 'load'" :aria-label="$t('تحديث')" @click="loadTab" />
        <UiButton size="sm" variant="ghost" icon="logout" :aria-label="$t('خروج')" @click="logout" />
      </header>
      <main class="ml-main ms-main">
        <UiTabs v-if="isManager" v-model="tab" :tabs="tabs" />

        <!-- orders -->
        <template v-if="tab === 'orders'">
          <div class="ml-chips">
            <button v-for="f in FILTERS" :key="f.key" type="button" class="ml-chip" :class="{ on: filter === f.key }" @click="filter = f.key; loadTab()">{{ f.label }}</button>
          </div>
          <UiEmpty v-if="!orders.length && busy !== 'load'" icon="truck" :title="isManager ? $t('مفيش طلبات هنا') : $t('مفيش طلبات ليك دلوقتي')" :text="isManager ? '' : $t('أول ما طلب يجهز في كل محلاته هيظهر هنا تاخده.')" />
          <article v-for="o in orders" :key="o.id" class="ml-card ms-order">
            <header class="row between">
              <strong class="mono ltr">{{ o.code }}</strong>
              <UiBadge :tone="TONE[o.status] || 'neutral'" dot>{{ STATUS[o.status] || o.status }}</UiBadge>
            </header>
            <div class="row between">
              <div class="stack" style="gap:2px">
                <strong class="sm">{{ o.customer_name }}</strong>
                <a class="sm mono ltr t-brand" :href="`tel:${o.phone}`">{{ o.phone }}</a>
              </div>
              <strong class="num ms-total">{{ money(o.total) }}</strong>
            </div>
            <p class="sm ms-addr">{{ addressText(o.address) }}<template v-if="o.note"> — {{ o.note }}</template></p>
            <div class="ms-parts">
              <div v-for="p in o.parts" :key="p.order_code" class="ms-part" :class="{ gone: p.status === 'cancelled' }">
                <span class="grow sm">{{ p.store }}</span>
                <span class="caption t-3 mono ltr">{{ p.order_code }}</span>
                <UiBadge :tone="PTONE[p.status] || 'neutral'">{{ PSTATUS[p.status] || p.status }}</UiBadge>
                <span v-if="p.pickup_code && p.status !== 'cancelled'" class="ms-pick mono" :title="$t('كود الاستلام')">{{ p.pickup_code }}</span>
              </div>
            </div>
            <div class="row wrap">
              <span v-if="o.courier_name" class="caption t-3">{{ $t('المندوب: {0}', [o.courier_name]) }}</span>
              <div class="grow"></div>
              <div v-if="isManager && ['placed', 'preparing', 'ready'].includes(o.status)" class="ms-assign">
                <UiSelect :model-value="o.courier_id || ''" :options="[{ value: '', label: $t('من غير مندوب') }, ...couriers.map((c: any) => ({ value: c.id, label: c.name }))]" @update:model-value="(v: string) => assign(o, v)" />
              </div>
              <UiButton v-if="!isManager && o.status === 'ready'" variant="primary" icon="truck" :loading="busy === o.id" @click="act(o, 'out')">{{ $t('لمّيت كل الأجزاء وخرجت') }}</UiButton>
              <UiButton v-if="!isManager && o.status === 'out_for_delivery'" variant="primary" icon="cash" :loading="busy === o.id" @click="deliver(o)">{{ $t('اتسلّم واستلمت {0}', [money(o.total)]) }}</UiButton>
              <UiButton v-if="['placed', 'preparing', 'ready', 'out_for_delivery'].includes(o.status) && (isManager || o.status === 'out_for_delivery')" variant="ghost" :loading="busy === o.id + 'x'" @click="fail(o)">{{ isManager ? $t('إلغاء') : $t('العميل رفض / مش موجود') }}</UiButton>
            </div>
          </article>
        </template>

        <!-- money -->
        <template v-else-if="tab === 'money' && money_">
          <div class="grid auto-3">
            <UiStat :label="$t('مستحق للمحلات')" :value="money(sum(money_.stores, 'due'))" :tone="sum(money_.stores, 'due') > 0 ? 'warning' : 'neutral'" />
            <UiStat :label="$t('كاش مع المندوبين')" :value="money(sum(money_.couriers, 'holding'))" :tone="sum(money_.couriers, 'holding') > 0 ? 'warning' : 'neutral'" />
            <UiStat :label="$t('رسوم توصيل المول')" :value="money(money_.fees)" tone="success" />
          </div>
          <section class="panel">
            <div class="panel-head"><h2>{{ $t('المحلات') }}</h2></div>
            <div class="panel-body flush">
              <UiTable :columns="storeCols" :rows="money_.stores" row-key="tenant_id" :empty-title="$t('مفيش محلات لسه')">
                <template #cell-owed="{ row }"><span class="num">{{ money(row.owed) }}</span></template>
                <template #cell-paid="{ row }"><span class="num">{{ money(row.paid) }}</span></template>
                <template #cell-due="{ row }"><strong class="num">{{ money(row.due) }}</strong></template>
                <template #cell-act="{ row }"><UiButton v-if="row.due > 0" size="sm" variant="primary" @click="payStore(row)">{{ $t('ادفع') }}</UiButton></template>
              </UiTable>
            </div>
          </section>
          <section class="panel">
            <div class="panel-head"><h2>{{ $t('المندوبين') }}</h2></div>
            <div class="panel-body flush">
              <UiTable :columns="courierCols" :rows="money_.couriers" row-key="id" :empty-title="$t('مفيش مندوبين لسه')">
                <template #cell-collected="{ row }"><span class="num">{{ money(row.collected) }}</span></template>
                <template #cell-holding="{ row }"><strong class="num">{{ money(row.holding) }}</strong></template>
                <template #cell-act="{ row }"><UiButton v-if="row.holding > 0" size="sm" variant="primary" @click="handIn(row)">{{ $t('استلم منه') }}</UiButton></template>
              </UiTable>
            </div>
          </section>
          <section class="panel">
            <div class="panel-head"><h2>{{ $t('آخر الحركات') }}</h2></div>
            <div class="panel-body flush">
              <UiEmpty v-if="!money_.recent.length" :title="$t('مفيش حركات لسه')" />
              <div v-for="r in money_.recent" :key="r.id" class="ms-led">
                <UiBadge :tone="KTONE[r.kind]">{{ KIND[r.kind] }}</UiBadge>
                <span class="grow stack" style="gap:0">
                  <span class="sm">{{ r.store || r.courier || '—' }}</span>
                  <span v-if="r.order_code || r.note" class="caption t-3"><span v-if="r.order_code" class="mono ltr">{{ r.order_code }}</span><template v-if="r.order_code && r.note"> · </template>{{ r.note }}</span>
                </span>
                <span class="num sm">{{ money(r.amount) }}</span>
                <span class="caption t-3">{{ fmtRel(r.at) }}</span>
              </div>
            </div>
          </section>
        </template>

        <!-- shops -->
        <template v-else-if="tab === 'stores'">
          <section class="ml-card">
            <p class="sm t-2">{{ $t('ادعُ محل بعنوانه على النظام. صاحب المحل هيشوف الدعوة ويقبلها ويختار الفرع اللي يجهّز — مابيتضافش من غير موافقته.') }}</p>
            <div class="row">
              <UiInput v-model="invite" dir="ltr" mono :placeholder="$t('عنوان المحل، مثلاً: attar-hassan')" class="grow" @enter="sendInvite" />
              <UiButton variant="primary" :loading="busy === 'invite'" :disabled="invite.trim().length < 2" @click="sendInvite">{{ $t('ادعُ') }}</UiButton>
            </div>
          </section>
          <section class="panel">
            <div class="panel-body flush">
              <UiTable :columns="memberCols" :rows="stores" row-key="tenant_id" :empty-title="$t('مفيش محلات لسه')">
                <template #cell-status="{ row }"><UiBadge :tone="MTONE[row.status] || 'neutral'" dot>{{ MSTATUS[row.status] || row.status }}</UiBadge><span v-if="row.status === 'active' && !row.module_on" class="caption t-bad"> {{ $t('الخاصية مقفولة عند المحل') }}</span></template>
                <template #cell-act="{ row }"><UiButton v-if="['invited', 'active'].includes(row.status)" size="sm" variant="ghost" @click="removeStore(row)">{{ $t('شيل') }}</UiButton></template>
              </UiTable>
            </div>
          </section>
        </template>

        <!-- people -->
        <template v-else-if="tab === 'people'">
          <UiSecret v-if="minted" :secret="minted.password" :title="$t('كلمة السر بتتعرض مرة واحدة')" :text="$t('ادّيها لـ«{0}» بنفسك. هيغيّرها أول ما يدخل من {1}', [minted.username, consoleLink])" @acknowledge="minted = null" />
          <div class="row"><div class="grow"></div><UiButton variant="primary" icon="plus" @click="person.open = true">{{ $t('مندوب جديد') }}</UiButton></div>
          <section class="panel">
            <div class="panel-body flush">
              <UiTable :columns="peopleCols" :rows="people" row-key="id">
                <template #cell-name="{ row }"><span class="stack" style="gap:0"><strong>{{ row.name }}</strong><span class="caption t-3 mono ltr" style="text-align:start">{{ row.username }}</span></span></template>
                <template #cell-role="{ row }">{{ row.role === 'manager' ? $t('مدير') : $t('مندوب') }}</template>
                <template #cell-status="{ row }"><UiStatus :status="row.status" /></template>
                <template #cell-act="{ row }">
                  <span v-if="row.id !== me.user.id" class="row" style="gap:4px">
                    <UiButton size="sm" variant="ghost" @click="resetPerson(row)">{{ $t('كلمة سر جديدة') }}</UiButton>
                    <UiButton size="sm" variant="ghost" @click="togglePerson(row)">{{ row.status === 'active' ? $t('وقّف') : $t('شغّل') }}</UiButton>
                  </span>
                </template>
              </UiTable>
            </div>
          </section>
        </template>

        <!-- settings -->
        <template v-else-if="tab === 'settings'">
          <section class="ml-card">
            <UiField :label="$t('اسم المول')" v-slot="x"><UiInput :id="x.id" v-model="cfg.name" /></UiField>
            <div class="form-grid">
              <UiField :label="$t('التليفون')" v-slot="x"><UiInput :id="x.id" v-model="cfg.phone" dir="ltr" inputmode="tel" /></UiField>
              <UiField :label="$t('العنوان')" v-slot="x"><UiInput :id="x.id" v-model="cfg.address" /></UiField>
            </div>
            <div class="form-grid">
              <UiField :label="$t('رسوم التوصيل')" v-slot="x"><UiInput :id="x.id" v-model="cfg.delivery_fee" dir="ltr" inputmode="decimal" /></UiField>
              <UiField :label="$t('مجاني لو الطلب فوق')" :hint="$t('فاضي = مفيش توصيل مجاني')" v-slot="x"><UiInput :id="x.id" v-model="cfg.free_over" dir="ltr" inputmode="decimal" /></UiField>
            </div>
            <div class="form-grid">
              <UiField :label="$t('أقل طلب')" v-slot="x"><UiInput :id="x.id" v-model="cfg.min_order" dir="ltr" inputmode="decimal" /></UiField>
              <UiField :label="$t('وقت التوصيل المتوقع (دقيقة)')" v-slot="x"><UiInput :id="x.id" v-model="cfg.eta_minutes" dir="ltr" inputmode="numeric" /></UiField>
            </div>
            <UiSwitch v-model="cfg.accepting" :label="$t('بيستقبل طلبات دلوقتي')" />
            <p class="caption t-3">{{ $t('صفحة العملاء:') }} <a class="mono ltr t-brand" :href="shopLink" target="_blank" rel="noopener">{{ shopLink }}</a></p>
            <UiButton variant="primary" class="self-start" :loading="busy === 'cfg'" @click="saveCfg">{{ $t('حفظ') }}</UiButton>
          </section>
        </template>
      </main>

      <UiDrawer :open="person.open" :title="$t('مندوب جديد')" @close="person.open = false">
        <div class="stack">
          <UiField :label="$t('الاسم')" v-slot="x"><UiInput :id="x.id" v-model="person.name" /></UiField>
          <UiField :label="$t('اسم الدخول')" v-slot="x"><UiInput :id="x.id" v-model="person.username" dir="ltr" mono /></UiField>
          <UiField :label="$t('الموبايل')" v-slot="x"><UiInput :id="x.id" v-model="person.phone" dir="ltr" inputmode="tel" /></UiField>
          <UiField :label="$t('الدور')" v-slot="x"><UiSelect :id="x.id" v-model="person.role" :options="[{ value: 'courier', label: $t('مندوب') }, { value: 'manager', label: $t('مدير') }]" /></UiField>
        </div>
        <template #footer>
          <UiButton variant="primary" :loading="busy === 'person'" :disabled="person.name.trim().length < 2 || !/^[a-z0-9._-]{3,}$/.test(person.username.trim().toLowerCase())" @click="addPerson">{{ $t('ضيف') }}</UiButton>
          <UiButton variant="ghost" @click="person.open = false">{{ $t('إلغاء') }}</UiButton>
        </template>
      </UiDrawer>
    </template>
  </div>
</template>
<script setup lang="ts">
import { computed, onMounted, reactive, ref, watch } from 'vue';
import { useRoute } from 'vue-router';
import { UiAlert, UiBadge, UiButton, UiDrawer, UiEmpty, UiField, UiInput, UiSecret, UiSelect, UiSkeleton, UiStat, UiStatus, UiSwitch, UiTable, UiTabs, confirm, fmtMoney, fmtRel, prompt, toast } from '../ui';
import { t } from '../i18n';
import { applyTheme } from '../theme';
import './mall.css';

/**
 * The mall's own console. Its people are nobody's staff inside any shop, so it has its own door
 * (/api/mall/v1/staff…) and its own cookie; nothing here can read a shop's books. A courier sees the orders
 * that are theirs or ready for the taking; the manager sees everything, the money, the shops and the team.
 */
const route = useRoute();
const state = ref<'boot' | 'login' | 'password' | 'in'>('boot');
const me = ref<any>(null); const error = ref(''); const busy = ref('');
const login = reactive({ mall: String(route.query.mall || ''), username: '', password: '' });
const pw = reactive({ current: '', next: '' });
const tab = ref('orders'); const filter = ref('open');
const orders = ref<any[]>([]); const couriers = ref<any[]>([]); const money_ = ref<any>(null); const stores = ref<any[]>([]); const people = ref<any[]>([]);
const invite = ref(''); const minted = ref<any>(null);
const person = reactive({ open: false, name: '', username: '', phone: '', role: 'courier' });
const cfg = reactive<any>({});

const isManager = computed(() => me.value?.user.role === 'manager');
const tabs = [{ key: 'orders', label: t('الطلبات') }, { key: 'money', label: t('الفلوس') }, { key: 'stores', label: t('المحلات') }, { key: 'people', label: t('الفريق') }, { key: 'settings', label: t('الإعدادات') }];
const FILTERS = [{ key: 'open', label: t('شغّالة') }, { key: 'ready', label: t('جاهزة') }, { key: 'delivered', label: t('اتسلّمت') }, { key: 'cancelled', label: t('اتلغت') }];
const STATUS: Record<string, string> = { placed: t('جديد'), preparing: t('المحلات بتجهّز'), ready: t('جاهز للّم'), out_for_delivery: t('في الطريق'), delivered: t('اتسلّم'), cancelled: t('اتلغى') };
const TONE: Record<string, any> = { placed: 'warning', preparing: 'info', ready: 'primary', out_for_delivery: 'accent', delivered: 'success', cancelled: 'neutral' };
const PSTATUS: Record<string, string> = { placed: t('لسه'), confirmed: t('أكّد'), preparing: t('بيجهّز'), ready: t('جاهز'), completed: t('اتسلّم'), cancelled: t('لغاه') };
const PTONE: Record<string, any> = { placed: 'warning', ready: 'primary', completed: 'success', cancelled: 'danger' };
const MSTATUS: Record<string, string> = { invited: t('مستني موافقته'), active: t('عضو'), declined: t('رفض'), left: t('خرج'), removed: t('اتشال') };
const MTONE: Record<string, any> = { invited: 'info', active: 'success', declined: 'neutral', left: 'neutral', removed: 'neutral' };
const KIND: Record<string, string> = { collected: t('تحصيل'), owed: t('مستحق لمحل'), paid: t('دفع لمحل'), handed_in: t('توريد مندوب'), fee: t('رسوم توصيل') };
const KTONE: Record<string, any> = { collected: 'info', owed: 'warning', paid: 'success', handed_in: 'success', fee: 'primary' };
const storeCols = [{ key: 'name', label: t('المحل') }, { key: 'owed', label: t('اتسلّم'), num: true }, { key: 'paid', label: t('اتدفع'), num: true }, { key: 'due', label: t('المستحق'), num: true }, { key: 'act', label: '', width: '90px' }];
const courierCols = [{ key: 'name', label: t('المندوب') }, { key: 'collected', label: t('حصّل'), num: true }, { key: 'holding', label: t('معاه'), num: true }, { key: 'act', label: '', width: '110px' }];
const memberCols = [{ key: 'name', label: t('المحل') }, { key: 'status', label: t('الحالة') }, { key: 'act', label: '', width: '80px' }];
const peopleCols = [{ key: 'name', label: t('الاسم') }, { key: 'role', label: t('الدور'), width: '90px' }, { key: 'status', label: t('الحالة'), width: '110px' }, { key: 'act', label: '', width: '220px' }];

const money = (n: number) => fmtMoney(Number(n) || 0, me.value?.mall.currency || 'EGP');
const sum = (list: any[], k: string) => list.reduce((n, x) => n + Number(x[k] || 0), 0);
const shopLink = computed(() => `${location.origin}/mall/${me.value?.mall.slug}`);
const consoleLink = computed(() => `${location.origin}/mall-staff?mall=${encodeURIComponent(me.value?.mall.slug || '')}`);
function addressText(a: any) { return [a?.area, a?.street, a?.building && t('عمارة {0}', [a.building]), a?.floor && t('دور {0}', [a.floor]), a?.landmark].filter(Boolean).join('، '); }

async function call(path: string, body?: any) {
  const r = await fetch(`/api/mall/v1${path}`, { method: body === undefined ? 'GET' : 'POST', credentials: 'same-origin', headers: body === undefined ? {} : { 'content-type': 'application/json' }, body: body === undefined ? undefined : JSON.stringify(body) });
  const data = await r.json().catch(() => ({}));
  if (r.status === 401 && !path.endsWith('/login')) { state.value = 'login'; me.value = null; throw new Error(data?.message_ar || t('سجّل الدخول تاني')); }
  if (r.status === 403 && data?.error === 'password_change_required') { state.value = 'password'; throw new Error(data.message_ar); }
  if (!r.ok) throw new Error(data?.message_ar || data?.message || `HTTP ${r.status}`);
  return data;
}
const put = async (path: string, body: any) => {
  const r = await fetch(`/api/mall/v1${path}`, { method: 'PUT', credentials: 'same-origin', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) });
  const data = await r.json().catch(() => ({}));
  if (!r.ok) throw new Error(data?.message_ar || data?.message || `HTTP ${r.status}`);
  return data;
};

async function boot() {
  try {
    me.value = await call('/staff/me');
    if (me.value.user.must_change_password) { state.value = 'password'; return; }
    state.value = 'in'; document.title = me.value.mall.name;
    Object.assign(cfg, { ...me.value.mall, phone: me.value.mall.phone || '', address: me.value.mall.address || '', free_over: me.value.mall.free_over ?? '' });
    await loadTab();
  } catch { if (state.value === 'boot') state.value = 'login'; }
}
async function doLogin() {
  busy.value = 'login'; error.value = '';
  try { await call('/staff/login', { mall: login.mall.trim(), username: login.username.trim(), password: login.password }); login.password = ''; await boot(); }
  catch (e: any) { error.value = e.message; } finally { busy.value = ''; }
}
async function changePassword() {
  busy.value = 'pw'; error.value = '';
  try { await call('/staff/password', { current: pw.current, next: pw.next }); pw.current = ''; pw.next = ''; await boot(); }
  catch (e: any) { error.value = e.message; } finally { busy.value = ''; }
}
async function logout() { await call('/staff/logout', {}).catch(() => undefined); me.value = null; state.value = 'login'; }

async function loadTab() {
  busy.value = 'load';
  try {
    if (tab.value === 'orders') {
      orders.value = (await call(`/staff/orders?status=${filter.value}`)).items;
      if (isManager.value) couriers.value = (await call('/staff/people')).items.filter((p: any) => p.role === 'courier' && p.status === 'active');
    }
    if (tab.value === 'money') money_.value = await call('/staff/money');
    if (tab.value === 'stores') stores.value = (await call('/staff/stores')).items;
    if (tab.value === 'people') people.value = (await call('/staff/people')).items;
  } catch (e: any) { toast.error(e.message); } finally { busy.value = ''; }
}
watch(tab, loadTab);

async function assign(o: any, courierId: string) {
  try { await call(`/staff/orders/${o.id}/assign`, { courier_id: courierId || null }); await loadTab(); } catch (e: any) { toast.error(e.message); }
}
async function act(o: any, what: 'out') {
  busy.value = o.id;
  try { await call(`/staff/orders/${o.id}/${what}`, {}); await loadTab(); } catch (e: any) { toast.error(e.message); } finally { busy.value = ''; }
}
async function deliver(o: any) {
  if (!(await confirm({ title: t('العميل استلم ودفع؟'), message: t('استلمت منه {0} كاش. المبلغ ده بيتسجّل عليك لحد ما تورّده للمول.', [money(o.total)]), confirmLabel: t('أيوه، اتسلّم') }))) return;
  busy.value = o.id;
  try { await call(`/staff/orders/${o.id}/deliver`, {}); toast.success(t('اتسلّم')); await loadTab(); } catch (e: any) { toast.error(e.message); } finally { busy.value = ''; }
}
async function fail(o: any) {
  const reason = await prompt({ title: t('إلغاء {0}', [o.code]), label: t('السبب'), placeholder: t('مثلاً: العميل رفض الاستلام'), danger: true });
  if (!reason) return;
  busy.value = o.id + 'x';
  try { await call(`/staff/orders/${o.id}/fail`, { reason }); toast.success(t('اتلغى، والبضاعة رجعت للمحلات')); await loadTab(); } catch (e: any) { toast.error(e.message); } finally { busy.value = ''; }
}
async function askAmount(title: string, max: number) {
  const v = await prompt({ title, label: t('المبلغ (بحد أقصى {0})', [money(max)]), placeholder: String(max) });
  if (v === null) return null;
  const n = Number(String(v).replace(/[^\d.]/g, '') || max);
  return n > 0 ? n : null;
}
async function payStore(row: any) {
  const n = await askAmount(t('دفع لـ«{0}»', [row.name]), row.due); if (!n) return;
  try { await call('/staff/money/pay-store', { tenant_id: row.tenant_id, amount: n }); toast.success(t('اتسجّل')); await loadTab(); } catch (e: any) { toast.error(e.message); }
}
async function handIn(row: any) {
  const n = await askAmount(t('استلام كاش من {0}', [row.name]), row.holding); if (!n) return;
  try { await call('/staff/money/hand-in', { courier_id: row.id, amount: n }); toast.success(t('اتسجّل')); await loadTab(); } catch (e: any) { toast.error(e.message); }
}
async function sendInvite() {
  busy.value = 'invite';
  try { const r = await call('/staff/stores', { store: invite.value.trim() }); toast.success(t('الدعوة اتبعتت لـ«{0}»', [r.name])); invite.value = ''; await loadTab(); }
  catch (e: any) { toast.error(e.message); } finally { busy.value = ''; }
}
async function removeStore(row: any) {
  if (!(await confirm({ title: t('تشيل «{0}» من المول؟', [row.name]), message: t('منتجاته هتختفي فورًا. اللي ليه من فلوس بيفضل مستحق.'), danger: true }))) return;
  try { await call(`/staff/stores/${row.tenant_id}/remove`, {}); await loadTab(); } catch (e: any) { toast.error(e.message); }
}
async function addPerson() {
  busy.value = 'person';
  try {
    const r = await call('/staff/people', { name: person.name.trim(), username: person.username.trim().toLowerCase(), phone: person.phone.trim() || null, role: person.role });
    minted.value = { username: r.username, password: r.temp_password };
    Object.assign(person, { open: false, name: '', username: '', phone: '', role: 'courier' }); await loadTab();
  } catch (e: any) { toast.error(e.message); } finally { busy.value = ''; }
}
async function resetPerson(row: any) {
  if (!(await confirm({ title: t('كلمة سر جديدة لـ«{0}»؟', [row.name]), message: t('هيخرج من أي جهاز داخل منه.') }))) return;
  try { const r = await call(`/staff/people/${row.id}/reset`, {}); minted.value = { username: row.username, password: r.temp_password }; } catch (e: any) { toast.error(e.message); }
}
async function togglePerson(row: any) {
  try { await call(`/staff/people/${row.id}/status`, { status: row.status === 'active' ? 'disabled' : 'active' }); await loadTab(); } catch (e: any) { toast.error(e.message); }
}
async function saveCfg() {
  busy.value = 'cfg';
  try {
    await put('/staff/settings', {
      name: String(cfg.name).trim(), phone: String(cfg.phone || '').trim() || null, address: String(cfg.address || '').trim() || null,
      delivery_fee: Number(cfg.delivery_fee) || 0, free_over: cfg.free_over === '' || cfg.free_over === null ? null : Number(cfg.free_over),
      min_order: Number(cfg.min_order) || 0, eta_minutes: Number(cfg.eta_minutes) || 60, accepting: !!cfg.accepting,
    });
    toast.success(t('اتحفظ')); me.value = await call('/staff/me');
  } catch (e: any) { toast.error(e.message); } finally { busy.value = ''; }
}
onMounted(() => { applyTheme({ mode: 'light' }, false); boot(); });
</script>
