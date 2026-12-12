<template>
  <div class="pos" :data-pos="layout">
    <UiSkeleton v-if="!boot" :lines="8" />

    <!-- nothing to sell from yet -->
    <div v-else-if="!boot.registers.length" class="pos-gate">
      <UiEmpty icon="cash" :title="$t('مفيش نقطة بيع')" :text="$t('ضيف نقطة بيع للفرع من صفحة «الفروع والمخازن»، وبعدين افتح الكاشير.')" />
      <UiButton @click="$router.push('/branches')">{{ $t('الفروع والمخازن') }}</UiButton>
    </div>

    <!-- pick the till this browser is sitting at -->
    <div v-else-if="!registerId" class="pos-gate">
      <h1>{{ $t('إنت على أنهي نقطة بيع؟') }}</h1>
      <p class="t-2 sm">{{ $t('هنفتكرها على الجهاز ده، فمش هتختار تاني كل مرة.') }}</p>
      <div class="pos-picks">
        <button v-for="r in boot.registers" :key="r.id" type="button" class="pick" @click="pickRegister(r.id)">
          <strong>{{ r.name }}</strong>
          <span class="caption t-3">{{ r.branch_name }} · <span class="mono ltr">{{ r.code }}</span></span>
          <span v-if="r.open_shifts" class="caption t-bad">{{ $t('عليها وردية مفتوحة') }}</span>
        </button>
      </div>
      <UiButton variant="ghost" @click="$router.push('/')">{{ $t('رجوع') }}</UiButton>
    </div>

    <!-- the drawer has to be open before anything is sold -->
    <div v-else-if="needShift" class="pos-gate">
      <h1>{{ $t('افتح الوردية') }}</h1>
      <p class="t-2 sm">{{ $t('اكتب الفلوس اللي في الدرج دلوقتي. ده اللي هنحاسب عليه آخر اليوم.') }}</p>
      <div class="stack" style="max-width:320px;width:100%">
        <UiField :label="$t('الرصيد الافتتاحي')" v-slot="x"><UiInput :id="x.id" v-model.number="openFloat" type="number" min="0" step="0.25" autofocus @enter="doOpenShift" /></UiField>
        <UiButton variant="primary" :loading="busy" block @click="doOpenShift">{{ $t('ابدأ الوردية') }}</UiButton>
        <UiButton variant="ghost" @click="registerId = ''">{{ $t('غيّر نقطة البيع') }}</UiButton>
      </div>
    </div>

    <template v-else>
      <header class="pos-head">
        <button type="button" class="pos-exit" :aria-label="$t('خروج من الكاشير')" :title="$t('خروج من الكاشير')" @click="leave"><UiIcon name="logout" :size="18" /></button>
        <strong class="pos-store">{{ me?.tenant.name }}</strong>
        <span class="caption t-3 hide-sm">{{ registerName }} · {{ boot.user.name }}</span>
        <div class="grow"></div>
        <button v-if="boot.parked.length" type="button" class="pos-chip" @click="parkOpen = true">
          <UiIcon name="pause" :size="14" />{{ $t('معلّق') }} <span class="num">{{ boot.parked.length }}</span>
        </button>
        <span v-if="shift" class="pos-chip"><UiIcon name="clock" :size="14" />{{ $t('الوردية') }} <span class="num">{{ elapsed }}</span></span>
        <button v-if="can('pos.return')" type="button" class="pos-chip" @click="openReturn"><UiIcon name="refresh" :size="14" />{{ $t('مرتجع') }}</button>
        <button v-if="drawerReady() && can('cash.move')" type="button" class="pos-chip" @click="noSaleDrawer"><UiIcon name="wallet" :size="14" />{{ $t('افتح الدرج') }}</button>
        <button v-if="hasModule('customer_display')" type="button" class="pos-chip hide-sm" @click="openDisplay"><UiIcon name="laptop" :size="14" />{{ $t('شاشة العميل') }}</button>
        <button v-if="till.enabled" type="button" class="pos-chip" :class="offline ? 'bad' : till.queued ? 'warn' : ''" @click="offlineOpen = true">
          <UiIcon :name="offline ? (desk ? 'alert' : 'wifi_off') : till.syncing ? 'refresh' : (desk ? 'check' : 'wifi')" :size="14" />
          <span class="hide-sm">{{ offline ? (desk ? $t('النظام مش بيرد') : $t('من غير نت')) : till.queued ? $t('بيرفع') : (desk ? $t('شغال') : $t('متصل')) }}</span>
          <span v-if="till.queued" class="num">{{ till.queued }}</span>
        </button>
      </header>

      <UiAlert v-if="quickProp && devices.printer === 'browser'" tone="warning" class="pos-printer-note">
        {{ $t('الطابعة لسه مش متظبطة على الجهاز ده، فكل فاتورة هتفتح شباك طباعة. ظبّطها مرة واحدة وهتطبع على طول من غير ما تدوس حاجة.') }}
        <router-link to="/settings/printing" class="pos-printer-link">{{ $t('ظبّط الطابعة') }}</router-link>
      </UiAlert>
      <component
        :is="layoutComp" :cart="cart.state" :totals="cart.totals.value" :paid="cart.paid.value" :remaining="cart.remaining.value" :change="cart.change.value"
        :boot="boot" :currency="currency" :results="results" :searching="searching" :categories="categories" :busy="busy" :last-added="lastAdded"
        @scan="onScan" @search="(q: string, c: string | null) => onSearch(q, c)" @add="(p: any, q: number) => addItem(p, q, true)" @select="(i: number) => (cart.state.selected = i)"
        @qty="(p: any) => cart.setQty(p.i, p.qty)" @remove="cart.remove" @pay="payWith" @amount="setAmount"
        @customer="customerOpen = true" @discount="openDiscount" @offer="openOffer" @park="park" @complete="complete" @clear="askClear"
        :quick="quickProp" @quick="onQuickKey" @quick-dept="moveDept"
      />

      <footer v-if="layout === 'scan' || quickProp" class="pos-foot">
        <span v-for="(k, i) in (quickProp ? quickLegend : keyLegend)" :key="k.key + i" class="pos-key-hint"><kbd class="pos-kbd">{{ k.key }}</kbd>{{ k.label }}</span>
        <div class="grow"></div>
        <span class="caption">{{ $t('المخزن') }}: {{ registerName }}</span>
      </footer>
    </template>

    <!-- ===== customer ===== -->
    <UiModal :open="customerOpen" :title="$t('العميل')" size="sm" @close="customerOpen = false">
      <div class="stack">
        <UiInput v-model="customerQ" icon="search" :placeholder="$t('اسم أو تليفون')" autofocus @enter="findCustomers" />
        <div v-if="cart.state.customer" class="row between sm">
          <span><strong>{{ cart.state.customer.name }}</strong> <span class="caption t-3 mono ltr">{{ cart.state.customer.phone }}</span></span>
          <UiButton size="sm" variant="ghost" @click="cart.state.customer = null; dropOffer()">{{ $t('شيل العميل') }}</UiButton>
        </div>
        <div v-for="c in customerHits" :key="c.id" class="p-row pick-row" role="button" tabindex="0" @click="pickCustomer(c)" @keydown.enter="pickCustomer(c)">
          <span class="grow"><strong class="sm">{{ c.name }}</strong><br><span class="caption t-3 mono ltr">{{ c.phone || '—' }}</span></span>
          <span v-if="Number(c.balance) > 0" class="caption t-bad">{{ $t('عليه {0}', [fmtMoney(c.balance, currency)]) }}</span>
        </div>
        <UiButton v-if="can('customer.manage') && customerQ.trim()" icon="plus" @click="quickCustomer">{{ $t('عميل جديد باسم «{0}»', [customerQ.trim()]) }}</UiButton>
      </div>
    </UiModal>

    <!-- ===== discount ===== -->
    <UiModal :open="discountOpen" :title="$t('خصم على الفاتورة')" size="sm" @close="discountOpen = false">
      <div class="stack">
        <div class="form-grid">
          <UiField :label="$t('نسبة %')" v-slot="x"><UiInput :id="x.id" v-model.number="discountForm.pct" type="number" min="0" max="100" autofocus /></UiField>
          <UiField :label="$t('أو مبلغ')" v-slot="x"><UiInput :id="x.id" v-model.number="discountForm.amount" type="number" min="0" /></UiField>
        </div>
        <UiField :label="$t('السبب')" v-slot="x"><UiInput :id="x.id" v-model="discountForm.reason" :placeholder="$t('مثال: عميل دائم')" /></UiField>
        <p class="caption t-3">{{ $t('المسموح لك لحد {0}%. فوق كده محتاج موافقة مدير.', [boot?.settings.max_discount_pct]) }}</p>
      </div>
      <template #footer>
        <UiButton variant="primary" @click="applyDiscount">{{ $t('طبّق') }}</UiButton>
        <UiButton variant="ghost" @click="clearDiscount">{{ $t('شيل الخصم') }}</UiButton>
      </template>
    </UiModal>

    <!-- ===== the shop's own offers: tier, coupon, points ===== -->
    <UiModal :open="offerOpen" :title="$t('عروض وخصومات')" size="sm" @close="offerOpen = false">
      <div class="stack">
        <div v-if="!cart.state.customer" class="row between sm">
          <span class="t-2">{{ $t('الكوبون والنقط بيتحسبوا على عميل.') }}</span>
          <UiButton size="sm" @click="offerOpen = false; customerOpen = true">{{ $t('اختار العميل') }}</UiButton>
        </div>
        <div v-else-if="offerCustomer" class="offer-who">
          <strong>{{ cart.state.customer.name }}</strong>
          <span v-if="offerCustomer.tier_name" class="pos-chip">{{ offerCustomer.tier_name }}<template v-if="offerCustomer.tier_pct"> · {{ offerCustomer.tier_pct }}%</template></span>
          <span class="caption t-3">{{ $t('رصيده {0} نقطة = {1}', [offerCustomer.points, fmtMoney(offerCustomer.points_value, currency)]) }}</span>
        </div>

        <UiField :label="$t('كود الكوبون')" v-slot="x">
          <UiInput :id="x.id" v-model="offerForm.code" class="ltr" :placeholder="$t('مثال: WELCOME')" autofocus @enter="applyOffer" />
        </UiField>

        <template v-if="offerCustomer && offerCustomer.points > 0">
          <UiField :label="$t('استبدال نقط')" v-slot="x">
            <UiInput :id="x.id" v-model.number="offerForm.points" type="number" min="0" :max="offerCustomer.points" step="1" @enter="applyOffer" />
          </UiField>
          <div class="row sm-gap">
            <UiButton size="sm" variant="ghost" @click="offerForm.points = offerCustomer.points">{{ $t('كل النقط') }}</UiButton>
            <UiButton size="sm" variant="ghost" @click="offerForm.points = 0">{{ $t('من غير نقط') }}</UiButton>
            <span class="caption t-3">{{ $t('أقل استبدال {0} نقطة، وأقصى {1}% من الفاتورة', [offerCustomer.min_redeem, offerCustomer.max_redeem_pct]) }}</span>
          </div>
        </template>

        <div v-if="cart.state.offer.allowance?.total" class="offer-now">
          <span class="grow">{{ cart.state.offer.allowance.text }}</span>
          <strong class="num t-ok">−{{ fmtMoney(cart.state.offer.allowance.total, currency) }}</strong>
        </div>
      </div>
      <template #footer>
        <UiButton variant="primary" :loading="offerBusy" @click="applyOffer">{{ $t('طبّق') }}</UiButton>
        <UiButton variant="ghost" @click="dropOffer">{{ $t('شيل العرض') }}</UiButton>
      </template>
    </UiModal>

    <!-- ===== manager authorisation ===== -->
    <UiModal :open="!!authAsk" :title="$t('موافقة مدير')" size="sm" locked @close="authAsk = null">
      <div class="stack">
        <p class="sm t-2">{{ authAsk?.message }}</p>
        <UiField :label="$t('اسم المستخدم')" v-slot="x"><UiInput :id="x.id" v-model="authForm.username" autocomplete="off" autofocus /></UiField>
        <UiField :label="$t('كلمة المرور')" v-slot="x"><UiInput :id="x.id" v-model="authForm.password" type="password" autocomplete="off" @enter="doAuthorize" /></UiField>
      </div>
      <template #footer>
        <UiButton variant="primary" :loading="busy" @click="doAuthorize">{{ $t('موافقة') }}</UiButton>
        <UiButton variant="ghost" @click="authAsk = null">{{ $t('إلغاء') }}</UiButton>
      </template>
    </UiModal>

    <!-- ===== parked baskets ===== -->
    <!-- the line, in the cashier's own words -->
    <UiDrawer :open="offlineOpen" :title="desk ? $t('لو النظام وقف لحظة') : $t('الشغل من غير نت')" width="520px" @close="offlineOpen = false">
      <div class="stack lg">
        <!-- on the Windows program the system is on this PC: «offline» there means it is restarting, and the internet has nothing to do with it -->
        <UiAlert v-if="desk" :tone="offline ? 'warning' : 'success'" :title="offline ? $t('النظام مش بيرد دلوقتي') : $t('النظام شغال')">
          {{ offline
            ? $t('الكاشير شغال من النسخة المحفوظة على الجهاز. البيع كاش أو كارت بس، من غير عروض ولا نقط ولا آجل، وكل فاتورة بتتحفظ وتتسجّل لوحدها أول ما النظام يرجع.')
            : $t('كل فاتورة بتتسجّل على طول. النت مش لازم للبيع.') }}
        </UiAlert>
        <UiAlert v-else :tone="offline ? 'warning' : 'success'" :title="offline ? $t('مفيش اتصال بالسيرفر') : $t('متصل')">
          {{ offline
            ? $t('الكاشير شغال من النسخة المحفوظة على الجهاز. البيع كاش أو كارت بس — من غير عروض ولا نقط ولا آجل — وكل فاتورة بتتحفظ وتترفع لوحدها أول ما النت يرجع.')
            : $t('كل حاجة بتروح للسيرفر على طول.') }}
        </UiAlert>
        <div class="grid auto-2">
          <UiStat :label="$t('أصناف محفوظة')" :value="fmtNum(till.items)" icon="box" :tone="till.items ? 'primary' : 'danger'" />
          <UiStat :label="$t('مستني الرفع')" :value="fmtNum(till.queued)" icon="upload" :tone="till.queued ? 'warning' : 'success'" />
        </div>
        <p class="caption t-3">
          {{ till.taken_at ? $t('آخر نسخة من الكتالوج: {0}', [fmtDate(till.taken_at, true)]) : $t('لسه مفيش نسخة محفوظة على الجهاز ده.') }}
          <template v-if="till.lastSync"><br>{{ $t('آخر رفع: {0}', [fmtDate(till.lastSync, true)]) }}</template>
        </p>
        <div class="row wrap">
          <UiButton variant="primary" icon="download" :loading="pulling" :disabled="offline" @click="refreshSnapshot">
            {{ pulling ? $t('بينزّل {0}…', [pulled]) : $t('نزّل نسخة جديدة') }}
          </UiButton>
          <UiButton icon="upload" :loading="till.syncing" :disabled="!till.queued || offline" @click="syncNow">{{ $t('ارفع اللي مستني') }}</UiButton>
        </div>
        <section v-if="pending.length" class="panel">
          <div class="panel-head"><h2>{{ $t('مستني') }}</h2></div>
          <div class="panel-body flush">
            <div v-for="a in pending" :key="a.client_id" class="p-row">
              <span class="stack grow" style="gap:0;min-width:0">
                <strong class="sm">{{ ACTION_AR[a.kind] || a.kind }}<template v-if="a.local?.total"> · {{ fmtMoney(a.local.total, currency) }}</template></strong>
                <span class="caption t-3">{{ fmtDate(a.at, true) }}<template v-if="a.last_error"> · <span class="t-bad">{{ a.last_error }}</span></template></span>
              </span>
              <UiButton v-if="a.local" size="sm" variant="ghost" icon="printer" :aria-label="$t('طباعة')" @click="printLocal(a)" />
              <UiButton v-if="a.last_error" size="sm" variant="ghost" icon="trash" :aria-label="$t('شيلها')" @click="forgetOne(a)" />
            </div>
          </div>
        </section>
      </div>
    </UiDrawer>

    <UiModal :open="parkOpen" :title="$t('الفواتير المعلّقة')" @close="parkOpen = false">
      <div class="stack sm-gap">
        <UiEmpty v-if="!boot?.parked.length" icon="pause" :title="$t('مفيش فواتير معلّقة')" />
        <div v-for="p in boot?.parked || []" :key="p.id" class="p-row">
          <span class="grow"><strong class="sm">{{ p.park_label || p.customer_label || p.code }}</strong><br><span class="caption t-3 mono ltr">{{ p.code }} · {{ fmtRel(p.created_at) }}</span></span>
          <span class="num">{{ fmtMoney(p.total, currency) }}</span>
          <UiButton size="sm" @click="resume(p)">{{ $t('كمّل') }}</UiButton>
          <UiButton size="sm" variant="ghost" icon="trash" :aria-label="$t('حذف')" @click="dropParked(p)" />
        </div>
      </div>
    </UiModal>

    <!-- ===== serial picker ===== -->
    <ModifierPicker :open="!!choiceAsk" :title="choiceAsk?.item.name || ''" :groups="choiceAsk?.groups || []" :packs="choiceAsk?.packs || []" :base-unit="choiceAsk?.base_unit" :base-price="Number(choiceAsk?.item.price || 0)" :currency="currency" with-qty with-note
                    :decimal-qty="!!choiceAsk?.weigh" :unit-label="choiceAsk?.item.unit_label" :max-qty="choiceAsk?.max ?? null" :note-placeholder="notePlaceholder"
                    @close="choiceAsk = null" @confirm="applyChoices" />
    <PayQr :open="qrOpen" :amount="qrAmount" @close="qrOpen = false" @paid="qrPaid" />
    <DrugAlternatives :product-id="altFor" pickable @close="altFor = null" @pick="pickAlternative" @shortage="logShortage" />
    <UiModal :open="!!serialAsk" :title="$t('اختار الرقم التسلسلي')" size="sm" @close="serialAsk = null">
      <div class="stack sm-gap">
        <p class="caption t-3">{{ $t('محتاج {0} رقم. امسح الـ IMEI أو السيريال اللي على العلبة، أو علّم عليه من القايمة.', [serialAsk?.need]) }}</p>
        <label v-if="serialAsk?.options.length" class="serial-scan" data-scan>
          <UiIcon name="barcode" :size="20" />
          <input ref="serialBox" v-model="serialText" type="text" dir="ltr" autocomplete="off" :aria-label="$t('امسح الرقم التسلسلي')" :placeholder="$t('امسح هنا…')" @keydown.enter.prevent.stop="scanSerial" />
        </label>
        <label v-for="s in serialAsk?.options || []" :key="s.id" class="perm" :class="{ on: serialPick.includes(s.serial) }">
          <input type="checkbox" :value="s.serial" v-model="serialPick" />
          <span class="mono ltr">{{ s.serial }}</span>
        </label>
        <UiEmpty v-if="!serialAsk?.options.length" icon="hash" :title="$t('مفيش أرقام متاحة في المخزن')" />
      </div>
      <template #footer><UiButton variant="primary" :disabled="serialPick.length !== serialAsk?.need" @click="applySerials">{{ $t('تمام') }}</UiButton></template>
    </UiModal>

    <!-- ===== return ===== -->
    <UiModal :open="returnOpen" :title="$t('مرتجع')" size="lg" @close="returnOpen = false">
      <div class="stack">
        <div class="hstack">
          <UiInput v-model="returnCode" icon="search" class="grow" data-scan :placeholder="$t('رقم الفاتورة أو امسح الإيصال')" autofocus @enter="findSale" />
          <UiButton :loading="busy" @click="findSale">{{ $t('دوّر') }}</UiButton>
        </div>
        <template v-if="returnSale">
          <div class="row between sm"><span><strong class="mono ltr">{{ returnSale.sale.code }}</strong> · {{ fmtDate(returnSale.sale.completed_at, true) }}</span><span class="num">{{ fmtMoney(returnSale.sale.total, currency) }}</span></div>
          <div v-for="l in returnSale.lines" :key="l.id" class="p-row">
            <span class="grow"><strong class="sm">{{ l.name }}</strong><br><span class="caption t-3">{{ $t('اتباع {0}', [fmtNum(l.qty, 3)]) }}<template v-if="Number(l.returned_qty) > 0"> · {{ $t('راجع منها {0}', [fmtNum(l.returned_qty, 3)]) }}</template></span></span>
            <label class="qty"><span class="sr-only">{{ $t('الكمية') }}</span>
              <input class="ui-control mono" type="number" min="0" :max="Number(l.qty) - Number(l.returned_qty)" step="0.001" v-model.number="returnQty[l.id]" />
            </label>
            <label class="perm"><input type="checkbox" v-model="returnDamaged[l.id]" /><span class="caption">{{ $t('تالف') }}</span></label>
          </div>
          <div class="row between"><strong>{{ $t('المبلغ المرتجع') }}</strong><strong class="num">{{ fmtMoney(returnTotal, currency) }}</strong></div>
          <UiField :label="$t('طريقة الرد')" v-slot="x"><UiSelect :id="x.id" v-model="returnMethod" :options="refundOptions" /></UiField>
          <UiField :label="$t('السبب')" v-slot="x"><UiInput :id="x.id" v-model="returnReason" :placeholder="$t('مثال: المقاس مش مظبوط')" /></UiField>
        </template>
      </div>
      <template #footer v-if="returnSale">
        <UiButton variant="primary" :loading="busy" :disabled="returnTotal <= 0" @click="doReturn">{{ $t('ارجاع {0}', [fmtMoney(returnTotal, currency)]) }}</UiButton>
        <UiButton variant="ghost" @click="returnOpen = false">{{ $t('إلغاء') }}</UiButton>
      </template>
    </UiModal>

    <!-- ===== done ===== -->
    <UiModal :open="!!done" :title="$t('تمت الفاتورة')" size="sm" locked @close="done = null">
      <div class="stack done-box">
        <span class="done-total num">{{ fmtMoney(done?.total, currency) }}</span>
        <span v-if="Number(done?.change_given) > 0" class="done-change">{{ $t('الباقي للعميل') }} <strong class="num">{{ fmtMoney(done?.change_given, currency) }}</strong></span>
        <span v-if="Number(done?.credit_total) > 0" class="caption t-bad">{{ $t('على الحساب {0}', [fmtMoney(done?.credit_total, currency)]) }}</span>
        <span class="caption t-3 mono ltr">{{ done?.code }}</span>
        <!-- here, under the total, it reads as one line; squeezed in beside the buttons it broke into five -->
        <router-link v-if="support.windows && devices.printer === 'browser'" to="/settings/printing" class="caption pos-setup-printer">{{ $t('ظبّط الطابعة عشان تطبع على طول') }}</router-link>
      </div>
      <template #footer>
        <UiButton variant="primary" icon="receipt" @click="printReceipt(done.id)">{{ $t('طباعة الإيصال') }}</UiButton>
        <UiButton @click="done = null">{{ $t('فاتورة جديدة') }} <kbd class="pos-kbd">Enter</kbd></UiButton>
        <div class="grow"></div>
        <label class="pos-autoprint"><input type="checkbox" v-model="autoPrint" @change="rememberAutoPrint" /><span class="caption">{{ $t('اطبع لوحده') }}</span></label>
      </template>
    </UiModal>
  </div>
