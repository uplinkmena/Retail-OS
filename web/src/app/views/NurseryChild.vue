<template>
  <div class="stack lg">
    <UiSkeleton v-if="!d && !error" :lines="8" />
    <UiError v-else-if="error" :request-id="error?.body?.request_id" @retry="load" />
    <template v-else-if="d">
      <PageHeader :title="k.name" :crumbs="[{ label: $t('الأطفال'), to: '/children' }, { label: k.code }]">
        <template #actions>
          <UiButton v-if="k.status === 'waitlist' && can('nursery.children')" variant="primary" icon="check" @click="enrol">{{ $t('سجّله في الحضانة') }}</UiButton>
          <UiButton variant="ghost" icon="printer" :to="`/nursery-cards?child_ids=${k.id}`">{{ $t('كارت الطفل') }}</UiButton>
          <UiMenu v-if="can('nursery.children')" :items="menu"><template #trigger><UiButton variant="secondary" icon="dots" :aria-label="$t('إجراءات')" /></template></UiMenu>
        </template>
      </PageHeader>

      <section class="panel nf-hero">
        <div class="panel-body row" style="gap:18px;align-items:center">
          <label class="nf-photo" :class="{ can: can('nursery.children') }" :title="$t('غيّر الصورة')">
            <ChildAvatar :name="k.name" :src="staffPhoto(k.photo_media_id, 'md')" :color="k.room_color" size="xl" :alert="severe.length > 0" />
            <span v-if="can('nursery.children')" class="nf-cam"><UiIcon name="camera" :size="14" /></span>
            <input v-if="can('nursery.children')" type="file" accept="image/*" class="sr-only" @change="uploadPhoto" />
          </label>
          <div class="stack grow" style="gap:6px;min-width:0">
            <div class="row" style="gap:8px"><h2 class="nf-name">{{ k.nickname ? `${k.name} (${k.nickname})` : k.name }}</h2><UiBadge :tone="CHILD_TONE[k.status]" dot>{{ CHILD_STATUS()[k.status] }}</UiBadge></div>
            <span class="sm t-2">{{ [k.age, k.room, programText(k.program), k.branch].filter(Boolean).join(' · ') }}</span>
            <span class="caption t-3"><span class="mono ltr">{{ k.code }}</span><template v-if="k.starts_on"> · {{ $t('من {0}', [dayText(k.starts_on)]) }}</template><template v-if="k.left_on"> · {{ $t('لحد {0}', [dayText(k.left_on)]) }}</template></span>
          </div>
          <div class="nf-stats">
            <div><span class="num">{{ d.stats.present }}</span><span class="caption t-3">{{ $t('يوم حضور') }}</span></div>
            <div><span class="num">{{ d.stats.away }}</span><span class="caption t-3">{{ $t('غياب') }}</span></div>
            <div v-if="hasModule('nursery_fees')"><span class="num" :class="d.stats.owes > 0 ? 't-bad' : ''">{{ fmtMoney(d.stats.owes, currency) }}</span><span class="caption t-3">{{ $t('عليه') }}</span></div>
          </div>
        </div>
      </section>
      <UiAlert v-if="severe.length" tone="danger" :title="$t('حساسية شديدة')">{{ allergyNames(severe) }}</UiAlert>
      <UiAlert v-else-if="k.allergies?.length" tone="warning" :title="$t('حساسية')">{{ allergyNames(k.allergies) }}</UiAlert>

      <UiTabs v-model="tab" :tabs="tabs" />

      <!-- overview -->
      <div v-if="tab === 'info'" class="grid auto-2">
        <section class="panel"><div class="panel-head"><h2>{{ $t('البيانات') }}</h2><UiButton v-if="can('nursery.children')" size="sm" variant="ghost" icon="edit" @click="openEdit">{{ $t('تعديل') }}</UiButton></div>
          <div class="panel-body"><dl class="kv">
            <dt>{{ $t('تاريخ الميلاد') }}</dt><dd>{{ k.birthdate ? `${dayText(k.birthdate)} · ${k.age}` : '—' }}</dd>
            <dt>{{ $t('النوع') }}</dt><dd>{{ k.gender === 'm' ? $t('ولد') : k.gender === 'f' ? $t('بنت') : '—' }}</dd>
            <dt>{{ $t('الفصل') }}</dt><dd>{{ k.room || '—' }}</dd>
            <dt>{{ $t('البرنامج') }}</dt><dd>{{ programText(k.program) }}</dd>
            <dt>{{ $t('أيام الحضور') }}</dt><dd>{{ (k.days || []).map((x: number) => DAYS()[x]).join('، ') }}</dd>
            <dt v-if="hasModule('nursery_bus')">{{ $t('الباص') }}</dt><dd v-if="hasModule('nursery_bus')">{{ d.bus ? `${d.bus.route} — ${d.bus.stop} (${[d.bus.am ? $t('صباحي') : '', d.bus.pm ? $t('مسائي') : ''].filter(Boolean).join(' + ')})` : $t('مش بيركب الباص') }}
              <UiButton v-if="can('nursery.children')" size="sm" variant="ghost" @click="openBus">{{ $t('غيّر') }}</UiButton></dd>
            <dt>{{ $t('ملاحظات') }}</dt><dd>{{ k.notes || '—' }}</dd>
          </dl></div>
        </section>
        <section class="panel"><div class="panel-head"><h2>{{ $t('الصحة') }}</h2></div>
          <div class="panel-body"><dl class="kv">
            <dt>{{ $t('الحساسية') }}</dt><dd>{{ allergyNames(k.allergies) || '—' }}</dd>
            <dt>{{ $t('ملاحظات صحية') }}</dt><dd>{{ k.medical_notes || '—' }}</dd>
            <dt>{{ $t('أكل خاص') }}</dt><dd>{{ k.diet || '—' }}</dd>
            <dt>{{ $t('فصيلة الدم') }}</dt><dd class="ltr">{{ k.blood_type || '—' }}</dd>
            <dt>{{ $t('دكتور الأطفال') }}</dt><dd>{{ k.doctor_name || '—' }}<template v-if="k.doctor_phone"> · <span class="mono ltr">{{ k.doctor_phone }}</span></template></dd>
          </dl></div>
        </section>
      </div>

      <!-- the pickup list -->
      <div v-else-if="tab === 'people'" class="stack">
        <div class="row between"><p class="sm t-2" style="margin:0">{{ $t('الطفل بيتسلّم للناس دول بس.') }}</p>
          <UiButton v-if="can('nursery.children')" variant="primary" icon="plus" @click="openPerson()">{{ $t('ضيف شخص') }}</UiButton></div>
        <div class="nf-people">
          <article v-for="p in d.people" :key="p.id" class="panel nf-person" :class="{ blocked: p.status !== 'active' }">
            <div class="panel-body stack">
              <div class="row" style="gap:12px;flex-wrap:nowrap">
                <label class="nf-photo sm" :class="{ can: can('nursery.children') }">
                  <ChildAvatar :name="p.name" :src="staffPhoto(p.photo_media_id, 'md')" size="lg" />
                  <span v-if="can('nursery.children')" class="nf-cam"><UiIcon name="camera" :size="12" /></span>
                  <input v-if="can('nursery.children')" type="file" accept="image/*" class="sr-only" @change="(e) => uploadPersonPhoto(p, e)" />
                </label>
                <div class="stack grow" style="gap:2px;min-width:0">
                  <strong>{{ p.name }}</strong>
                  <span class="caption t-3">{{ relationText(p.relation) }}<template v-if="p.phone"> · <span class="mono ltr">{{ p.phone }}</span></template></span>
                  <span class="caption t-3">{{ $t('تصريح') }} <span class="mono ltr">{{ p.pass_code }}</span><template v-if="p.id_hint"> · {{ $t('البطاقة …{0}', [p.id_hint]) }}</template></span>
                </div>
              </div>
              <div class="row" style="gap:6px">
                <UiBadge v-if="p.is_payer" tone="accent">{{ $t('بيدفع') }}</UiBadge>
                <UiBadge :tone="p.can_pickup ? 'success' : 'neutral'" dot>{{ p.can_pickup ? $t('يستلم') : $t('مايستلمش') }}</UiBadge>
                <UiBadge v-if="p.receives_updates" tone="info">{{ $t('بتوصله الرسايل') }}</UiBadge>
                <UiBadge v-if="p.status !== 'active'" tone="danger" dot>{{ $t('موقوف') }}</UiBadge>
              </div>
              <div v-if="!p.photo_media_id && p.can_pickup" class="caption t-bad">{{ $t('ضيف صورته — البوابة بتعتمد عليها') }}</div>
              <div v-if="can('nursery.children')" class="row" style="gap:6px">
                <UiButton size="sm" variant="secondary" icon="whatsapp" :disabled="!p.phone" @click="pass(p, { send: true })">{{ $t('ابعت التصريح') }}</UiButton>
                <UiButton v-if="(p.is_payer || p.receives_updates) && p.phone" size="sm" variant="secondary" icon="phone" :loading="busy === `inv-${p.id}`" @click="inviteApp(p)">{{ $t('ابعت لينك التطبيق') }}</UiButton>
                <UiButton size="sm" variant="ghost" icon="copy" @click="pass(p, {})">{{ $t('انسخ اللينك') }}</UiButton>
                <UiMenu :items="personMenu(p)"><template #trigger><UiButton size="sm" variant="ghost" icon="dots" :aria-label="$t('إجراءات')" /></template></UiMenu>
              </div>
            </div>
          </article>
        </div>
      </div>

      <!-- the day -->
      <div v-else-if="tab === 'day'" class="stack">
        <div class="row" style="gap:8px"><UiInput v-model="dayPick" type="date" dir="ltr" style="width:180px" :aria-label="$t('اليوم')" /><UiButton size="sm" variant="ghost" @click="dayPick = storeDay(tz)">{{ $t('النهارده') }}</UiButton></div>
        <UiSkeleton v-if="!dayData" :lines="5" />
        <div v-else class="grid auto-2">
          <section class="panel"><div class="panel-head"><h2>{{ $t('اللي حصل') }}</h2></div>
            <div class="panel-body flush">
              <p v-if="!dayData.entries.length" class="nf-none">{{ $t('مفيش تسجيلات في اليوم ده') }}</p>
              <ol class="rm-tl" style="padding:0 18px">
                <li v-for="x in dayData.entries" :key="x.id">
                  <span class="num caption t-3">{{ tm(x.at) }}</span>
                  <UiIcon :name="ENTRY_KINDS().find((e) => e.key === x.kind)?.icon || 'note'" :size="16" />
                  <span class="grow stack" style="gap:4px"><span class="sm">{{ entryText(x) }}</span><span v-if="x.text && x.kind !== 'note'" class="caption t-2">{{ x.text }}</span>
                    <span v-if="x.media_ids?.length" class="rm-thumbs"><a v-for="m in x.media_ids" :key="m" :href="staffPhoto(m, 'md')!" target="_blank" rel="noopener"><img :src="staffPhoto(m)!" alt="" /></a></span>
                    <span class="caption t-3">{{ x.by_label }}<template v-if="!x.for_parents"> · {{ $t('داخلي') }}</template></span></span>
                </li>
              </ol>
            </div>
          </section>
          <section class="panel"><div class="panel-head"><h2>{{ $t('تقرير اليوم') }}</h2><UiBadge v-if="dayData.report?.sent_at" tone="success" dot>{{ $t('اتبعت {0}', [tm(dayData.report.sent_at)]) }}</UiBadge></div>
            <div class="panel-body stack">
              <div class="rm-preview"><pre>{{ dayData.report?.body || dayData.preview }}</pre></div>
              <dl v-if="dayData.attendance" class="kv">
                <dt>{{ $t('وصل') }}</dt><dd>{{ dayData.attendance.in_at ? tm(dayData.attendance.in_at) : '—' }}<template v-if="dayData.attendance.dropped_by_label"> · {{ dayData.attendance.dropped_by_label }}</template></dd>
                <dt>{{ $t('اتسلّم') }}</dt><dd>{{ dayData.attendance.out_at ? tm(dayData.attendance.out_at) : '—' }}<template v-if="dayData.attendance.picked_by_label"> · {{ dayData.attendance.picked_by_label }}</template></dd>
                <dt v-if="dayData.attendance.excuse">{{ $t('إذن') }}</dt><dd v-if="dayData.attendance.excuse">{{ dayData.attendance.excuse }}</dd>
              </dl>
              <UiButton v-if="!dayData.report?.sent_at && dayPick === storeDay(tz) && can('nursery.daybook')" variant="primary" icon="send" :loading="busy === 'report'" @click="sendReport">{{ $t('ابعت التقرير') }}</UiButton>
            </div>
          </section>
        </div>
      </div>

      <!-- health -->
      <div v-else-if="tab === 'health'" class="stack">
        <section class="panel">
          <div class="panel-head"><h2>{{ $t('الأدوية') }}</h2><UiButton v-if="can('nursery.health')" size="sm" variant="primary" icon="plus" @click="openMed">{{ $t('دوا جديد') }}</UiButton></div>
          <div class="panel-body flush">
            <p v-if="!d.meds.length" class="nf-none">{{ $t('مفيش أدوية متسجّلة') }}</p>
            <div v-for="m in d.meds" :key="m.id" class="nf-row">
              <span class="grow stack" style="gap:2px"><strong class="sm">{{ m.name }} — {{ m.dose }}</strong>
                <span class="caption t-3">{{ $t('الساعة {0} · من {1} لـ {2}', [m.times.join('، '), dayText(m.starts_on), dayText(m.ends_on)]) }}</span>
                <span class="caption t-2">{{ $t('بموافقة {0}', [m.consent_label]) }}<template v-if="m.source === 'parent_app'"> · {{ $t('من التطبيق') }}</template></span></span>
              <UiBadge :tone="m.status === 'active' ? 'success' : 'neutral'" dot>{{ m.status === 'active' ? $t('شغّال') : $t('اتوقف') }}</UiBadge>
              <UiButton v-if="m.status === 'active' && can('nursery.health')" size="sm" variant="ghost" @click="stopMed(m)">{{ $t('وقّف') }}</UiButton>
            </div>
          </div>
        </section>
        <section v-if="d.doses.length" class="panel"><div class="panel-head"><h2>{{ $t('الجرعات') }}</h2></div>
          <div class="panel-body flush"><div v-for="x in d.doses" :key="x.id" class="nf-row"><span class="num caption t-3" style="min-width:110px">{{ stamp(x.at) }}</span><span class="grow sm">{{ x.name }} · {{ x.dose }}<template v-if="x.slot"> ({{ x.slot }})</template><template v-if="x.note"> — {{ x.note }}</template></span><UiBadge :tone="x.given ? 'success' : 'neutral'" dot>{{ x.given ? $t('اتدّت') : $t('ماتدّتش') }}</UiBadge><span class="caption t-3">{{ x.by_label }}</span></div></div>
        </section>
        <section class="panel">
          <div class="panel-head"><h2>{{ $t('المواقف والحوادث') }}</h2><UiButton v-if="can('nursery.health')" size="sm" variant="secondary" icon="alert" @click="openIncident">{{ $t('سجّل موقف') }}</UiButton></div>
          <div class="panel-body flush">
            <p v-if="!d.incidents.length" class="nf-none">{{ $t('مفيش مواقف متسجّلة') }}</p>
            <div v-for="i in d.incidents" :key="i.id" class="nf-row" style="align-items:flex-start">
              <span class="grow stack" style="gap:2px">
                <span class="row" style="gap:6px"><strong class="sm">{{ INCIDENT_KINDS().find((x) => x.value === i.kind)?.label }}</strong><UiBadge :tone="SEVERITY_TONE[i.severity]">{{ SEVERITY().find((x) => x.value === i.severity)?.label }}</UiBadge><span class="caption t-3 mono ltr">{{ i.code }}</span></span>
                <span class="sm">{{ i.description }}</span><span class="caption t-2">{{ $t('اللي اتعمل: {0}', [i.action_taken]) }}</span>
                <span class="caption t-3">{{ stamp(i.at) }} · {{ i.by_label }}<template v-if="i.witness"> · {{ $t('شاهد: {0}', [i.witness]) }}</template></span>
                <span v-if="i.parent_comment" class="caption">«{{ i.parent_comment }}»</span>
              </span>
              <UiBadge :tone="i.parent_ack_at ? 'success' : i.parent_told_at ? 'warning' : 'danger'" dot>{{ i.parent_ack_at ? $t('ولي الأمر شافه') : i.parent_told_at ? $t('اتبلّغ ولسه ماأكدش') : $t('مااتبلّغش (مفيش واتساب)') }}</UiBadge>
            </div>
          </div>
        </section>
        <section class="panel">
          <div class="panel-head"><h2>{{ $t('التطعيمات') }}</h2><UiButton v-if="can('nursery.health')" size="sm" variant="ghost" icon="plus" @click="vaxOpen = true">{{ $t('ضيف') }}</UiButton></div>
          <div class="panel-body flush">
            <p v-if="!d.vaccines.length" class="nf-none">{{ $t('مفيش تطعيمات متسجّلة') }}</p>
            <div v-for="v in d.vaccines" :key="v.id" class="nf-row"><strong class="sm grow">{{ v.name }}</strong><span class="caption t-3">{{ v.given_on ? $t('اتاخد {0}', [dayText(v.given_on)]) : '' }}</span><span v-if="v.next_due_on" class="caption">{{ $t('الجاي {0}', [dayText(v.next_due_on)]) }}</span><UiButton v-if="can('nursery.health')" size="sm" variant="ghost" icon="trash" :aria-label="$t('شيل')" @click="delVax(v)" /></div>
          </div>
        </section>
      </div>

      <!-- fees -->
      <div v-else-if="tab === 'fees'" class="stack">
        <section class="panel">
          <div class="panel-head"><h2>{{ $t('المصروفات المقررة') }}</h2><UiButton v-if="can('nursery.fees')" size="sm" variant="primary" icon="check" :loading="busy === 'fees'" @click="saveFees">{{ $t('حفظ') }}</UiButton></div>
          <div class="panel-body flush">
            <p v-if="!setup?.fees.length" class="nf-none">{{ $t('لسه مفيش مصروفات متعرّفة') }}</p>
            <div v-for="fee in setup?.fees || []" :key="fee.id" class="nf-row nf-fee">
              <input type="checkbox" :id="`fee-${fee.id}`" :checked="!!feeSel[fee.id]" :disabled="!can('nursery.fees')" @change="toggleFee(fee)" />
              <label :for="`fee-${fee.id}`" class="grow stack" style="gap:0"><strong class="sm">{{ fee.name }}</strong><span class="caption t-3">{{ fee.period === 'monthly' ? $t('شهري') : $t('مرة واحدة') }} · {{ fmtMoney(fee.amount, currency) }}<template v-if="feeSel[fee.id]?.billed_once"> · {{ $t('اتحاسب') }}</template></span></label>
              <template v-if="feeSel[fee.id]">
                <UiInput v-model="feeSel[fee.id].amount" type="number" dir="ltr" :placeholder="String(fee.amount)" style="width:110px" :aria-label="$t('مبلغ خاص')" />
                <UiInput v-model="feeSel[fee.id].discount_pct" type="number" dir="ltr" placeholder="0" style="width:80px" :aria-label="$t('خصم %')" /><span class="caption t-3">%</span>
              </template>
            </div>
          </div>
        </section>
        <section class="panel">
          <div class="panel-head"><h2>{{ $t('المطالبات') }}</h2><UiButton size="sm" variant="ghost" to="/nursery-fees">{{ $t('صفحة المصروفات') }}</UiButton></div>
          <div class="panel-body flush">
            <p v-if="!d.bills.length" class="nf-none">{{ $t('لسه مفيش مطالبات') }}</p>
            <router-link v-for="b in d.bills" :key="b.id" :to="`/nursery-fees?bill=${b.id}`" class="nf-row nf-link"><span class="mono ltr caption">{{ b.code }}</span><strong class="sm grow">{{ periodName(b.period) }}</strong><span class="num sm">{{ fmtMoney(b.total, currency) }}</span><span v-if="b.total - b.paid > 0 && b.status !== 'void'" class="num caption t-bad">{{ $t('باقي {0}', [fmtMoney(b.total - b.paid, currency)]) }}</span><UiBadge :tone="BILL_TONE[b.status]" dot>{{ BILL_STATUS()[b.status] }}</UiBadge></router-link>
          </div>
        </section>
        <section class="panel">
          <div class="panel-head"><h2>{{ $t('مبالغ إضافية') }}</h2><UiButton v-if="can('nursery.fees')" size="sm" variant="ghost" icon="plus" @click="chargeOpen = true">{{ $t('ضيف مبلغ') }}</UiButton></div>
          <div class="panel-body flush">
            <p v-if="!d.charges.length" class="nf-none">{{ $t('مفيش') }}</p>
            <div v-for="ch in d.charges" :key="ch.id" class="nf-row"><span class="caption t-3">{{ dayText(ch.day) }}</span><span class="grow sm">{{ ch.name }}</span><span class="num sm">{{ fmtMoney(ch.amount, currency) }}</span><UiBadge :tone="ch.status === 'pending' ? 'warning' : ch.status === 'billed' ? 'success' : 'neutral'">{{ { pending: $t('مستني المطالبة'), billed: $t('اتحاسب'), waived: $t('اتسامح') }[ch.status as 'pending'] }}</UiBadge><UiButton v-if="ch.status === 'pending' && can('nursery.fees')" size="sm" variant="ghost" @click="waive(ch)">{{ $t('سامح') }}</UiButton></div>
          </div>
        </section>
      </div>

      <!-- attendance -->
      <section v-else-if="tab === 'attendance'" class="panel">
        <div class="panel-body flush">
          <p v-if="!d.attendance.length" class="nf-none">{{ $t('لسه مفيش حضور') }}</p>
          <div v-for="a in d.attendance" :key="a.day" class="nf-row"><span class="sm" style="min-width:140px">{{ dayText(a.day) }}</span>
            <UiBadge :tone="a.status === 'present' ? 'success' : a.status === 'excused' ? 'info' : 'danger'" dot>{{ a.status === 'present' ? $t('حضر') : a.status === 'excused' ? $t('إذن') : $t('غياب') }}</UiBadge>
            <span class="grow caption t-2"><template v-if="a.in_at">{{ tm(a.in_at) }} → {{ a.out_at ? tm(a.out_at) : '—' }}</template><template v-if="a.picked_by_label"> · {{ a.picked_by_label }}</template><template v-if="a.excuse"> · {{ a.excuse }}</template></span>
            <UiBadge v-if="a.late_minutes > 0" tone="warning">{{ $t('تأخير {0} د', [a.late_minutes]) }}</UiBadge>
          </div>
        </div>
      </section>

      <!-- the gate log -->
      <section v-else-if="tab === 'log'" class="panel">
        <div class="panel-body flush">
          <p v-if="!d.gate.length" class="nf-none">{{ $t('مفيش حركة') }}</p>
          <div v-for="(g, i) in d.gate" :key="i" class="nf-row" :class="{ bad: g.kind === 'refused' || g.kind === 'override' }"><span class="caption t-3" style="min-width:130px">{{ stamp(g.at) }}</span><UiBadge :tone="g.kind === 'refused' ? 'danger' : g.kind === 'override' ? 'warning' : 'neutral'">{{ GATE[g.kind] }}</UiBadge><span class="grow sm">{{ g.person_label || '' }}<template v-if="g.reason"> — <span class="t-2">{{ g.reason }}</span></template></span><span class="caption t-3">{{ g.by_label }}</span></div>
        </div>
      </section>
    </template>

    <!-- edit the child -->
    <UiModal :open="editOpen" :title="$t('تعديل بيانات {0}', [k?.name || ''])" size="lg" @close="editOpen = false">
      <div class="stack">
        <div class="form-grid">
          <UiField :label="$t('الاسم بالكامل')" v-slot="x"><UiInput :id="x.id" v-model="ed.name" /></UiField>
          <UiField :label="$t('اسم الدلع')" v-slot="x"><UiInput :id="x.id" v-model="ed.nickname" /></UiField>
          <UiField :label="$t('تاريخ الميلاد')" v-slot="x"><UiInput :id="x.id" v-model="ed.birthdate" type="date" dir="ltr" /></UiField>
          <UiField :label="$t('النوع')" v-slot="x"><UiSelect :id="x.id" v-model="ed.gender" :options="[{ value: '', label: '—' }, { value: 'm', label: $t('ولد') }, { value: 'f', label: $t('بنت') }]" /></UiField>
          <UiField :label="$t('الفصل')" v-slot="x"><UiSelect :id="x.id" v-model="ed.room_id" :options="[{ value: '', label: '—' }, ...(setup?.rooms || []).map((r: any) => ({ value: r.id, label: `${r.name} (${r.enrolled}/${r.capacity})` }))]" /></UiField>
          <UiField :label="$t('البرنامج')" v-slot="x"><UiSelect :id="x.id" v-model="ed.program" :options="PROGRAMS()" /></UiField>
          <UiField :label="$t('يبدأ يوم')" v-slot="x"><UiInput :id="x.id" v-model="ed.starts_on" type="date" dir="ltr" /></UiField>
          <UiField :label="$t('فصيلة الدم')" v-slot="x"><UiInput :id="x.id" v-model="ed.blood_type" dir="ltr" /></UiField>
          <UiField :label="$t('أكل خاص')" v-slot="x"><UiInput :id="x.id" v-model="ed.diet" /></UiField>
          <UiField :label="$t('دكتور الأطفال')" v-slot="x"><UiInput :id="x.id" v-model="ed.doctor_name" /></UiField>
          <UiField :label="$t('تليفون الدكتور')" v-slot="x"><UiInput :id="x.id" v-model="ed.doctor_phone" dir="ltr" /></UiField>
        </div>
        <div class="nc-days"><button v-for="(dname, i) in DAYS()" :key="i" type="button" class="nc-day" :class="{ on: ed.days.includes(i) }" @click="ed.days.includes(i) ? ed.days.splice(ed.days.indexOf(i), 1) : ed.days.push(i)">{{ dname }}</button></div>
        <div class="stack sm-gap">
          <span class="sm t-2">{{ $t('الحساسية') }}</span>
          <div class="row" style="gap:6px"><span v-for="(a, i) in ed.allergies" :key="i" class="nc-allergy" :class="a.severity">{{ a.name }}<button type="button" :aria-label="$t('شيل')" @click="ed.allergies.splice(i, 1)"><UiIcon name="close" :size="12" /></button></span></div>
          <div class="row" style="gap:6px"><UiInput v-model="allergy.name" :placeholder="$t('الحساسية')" style="flex:1" /><UiSelect v-model="allergy.severity" :options="[{ value: 'mild', label: $t('خفيفة') }, { value: 'severe', label: $t('شديدة') }]" /><UiButton variant="secondary" icon="plus" :disabled="!allergy.name.trim()" @click="ed.allergies.push({ name: allergy.name.trim(), severity: allergy.severity }); allergy.name = ''">{{ $t('ضيف') }}</UiButton></div>
        </div>
        <UiField :label="$t('ملاحظات صحية')" v-slot="x"><UiTextarea :id="x.id" v-model="ed.medical_notes" :rows="2" /></UiField>
        <UiField :label="$t('ملاحظات')" v-slot="x"><UiTextarea :id="x.id" v-model="ed.notes" :rows="2" /></UiField>
      </div>
      <template #footer><UiButton variant="primary" icon="check" :loading="busy === 'edit'" @click="saveEdit">{{ $t('حفظ') }}</UiButton><UiButton variant="ghost" @click="editOpen = false">{{ $t('إلغاء') }}</UiButton></template>
    </UiModal>

    <!-- a person on the list -->
    <UiModal :open="personOpen" :title="pf.id ? $t('تعديل {0}', [pf.name]) : $t('ضيف شخص لقائمة {0}', [k?.nickname || k?.name || ''])" @close="personOpen = false">
      <div class="stack">
        <div class="form-grid">
          <UiField :label="$t('الاسم')" required v-slot="x"><UiInput :id="x.id" v-model="pf.name" /></UiField>
          <UiField :label="$t('الموبايل')" v-slot="x"><UiInput :id="x.id" v-model="pf.phone" dir="ltr" inputmode="tel" /></UiField>
          <UiField :label="$t('صلة القرابة')" v-slot="x"><UiSelect :id="x.id" v-model="pf.relation" :options="RELATIONS()" /></UiField>
          <UiField :label="$t('آخر 4 أرقام في البطاقة')" v-slot="x"><UiInput :id="x.id" v-model="pf.id_hint" dir="ltr" maxlength="8" /></UiField>
        </div>
        <UiSwitch v-model="pf.can_pickup" :label="$t('مسموح يستلم الطفل')" />
        <UiSwitch v-model="pf.receives_updates" :label="$t('توصله رسايل الوصول والتسليم والتقرير')" />
        <UiSwitch v-model="pf.is_payer" :label="$t('هو اللي بيدفع المصروفات')" :hint="$t('شخص واحد بس للطفل، ولازم يكون ليه موبايل')" />
        <UiSwitch v-if="pf.id" v-model="pf.blocked" :label="$t('موقوف من الاستلام')" :hint="$t('مثلاً بعد خلاف عائلي — البوابة هترفضه لكل الأطفال')" />
      </div>
      <template #footer><UiButton variant="primary" icon="check" :disabled="pf.name.trim().length < 2" :loading="busy === 'person'" @click="savePerson">{{ $t('حفظ') }}</UiButton><UiButton variant="ghost" @click="personOpen = false">{{ $t('إلغاء') }}</UiButton></template>
    </UiModal>

    <!-- medicine -->
    <UiModal :open="medOpen" :title="$t('دوا جديد لـ {0}', [k?.nickname || k?.name || ''])" @close="medOpen = false">
      <div class="stack">
        <div class="form-grid">
          <UiField :label="$t('اسم الدوا')" required v-slot="x"><UiInput :id="x.id" v-model="mf.name" /></UiField>
          <UiField :label="$t('الجرعة')" required v-slot="x"><UiInput :id="x.id" v-model="mf.dose" :placeholder="$t('5 مل')" /></UiField>
          <UiField :label="$t('من يوم')" v-slot="x"><UiInput :id="x.id" v-model="mf.starts_on" type="date" dir="ltr" /></UiField>
          <UiField :label="$t('لحد يوم')" v-slot="x"><UiInput :id="x.id" v-model="mf.ends_on" type="date" dir="ltr" /></UiField>
        </div>
        <div class="stack sm-gap"><span class="sm t-2">{{ $t('المواعيد') }}</span>
          <div class="row" style="gap:6px"><span v-for="(tm, i) in mf.times" :key="i" class="nc-allergy">{{ tm }}<button type="button" @click="mf.times.splice(i, 1)"><UiIcon name="close" :size="12" /></button></span>
            <UiInput v-model="mf.time" type="time" dir="ltr" style="width:130px" /><UiButton variant="secondary" icon="plus" :disabled="!mf.time" @click="mf.times.includes(mf.time) || mf.times.push(mf.time); mf.time = ''">{{ $t('ضيف') }}</UiButton></div></div>
        <UiField :label="$t('تعليمات')" v-slot="x"><UiInput :id="x.id" v-model="mf.instructions" :placeholder="$t('بعد الأكل…')" /></UiField>
        <UiField :label="$t('بموافقة')" required :hint="$t('الدوا مابيتدّاش من غير موافقة ولي أمر متسجّلة')" v-slot="x"><UiSelect :id="x.id" v-model="mf.consent_person_id" :options="[{ value: '', label: $t('اختار') }, ...d?.people.map((p: any) => ({ value: p.id, label: `${p.name} (${relationText(p.relation)})` })) || []]" /></UiField>
      </div>
      <template #footer><UiButton variant="primary" icon="check" :disabled="!mf.name || !mf.dose || !mf.times.length || !mf.consent_person_id" :loading="busy === 'med'" @click="saveMed">{{ $t('سجّل') }}</UiButton></template>
    </UiModal>

    <!-- an incident -->
    <UiModal :open="incOpen" :title="$t('سجّل موقف لـ {0}', [k?.nickname || k?.name || ''])" @close="incOpen = false">
      <div class="stack">
        <div class="form-grid">
          <UiField :label="$t('النوع')" v-slot="x"><UiSelect :id="x.id" v-model="inf.kind" :options="INCIDENT_KINDS()" /></UiField>
          <UiField :label="$t('الدرجة')" v-slot="x"><UiSelect :id="x.id" v-model="inf.severity" :options="SEVERITY()" /></UiField>
        </div>
        <UiField :label="$t('اللي حصل')" required v-slot="x"><UiTextarea :id="x.id" v-model="inf.description" :rows="3" /></UiField>
        <UiField :label="$t('اللي اتعمل')" required v-slot="x"><UiTextarea :id="x.id" v-model="inf.action_taken" :rows="2" /></UiField>
        <UiField :label="$t('شاهد')" v-slot="x"><UiInput :id="x.id" v-model="inf.witness" /></UiField>
        <UiAlert tone="info">{{ $t('الأهل هيوصلهم واتساب بالموقف على طول.') }}</UiAlert>
      </div>
      <template #footer><UiButton variant="primary" icon="send" :disabled="inf.description.trim().length < 5 || inf.action_taken.trim().length < 3" :loading="busy === 'inc'" @click="saveIncident">{{ $t('سجّل وبلّغ الأهل') }}</UiButton></template>
    </UiModal>

    <UiModal :open="vaxOpen" :title="$t('تطعيم')" size="sm" @close="vaxOpen = false">
      <div class="stack">
        <UiField :label="$t('التطعيم')" v-slot="x"><UiInput :id="x.id" v-model="vf.name" :placeholder="$t('الحصبة، الشلل…')" /></UiField>
        <UiField :label="$t('اتاخد يوم')" v-slot="x"><UiInput :id="x.id" v-model="vf.given_on" type="date" dir="ltr" /></UiField>
        <UiField :label="$t('الجرعة الجاية')" v-slot="x"><UiInput :id="x.id" v-model="vf.next_due_on" type="date" dir="ltr" /></UiField>
      </div>
      <template #footer><UiButton variant="primary" :disabled="vf.name.trim().length < 2" @click="saveVax">{{ $t('حفظ') }}</UiButton></template>
    </UiModal>

    <UiModal :open="chargeOpen" :title="$t('مبلغ إضافي')" size="sm" @close="chargeOpen = false">
      <div class="stack">
        <UiField :label="$t('البيان')" v-slot="x"><UiInput :id="x.id" v-model="cf.name" :placeholder="$t('رحلة الحديقة، زي الشتا…')" /></UiField>
        <UiField :label="$t('المبلغ')" v-slot="x"><UiInput :id="x.id" v-model="cf.amount" type="number" dir="ltr" /></UiField>
      </div>
      <template #footer><UiButton variant="primary" :disabled="cf.name.trim().length < 2 || !(Number(cf.amount) > 0)" @click="saveCharge">{{ $t('ضيف') }}</UiButton></template>
    </UiModal>

    <UiModal :open="busOpen" :title="$t('الباص')" size="sm" @close="busOpen = false">
      <div class="stack">
        <UiField :label="$t('الخط')" v-slot="x"><UiSelect :id="x.id" v-model="bf.route_id" :options="[{ value: '', label: $t('مش بيركب الباص') }, ...(setup?.routes || []).map((r: any) => ({ value: r.id, label: r.name }))]" /></UiField>
        <UiField v-if="bf.route_id" :label="$t('المحطة')" v-slot="x"><UiSelect :id="x.id" v-model="bf.stop_id" :options="[{ value: '', label: $t('اختار') }, ...stops.map((s: any) => ({ value: s.id, label: s.name }))]" /></UiField>
        <template v-if="bf.route_id"><UiSwitch v-model="bf.am" :label="$t('الصبح')" /><UiSwitch v-model="bf.pm" :label="$t('الضهر')" /></template>
      </div>
      <template #footer><UiButton variant="primary" :disabled="!!bf.route_id && !bf.stop_id" @click="saveBus">{{ $t('حفظ') }}</UiButton></template>
    </UiModal>
  </div>
