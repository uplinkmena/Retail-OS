<template>
  <div class="stack lg">
    <RouterLink :to="base" class="vv-back"><UiIcon name="chevron-right" :size="16" />{{ w.jobs }}</RouterLink>
    <UiSkeleton v-if="!v" :lines="10" />
    <template v-else>
      <PageHeader :title="`${j.customer_label}${j.title ? ' — ' + j.title : ''}`" :description="[j.code, TRADE()[j.trade], j.address].filter(Boolean).join(' · ')">
        <template #actions>
          <UiBadge :tone="STATUS_TONE[j.status]" dot>{{ stageText(j, v.stages_of_trade) }}</UiBadge>
          <UiButton v-if="can('job.manage') && agreeing" variant="outline" icon="edit" :to="`${base}/${j.id}/edit`">{{ v.lines.length ? w.editQuote : w.makeQuote }}</UiButton>
          <UiButton v-if="j.status === 'quoted' && can('job.manage')" variant="outline" icon="whatsapp" :loading="busy === 'tell'" @click="tell('job_quote')">{{ $t('ابعت عرض السعر') }}</UiButton>
          <UiButton v-if="j.status === 'quoted' && can('job.manage')" variant="outline" icon="check" :loading="busy === 'approve'" @click="approve">{{ $t('العميل وافق') }}</UiButton>
          <UiButton v-if="['quoted', 'approved', 'in_progress', 'ready'].includes(j.status) && can('job.money') && j.left > 0" variant="primary" icon="wallet" @click="openPay">{{ j.paid - j.refunded < j.deposit_required ? $t('استلم العربون') : $t('استلم دفعة') }}</UiButton>
          <UiButton v-if="j.status === 'approved' && can('job.manage')" variant="primary" icon="play" :loading="busy === 'start'" @click="start">{{ $t('ابدأ الشغل') }}</UiButton>
          <UiButton v-if="['in_progress', 'ready'].includes(j.status) && can('job.money') && can('pos.sell')" variant="primary" icon="truck" @click="hoOpen = true">{{ j.status === 'ready' ? $t('اتسلّمت — حصّل الباقي') : $t('سلّمها دلوقتي') }}</UiButton>
          <a v-if="j.status === 'done' && j.sale_id" class="ui-btn outline" :href="`/receipt/${j.sale_id}`" target="_blank"><UiIcon name="receipt" :size="16" />{{ $t('الفاتورة') }}</a>
          <a v-if="v.lines.length" class="ui-btn ghost" :href="`${base}/${j.id}/quote`" target="_blank"><UiIcon name="printer" :size="16" />{{ kind === 'tailor' ? $t('اطبع الطلبية') : $t('اطبع عرض السعر') }}</a>
          <UiButton v-if="['done', 'cancelled'].includes(j.status) && v.lines.length && can('job.manage')" variant="outline" icon="refresh" :loading="busy === 'repeat'" @click="repeat">{{ $t('اعمل زيها') }}</UiButton>
        </template>
      </PageHeader>

      <!-- the stages, the one bold strip under the title -->
      <div v-if="['approved', 'in_progress', 'ready', 'done'].includes(j.status) && v.stages_of_trade.length" class="jp-stages">
        <div class="jb-stages">
          <span v-for="(s, i) in v.stages_of_trade" :key="s" class="jb-stage" :class="{ done: stageIdx > i || j.status === 'ready' || j.status === 'done', on: j.status === 'in_progress' && stageIdx === i }"><span class="n">{{ i + 1 }}</span>{{ s }}</span>
          <span class="jb-stage" :class="{ done: j.status === 'done', on: j.status === 'ready' }"><span class="n"><UiIcon name="check" :size="10" /></span>{{ $t('جاهزة') }}</span>
        </div>
        <div v-if="j.status === 'in_progress' && can('job.work')" class="row" style="gap:8px">
          <UiButton v-if="stageIdx > 0" size="sm" variant="ghost" :loading="busy === 'back'" @click="move('back')">{{ $t('رجّع مرحلة') }}</UiButton>
          <UiButton size="sm" variant="primary" icon="check" :disabled="gated" @click="openMove">{{ stageIdx + 1 < v.stages_of_trade.length ? $t('خلصت {0} →', [j.stage]) : $t('خلصت — جاهزة') }}</UiButton>
        </div>
        <p v-if="gated" class="jp-gate" role="status"><UiIcon name="lock" :size="14" />{{ proofSent ? $t('مستنيين موافقة العميل على البروفة — الطباعة ماتبدأش من غيرها.') : $t('ابعت البروفة للعميل — الطباعة ماتبدأش قبل ما يوافق.') }}</p>
      </div>

      <div class="vh-grid">
        <div class="stack">
          <section class="panel">
            <div class="panel-head"><h2>{{ w.lines }}</h2><span v-if="j.quote_version > 1" class="caption t-3">{{ $t('عرض السعر نسخة {0}', [j.quote_version]) }}</span></div>
            <div class="panel-body flush">
              <p v-if="!v.lines.length" class="nf-none">{{ j.request_text ? $t('طلب العميل: {0}', [j.request_text]) : $t('لسه مفيش بنود — اعمل عرض السعر بعد المعاينة.') }}</p>
              <ul v-else class="blx">
                <li v-for="l in v.lines" :key="l.id" class="jp-line" :class="{ nosk: kind === 'tailor' ? !itemKeys(l).length : sketchOf(l) === 'none', tl: kind === 'tailor' }">
                  <MeasureCard v-if="kind === 'tailor' && itemKeys(l).length" :keys="itemKeys(l)" :values="l.spec?.measures" size="md" />
                  <MeasureSketch v-else-if="kind !== 'tailor' && sketchOf(l) !== 'none'" :kind="sketchOf(l)" :pricing="l.pricing" :width="l.width_cm" :height="l.height_cm" :divisions="l.divisions" :fixed-part="l.fixed_part" :measure="l.measure" size="sm" />
                  <span class="jb-main">
                    <strong class="sm">{{ l.name }}<span v-if="l.qty !== 1" class="t-3"> × {{ fmtNum(l.qty) }}</span></strong>
                    <span v-if="l.spec?.person" class="caption t-2">{{ $t('المقاس لـ{0}', [l.spec.person]) }}</span>
                    <span v-if="kind === 'tailor' && sizesText(l.spec?.measures, itemKeys(l))" class="caption t-2 jp-sizes">{{ sizesText(l.spec?.measures, itemKeys(l)) }}</span>
                    <span class="caption t-2">{{ kind === 'tailor' ? '' : measureText(l) }}<template v-if="kind !== 'tailor' && optionText(l)"> · </template>{{ optionText(l) }}</span>
                    <span v-if="fabricText(l)" class="caption t-2">{{ fabricText(l) }}</span>
                    <span v-if="l.notes" class="caption t-3">{{ l.notes }}</span>
                  </span>
                  <span class="stack" style="gap:0;align-items:flex-end"><strong class="num sm">{{ fmtMoney(l.total, cur) }}</strong><span class="caption t-3">{{ fmtNum(l.unit_price, 2) }} / {{ UNIT()[l.pricing] }}<bdi v-if="l.pct" class="ltr"> +{{ l.pct }}%</bdi></span></span>
                </li>
              </ul>
              <p v-if="v.lines.length && j.request_text" class="caption t-3" style="margin:0;padding:10px 18px 14px">{{ $t('طلب العميل: {0}', [j.request_text]) }}</p>
            </div>
          </section>

          <ProofsPanel v-if="kind === 'press'" :job-id="j.id" :proofs="v.proofs || []" :dims="proofDims" :open="open" :can-work="can('job.work')" :can-manage="can('job.manage')" @changed="load" />

          <section class="panel">
            <div class="panel-head"><h2>{{ $t('الحكاية') }}</h2>
              <div v-if="can('job.work') && open" class="row" style="gap:6px">
                <label class="ui-btn ghost sm"><UiIcon :name="busy === 'photo' ? 'spinner' : 'camera'" :size="14" />{{ $t('صورة') }}<input type="file" accept="image/jpeg,image/png,image/webp" capture="environment" class="sr-only" @change="upload" /></label>
                <UiButton size="sm" variant="ghost" icon="note" @click="noteOpen = true">{{ $t('ملاحظة') }}</UiButton>
              </div>
            </div>
            <div class="panel-body">
              <ol class="jp-story">
                <li v-for="(s, i) in [...v.stages].reverse()" :key="i">
                  <span class="jp-dot" :class="{ on: i === 0 }"></span>
                  <span class="grow stack" style="gap:2px">
                    <span class="sm"><strong>{{ storyLabel(s.stage) }}</strong><span v-if="s.note" class="t-2"> — {{ s.note }}</span></span>
                    <span class="caption t-3">{{ stampIn(s.at, tz) }}<template v-if="s.by_label"> · {{ s.by_label }}</template></span>
                    <a v-if="s.photo_media_id" :href="photo(s.photo_media_id, 'md')" target="_blank" class="jp-ph"><img :src="photo(s.photo_media_id, 'sm')" alt="" loading="lazy" /></a>
                  </span>
                </li>
              </ol>
            </div>
          </section>

          <section class="panel">
            <div class="panel-head"><h2>{{ w.team }}</h2><span class="caption t-3">{{ v.workers.length ? $t('{0} على الشغلانة دي', [fmtMoney(v.workers.reduce((n: number, w: any) => n + w.wage, 0), cur)]) : '' }}</span></div>
            <div class="panel-body stack">
              <p v-if="!v.workers.length" class="caption t-3" style="margin:0">{{ $t('اكتب مين اشتغل فيها وأجرته — بتتجمع في كشف الأجور.') }}</p>
              <ul v-else class="blx">
                <li v-for="w in v.workers" :key="w.id" class="row between" style="padding:8px 0">
                  <span class="grow stack" style="gap:0"><strong class="sm">{{ w.name }}</strong><span class="caption t-3">{{ [w.role, w.paid_at ? $t('اتدفعت') : $t('مستحقة')].filter(Boolean).join(' · ') }}</span></span>
                  <span class="num sm">{{ fmtMoney(w.wage, cur) }}</span>
                  <button v-if="!w.paid_at && can('job.work')" type="button" class="vv-x" :aria-label="$t('شيل {0}', [w.name])" @click="removeWorker(w)"><UiIcon name="trash" :size="14" /></button>
                </li>
              </ul>
              <div v-if="can('job.work') && j.status !== 'cancelled'" class="jp-wk">
                <UiSelect v-model="wk.user_id" :aria-label="$t('صنايعي من الموظفين')" :options="[{ value: '', label: $t('اسم من برّه') }, ...staff.map((s: any) => ({ value: s.id, label: s.name }))]" @update:model-value="(id: any) => { const s = staff.find((x: any) => x.id === id); if (s) wk.name = s.name; }" />
                <UiInput v-if="!wk.user_id" v-model="wk.name" :placeholder="$t('اسم الصنايعي')" :aria-label="$t('اسم الصنايعي')" />
                <UiInput v-model="wk.role" :placeholder="$t('قص، تركيب…')" :aria-label="$t('الدور')" />
                <UiInput v-model="wk.wage" type="number" dir="ltr" :placeholder="$t('الأجرة')" :aria-label="$t('الأجرة')" />
                <UiButton size="sm" icon="plus" :disabled="wk.name.trim().length < 2 || !(Number(wk.wage) >= 0)" :loading="busy === 'wk'" @click="addWorker">{{ $t('ضيف') }}</UiButton>
              </div>
            </div>
          </section>
        </div>

        <aside class="stack">
          <section class="panel">
            <div class="panel-head"><h2>{{ $t('الفلوس') }}</h2></div>
            <div class="panel-body jb-facts">
              <div><span>{{ $t('عرض السعر') }}</span><strong>{{ fmtMoney(j.total, cur) }}</strong></div>
              <div v-if="j.status !== 'done'"><span>{{ $t('العربون المطلوب') }}</span><span class="num sm">{{ fmtMoney(j.deposit_required, cur) }}</span></div>
              <div><span>{{ $t('اتدفع') }}</span><strong class="t-ok">{{ fmtMoney(j.paid - j.refunded, cur) }}</strong></div>
              <div v-if="j.status !== 'done' && j.status !== 'cancelled'"><span>{{ $t('الباقي') }}</span><strong :class="j.left > 0 ? 't-bad' : 't-ok'">{{ fmtMoney(j.left, cur) }}</strong></div>
              <div v-if="v.customer?.balance"><span>{{ $t('على حسابه في الورشة') }}</span><span class="num sm t-bad">{{ fmtMoney(v.customer.balance, cur) }}</span></div>
            </div>
            <div v-if="v.payments.length" class="panel-foot" style="flex-direction:column;align-items:stretch;gap:4px">
              <div v-for="(p, i) in v.payments" :key="i" class="row between caption"><span>{{ p.kind === 'refund' ? $t('رد') : methodText(p.method) }} · {{ stampIn(p.at, tz) }}</span><span class="num" :class="p.kind === 'refund' ? 't-bad' : ''">{{ p.kind === 'refund' ? '−' : '' }}{{ fmtMoney(p.amount, cur) }}</span></div>
            </div>
            <div v-if="open && j.left > 0 && can('job.manage') && j.status !== 'quoted'" class="panel-foot"><UiButton size="sm" variant="ghost" icon="whatsapp" :loading="busy === 'tell'" @click="tell('job_balance')">{{ $t('فكّره بالباقي') }}</UiButton></div>
          </section>

          <section class="panel">
            <div class="panel-head"><h2>{{ $t('المواعيد') }}</h2></div>
            <div class="panel-body jb-facts">
              <div v-if="kind === 'workshop'"><span>{{ $t('المعاينة') }}</span><span class="sm">{{ j.visit_at ? stampIn(j.visit_at, tz) : '—' }}</span></div>
              <div><span>{{ $t('التسليم') }}</span><span class="sm" :class="{ 't-bad': late }">{{ j.due_on ? dayText(j.due_on) : '—' }}<template v-if="late"> · {{ $t('متأخرة') }}</template></span></div>
              <div v-if="kind === 'tailor'"><span>{{ $t('البروفة') }}</span><span class="sm">{{ j.fitting_at ? stampIn(j.fitting_at, tz) : '—' }}</span></div>
              <div v-else><span>{{ $t('ميعاد التركيب') }}</span><span class="sm">{{ j.install_at ? stampIn(j.install_at, tz) : '—' }}</span></div>
              <div v-if="j.handed_at"><span>{{ $t('اتسلّمت') }}</span><span class="sm">{{ stampIn(j.handed_at, tz) }}</span></div>
            </div>
            <div v-if="can('job.manage') && open" class="panel-foot">
              <UiButton v-if="['enquiry', 'visit'].includes(j.status)" size="sm" variant="outline" icon="calendar" @click="openWhen('visit')">{{ j.visit_at ? $t('غيّر المعاينة') : $t('حدد المعاينة') }}</UiButton>
              <UiButton v-if="kind === 'tailor' && ['quoted', 'approved', 'in_progress', 'ready'].includes(j.status)" size="sm" variant="outline" icon="calendar" @click="openWhen('fitting')">{{ j.fitting_at ? $t('غيّر ميعاد البروفة') : $t('ميعاد البروفة') }}</UiButton>
              <UiButton v-else-if="kind !== 'tailor' && ['approved', 'in_progress', 'ready'].includes(j.status)" size="sm" variant="outline" icon="calendar" @click="openWhen('install')">{{ j.install_at ? $t('غيّر ميعاد التركيب') : $t('ميعاد التركيب') }}</UiButton>
            </div>
          </section>

          <section class="panel">
            <div class="panel-head"><h2>{{ $t('العميل') }}</h2></div>
            <div class="panel-body jb-facts">
              <div><span>{{ $t('الاسم') }}</span><span class="sm">{{ j.customer_label }}</span></div>
              <div v-if="j.phone"><span>{{ $t('الموبايل') }}</span><a :href="`tel:${j.phone}`" dir="ltr" class="sm">{{ j.phone }}</a></div>
              <div v-if="j.address"><span>{{ $t('العنوان') }}</span><span class="sm" style="text-align:end">{{ j.address }}</span></div>
              <div v-if="j.lead_name"><span>{{ $t('المسؤول') }}</span><span class="sm">{{ j.lead_name }}</span></div>
              <div v-if="j.source === 'online'"><span>{{ $t('جات من') }}</span><span class="sm">{{ $t('التطبيق') }}</span></div>
            </div>
            <div v-if="j.notes" class="panel-foot caption t-2">{{ j.notes }}</div>
          </section>
          <UiButton v-if="open && can('job.money')" variant="ghost" icon="close" block @click="cancelOpen = true">{{ $t('إلغاء الشغلانة') }}</UiButton>
          <p v-if="j.status === 'cancelled'" class="bl-notes"><UiIcon name="info" :size="15" />{{ $t('اتلغت: {0}', [j.cancelled_reason]) }}</p>
        </aside>
      </div>
    </template>

    <!-- money in -->
    <UiModal :open="payOpen" :title="j && j.paid - j.refunded < j.deposit_required ? $t('استلام العربون') : $t('استلام دفعة')" size="sm" @close="payOpen = false">
      <div class="stack">
        <UiField :label="$t('المبلغ')" :hint="j ? $t('الباقي {0}', [fmtMoney(j.left, cur)]) : ''" v-slot="x"><UiInput :id="x.id" v-model="pay.amount" type="number" dir="ltr" /></UiField>
        <UiField :label="$t('طريقة الدفع')" v-slot="x"><UiSelect :id="x.id" v-model="pay.method" :options="PAY_METHODS()" /></UiField>
        <UiField v-if="pay.method !== 'cash'" :label="$t('مرجع العملية')" v-slot="x"><UiInput :id="x.id" v-model="pay.reference" mono /></UiField>
        <p v-if="pay.method === 'cash'" class="caption t-3" style="margin:0">{{ $t('الكاش بيدخل في ورديتك المفتوحة.') }}</p>
      </div>
      <template #footer><UiButton variant="primary" icon="check" :disabled="!(Number(pay.amount) > 0)" :loading="busy === 'pay'" @click="doPay">{{ $t('استلم {0}', [fmtMoney(Number(pay.amount) || 0, cur)]) }}</UiButton></template>
    </UiModal>

    <!-- a date -->
    <UiModal :open="!!when" :title="when === 'visit' ? $t('ميعاد المعاينة') : when === 'fitting' ? $t('ميعاد البروفة') : $t('ميعاد التركيب')" size="sm" @close="when = ''">
      <UiField :label="$t('الميعاد')" v-slot="x"><UiInput :id="x.id" v-model="whenLocal" type="datetime-local" dir="ltr" /></UiField>
      <p v-if="when !== 'visit'" class="caption t-3" style="margin:10px 0 0">{{ $t('العميل هيجيله واتساب بالميعاد.') }}</p>
      <template #footer><UiButton variant="primary" icon="check" :disabled="!whenLocal" :loading="busy === 'when'" @click="saveWhen">{{ $t('حفظ') }}</UiButton></template>
    </UiModal>

    <!-- a stage done -->
    <UiModal :open="moveOpen" :title="stageIdx + 1 < (v?.stages_of_trade.length || 0) ? $t('خلصت {0}؟', [j?.stage]) : $t('الشغلانة جاهزة؟')" size="sm" @close="moveOpen = false">
      <div class="stack">
        <UiField :label="$t('ملاحظة (اختياري)')" v-slot="x"><UiInput :id="x.id" v-model="mv.note" /></UiField>
        <label class="ui-btn outline sm" style="align-self:flex-start"><UiIcon :name="busy === 'mvphoto' ? 'spinner' : 'camera'" :size="14" />{{ mv.photo_media_id ? $t('الصورة اتحطت') : $t('صورة المرحلة') }}<input type="file" accept="image/jpeg,image/png,image/webp" capture="environment" class="sr-only" @change="uploadForMove" /></label>
      </div>
      <template #footer><UiButton variant="primary" icon="check" :loading="busy === 'next'" @click="move('next')">{{ $t('تمام') }}</UiButton></template>
    </UiModal>

    <UiModal :open="noteOpen" :title="$t('ملاحظة على الشغلانة')" size="sm" @close="noteOpen = false">
      <UiField :label="$t('الملاحظة')" v-slot="x"><UiTextarea :id="x.id" v-model="noteText" :rows="3" /></UiField>
      <template #footer><UiButton variant="primary" icon="check" :disabled="noteText.trim().length < 2" :loading="busy === 'note'" @click="addNote">{{ $t('حفظ') }}</UiButton></template>
    </UiModal>

    <!-- the handover -->
    <UiModal :open="hoOpen" :title="$t('التسليم والحساب')" @close="hoOpen = false">
      <div v-if="j" class="stack">
        <div class="jb-facts">
          <div><span>{{ $t('الإجمالي') }}</span><strong>{{ fmtMoney(j.total, cur) }}</strong></div>
          <div><span>{{ $t('من العربون والدفعات') }}</span><span class="num sm t-ok">{{ fmtMoney(j.paid - j.refunded, cur) }}</span></div>
          <div><span>{{ $t('الباقي دلوقتي') }}</span><strong :class="j.left > 0 ? 't-bad' : 't-ok'">{{ fmtMoney(j.left, cur) }}</strong></div>
        </div>
        <template v-if="j.left > 0">
          <UiField :label="$t('الباقي بيتدفع')" v-slot="x"><UiSelect :id="x.id" v-model="ho.method" :options="[...PAY_METHODS(), ...(v.customer && can('customer.credit') ? [{ value: 'credit', label: $t('على الحساب') }] : [])]" /></UiField>
          <UiField v-if="ho.method !== 'cash' && ho.method !== 'credit'" :label="$t('مرجع العملية')" v-slot="x"><UiInput :id="x.id" v-model="ho.reference" mono /></UiField>
        </template>
        <UiField v-if="registers.length > 1" :label="$t('الخزنة')" v-slot="x"><UiSelect :id="x.id" v-model="ho.register_id" :options="registers.map((r: any) => ({ value: r.id, label: r.name }))" /></UiField>
        <UiAlert v-if="!registers.length" tone="warning">{{ $t('مفيش خزنة مفتوحة. افتح وردية الأول.') }}</UiAlert>
        <label class="ui-btn outline sm" style="align-self:flex-start"><UiIcon :name="busy === 'hophoto' ? 'spinner' : 'camera'" :size="14" />{{ ho.photo_media_id ? $t('صورة الاستلام اتحطت') : $t('صورة الاستلام') }}<input type="file" accept="image/jpeg,image/png,image/webp" capture="environment" class="sr-only" @change="uploadForHandover" /></label>
        <p class="caption t-3" style="margin:0">{{ $t('هتتعمل فاتورة واحدة بكل البنود، مدفوعة من العربون والباقي، وبتتطبع.') }}</p>
      </div>
      <template #footer><UiButton variant="primary" icon="check" :disabled="!ho.register_id" :loading="busy === 'ho'" @click="doHandover">{{ j && j.left > 0 ? $t('حصّل {0} وسلّم', [fmtMoney(j.left, cur)]) : $t('سلّم') }}</UiButton></template>
    </UiModal>

    <UiModal :open="cancelOpen" :title="$t('إلغاء الشغلانة')" size="sm" @close="cancelOpen = false">
      <div v-if="j" class="stack">
        <UiField :label="$t('السبب')" v-slot="x"><UiInput :id="x.id" v-model="cn.reason" :placeholder="$t('العميل غيّر رأيه')" /></UiField>
        <template v-if="j.paid - j.refunded > 0">
          <UiField :label="$t('يرجع للعميل')" :hint="$t('اتدفع {0} — واللي مش هيرجع بيتعمله إيصال', [fmtMoney(j.paid - j.refunded, cur)])" v-slot="x"><UiInput :id="x.id" v-model="cn.refund" type="number" dir="ltr" /></UiField>
          <UiField :label="$t('طريقة الرد')" v-slot="x"><UiSelect :id="x.id" v-model="cn.method" :options="PAY_METHODS()" /></UiField>
          <UiField v-if="Number(cn.refund) < j.paid - j.refunded && registers.length > 1" :label="$t('الخزنة للإيصال')" v-slot="x"><UiSelect :id="x.id" v-model="cn.register_id" :options="registers.map((r: any) => ({ value: r.id, label: r.name }))" /></UiField>
        </template>
      </div>
      <template #footer><UiButton variant="danger" icon="close" :disabled="cn.reason.trim().length < 2" :loading="busy === 'cancel'" @click="doCancel">{{ $t('ألغي الشغلانة') }}</UiButton></template>
    </UiModal>
  </div>