</template>

<script setup lang="ts">
import { devices, drawerReady, support } from '../devices';
import { afterSale, openDrawer, printKept, printSale } from '../printing';
import { computed, nextTick, onMounted, onUnmounted, reactive, ref, watch } from 'vue';
import { useRouter } from 'vue-router';
import { UiAlert, UiButton, UiDrawer, UiIcon, UiInput, UiField, UiSelect, UiModal, UiEmpty, UiSkeleton, UiStat, fmtMoney, fmtNum, fmtDate, fmtRel, toast, confirm, prompt } from '../../ui';
import { api, errText, qs } from '../../api';
import { me, can, hasModule } from '../session';
import { t } from '../../i18n';
import { useCart, m2 } from '../pos/cart';
import { canSellOffline, forget, loadLocalState, localSale, localScan, localSearch, newClientId, offline, probe, pullSnapshot, queueAction, queued, sync, till, watchConnection } from '../pos/offline';
import ScanLayout from '../pos/ScanLayout.vue';
import { alternative, cleanScan, latinDigits, watchScans } from '../pos/scanner';
import { looksLikeCode, parseAmount } from '../pos/quick';
import GridLayout from '../pos/GridLayout.vue';
import TouchLayout from '../pos/TouchLayout.vue';
import ModifierPicker from '../components/ModifierPicker.vue';
import DrugAlternatives from '../components/DrugAlternatives.vue';
import PayQr from '../components/PayQr.vue';