</template>
<script setup lang="ts">
import { computed, onMounted, reactive, ref, watch } from 'vue';
import { useRoute, useRouter } from 'vue-router';
import PageHeader from '../../shell/PageHeader.vue';
import ChildAvatar from '../components/ChildAvatar.vue';
import { UiAlert, UiBadge, UiButton, UiEmpty, UiError, UiField, UiIcon, UiInput, UiMenu, UiModal, UiSelect, UiSkeleton, UiSwitch, UiTabs, UiTextarea, confirm, fmtMoney, prompt, storeDay, toast } from '../../ui';
import { api, errText } from '../../api';
import { can, hasModule, me } from '../session';
import { t, dateLocale } from '../../i18n';
import { BILL_STATUS, BILL_TONE, CHILD_STATUS, CHILD_TONE, DAYS, ENTRY_KINDS, INCIDENT_KINDS, PROGRAMS, RELATIONS, SEVERITY, SEVERITY_TONE, allergyNames, entryText, programText, relationText, severeAllergies, staffPhoto, timeIn, stampIn, dayText } from '../nursery';
import '../nursery.css';

/** One child's file: who may collect them, their health, their days, their fees. */
const route = useRoute(); const router = useRouter();
const d = ref<any>(null); const error = ref<any>(null); const setup = ref<any>(null); const busy = ref('');
const tab = ref(String(route.query.tab || 'info'));
const k = computed(() => d.value?.child);
const severe = computed(() => severeAllergies(k.value?.allergies || []));
const currency = computed(() => me.value?.tenant.currency || 'EGP');
const tz = computed(() => me.value?.tenant.timezone || 'Africa/Cairo');
const tm = (s: any) => timeIn(s, tz.value);
const stamp = (s: any) => stampIn(s, tz.value);
const tabs = computed(() => [
  { key: 'info', label: t('نظرة عامة') }, { key: 'people', label: t('قائمة الاستلام'), count: d.value?.people.length }, { key: 'day', label: t('اليوم') },
  { key: 'health', label: t('الصحة') }, ...(hasModule('nursery_fees') ? [{ key: 'fees', label: t('المصروفات') }] : []), { key: 'attendance', label: t('الحضور') }, { key: 'log', label: t('سجل البوابة') },
]);
const GATE: Record<string, string> = { in: t('دخول'), out: t('تسليم'), refused: t('رفض'), override: t('استثناء'), excused: t('إذن'), undo: t('رجوع') };
const periodName = (p: string) => new Date(`${p}-15T12:00:00Z`).toLocaleDateString(dateLocale(), { month: 'long', year: 'numeric' });