</template>
<script setup lang="ts">
import { computed, onMounted, reactive, ref, watch } from 'vue';
import { useRoute, useRouter } from 'vue-router';
import PageHeader from '../../shell/PageHeader.vue';
import { UiAlert, UiBadge, UiButton, UiField, UiIcon, UiInput, UiModal, UiSelect, UiSkeleton, UiTextarea, confirm, fmtMoney, fmtNum, toast } from '../../ui';
import { api, errText } from '../../api';
import { can, me } from '../session';
import { t } from '../../i18n';
import { dayText, stampIn, methodText } from '../bookings';
import { TRADE, STATUS, STATUS_TONE, UNIT, PAY_METHODS, measureText, stageText, toLocalInput, fromLocalInput, useVertical, fabricText, sizesText } from '../jobs';
import MeasureSketch from '../components/MeasureSketch.vue';
import MeasureCard from '../components/MeasureCard.vue';
import ProofsPanel from '../components/ProofsPanel.vue';
import '../nursery.css';
import '../day.css';
import '../books.css';
import '../vet.css';
import '../jobs.css';

/** One job: its lines with their sketches, its story, its money, its dates, its craftsmen — and every move it can make from where it stands. */
const route = useRoute(); const router = useRouter();
const { kind, base, w } = useVertical();
const cur = computed(() => me.value?.tenant.currency || 'EGP');
const tz = computed(() => me.value?.tenant.timezone || 'Africa/Cairo');
const v = ref<any>(null); const busy = ref(''); const staff = ref<any[]>([]); const registers = ref<any[]>([]);
const j = computed(() => v.value?.job);
const open = computed(() => !!j.value && !['done', 'cancelled'].includes(j.value.status));
const agreeing = computed(() => !!j.value && ['enquiry', 'visit', 'quoted', 'approved'].includes(j.value.status));
/** The print trade's gate, said out loud: printing waits for the newest proof to be approved. */
const newestProof = computed(() => (v.value?.proofs || []).find((x: any) => x.status !== 'replaced'));
const gated = computed(() => kind.value === 'press' && j.value?.status === 'in_progress' && j.value?.stage === 'بروفة' && newestProof.value?.status !== 'approved');
const proofSent = computed(() => newestProof.value?.status === 'sent');
const stageIdx = computed(() => (j.value?.stage ? (v.value.stages_of_trade || []).indexOf(j.value.stage) : -1));
const today = computed(() => new Date().toLocaleDateString('en-CA', { timeZone: tz.value }));
const late = computed(() => !!j.value?.due_on && j.value.due_on < today.value && ['approved', 'in_progress'].includes(j.value.status));
const photo = (id: string, size: 'sm' | 'md') => `/api/v1/jobs/media/${id}/${size}.webp`;
const sketchOf = (l: any) => l.sketch || (l.pricing === 'm2' ? (l.name.includes('دولاب') || l.name.includes('وحدة') ? 'box' : 'opening') : l.pricing === 'piece' && (l.width_cm || l.height_cm) ? 'box' : 'none');
const itemKeys = (l: any): string[] => l.item_meta?.measures || [];
/** the size the proof is drawn at: the first line that has one */
const proofDims = computed(() => { const l = (v.value?.lines || []).find((x: any) => x.width_cm && x.height_cm); return l ? { w: l.width_cm, h: l.height_cm } : null; });
const optionText = (l: any) => Object.values(l.options || {}).filter(Boolean).join('، ');
const storyLabel = (s: string) => ({ enquiry: t('طلب جديد'), visit: t('اتحددت معاينة'), quoted: t('عرض سعر'), approved: t('العميل وافق'), ready: t('جاهزة'), done: t('اتسلّمت'), cancelled: t('اتلغت'), install_set: t('ميعاد التركيب'), fitting_set: t('ميعاد البروفة'), proof_added: t('بروفة جديدة'), proof_sent: t('اتبعتت البروفة للعميل'), proof_approved: t('البروفة اتوافق عليها'), proof_changes: t('العميل عايز تعديل في البروفة') } as any)[s] || STATUS()[s] || s;
async function load() { try { v.value = await api.get(`/api/v1/jobs/${route.params.id}`); } catch (e) { toast.error(errText(e)); } }
async function act(key: string, fn: () => Promise<any>, ok?: string) { busy.value = key; try { const r = await fn(); if (ok) toast.success(ok); if (r?.job?.job) v.value = { ...v.value, ...r.job }; else if (r?.job) v.value = { ...v.value, ...r }; await load(); } catch (e) { toast.error(errText(e)); } finally { busy.value = ''; } }
async function repeat() {
  busy.value = 'repeat';
  try { const r = await api.post(`/api/v1/jobs/${j.value.id}/repeat`, {}); toast.success(t('اتعملت نسخة جديدة — {0}', [r.job.code])); await router.push(`${base.value}/${r.job.id}`); }
  catch (e) { toast.error(errText(e)); } finally { busy.value = ''; }
}
watch(() => route.params.id, (id) => { if (id) { v.value = null; load(); } });
const approve = () => act('approve', () => api.post(`/api/v1/jobs/${j.value.id}/approve`, {}), t('اتسجل إن العميل وافق'));
const start = () => act('start', () => api.post(`/api/v1/jobs/${j.value.id}/start`, {}), t('الشغل بدأ'));
const tell = (event: string) => act('tell', async () => { const r = await api.post(`/api/v1/jobs/${j.value.id}/tell`, { event }); toast[r.sent ? 'success' : 'error'](r.sent ? t('اتبعت على واتساب') : t('ماتبعتش — الواتساب مش متوصل أو مفيش موبايل')); });