const router = useRouter();
const boot = ref<any>(null);
const registerId = ref(localStorage.getItem('ros.pos.register') || '');
const busy = ref(false);
const results = ref<any[]>([]); const searching = ref(false); const categories = ref<any[]>([]);
const lastAdded = ref<{ name: string; code?: string } | null>(null);
const openFloat = ref(0);
const done = ref<any>(null);
const now = ref(Date.now());
// the Windows program: its system is on this PC, so the till never talks about the internet (see the chip and the drawer)
const desk = computed(() => me.value?.edition === 'desktop');
const offlineOpen = ref(false); const pulling = ref(false); const pulled = ref(0); const pending = ref<any[]>([]);
const ACTION_AR: Record<string, string> = { sale: t('فاتورة'), shift_close: t('تقفيل وردية'), cash_move: t('حركة خزنة') };

const cart = useCart(() => boot.value?.tax || { enabled: false, rate: 0, inclusive: true });
const currency = computed(() => boot.value?.currency || me.value?.tenant.currency || 'EGP');
const shift = computed(() => boot.value?.shift || null);
const registerName = computed(() => boot.value?.registers.find((r: any) => r.id === registerId.value)?.name || '');
const needShift = computed(() => !!boot.value && boot.value.modules.includes('cash_register') && boot.value.settings.require_shift && (!shift.value || shift.value.register_id !== registerId.value));
const layout = computed(() => boot.value?.layout || 'scan');
// quick sale is typed, so it is always the scan till: the amount box, the lines and the payment beside them
const layoutComp = computed(() => (quickProp.value ? ScanLayout : ({ scan: ScanLayout, grid: GridLayout, touch: TouchLayout } as any)[layout.value] || ScanLayout));
const elapsed = computed(() => {
  if (!shift.value) return '';
  const s = Math.max(0, Math.floor((now.value - new Date(shift.value.opened_at).getTime()) / 1000));
  return `${String(Math.floor(s / 3600)).padStart(2, '0')}:${String(Math.floor((s % 3600) / 60)).padStart(2, '0')}`;
});
const keyLegend = [
  { key: 'F2', label: t('مسح') }, { key: 'F4', label: t('العميل') }, { key: 'F5', label: t('مرتجع') },
  { key: 'F3', label: t('عروض') }, { key: 'F6', label: t('خصم') }, { key: 'F7', label: t('تعليق') }, { key: 'F8', label: t('كاش') },
  { key: 'Del', label: t('حذف سطر') }, { key: 'Enter', label: t('إنهاء') },
];
const quickLegend = [
  { key: 'Enter', label: t('اقفل واطبع') }, { key: '+', label: t('مبلغ تاني في نفس الفاتورة') }, { key: '↑↓', label: t('القسم') },
  { key: 'F8', label: t('كاش') }, { key: 'F9', label: t('كارت') }, { key: 'F10', label: t('محفظة') }, { key: 'F11', label: t('آجل') },
  { key: 'F4', label: t('العميل') }, { key: 'F6', label: t('خصم') }, { key: 'F5', label: t('مرتجع') }, { key: 'Del', label: t('حذف سطر') }, { key: 'Esc', label: t('إلغاء') },
];

/* ---------- quick sale: an amount and ONE key, and the sale is closed and printed (src/modules/pos/quick.ts) ----------
   Enter closes it paid in cash, F9 by card, F10 by wallet, F11 on the customer's account; «+» puts the amount in and waits for
   another one in the same invoice. A busy counter sells one customer per key press. */
const quickCfg = computed(() => boot.value?.quick || null);
const quickDepts = computed<any[]>(() => (quickCfg.value?.enabled ? (quickCfg.value.departments || []).filter((d: any) => d.variant_id) : []));
const quickMode = ref(false); const quickDept = ref('1'); let quickOpened = false;
/** how the next quick sale is paid: cash, unless F9/F10/F11 said otherwise */
const quickPay = ref<'cash' | 'card' | 'wallet' | 'credit'>('cash');
const quickProp = computed(() => (quickMode.value && quickDepts.value.length ? { depts: quickDepts.value, dept: quickDept.value } : null));
const focusScan = () => nextTick(() => document.querySelector<HTMLInputElement>('[data-pos-scan]')?.focus());
function startQuick(code?: string): boolean {
  if (!quickDepts.value.length) return false;
  quickMode.value = true;
  quickDept.value = code && quickDepts.value.some((d) => d.code === code) ? code : quickDepts.value[0].code;
  focusScan();
  return true;
}
function moveDept(x: number | string) {
  const ds = quickDepts.value; if (!ds.length) return;
  if (typeof x === 'string') { quickDept.value = x; return; }
  const i = Math.max(0, ds.findIndex((d) => d.code === quickDept.value));
  quickDept.value = ds[(i + x + ds.length) % ds.length].code;
}
/**
 * One after the other: an amount typed while the last sale is still on its way (a slow or stopped database can take seconds to say
 * so) waits for that sale to be closed or kept on the PC, and never joins it. The cashier just keeps typing.
 */
let quickTurn: Promise<unknown> = Promise.resolve();
function inTurn(fn: () => Promise<unknown>) { quickTurn = quickTurn.then(fn, fn).catch(() => undefined); return quickTurn; }
const onQuickKey = (text: string, close = true) => inTurn(() => onQuick(text, close));
/** The amount box: Enter (close = true) puts the amount in and closes and prints the sale; «+» (close = false) only puts it in. */
async function onQuick(text: string, close = true) {
  const read = scans?.take();
  const raw = latinDigits(String(text || '').trim());
  if (!raw) { if (close && cart.state.lines.length) await complete(); return; }
  // a barcode scanned into the amount box is a product, never an amount
  if (read?.scanned || looksLikeCode(raw)) return onScan(text);
  if (!(await addQuickAmount(raw))) return;
  if (close) await complete();
}
async function addQuickAmount(raw: string): Promise<boolean> {
  const amount = parseAmount(raw);
  if (amount === null || amount <= 0) { toast.error(t('اكتب المبلغ بالأرقام، زي 300 أو 3*25')); return false; }
  const d = quickDepts.value.find((x) => x.code === quickDept.value) || quickDepts.value[0];
  await addItem({ variant_id: d.variant_id, product_id: d.product_id, name: d.name, unit_label: d.unit_label, allows_decimal: true, unit_price: amount, list_price: 0,
    kind: 'service', track_inventory: false, track_expiry: false, serial_kind: 'none', match: 'quick' }, 1);
  return true;
}
/** Quick sale, one key: what is typed goes in, paid the way that key says, and the sale closes and prints (in its turn). */
function quickKey(method: 'cash' | 'card' | 'wallet' | 'credit') {
  const box = document.querySelector<HTMLInputElement>('[data-pos-scan]');
  const raw = latinDigits(String(box?.value || '').trim());
  // the amount is taken off the box at once, so the next one can be typed while this sale goes
  if (raw && !looksLikeCode(raw) && box) { box.value = ''; box.dispatchEvent(new Event('input')); }
  return inTurn(() => quickFinish(method, raw && !looksLikeCode(raw) ? raw : ''));
}
async function quickFinish(method: 'cash' | 'card' | 'wallet' | 'credit', raw: string) {
  if (raw && !(await addQuickAmount(raw))) return;
  quickPay.value = method;
  // nothing typed yet: the next amount is paid this way
  if (!cart.state.lines.length) return toast.info(t('الفاتورة الجاية: {0}', [METHOD_LABEL[method]]));
  if (method === 'credit' && !cart.state.customer) { customerOpen.value = true; return toast.error(t('البيع الآجل لازم يكون على عميل')); }
  await complete();
}
const METHOD_LABEL: Record<string, string> = { cash: t('كاش'), card: t('كارت'), wallet: t('محفظة'), credit: t('آجل') };
/** After a quick sale: printed, said in a line, and the amount box is ready again (or the usual till, for a one-off). */
function quickDone(total: number, change: number, kept = false) {
  // card, wallet or account is said, so a payment key pressed by mistake is seen at once
  const paid = quickPay.value !== 'cash' ? ` ${METHOD_LABEL[quickPay.value]}` : '';
  const said = change > 0.004 ? t('اتطبعت {0}، والباقي للعميل {1}', [fmtMoney(total, currency.value), fmtMoney(change, currency.value)]) : `${t('اتطبعت {0}', [fmtMoney(total, currency.value)])}${paid}`;
  // kept on the PC while the system did not answer: said so, and it goes in by itself once it does
  toast.success(kept ? `${said}. ${desk.value ? t('محفوظة على الجهاز لحد ما النظام يرجع') : t('محفوظة على الجهاز لحد ما النت يرجع')}` : said);
  // the next invoice starts by itself: the amount box again, first department, cash (it used to drop back to the usual till when
  // «يفتح الكاشير» was off; Ibrahim: «بعد ما يخلص يدخل لوحده على فاتورة جديدة»). Esc on an empty amount box leaves the quick sale.
  quickDept.value = quickDepts.value[0]?.code || '1';
  quickPay.value = 'cash';
  focusScan();
}