async function load() {
  error.value = null;
  try { d.value = await api.get(`/api/v1/nursery/children/${route.params.id}`); syncFees(); } catch (e) { error.value = e; }
}
async function loadSetup() { try { setup.value = await api.get('/api/v1/nursery/setup'); syncFees(); } catch { /* optional */ } }

const menu = computed(() => [
  { label: t('تعديل البيانات'), icon: 'edit', action: openEdit },
  ...(k.value?.status === 'enrolled' ? [{ label: t('اتخرّج'), icon: 'star', action: () => leave('graduated') }, { label: t('انسحب من الحضانة'), icon: 'logout', action: () => leave('withdrawn') }] : []),
]);

async function uploadPhoto(e: Event) {
  const input = e.target as HTMLInputElement; const f = input.files?.[0]; input.value = ''; if (!f) return;
  try { await api.upload(`/api/v1/nursery/children/${k.value.id}/photo`, f, f.name); toast.success(t('الصورة اتحفظت')); await load(); } catch (err) { toast.error(errText(err)); }
}
async function uploadPersonPhoto(p: any, e: Event) {
  const input = e.target as HTMLInputElement; const f = input.files?.[0]; input.value = ''; if (!f) return;
  try { await api.upload(`/api/v1/nursery/people/${p.id}/photo`, f, f.name); toast.success(t('الصورة اتحفظت')); await load(); } catch (err) { toast.error(errText(err)); }
}
async function enrol() {
  try { await api.post(`/api/v1/nursery/children/${k.value.id}/enrol`, {}); toast.success(t('اتسجّل في الحضانة')); await load(); } catch (e) { toast.error(errText(e)); }
}
async function leave(how: 'withdrawn' | 'graduated') {
  const reason = await prompt({ title: how === 'graduated' ? t('تخرّج {0}؟', [k.value.name]) : t('انسحاب {0}؟', [k.value.name]), label: t('السبب (اختياري)'), confirmLabel: t('تأكيد'), danger: how === 'withdrawn' });
  if (reason === null) return;
  try { await api.post(`/api/v1/nursery/children/${k.value.id}/leave`, { how, reason: reason || null }); toast.success(t('اتسجّل')); await load(); } catch (e) { toast.error(errText(e)); }
}