/* money in */
const payOpen = ref(false); const pay = reactive({ amount: '', method: 'cash', reference: '' });
function openPay() { const need = Math.max(0, j.value.deposit_required - (j.value.paid - j.value.refunded)); pay.amount = String(j.value.status === 'ready' ? j.value.left : need > 0 ? need : j.value.left); pay.method = 'cash'; pay.reference = ''; payOpen.value = true; }
const doPay = () => act('pay', async () => { const r = await api.post(`/api/v1/jobs/${j.value.id}/pay`, { amount: Number(pay.amount), method: pay.method, reference: pay.reference.trim() || null }); payOpen.value = false; return r; }, t('اتسجلت'));

/* dates */
const when = ref<'' | 'visit' | 'install' | 'fitting'>(''); const whenLocal = ref('');
function openWhen(k: 'visit' | 'install' | 'fitting') { when.value = k; whenLocal.value = toLocalInput(k === 'visit' ? j.value.visit_at : k === 'fitting' ? j.value.fitting_at : j.value.install_at, tz.value); }
const saveWhen = () => act('when', async () => { const iso = fromLocalInput(whenLocal.value, tz.value); const id = j.value.id; const r = when.value === 'visit' ? await api.put(`/api/v1/jobs/${id}`, { visit_at: iso }) : when.value === 'fitting' ? await api.post(`/api/v1/jobs/${id}/fitting`, { fitting_at: iso }) : await api.post(`/api/v1/jobs/${id}/install`, { install_at: iso }); when.value = ''; return r; }, t('الميعاد اتحفظ'));