/* ---------- boot ---------- */
async function load() {
  try {
    boot.value = await api.get('/api/v1/pos/boot');
    if (registerId.value && !boot.value.registers.some((r: any) => r.id === registerId.value)) registerId.value = '';
    if (!registerId.value && boot.value.shift) pickRegister(boot.value.shift.register_id);
    if (!registerId.value && boot.value.registers.length === 1) pickRegister(boot.value.registers[0].id);
    await refreshOfflineState();
    if (till.enabled && !till.items) {
      // on the Windows program the copy comes from this PC in a second: taken quietly, no talk of the internet to the cashier
      if (desk.value && registerId.value) pullSnapshot(registerId.value).then(() => refreshOfflineState()).catch(() => undefined);
      else toast.info(t('نقطة البيع دي شغالة من غير نت — نزّل نسخة من الكتالوج الأول'));
    }
    // quick sale set to open the till: the amount box is the first thing the cashier sees
    if (!quickOpened && quickCfg.value?.enabled && quickCfg.value.start && quickDepts.value.length) { quickOpened = true; startQuick(); }
    if (boot.value.layout !== 'scan' && !categories.value.length) {
      try { categories.value = (await api.get('/api/v1/catalog/meta')).categories.filter((c: any) => c.status === 'active'); } catch { /* the grid still works without them */ }
      if (!results.value.length) onSearch('');
    }
  } catch (e) { toast.error(errText(e)); }
}
function pickRegister(id: string) { registerId.value = id; localStorage.setItem('ros.pos.register', id); }

/* ---------- the line ---------- */
async function refreshOfflineState() {
  const reg = boot.value?.registers.find((r: any) => r.id === registerId.value);
  await loadLocalState(registerId.value, !!reg?.offline_enabled);
  pending.value = await queued();
}
async function refreshSnapshot() {
  pulling.value = true; pulled.value = 0;
  try {
    const n = await pullSnapshot(registerId.value, (done2) => (pulled.value = done2));
    toast.success(t('اتحفظ {0} صنف على الجهاز', [n]));
  } catch (e) { toast.error(errText(e)); } finally { pulling.value = false; }
}
async function syncNow() {
  const r = await sync(registerId.value);
  pending.value = await queued();
  if (r.applied) { toast.success(t('اترفع {0}', [r.applied])); await load(); }
  if (r.refused) toast.error(t('{0} اترفضت — شوفها في «الشغل من غير نت»', [r.refused]));
}
async function forgetOne(a: any) {
  if (!(await confirm({ title: t('تشيلها من الطابور؟'), message: t('مش هتترفع تاني، وهتفضل مكتوبة على الورق بس.'), danger: true }))) return;
  await forget(a.client_id);
  pending.value = await queued();
}
/** A receipt the server has not seen yet still has to be printable — the customer is standing there. */
function printLocal(a: any) {
  const w = window.open('', `ros-offline-receipt-${a.client_id || Date.now()}`, 'width=420,height=720');
  if (!w || !a.local) return;
  const rows = (a.local.lines || []).map((l: any) => `<tr><td>${l.name}</td><td class="n">${l.qty}</td><td class="n">${l.total.toFixed(2)}</td></tr>`).join('');
  w.document.write(`<!doctype html><html dir="rtl" lang="ar"><head><meta charset="utf-8"><title>${a.local.code || ''}</title>
    <style>body{font:13px/1.6 system-ui;padding:12px;max-width:302px}h1{font-size:15px;margin:0 0 4px}table{width:100%;border-collapse:collapse}td{padding:2px 0}.n{text-align:end}.tot{border-top:1px dashed #999;font-weight:700}.w{margin-top:10px;font-size:11px;color:#666}</style>
    </head><body><h1>${a.local.store || ''}</h1><div>${a.local.code || ''} · ${new Date(a.at).toLocaleString('ar-EG')}</div>
    <table>${rows}<tr class="tot"><td>${t('الإجمالي')}</td><td></td><td class="n">${Number(a.local.total || 0).toFixed(2)}</td></tr></table>
    <p class="w">${desk.value ? t('الفاتورة دي اتحفظت على الجهاز، ورقمها هيتسجّل بعد شوية.') : t('الفاتورة دي اتعملت والنت فاصل، ولسه مترفعتش للسيرفر.')}</p></body></html>`);
  w.document.close();
  // printed, then gone by itself, so the next invoice starts with no click; Esc closes it too
  w.addEventListener('afterprint', () => setTimeout(() => w.close(), 250));
  w.document.addEventListener('keydown', (e: KeyboardEvent) => { if (e.key === 'Escape') w.close(); });
  setTimeout(() => { try { w.focus(); w.print(); } catch { /* the slip stays open to print by hand */ } }, 200);
  w.focus();
  w.print();
}
async function doOpenShift() {
  busy.value = true;
  try { await api.post('/api/v1/pos/shifts', { register_id: registerId.value, opening_float: Number(openFloat.value) || 0 }); await load(); toast.success(t('الوردية اتفتحت')); }
  catch (e) { toast.error(errText(e)); } finally { busy.value = false; }
}
function leave() { router.push('/'); }