// edit
const editOpen = ref(false); const ed = reactive<any>({}); const allergy = reactive({ name: '', severity: 'mild' });
function openEdit() {
  const x = k.value;
  Object.assign(ed, { name: x.name, nickname: x.nickname || '', birthdate: x.birthdate || '', gender: x.gender || '', branch_id: x.branch_id, room_id: x.room_id || '', program: x.program, days: [...(x.days || [])],
    starts_on: x.starts_on || '', allergies: (x.allergies || []).map((a: any) => ({ ...a })), medical_notes: x.medical_notes || '', diet: x.diet || '', blood_type: x.blood_type || '', doctor_name: x.doctor_name || '', doctor_phone: x.doctor_phone || '', notes: x.notes || '' });
  editOpen.value = true;
}
async function saveEdit() {
  busy.value = 'edit';
  try {
    await api.put(`/api/v1/nursery/children/${k.value.id}`, { ...ed, nickname: ed.nickname || null, birthdate: ed.birthdate || null, gender: ed.gender || null, room_id: ed.room_id || null, starts_on: ed.starts_on || null,
      medical_notes: ed.medical_notes || null, diet: ed.diet || null, blood_type: ed.blood_type || null, doctor_name: ed.doctor_name || null, doctor_phone: ed.doctor_phone || null, notes: ed.notes || null });
    editOpen.value = false; toast.success(t('اتحفظ')); await load();
  } catch (e) { toast.error(errText(e)); } finally { busy.value = ''; }
}