/* stages, notes, photos */
const moveOpen = ref(false); const mv = reactive({ note: '', photo_media_id: '' });
function openMove() { mv.note = ''; mv.photo_media_id = ''; moveOpen.value = true; }
const move = (to: 'next' | 'back') => act(to, async () => { const r = await api.post(`/api/v1/jobs/${j.value.id}/stage`, { to, note: to === 'next' ? mv.note.trim() || null : null, photo_media_id: to === 'next' ? mv.photo_media_id || null : null }); moveOpen.value = false; return r; });
const noteOpen = ref(false); const noteText = ref('');
const addNote = () => act('note', async () => { const r = await api.post(`/api/v1/jobs/${j.value.id}/note`, { note: noteText.value.trim() }); noteOpen.value = false; noteText.value = ''; return r; });
async function uploadTo(e: Event, key: string): Promise<string | null> {
  const file = (e.target as HTMLInputElement).files?.[0]; if (!file) return null;
  busy.value = key;
  try { return (await api.upload(`/api/v1/jobs/${j.value.id}/photos`, file, file.name)).media_id; } catch (err) { toast.error(errText(err)); return null; } finally { busy.value = ''; (e.target as HTMLInputElement).value = ''; }
}
async function upload(e: Event) { const id = await uploadTo(e, 'photo'); if (id) await act('note', () => api.post(`/api/v1/jobs/${j.value.id}/note`, { photo_media_id: id }), t('الصورة اتحفظت')); }
async function uploadForMove(e: Event) { const id = await uploadTo(e, 'mvphoto'); if (id) mv.photo_media_id = id; }
async function uploadForHandover(e: Event) { const id = await uploadTo(e, 'hophoto'); if (id) ho.photo_media_id = id; }