/* ---------- finding and adding ---------- */
/** The copy on the disk, shaped the way the screen expects an item from the server. */
function fromLocal(hit: any) {
  const i = hit.item;
  return {
    variant_id: i.variant_id, product_id: i.product_id, name: i.name, variant_name: i.variant_name,
    unit_label: hit.pack_unit || i.unit_symbol, allows_decimal: i.allows_decimal, price: hit.unit_price,
    list_price: i.price, tax_rate: i.tax_rate, serial_kind: i.serial_kind, track_expiry: i.track_expiry,
    thumb: i.thumb, available: i.on_hand, code: i.sku,
  };
}
async function onScan(raw: string) {
  if (!raw.trim()) return;
  // quick sale: a department's number (1, 2 …) typed in the barcode box opens the amount box for it
  if (!quickMode.value && /^[1-9]$/.test(latinDigits(raw.trim())) && startQuick(latinDigits(raw.trim()))) { scans?.take(); return; }
  // a scanner's burst on a PC set to Arabic is read back from the keys; a code a person typed is tried as it is, then read back last
  const read = scans?.take();
  const code = cleanScan(raw, !!read?.scanned);
  const alt = alternative(raw);
  const other = alt && alt !== code ? alt : null;
  if (offline.value) {
    const hit = (await localScan(code)) || (other ? await localScan(other) : null);
    if (!hit) return toast.error(t('مفيش صنف بالكود ده في النسخة المحفوظة'));
    return addItem(fromLocal(hit), hit.qty);
  }
  busy.value = true;
  try {
    const hit = await api.get('/api/v1/pos/scan' + qs({ code, register_id: registerId.value }));
    await addItem(hit, hit.qty || 1);
  } catch (e) {
    const hits = await api.get('/api/v1/pos/search' + qs({ q: code, register_id: registerId.value, limit: 24 })).catch(() => null);
    if (hits?.items?.length === 1) await addItem(hits.items[0], 1);
    else if (hits?.items?.length) { results.value = hits.items; }
    else {
      const back = other ? await api.get('/api/v1/pos/scan' + qs({ code: other, register_id: registerId.value })).catch(() => null) : null;
      if (back) await addItem(back, back.qty || 1);
      else toast.error(errText(e));
    }
  } finally { busy.value = false; }
}
let scans: ReturnType<typeof watchScans> | null = null;
/** the last search on the screen, so the cards can be read again after a sale (what is left on the shelf) */
let lastSearch: { q: string; c: string | null } | null = null;
async function onSearch(q: string, categoryId?: string | null) {
  lastSearch = { q, c: categoryId ?? null };
  searching.value = true;
  if (offline.value) {
    // the local copy has no categories, only names and codes — which is all a scan-and-type till needs
    results.value = (await localSearch(q, 40)).map((i) => fromLocal({ item: i, qty: 1, unit_price: i.price }));
    searching.value = false;
    return;
  }
  try { results.value = (await api.get('/api/v1/pos/search' + qs({ q, category_id: categoryId || undefined, register_id: registerId.value, limit: 40 }))).items; }
  catch (e) { toast.error(errText(e)); } finally { searching.value = false; }
}
/** The note on a line, in the shop's own words: a kitchen in a restaurant, the prep at a butcher's. */
const notePlaceholder = computed(() => (hasModule('butchery') ? t('ملاحظة للتجهيز (اختياري)') : hasModule('kitchen') ? t('ملاحظة للمطبخ (اختياري)') : t('ملاحظة (اختياري)')));
/** A till with no box to type a price in on the line: a price of nothing can only be a mistake there. */
const canTypePrice = computed(() => layout.value === 'scan' && !quickProp.value && can('pos.price_override'));
const priceOf = (item: any) => Number(item.price ?? item.unit_price ?? 0);
function noPrice(item: any): boolean {
  // a dish priced by its choices, or a tray with its own price, is checked once chosen (applyChoices); a cut sold by the kilo
  // always needs its own kilo price (its prep choices only add to it)
  if (item.match === 'quick' || priceOf(item) > 0 || ((item.has_choices || item.packs?.length) && !item.allows_decimal)) return false;
  if (canTypePrice.value) { toast.info(t('«{0}» سعره صفر. اكتب سعره على السطر.', [item.name])); return false; }
  toast.error(hasModule('butchery') ? t('«{0}» مالوش سعر النهارده. اكتب سعره من «أسعار النهارده» الأول.', [item.name]) : t('«{0}» مالوش سعر. اكتب سعره في الأصناف الأول.', [item.name]));
  return true;
}
/** What is left of an item on the shelf after what is already in the basket (null: not counted, or allowed below zero). */
function leftOf(item: any): number | null {
  if (!item.track_inventory || item.available == null || offline.value || boot.value?.inv?.allow_negative) return null;
  const inCart = cart.state.lines.filter((l: any) => l.variant_id === item.variant_id).reduce((s: number, l: any) => s + Number(l.qty || 0), 0);
  return Math.round((Number(item.available) - inCart) * 1000) / 1000;
}
function noStock(item: any, qty: number): boolean {
  const left = leftOf(item);
  if (left === null || left + 0.0005 >= qty) return false;
  // a pharmacy: what ran out is offered its alternatives (the same active ingredient) instead of a dead end
  if (left <= 0 && hasModule('pharmacy') && item.drug?.ingredient && !offline.value) { altFor.value = item.product_id; return true; }
  if (left <= 0) toast.error(hasModule('butchery') ? t('مفيش «{0}» في المخزن. سجّل تشفية الأول من «التشفية» عشان القطعيات تنزل المخزن.', [item.name]) : t('مفيش «{0}» في المخزن.', [item.name]));
  else toast.error(t('المتاح من «{0}» {1} بس.', [item.name, fmtNum(left, 3)]));
  return true;
}
const altFor = ref<string | null>(null);
async function pickAlternative(a: any) {
  altFor.value = null;
  try {
    const r = await api.get('/api/v1/pos/search' + qs({ q: a.name, register_id: registerId.value || undefined, limit: 12 }));
    const hit = (r.items || []).find((x: any) => x.variant_id === a.variant_id);
    if (!hit) return toast.error(t('مش لاقي «{0}» في الكاشير.', [a.name]));
    await addItem(hit, 1, true);
  } catch (e) { toast.error(errText(e)); }
}
async function logShortage(item: any) {
  altFor.value = null;
  const who = await prompt({ title: t('سجّل «{0}» في النواقص', [item.name]), label: t('اسم العميل وموبايله (اختياري)'), placeholder: t('أم يوسف 01012345678'), confirmLabel: t('سجّل') });
  if (who === null) return;
  const phone = (who.match(/0\d{10}/) || [])[0] || null;
  try { await api.post('/api/v1/pharmacy/shortages', { name: item.name, product_id: item.product_id, customer_name: who.replace(/0\d{10}/, '').trim() || null, phone }); toast.success(t('اتسجل في النواقص، وهيظهر «وصل» أول ما ييجي.')); }
  catch (e) { toast.error(errText(e)); }
}
/** A medicine sold on a prescription, or a controlled one, says so once as it reaches the basket. */
function drugNote(item: any) {
  if (!hasModule('pharmacy') || !item.drug) return;
  if (item.drug.controlled) toast.info(t('«{0}» من الأدوية المراقبة: بعد البيع سجّله في الدفتر.', [item.name]));
  else if (item.drug.rx) toast.info(t('«{0}» بيتصرف بروشتة.', [item.name]));
}
async function addItem(item: any, qty = 1, tapped = false) {
  if (noPrice(item)) return;
  // a tap on something sold by the kilo (or the metre) asks how much; a scale label or a scan already says
  const weigh = tapped && !!item.allows_decimal && item.match !== 'quick';
  if (noStock(item, weigh ? 0.001 : qty)) return;
  if (weigh && (!item.serial_kind || item.serial_kind === 'none')) {
    if ((item.has_choices || item.packs?.length) && !item.modifiers && !item.pack_id && !offline.value) return askChoices(item, qty, true);
    choiceAsk.value = { item, qty: 1, groups: [], packs: [], base_unit: item.unit_label, weigh: true, max: leftOf(item) };
    return;
  }
  if (item.serial_kind && item.serial_kind !== 'none' && offline.value) {
    return toast.error(desk.value ? t('الأصناف اللي بسيريال محتاجة النظام يكون شغال. استنى ثواني وجرّب تاني.') : t('الأصناف اللي بسيريال محتاجة اتصال — الرقم نفسه بيتحجز على السيرفر'));
  }
  if (item.match === 'serial' && item.serial) return addPiece(item);
  if (item.serial_kind && item.serial_kind !== 'none') return askSerials(item, qty);
  // a dish that asks a question (a size, an extra) is asked before it reaches the basket
  // a scanned pack barcode already says which pack; a tap on a product that sells in trays asks
  if ((item.has_choices || item.packs?.length) && !item.modifiers && !item.pack_id && !offline.value) return askChoices(item, qty);
  const line = cart.add(item, qty);
  lastAdded.value = { name: line.name, code: item.code };
  if (Number(line.qty) <= qty + 0.0005) drugNote(item);
}
async function askSerials(item: any, qty: number) {
  try {
    const r = await api.get('/api/v1/inventory/serials' + qs({ variant_id: item.variant_id, status: 'in_stock', limit: 100 }));
    // a number already in the basket cannot be sold twice
    const taken = new Set(cart.state.lines.flatMap((l) => l.serials.map((x) => x.toUpperCase())));
    serialPick.value = []; serialText.value = '';
    serialAsk.value = { item, need: Math.max(1, Math.round(qty)), options: (r.items || []).filter((x: any) => !taken.has(String(x.serial).toUpperCase())) };
    nextTick(() => serialBox.value?.focus());
  } catch (e) { toast.error(errText(e)); }
}
const serialBox = ref<HTMLInputElement | null>(null); const serialText = ref('');
/** A number scanned in the dialog ticks its piece; once enough are ticked the line goes in by itself. */
function scanSerial() {
  const read = scans?.take();
  const raw = serialText.value; serialText.value = '';
  if (!raw.trim() || !serialAsk.value) return;
  const tries = [cleanScan(raw, !!read?.scanned), alternative(raw)].filter(Boolean).map((x) => String(x).toUpperCase());
  const hit = serialAsk.value.options.find((o: any) => tries.includes(String(o.serial).toUpperCase()));
  if (!hit) return toast.error(t('الرقم {0} مش من الأرقام المتاحة لـ «{1}» في المخزن ده.', [cleanScan(raw, !!read?.scanned), serialAsk.value.item.name]));
  if (serialPick.value.includes(hit.serial)) return toast.info(t('الرقم ده متعلّم عليه بالفعل.'));
  if (serialPick.value.length >= serialAsk.value.need) return toast.info(t('اخترت {0} رقم خلاص. شيل علامة من واحد الأول.', [serialAsk.value.need]));
  serialPick.value.push(hit.serial);
  if (serialPick.value.length === serialAsk.value.need) applySerials();
}
const choiceAsk = ref<any>(null);
async function askChoices(item: any, qty: number, weigh = false) {
  try { const r = await api.get(`/api/v1/products/${item.product_id}/sell-options`); choiceAsk.value = { item, qty: weigh ? 1 : qty, groups: r.groups, packs: r.packs, base_unit: r.base_unit, weigh, max: weigh ? leftOf(item) : null }; }
  catch (e) { toast.error(errText(e)); }
}
function applyChoices(v: { chosen: any[]; delta: number; qty: number; note: string | null; pack: any; unitPrice: number }) {
  const { item, qty } = choiceAsk.value;
  const base = `${item.name}${item.variant_name ? ` — ${item.variant_name}` : ''}${v.pack ? ` — ${v.pack.name}` : ''}`;
  const name = v.chosen.length ? `${base} (${v.chosen.map((m: any) => m.name).join('، ')})` : base;
  const price = Math.round(v.unitPrice * 100) / 100;
  if (price <= 0 && !canTypePrice.value) return toast.error(t('«{0}» سعره صفر. اكتب سعره الأول.', [item.name]));
  if (noStock(item, qty * v.qty * (v.pack ? Number(v.pack.factor) : 1))) return;
  const line = cart.add({ ...item, name, price, unit_price: price, modifiers: v.chosen, pack_id: v.pack?.id || null, note: v.note }, qty * v.qty * (v.pack ? Number(v.pack.factor) : 1));
  lastAdded.value = { name: line.name };
  choiceAsk.value = null;
  drugNote(item);
}
/** The phone whose IMEI (or any piece whose serial) was scanned: one line of one, with its number. */
function addPiece(item: any) {
  const n = String(item.serial).toUpperCase();
  if (cart.state.lines.some((l) => l.serials.some((x) => x.toUpperCase() === n))) return toast.info(t('الرقم {0} في الفاتورة بالفعل.', [item.serial]));
  const line = cart.add(item, 1);
  line.serials = [item.serial];
  lastAdded.value = { name: line.name, code: item.serial };
}
const serialAsk = ref<any>(null); const serialPick = ref<string[]>([]);
function applySerials() {
  const { item, need } = serialAsk.value;
  const line = cart.add(item, need);
  line.serials = [...serialPick.value];
  lastAdded.value = { name: line.name };
  serialAsk.value = null;
}

/* ---------- payment ---------- */
function payWith(method: any) {
  if (method === 'credit' && !cart.state.customer) { customerOpen.value = true; return toast.error(t('البيع الآجل لازم يكون على عميل')); }
  cart.payAll(method);
  // a customer paying by InstaPay or a wallet sees the shop's code and the amount; «وصل» shows by itself when the phone hears it
  if ((method === 'wallet' || method === 'transfer') && me.value?.tenant.pay_qr && cart.state.lines.length && !offline.value) { qrAmount.value = cart.totals.value.total; qrOpen.value = true; }
}
const qrOpen = ref(false); const qrAmount = ref(0); let qrClaim: string | null = null;
function qrPaid(opId: string | null) { qrOpen.value = false; qrClaim = opId; complete(); }
function setAmount(p: { i: number; amount: number }) { if (cart.state.payments[p.i]) cart.state.payments[p.i].amount = p.amount; }