// people
const personOpen = ref(false);
const pf = reactive<any>({ id: '', name: '', phone: '', relation: 'father', id_hint: '', can_pickup: true, receives_updates: true, is_payer: false, blocked: false });
function openPerson(p?: any) {
  Object.assign(pf, p ? { id: p.id, name: p.name, phone: p.phone || '', relation: p.relation, id_hint: p.id_hint || '', can_pickup: p.can_pickup, receives_updates: p.receives_updates, is_payer: p.is_payer, blocked: p.status !== 'active' }
    : { id: '', name: '', phone: '', relation: 'father', id_hint: '', can_pickup: true, receives_updates: true, is_payer: false, blocked: false });
  personOpen.value = true;
}
async function savePerson() {
  busy.value = 'person';
  try {
    if (pf.id) await api.put(`/api/v1/nursery/children/${k.value.id}/people/${pf.id}`, { relation: pf.relation, is_payer: pf.is_payer, can_pickup: pf.can_pickup, receives_updates: pf.receives_updates, name: pf.name, phone: pf.phone || null, id_hint: pf.id_hint || null, status: pf.blocked ? 'blocked' : 'active' });
    else await api.post(`/api/v1/nursery/children/${k.value.id}/people`, { name: pf.name, phone: pf.phone || null, relation: pf.relation, id_hint: pf.id_hint || null, is_payer: pf.is_payer, can_pickup: pf.can_pickup, receives_updates: pf.receives_updates });
    personOpen.value = false; toast.success(t('اتحفظ')); await load();
  } catch (e) { toast.error(errText(e)); } finally { busy.value = ''; }
}
function personMenu(p: any) {
  return [
    { label: t('تعديل'), icon: 'edit', action: () => openPerson(p) },
    { label: t('تصريح جديد (الموبايل ضاع)'), icon: 'refresh', action: () => pass(p, { rotate: true }) },
    { label: t('شيل من القائمة'), icon: 'trash', action: () => removePerson(p) },
  ];
}
async function pass(p: any, o: { send?: boolean; rotate?: boolean }) {
  if (o.rotate && !(await confirm({ title: t('تصريح جديد لـ {0}؟', [p.name]), message: t('اللينك القديم هيبطل. الكود نفسه مش هيتغير.'), danger: true }))) return;
  try {
    const r = await api.post(`/api/v1/nursery/people/${p.id}/pass`, { send: !!o.send, rotate: !!o.rotate });
    if (o.send && r.sent?.ok) toast.success(t('التصريح اتبعت على واتساب'));
    else { await navigator.clipboard?.writeText(r.link).catch(() => undefined); toast.info(o.send ? t('الواتساب مش متوصّل — اللينك اتنسخ') : t('اللينك اتنسخ')); }
  } catch (e) { toast.error(errText(e)); }
}
/** the parent app link on WhatsApp — only to a parent who pays or gets the messages (the app shows the child's day) */
async function inviteApp(p: any) {
  busy.value = `inv-${p.id}`;
  try {
    const r = await api.post(`/api/v1/nursery/people/${p.id}/invite`, {});
    if (r.sent) toast.success(t('لينك التطبيق اتبعت لـ {0} على واتساب', [p.name]));
    else { await navigator.clipboard?.writeText(r.link).catch(() => undefined); toast.info(t('الواتساب مش متوصّل — اللينك اتنسخ، ابعته بإيدك')); }
  } catch (e) { toast.error(errText(e)); } finally { busy.value = ''; }
}
async function removePerson(p: any) {
  if (!(await confirm({ title: t('تشيل {0} من قائمة {1}؟', [p.name, k.value.name]), message: t('مش هيقدر يستلمه تاني.'), danger: true }))) return;
  try { await api.del(`/api/v1/nursery/children/${k.value.id}/people/${p.id}`); await load(); } catch (e) { toast.error(errText(e)); }
}