/* workers */
const wk = reactive({ user_id: '', name: '', role: '', wage: '' });
const addWorker = () => act('wk', async () => { await api.post(`/api/v1/jobs/${j.value.id}/workers`, { user_id: wk.user_id || null, name: wk.name.trim(), role: wk.role.trim() || null, wage: Number(wk.wage) || 0 }); Object.assign(wk, { user_id: '', name: '', role: '', wage: '' }); });
async function removeWorker(w: any) { if (!(await confirm({ title: t('تشيل {0} من الشغلانة؟', [w.name]), confirmLabel: t('شيله'), cancelLabel: t('سيبه') }))) return; await act('wk', () => api.del(`/api/v1/jobs/${j.value.id}/workers/${w.id}`)); }

/* the handover and cancelling */
const hoOpen = ref(false); const ho = reactive({ method: 'cash', reference: '', register_id: '', photo_media_id: '' });
const doHandover = () => act('ho', async () => {
  const rest = j.value.left > 0 ? [{ method: ho.method, amount: j.value.left, reference: ho.reference.trim() || null }] : [];
  const r = await api.post(`/api/v1/jobs/${j.value.id}/handover`, { register_id: ho.register_id, payments: rest, photo_media_id: ho.photo_media_id || null });
  hoOpen.value = false; toast.success(t('اتسلّمت — فاتورة {0}', [r.sale.code])); window.open(`/receipt/${r.sale.id}`, '_blank'); return r;
});
const cancelOpen = ref(false); const cn = reactive({ reason: '', refund: '', method: 'cash', register_id: '' });
const doCancel = () => act('cancel', async () => { const r = await api.post(`/api/v1/jobs/${j.value.id}/cancel`, { reason: cn.reason.trim(), refund: Number(cn.refund) || 0, method: cn.method, register_id: cn.register_id || registers.value[0]?.id || null }); cancelOpen.value = false; return r; }, t('اتلغت'));