async function complete() {
  // one sale at a time: a second press while this one is on its way does nothing
  if (busy.value || !cart.state.lines.length) return;
  // a quick sale is paid all at once, the way its key said (unless the cashier typed what the customer handed over)
  if (quickProp.value && cart.paid.value + 0.004 < cart.totals.value.total) cart.state.payments = [{ method: quickPay.value, amount: cart.totals.value.total, reference: null }];
  if (!cart.state.payments.length) cart.payAll('cash');
  if (cart.remaining.value > 0.004) return toast.error(t('ناقص {0}', [fmtMoney(cart.remaining.value, currency.value)]));
  // the basket's own name, made once: sent again, or kept on the PC and sent later, it is still one sale
  if (!cart.state.clientId) cart.state.clientId = newClientId();
  if (offline.value) return completeOffline();
  busy.value = true;
  try {
    const paidCash = cart.state.payments.some((p: any) => p.method === 'cash');
    const quickSale = !!quickProp.value;
    const r = await api.post('/api/v1/pos/sales', cart.payload(registerId.value));
    // the wallet money the phone heard was for this sale: it is a payment, not a cash-out the drawer paid
    if (qrClaim) { const id = qrClaim; qrClaim = null; api.post(`/api/v1/wallets/ops/${id}/claim`, { note: r.code }).catch(() => undefined); }
    // a quick sale prints whatever the «اطبع لوحده» box says, and goes straight back to the amount box
    // (the till's figures are refreshed behind it: the next customer does not wait for them)
    if (quickSale) { done.value = null; cart.clear(); afterSale(r.id, paidCash, true); quickDone(Number(r.total), Number(r.change_given || 0)); void load(); return; }
    done.value = r;
    // «متاح» on the cards is what is left now, not what was there before this sale (Windows test 3: «متاح 17» after selling)
    if (lastSearch && results.value.length) void onSearch(lastSearch.q, lastSearch.c);
    cart.clear();
    await load();
    afterSale(r.id, paidCash, autoPrint.value);
  } catch (e: any) {
    if (needsManager(e)) return;
    // the server, or its database, did not answer (the line dropped, the database is restarting): the sale is kept on the PC rather
    // than lost, and sent by itself once the system answers again
    const away = e?.status === 0 || e?.status === 502 || e?.status === 503 || e?.status === 504;
    if (till.enabled && canSellOffline.value && away) { await probe(); if (offline.value) { busy.value = false; return completeOffline(); } }
    toast.error(errText(e));
  } finally { busy.value = false; }
}

/**
 * The same basket, written down instead of sent. Nothing is invented: the money is what the cashier took,
 * the prices are the ones on the screen, and the invoice number comes later from the server — the slip the
 * customer walks out with says so.
 */
async function completeOffline() {
  if (!cart.state.lines.length) return;
  if (!canSellOffline.value) return toast.error(desk.value ? t('استنى ثواني لحد ما النظام يرجع') : t('مفيش نسخة محفوظة على الجهاز — استنى النت يرجع'));
  const bad = cart.state.payments.find((p: any) => p.method === 'credit');
  if (bad || cart.state.offer.coupon_code || cart.state.offer.redeem_points) {
    return toast.error(desk.value ? t('لحد ما النظام يرجع: كاش أو كارت بس، ومن غير كوبون ولا نقط') : t('من غير نت: كاش أو كارت بس، ومن غير كوبون ولا نقط'));
  }
  const payload = cart.payload(registerId.value);
  const totals = cart.totals.value;
  const local = {
    store: me.value?.tenant.name || '', currency: currency.value, code: desk.value ? t('محفوظة على الجهاز') : t('من غير نت'), total: totals.total,
    subtotal: totals.subtotal, discount_total: totals.discount_total, tax_total: totals.tax_total, change: cart.change.value,
    lines: totals.lines.map((b: any) => ({ name: b.line.name, qty: b.line.qty, unit_price: b.line.unit_price, total: b.total })),
    payments: cart.state.payments.filter((p: any) => Number(p.amount) > 0).map((p: any) => ({ method: p.method, amount: Number(p.amount) })),
    cashier: boot.value?.user?.name || '', note: desk.value ? t('رقم الفاتورة هيتسجّل أول ما النظام يرجع') : t('رقم الفاتورة هيتسجّل أول ما النت يرجع'),
  };
  const cash = cart.state.payments.some((p: any) => p.method === 'cash');
  busy.value = true;
  try {
    const a = await queueAction('sale', { ...payload, shift_id: shift.value?.id || null }, local, cart.state.clientId || undefined);
    pending.value = await queued();
    if (quickProp.value) { cart.clear(); await printKeptReceipt(a, cash); quickDone(totals.total, Number(local.change) || 0, true); return; }
    done.value = { id: null, code: desk.value ? t('محفوظة على الجهاز') : t('من غير نت'), total: totals.total, offline: true, client_id: a.client_id };
    cart.clear();
    toast.success(desk.value ? t('اتحفظت على الجهاز، وهتتسجّل أول ما النظام يرجع') : t('اتسجلت على الجهاز — هتترفع أول ما النت يرجع'));
    if (autoPrint.value) await printKeptReceipt(a, cash);
  } catch (e) { toast.error(errText(e)); } finally { busy.value = false; }
}
/** A sale kept on the PC: printed with no dialog on the till's own printer when it takes dots, else in a print window. */
async function printKeptReceipt(a: any, cash: boolean) {
  if (!(await printKept({ ...a.local, at: a.at }, { cash }))) printLocal(a);
}

/* ---------- manager authorisation ---------- */
const authAsk = ref<{ message: string; actions: string[]; retry: () => void } | null>(null);
const authForm = reactive({ username: '', password: '' });
/** A 403 that names a permission is an invitation for a manager to stand there and allow it. */
function needsManager(e: any): boolean {
  const perm = String(e?.message || '').match(/requires ([a-z_.]+)/)?.[1] || (e?.status === 403 ? String(e?.message || '').match(/(pos\.[a-z_]+|customer\.credit)/)?.[1] : null);
  if (e?.status !== 403 || !perm) return false;
  authAsk.value = { message: t('العملية دي محتاجة موافقة مدير: {0}', [permLabel(perm)]), actions: [perm], retry: complete };
  authForm.username = ''; authForm.password = '';
  return true;
}
const PERM_LABELS: Record<string, string> = {
  'pos.discount': t('خصم'), 'pos.discount_override': t('خصم فوق الحد'), 'pos.price_override': t('تغيير السعر'),
  'pos.return': t('مرتجع'), 'pos.void': t('إلغاء فاتورة'), 'customer.credit': t('بيع آجل'),
};
const permLabel = (p: string) => PERM_LABELS[p] || p;
async function doAuthorize() {
  busy.value = true;
  try {
    const r = await api.post('/api/v1/pos/authorize', { username: authForm.username, password: authForm.password, actions: authAsk.value!.actions });
    cart.state.authorization = { token: r.token, by: r.by, actions: r.actions };
    toast.success(t('موافقة {0}', [r.by]));
    const again = authAsk.value!.retry;
    authAsk.value = null;
    again();
  } catch (e) { toast.error(errText(e)); } finally { busy.value = false; }
}

/* ---------- the shop's own offers ---------- */
/**
 * A tier discount, a coupon and points are the shop's rules, not the cashier's judgement, so the till never
 * works them out: it sends the basket to /pos/price and shows whatever comes back. The same call runs again
 * whenever the basket changes, because a coupon with a minimum can stop being valid when a line is removed.
 */
const offerOpen = ref(false); const offerBusy = ref(false);
const offerForm = reactive({ code: '', points: 0 });
const offerCustomer = ref<any>(null);

async function priceNow(body: any) {
  return api.post('/api/v1/pos/price', {
    register_id: registerId.value,
    customer_id: cart.state.customer?.id ?? null,
    discount_amount: cart.state.discount.amount || null,
    discount_pct: cart.state.discount.pct || null,
    lines: cart.state.lines.map((l) => ({
      variant_id: l.variant_id, qty: l.qty,
      unit_price: l.unit_price !== l.list_price ? l.unit_price : null,
      discount_amount: l.discount_amount || null,
      modifiers: l.modifiers?.length ? l.modifiers.map((m) => m.id) : undefined,
      pack_id: l.pack_id || undefined,
    })),
    ...body,
  });
}

async function openOffer() {
  if (!cart.state.lines.length) return toast.error(t('السلة فاضية'));
  offerForm.code = cart.state.offer.coupon_code;
  offerForm.points = cart.state.offer.redeem_points;
  offerOpen.value = true;
  offerCustomer.value = null;
  if (!cart.state.customer) return;
  try { offerCustomer.value = (await priceNow({ coupon_code: null, redeem_points: null })).customer; }
  catch { /* the balance is a courtesy; the coupon box still works without it */ }
}

async function applyOffer() {
  offerBusy.value = true;
  try {
    const r = await priceNow({ coupon_code: offerForm.code.trim() || null, redeem_points: offerForm.points || null });
    cart.state.offer = { coupon_code: offerForm.code.trim(), redeem_points: offerForm.points || 0, allowance: r.allowance.total > 0 ? r.allowance : null };
    cart.state.quote = { key: cart.quoteKey(), ...r };
    offerCustomer.value = r.customer || offerCustomer.value;
    if (!r.allowance.total) toast.error(t('مفيش خصم اتطبق'));
    else { toast.success(r.allowance.text); offerOpen.value = false; }
  } catch (e) { toast.error(errText(e)); } finally { offerBusy.value = false; }
}
function dropOffer() { offerForm.code = ''; offerForm.points = 0; cart.clearOffer(); offerOpen.value = false; }

/**
 * Whatever the shop's own rules take off this basket — an automatic offer, a wholesale price, a coupon, points
 * — is worked out on the server and nowhere else. The till asks again every time the basket moves, and while
 * it waits it shows plain arithmetic rather than a number it is not sure of.
 */
const priceOnServer = computed(() => hasModule('promotions') || hasModule('wholesale') || !!cart.state.customer);
let quoteTimer: any;
watch(cart.quoteKey, (key) => {
  clearTimeout(quoteTimer);
  const hadOffer = !!(cart.state.offer.coupon_code || cart.state.offer.redeem_points);
  if (!cart.state.lines.length) { cart.state.quote = null; cart.state.pricing = false; if (hadOffer) cart.clearOffer(); return; }
  if (!priceOnServer.value && !hadOffer) return;
  cart.state.pricing = true;
  quoteTimer = setTimeout(async () => {
    try {
      const r = await priceNow({ coupon_code: cart.state.offer.coupon_code || null, redeem_points: cart.state.offer.redeem_points || null });
      cart.state.quote = { key, ...r };
      cart.state.offer.allowance = r.allowance?.total > 0 ? r.allowance : null;
    } catch (e) {
      cart.state.quote = null;
      if (hadOffer) { cart.clearOffer(); offerForm.code = ''; offerForm.points = 0; toast.error(t('العرض اتشال: {0}', [errText(e)])); }
    } finally { cart.state.pricing = false; }
  }, 350);
}, { immediate: true });