// day
const dayPick = ref(''); const dayData = ref<any>(null);
async function loadDay() { dayData.value = null; try { dayData.value = await api.get(`/api/v1/nursery/children/${route.params.id}/day?day=${dayPick.value}`); } catch (e) { toast.error(errText(e)); } }
async function sendReport() { busy.value = 'report'; try { const r = await api.post(`/api/v1/nursery/children/${k.value.id}/report`, {}); toast.success(r.already ? t('كان اتبعت قبل كده') : t('التقرير اتبعت')); await loadDay(); } catch (e) { toast.error(errText(e)); } finally { busy.value = ''; } }
watch(dayPick, loadDay);
watch(tab, (v) => { if (v === 'day' && !dayPick.value) dayPick.value = storeDay(tz.value); router.replace({ query: { ...route.query, tab: v } }); });

// health
const medOpen = ref(false); const mf = reactive<any>({});
function openMed() { Object.assign(mf, { name: '', dose: '', times: [], time: '', starts_on: storeDay(tz.value), ends_on: storeDay(tz.value, 4), instructions: '', consent_person_id: d.value.people.find((p: any) => p.is_payer)?.id || '' }); medOpen.value = true; }
async function saveMed() {
  busy.value = 'med';
  try { await api.post('/api/v1/nursery/medications', { child_id: k.value.id, name: mf.name, dose: mf.dose, times: mf.times, starts_on: mf.starts_on, ends_on: mf.ends_on, instructions: mf.instructions || null, consent_person_id: mf.consent_person_id }); medOpen.value = false; toast.success(t('اتسجّل الدوا')); await load(); }
  catch (e) { toast.error(errText(e)); } finally { busy.value = ''; }
}
async function stopMed(m: any) { if (!(await confirm({ title: t('توقيف {0}؟', [m.name]) }))) return; try { await api.post(`/api/v1/nursery/medications/${m.id}/stop`, {}); await load(); } catch (e) { toast.error(errText(e)); } }
const incOpen = ref(false); const inf = reactive<any>({});
function openIncident() { Object.assign(inf, { kind: 'fall', severity: 'minor', description: '', action_taken: '', witness: '' }); incOpen.value = true; }
async function saveIncident() {
  busy.value = 'inc';
  try { const r = await api.post('/api/v1/nursery/incidents', { child_id: k.value.id, kind: inf.kind, severity: inf.severity, description: inf.description.trim(), action_taken: inf.action_taken.trim(), witness: inf.witness || null }); incOpen.value = false; toast.success(r.parent_told ? t('اتسجّل واتبلّغ الأهل') : t('اتسجّل — الواتساب مش متوصّل، كلّم الأهل')); await load(); }
  catch (e) { toast.error(errText(e)); } finally { busy.value = ''; }
}
const vaxOpen = ref(false); const vf = reactive({ name: '', given_on: '', next_due_on: '' });
async function saveVax() { try { await api.post(`/api/v1/nursery/children/${k.value.id}/vaccines`, { name: vf.name, given_on: vf.given_on || null, next_due_on: vf.next_due_on || null }); vaxOpen.value = false; Object.assign(vf, { name: '', given_on: '', next_due_on: '' }); await load(); } catch (e) { toast.error(errText(e)); } }
async function delVax(v: any) { if (!(await confirm({ title: t('تشيل {0}؟', [v.name]), danger: true }))) return; try { await api.del(`/api/v1/nursery/vaccines/${v.id}`); await load(); } catch (e) { toast.error(errText(e)); } }