onMounted(async () => {
  await load();
  try { const s = await api.get('/api/v1/jobs/setup'); staff.value = s.staff; } catch { /* no names to pick from */ }
  try { registers.value = (await api.get('/api/v1/pos/boot')).registers || []; ho.register_id = registers.value.find((r: any) => r.open_shifts > 0)?.id || registers.value[0]?.id || ''; cn.register_id = ho.register_id; } catch { /* no till */ }
  if (j.value) cn.refund = String(j.value.paid - j.value.refunded);
});
</script>
<style>
.jp-gate{flex:1 1 100%;display:flex;align-items:center;gap:8px;margin:0;padding:8px 12px;border-radius:var(--r-2);background:var(--warn-soft);color:var(--warn);font-size:var(--fs-sm);font-weight:600}
.jp-stages{display:flex;align-items:center;justify-content:space-between;gap:12px;flex-wrap:wrap;padding:12px 16px;border:1px solid var(--line);border-radius:var(--r-3);background:var(--tile);box-shadow:var(--shadow-1)}
.jp-line{display:grid;grid-template-columns:120px minmax(0,1fr) auto;gap:14px;align-items:center;padding:12px 18px}
.jp-line.nosk{grid-template-columns:minmax(0,1fr) auto}
.jp-line .mc{max-width:150px}
.jp-line.tl{grid-template-columns:210px minmax(0,1fr) auto;align-items:start}.jp-line.tl .mc{max-width:210px}.jp-line.tl.nosk{grid-template-columns:minmax(0,1fr) auto}
.jp-sizes{line-height:1.7}
.jp-story{list-style:none;margin:0;padding:0;display:flex;flex-direction:column;gap:14px}
.jp-story li{display:flex;gap:12px;align-items:flex-start}
.jp-dot{width:10px;height:10px;margin-top:6px;border-radius:50%;background:var(--line-strong);flex:none}
.jp-dot.on{background:var(--brand);box-shadow:0 0 0 3px var(--brand-soft)}
.jp-ph{display:inline-block;margin-top:6px}
.jp-ph img{width:96px;height:96px;object-fit:cover;border-radius:var(--r-2);border:1px solid var(--line)}
.jp-wk{display:grid;grid-template-columns:minmax(120px,1fr) minmax(120px,1fr) 110px 100px auto;gap:8px;align-items:center}
@media (max-width:760px){.jp-line,.jp-line.tl{grid-template-columns:minmax(0,1fr) auto}.jp-line .msk,.jp-line .mc{display:none}.jp-wk{grid-template-columns:1fr 1fr}}
</style>