/* ---------- customer ---------- */
const customerOpen = ref(false); const customerQ = ref(''); const customerHits = ref<any[]>([]);
async function findCustomers() {
  if (!customerQ.value.trim()) return;
  try { customerHits.value = (await api.get('/api/v1/customers/search' + qs({ q: customerQ.value.trim() }))).items; }
  catch (e) { toast.error(errText(e)); }
}
function pickCustomer(c: any) { cart.state.customer = c; cart.clearOffer(); offerForm.code = ''; offerForm.points = 0; customerOpen.value = false; customerHits.value = []; customerQ.value = ''; }
async function quickCustomer() {
  const phone = await prompt({ title: t('عميل جديد'), label: t('التليفون'), message: t('الاسم: {0}', [customerQ.value.trim()]), confirmLabel: t('إضافة') });
  if (phone === null) return;
  try {
    const c = await api.post('/api/v1/customers', { name: customerQ.value.trim(), phone: phone || null, tags: [], credit_limit: 0, status: 'active' });
    pickCustomer(c);
  } catch (e) { toast.error(errText(e)); }
}

/* ---------- discount ---------- */
const discountOpen = ref(false);
const discountForm = reactive({ pct: 0, amount: 0, reason: '' });
function openDiscount() {
  if (!can('pos.discount') && !cart.state.authorization) { authAsk.value = { message: t('الخصم محتاج موافقة مدير'), actions: ['pos.discount', 'pos.discount_override'], retry: () => (discountOpen.value = true) }; return; }
  discountForm.pct = cart.state.discount.pct || 0; discountForm.amount = cart.state.discount.amount || 0; discountForm.reason = cart.state.discount.reason;
  discountOpen.value = true;
}
function applyDiscount() {
  cart.state.discount = { amount: Number(discountForm.amount) || 0, pct: Number(discountForm.pct) || null, reason: discountForm.reason };
  cart.state.payments = [];
  discountOpen.value = false;
}
function clearDiscount() { cart.state.discount = { amount: 0, pct: null, reason: '' }; discountOpen.value = false; }

/* ---------- parking ---------- */
const parkOpen = ref(false);
async function park() {
  if (!cart.state.lines.length) return;
  const label = await prompt({ title: t('تعليق الفاتورة'), label: t('علامة تفتكرها بيها'), message: t('مثال: الست أم محمد، أو العربية السودا'), confirmLabel: t('تعليق') });
  if (label === null) return;
  busy.value = true;
  try { await api.post('/api/v1/pos/park', { ...cart.payload(registerId.value), label: label || null, payments: undefined }); cart.clear(); await load(); toast.success(t('اتعلّقت')); }
  catch (e) { toast.error(errText(e)); } finally { busy.value = false; }
}
async function resume(p: any) {
  try {
    const r = await api.get(`/api/v1/pos/parked/${p.id}`);
    cart.clear();
    for (const l of r.lines) {
      const line = cart.add({ variant_id: l.variant_id, product_id: l.product_id, name: l.name, unit_label: l.unit_label, unit_price: Number(l.unit_price), allows_decimal: true, thumb: null }, Number(l.qty));
      line.discount_amount = Number(l.discount_amount) || 0;
      line.serials = l.serials || [];
    }
    cart.state.saleId = p.id;
    if (r.sale.customer_id) cart.state.customer = { id: r.sale.customer_id, name: r.sale.customer_label };
    parkOpen.value = false;
  } catch (e) { toast.error(errText(e)); }
}
async function dropParked(p: any) {
  if (!(await confirm({ title: t('حذف الفاتورة المعلّقة؟'), message: p.park_label || p.code, confirmLabel: t('حذف'), danger: true }))) return;
  try { await api.del(`/api/v1/pos/parked/${p.id}`); await load(); } catch (e) { toast.error(errText(e)); }
}

/* ---------- returns ---------- */
const returnOpen = ref(false); const returnCode = ref(''); const returnSale = ref<any>(null);
const returnQty = reactive<Record<string, number>>({}); const returnDamaged = reactive<Record<string, boolean>>({});
const returnMethod = ref<'cash' | 'card' | 'wallet' | 'transfer' | 'credit'>('cash');
const returnReason = ref('');
const refundOptions = computed(() => [
  { value: 'cash', label: t('كاش') }, { value: 'card', label: t('كارت') }, { value: 'wallet', label: t('محفظة') },
  ...(returnSale.value?.sale.customer_id ? [{ value: 'credit', label: t('على حساب العميل') }] : []),
]);
const returnTotal = computed(() => {
  if (!returnSale.value) return 0;
  return m2(returnSale.value.lines.reduce((n: number, l: any) => n + (Number(returnQty[l.id]) || 0) * (Number(l.total) / Number(l.qty)), 0));
});
function openReturn() { returnOpen.value = true; returnSale.value = null; returnCode.value = ''; }
async function findSale() {
  busy.value = true;
  try {
    // a receipt's code has letters: on a PC set to Arabic the scanner types them as Arabic, read back here
    const raw = returnCode.value.trim(); const read = scans?.take(); const code = cleanScan(raw, !!read?.scanned); const alt = alternative(raw);
    returnSale.value = await api.get('/api/v1/pos/sales/lookup' + qs({ code })).catch(async (e) => { if (alt && alt !== code) return api.get('/api/v1/pos/sales/lookup' + qs({ code: alt })); throw e; });
    for (const l of returnSale.value.lines) { returnQty[l.id] = 0; returnDamaged[l.id] = false; }
  } catch (e) { toast.error(errText(e)); } finally { busy.value = false; }
}
async function doReturn() {
  const lines = returnSale.value.lines.filter((l: any) => Number(returnQty[l.id]) > 0)
    .map((l: any) => ({ line_id: l.id, qty: Number(returnQty[l.id]), restock: !returnDamaged[l.id] }));
  if (!lines.length) return toast.error(t('اختار اللي راجع'));
  busy.value = true;
  try {
    const r = await api.post('/api/v1/pos/returns', {
      register_id: registerId.value, original_sale_id: returnSale.value.sale.id, lines,
      refunds: [{ method: returnMethod.value, amount: returnTotal.value }], reason: returnReason.value || null,
      authorization: cart.state.authorization?.token ?? null,
    });
    toast.success(t('اتعمل مرتجع {0}', [r.code]));
    returnOpen.value = false;
    printReceipt(r.id);
  } catch (e: any) {
    if (e?.status === 403) { authAsk.value = { message: t('المرتجع محتاج موافقة مدير'), actions: ['pos.return'], retry: doReturn }; return; }
    toast.error(errText(e));
  } finally { busy.value = false; }
}

/* ---------- receipt, display, clearing ---------- */
const autoPrint = ref(devices.auto_print);
function rememberAutoPrint() { devices.auto_print = autoPrint.value; }
function printReceipt(id: string) { printSale(id); }
async function noSaleDrawer() { try { await openDrawer(registerId.value || null, t('من غير بيع')); toast.success(t('الدرج اتفتح واتسجّل')); } catch (e) { toast.error(errText(e)); } }
function openDisplay() { window.open('/pos/display', 'ros-display', 'width=900,height=600'); }
async function askClear() {
  if (!cart.state.lines.length) return;
  if (!(await confirm({ title: t('إلغاء الفاتورة؟'), message: t('السلة كلها هتتمسح.'), confirmLabel: t('إلغاء الفاتورة'), danger: true }))) return;
  cart.clear();
}

/* ---------- the customer-facing screen mirrors the basket ---------- */
let channel: BroadcastChannel | null = null;
watch(() => [cart.state.lines, cart.totals.value, cart.state.customer], () => {
  if (!channel) return;
  const sum = cart.totals.value;
  // the channel clones what it is given, and a reactive object cannot be cloned: send plain JSON, nothing else
  const payload = {
    store: me.value?.tenant.name || '', currency: currency.value,
    lines: cart.state.lines.map((l) => ({ name: String(l.name), qty: Number(l.qty), unit_price: Number(l.unit_price), unit: l.unit_label ? String(l.unit_label) : null })),
    totals: { total: Number(sum.total), subtotal: Number(sum.subtotal), tax_total: Number(sum.tax_total), discount_total: Number(sum.discount_total), count: Number(sum.count), qty: Number(sum.qty) },
    customer: cart.state.customer?.name ? String(cart.state.customer.name) : null,
  };
  try { channel.postMessage(JSON.parse(JSON.stringify(payload))); } catch { /* the display is a convenience, never a reason to break a sale */ }
}, { deep: true });

/* ---------- keyboard ---------- */
/** Back from the receipt window (it closes by itself after printing): the keyboard goes straight to the amount box. */
function onBack() {
  // the choices/weight dialog counts too: Enter there adds the item, it must not also close the sale (Windows test 3)
  const inModal = !!(authAsk.value || serialAsk.value || choiceAsk.value || altFor.value || returnOpen.value || parkOpen.value || customerOpen.value || discountOpen.value || offerOpen.value);
  if (quickMode.value && !inModal) focusScan();
}
function onKey(e: KeyboardEvent) {
  // the choices/weight dialog counts too: Enter there adds the item, it must not also close the sale (Windows test 3)
  const inModal = !!(authAsk.value || serialAsk.value || choiceAsk.value || altFor.value || returnOpen.value || parkOpen.value || customerOpen.value || discountOpen.value || offerOpen.value);
  if (e.key === 'Escape') {
    if (inModal) return;
    // a quick sale: amounts already put in are dropped at once, and a new invoice waits (no question: they are only typed amounts);
    // an empty one steps back to the usual till when the till does not open on the quick sale (1 and Enter opens it again)
    if (quickMode.value && cart.state.lines.length) { cart.clear(); toast.info(t('فاتورة جديدة')); focusScan(); return; }
    if (quickMode.value) { if (!quickCfg.value?.start) quickMode.value = false; focusScan(); return; }
    askClear(); return;
  }
  if (inModal) return;
  if (done.value) { if (e.key === 'Enter') { e.preventDefault(); done.value = null; } return; }
  // quick sale: a payment key closes the sale paid that way, with whatever amount is typed
  if (quickProp.value && (e.key === 'F8' || e.key === 'F9' || e.key === 'F10' || e.key === 'F11')) {
    e.preventDefault();
    quickKey(({ F8: 'cash', F9: 'card', F10: 'wallet', F11: 'credit' } as const)[e.key]);
    return;
  }
  // Delete inside a text box erases a character; it must never also drop a line from the basket
  const typing = /^(INPUT|TEXTAREA)$/.test((e.target as HTMLElement)?.tagName || '') || (e.target as HTMLElement)?.isContentEditable;
  const map: Record<string, () => void> = {
    F2: () => document.querySelector<HTMLInputElement>('[data-pos-scan]')?.focus(),
    F3: () => openOffer(),
    F4: () => (customerOpen.value = true),
    F5: () => can('pos.return') && openReturn(),
    F6: () => openDiscount(),
    F7: () => park(),
    F8: () => payWith('cash'), F9: () => payWith('card'), F10: () => payWith('wallet'), F11: () => payWith('credit'),
    ...(typing ? {} : { Delete: () => cart.state.selected >= 0 && cart.remove(cart.state.selected) }),
  };
  if (map[e.key]) { e.preventDefault(); map[e.key](); return; }
  if (e.key === 'Enter' && !(e.target as HTMLElement)?.hasAttribute?.('data-pos-scan') && cart.state.lines.length) { e.preventDefault(); complete(); }
  if ((e.key === '+' || e.key === '-') && cart.state.selected >= 0 && !typing) {
    e.preventDefault();
    cart.setQty(cart.state.selected, cart.state.lines[cart.state.selected].qty + (e.key === '+' ? 1 : -1));
  }
}