// fees
const feeSel = reactive<Record<string, any>>({});
function syncFees() {
  if (!d.value) return;
  for (const key of Object.keys(feeSel)) delete feeSel[key];
  for (const f of d.value.fees) feeSel[f.fee_id] = { amount: f.amount === null ? '' : String(f.amount), discount_pct: f.discount_pct ? String(f.discount_pct) : '', billed_once: f.billed_once };
}
function toggleFee(fee: any) { if (feeSel[fee.id]) delete feeSel[fee.id]; else feeSel[fee.id] = { amount: '', discount_pct: '' }; }
async function saveFees() {
  busy.value = 'fees';
  try { await api.put(`/api/v1/nursery/children/${k.value.id}/fees`, { fees: Object.entries(feeSel).map(([fee_id, v]: any) => ({ fee_id, amount: v.amount === '' ? null : Number(v.amount), discount_pct: Number(v.discount_pct || 0) })) }); toast.success(t('اتحفظ — هيتطبق من المطالبة الجاية')); await load(); }
  catch (e) { toast.error(errText(e)); } finally { busy.value = ''; }
}
const chargeOpen = ref(false); const cf = reactive({ name: '', amount: '' });
async function saveCharge() { try { await api.post(`/api/v1/nursery/children/${k.value.id}/charges`, { name: cf.name, amount: Number(cf.amount) }); chargeOpen.value = false; Object.assign(cf, { name: '', amount: '' }); await load(); } catch (e) { toast.error(errText(e)); } }
async function waive(ch: any) { if (!(await confirm({ title: t('تسامح في {0}؟', [ch.name]) }))) return; try { await api.post(`/api/v1/nursery/charges/${ch.id}/waive`, {}); await load(); } catch (e) { toast.error(errText(e)); } }

// bus
const busOpen = ref(false); const bf = reactive<any>({ route_id: '', stop_id: '', am: true, pm: true }); const stops = ref<any[]>([]);
function openBus() { Object.assign(bf, { route_id: d.value.bus?.route_id || '', stop_id: d.value.bus?.stop_id || '', am: d.value.bus?.am ?? true, pm: d.value.bus?.pm ?? true }); busOpen.value = true; }
watch(() => bf.route_id, async (r) => { stops.value = []; if (r) { try { stops.value = (await api.get(`/api/v1/nursery/bus/routes/${r}`)).stops; } catch { /* none */ } } });
async function saveBus() { try { await api.put(`/api/v1/nursery/children/${k.value.id}/bus`, { route_id: bf.route_id || null, stop_id: bf.stop_id || null, am: bf.am, pm: bf.pm }); busOpen.value = false; await load(); } catch (e) { toast.error(errText(e)); } }

watch(() => route.params.id, (v) => { if (v) load(); });
onMounted(async () => { await Promise.all([load(), loadSetup()]); if (tab.value === 'day') dayPick.value = storeDay(tz.value); });
</script>
<style>
.nf-hero .panel-body{flex-wrap:wrap}
.nf-name{margin:0;font-size:22px}
.nf-photo{position:relative;display:inline-block}
.nf-photo.can{cursor:pointer}
.nf-cam{position:absolute;inset-block-end:2px;inset-inline-start:2px;width:28px;height:28px;border-radius:50%;background:var(--brand);color:var(--brand-ink);display:grid;place-items:center;box-shadow:0 0 0 2px var(--tile)}
.nf-photo.sm .nf-cam{width:22px;height:22px}
.nf-stats{display:flex;gap:22px}
.nf-stats > div{display:flex;flex-direction:column;align-items:center}
.nf-stats .num{font-size:22px;font-weight:700}
.nf-people{display:grid;grid-template-columns:repeat(auto-fill,minmax(300px,1fr));gap:12px}
.nf-person.blocked{opacity:.7;border-color:var(--bad)}
.nf-link{color:var(--ink);text-decoration:none!important}
.nf-link:hover{background:var(--tile-2)}
.nf-fee input[type=checkbox]{width:18px;height:18px}
</style>