let timer: any; let unwatch: (() => void) | null = null;
onMounted(async () => {
  document.addEventListener('keydown', onKey);
  window.addEventListener('focus', onBack);
  scans = watchScans({ autoEnter: () => devices.scan_auto_enter !== false });
  try { channel = new BroadcastChannel('ros-pos'); } catch { channel = null; }
  timer = setInterval(() => (now.value = Date.now()), 1000);
  await load();
  // the browser's own online flag is a hint; what settles it is whether the server answers
  unwatch = watchConnection(() => registerId.value);
  await probe();
  if (till.enabled && till.queued) await syncNow();
});
onUnmounted(() => { document.removeEventListener('keydown', onKey); window.removeEventListener('focus', onBack); clearInterval(timer); channel?.close(); unwatch?.(); scans?.stop(); });
</script>

<style>
.serial-scan{display:flex;align-items:center;gap:10px;min-height:52px;padding:0 14px;border:2px solid var(--brand);border-radius:var(--r-2);background:var(--tile);color:var(--brand-text)}
.serial-scan input{flex:1;min-width:0;border:0;outline:none;background:transparent;color:var(--ink);font-size:17px;font-family:var(--mono);direction:ltr;text-align:left}
.serial-scan input:placeholder-shown{font-family:var(--font);direction:rtl;text-align:right}
.pos-body{flex:1;display:flex;min-height:0}
.pos-body main{flex:1;min-width:0;display:flex;flex-direction:column;gap:12px;padding:16px;overflow:auto}
.pos-pay{width:440px;flex:none;display:flex;flex-direction:column;gap:14px;padding:16px;background:var(--tile);border-inline-start:1px solid var(--line);overflow:auto}
.offer-who{display:flex;align-items:center;gap:8px;flex-wrap:wrap}
.offer-now{display:flex;align-items:center;gap:10px;padding:10px 12px;border:1px solid var(--line);border-radius:var(--r-2);background:var(--surface-2)}
.pay-customer{display:flex;align-items:center;gap:10px;padding:10px 12px;border:1px solid var(--line);border-radius:var(--r-2);color:var(--ink)}
.pay-customer:hover{border-color:var(--line-strong)}
.pay-avatar{width:36px;height:36px;flex:none;border-radius:var(--r-2);display:grid;place-items:center;background:var(--tile-3);font-weight:700}
.pay-due{display:flex;flex-direction:column;gap:2px}
.pay-amount{display:flex;align-items:baseline;gap:8px;font-size:56px;font-weight:700;line-height:1;font-family:var(--display)}
.pay-cur{font-size:15px;color:var(--ink-3);font-family:var(--font)}
.pay-sum{display:grid;grid-template-columns:1fr 1fr;gap:6px 18px;font-size:var(--fs-sm);padding-bottom:12px;border-bottom:1px solid var(--line)}
.pay-sum > span{display:flex;justify-content:space-between;gap:8px}
.pay-keys{display:grid;grid-template-columns:1fr 1fr;gap:8px}
.pay-key{display:flex;align-items:center;justify-content:space-between;gap:8px;height:48px;padding:0 12px;border:1px solid var(--line-strong);border-radius:var(--r-2);background:var(--tile-2);color:var(--ink);font-size:var(--fs-sm)}
.pay-key:hover{border-color:var(--brand)}
.pay-key.on{background:var(--brand);color:var(--brand-ink);border-color:var(--brand);font-weight:700}
.pay-key.on .pos-kbd{color:var(--brand-ink);border-color:currentColor;background:transparent}
.pay-methods{display:grid;grid-template-columns:repeat(4,minmax(0,1fr));gap:8px}
.pay-method{position:relative;display:flex;flex-direction:column;align-items:center;justify-content:center;gap:6px;height:74px;border:1px solid var(--line-strong);border-radius:var(--r-2);background:var(--tile);color:var(--ink-2);font-size:var(--fs-sm);font-weight:600;transition:border-color var(--t-fast),background var(--t-fast),color var(--t-fast)}
.pay-method .pos-kbd{position:absolute;top:5px;inset-inline-end:5px;font-size:10px;padding:2px 4px}
.pay-method:hover{border-color:var(--brand);color:var(--ink)}
.pay-method.on{background:var(--brand);border-color:var(--brand);color:var(--brand-ink)}
.pay-method.on .pos-kbd{color:var(--brand-ink);border-color:currentColor;background:transparent}
.pay-extras{display:grid;grid-template-columns:repeat(3,minmax(0,1fr));gap:8px}
.pay-extra{display:flex;align-items:center;justify-content:center;gap:6px;height:44px;border:1px dashed var(--line-strong);border-radius:var(--r-2);color:var(--ink-2);font-size:var(--fs-sm);white-space:nowrap}
.pay-extra:hover{border-style:solid;border-color:var(--brand);color:var(--ink)}
.pay-extra .pos-kbd{font-size:10px;padding:2px 4px}
.pos-pay > .ui-btn.primary.block{height:58px;font-size:17px;font-weight:700;border-radius:var(--r-2)}
.pay-rows{display:flex;flex-direction:column;gap:6px}
.pay-row{display:flex;align-items:center;gap:10px}
.pay-row input{flex:1;height:44px;font-size:18px;text-align:start}
.pay-change{display:flex;align-items:baseline;justify-content:space-between}
.pay-change strong{font-size:26px}
.grid-more{display:grid;grid-template-columns:repeat(3,minmax(0,1fr));gap:8px}
@media (max-width:860px){.pos-body{flex-direction:column}.pos-pay{width:auto;border-inline-start:0;border-top:1px solid var(--line)}}
/* the till is one screen: the goods scroll on their own and the basket with its total and «ادفع» never leaves the screen (1366×768 included) */
.pos{height:100vh;height:100dvh;display:flex;flex-direction:column;background:var(--ground);color:var(--ink)}
@media (max-width:860px){.pos{height:auto;min-height:100vh}}
.pos-gate{flex:1;min-height:0;overflow:auto;display:flex;flex-direction:column;align-items:center;justify-content:center;gap:16px;padding:24px;text-align:center}
.pos-gate h1{font-size:24px}
.pos-picks{display:grid;grid-template-columns:repeat(auto-fit,minmax(200px,1fr));gap:12px;width:min(720px,100%)}
.pos-head{height:56px;flex:none;display:flex;align-items:center;gap:12px;padding:0 16px;background:var(--tile);border-bottom:1px solid var(--line);overflow:hidden}
/* the store's name is the only thing here that may be cut; a chip that shrinks is a chip nobody can read */
.pos-head .pos-store{min-width:0;overflow:hidden;text-overflow:ellipsis;white-space:nowrap}
.pos-head .pos-chip{flex:none}
/* a pharmacy: the active ingredient under the name, and «روشتة» / «مراقب» on what needs one */
.pos-drug{display:block;font-size:var(--fs-xs, 12px);color:var(--ink-2);line-height:1.35}
.pos-rx{display:inline-block;margin-top:2px;font-size:11px;font-weight:700;padding:1px 7px;border-radius:999px;color:var(--brand-text, var(--ink));background:color-mix(in srgb,var(--brand) 12%,transparent);border:1px solid color-mix(in srgb,var(--brand) 35%,transparent);width:max-content}
@media (max-width:520px){.pos-head{gap:8px;padding:0 10px}.pos-chip{padding:0 9px;gap:6px}}
.pos-store{font-size:15px}
.pos-exit{flex:none;width:36px;height:36px;border-radius:var(--r-2);display:grid;place-items:center;color:var(--ink-2)}
.pos-exit:hover{background:var(--tile-2);color:var(--ink)}
.pos-chip{display:inline-flex;align-items:center;gap:8px;height:34px;padding:0 12px;border:1px solid var(--line);border-radius:var(--r-2);background:var(--tile-2);color:var(--ink-2);font-size:var(--fs-sm)}
.pos-chip:hover{color:var(--ink);border-color:var(--line-strong)}
.pos-chip.warn{border-color:var(--warning);color:var(--warning)}
.pos-chip.bad{border-color:var(--danger);color:var(--danger);background:color-mix(in srgb, var(--danger) 12%, transparent)}
.pos-foot{height:34px;flex:none;display:flex;align-items:center;gap:16px;padding:0 16px;background:var(--tile);border-top:1px solid var(--line);font-size:var(--fs-caption);color:var(--ink-3);overflow-x:auto}
.pos-key-hint{display:inline-flex;align-items:center;gap:6px;white-space:nowrap}
.pos-kbd{font-family:var(--mono);font-size:11px;line-height:1;padding:3px 6px;border:1px solid var(--line-strong);border-radius:4px;color:var(--ink-2);background:var(--tile-2);direction:ltr;unicode-bidi:isolate}
.pick-row{cursor:pointer}
.pick-row:hover{background:var(--tile-2)}
.done-box{align-items:center;text-align:center;padding:12px 0}
.done-total{font-size:40px;font-weight:700;font-family:var(--display)}
.done-change{font-size:18px;color:var(--ok)}
.qty input{width:90px;text-align:center}
@media (max-width:820px){.hide-sm{display:none}}
.pos-setup-printer{display:inline-flex;align-items:center;justify-content:center;min-height:44px;text-align:center}
.pos-printer-note{margin:0 0 10px;flex:none}
.pos-autoprint{display:inline-flex;align-items:center;gap:8px;min-height:44px;cursor:pointer}
.pos-autoprint input{width:18px;height:18px;accent-color:var(--brand)}
.pos-printer-link{display:inline-flex;align-items:center;min-height:44px;margin-inline-start:10px;font-weight:700;text-decoration:underline}
</style>
