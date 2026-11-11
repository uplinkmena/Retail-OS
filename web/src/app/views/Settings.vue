<template>
  <div class="stack lg">
    <PageHeader :title="$t('الإعدادات والهوية')" :description="$t('البيانات والشكل واللون، واللي بيظهر {to_customer} في الإيصال والرسائل والتطبيق.')" />
    <UiTabs v-model="tab" :tabs="tabs" />
    <UiError v-if="error" @retry="load" />
    <UiSkeleton v-else-if="loading" :lines="8" />

    <!-- branding -->
    <div v-else-if="tab === 'branding'" class="stack lg settle">
      <section class="panel">
        <div class="panel-head"><h2>{{ $t('شكل النظام') }}</h2><span class="caption t-3">{{ $t('اضغط على أي شكل تشوفه فورًا، وبعدين احفظ') }}</span></div>
        <div class="panel-body stack">
          <p class="caption t-2">{{ $t('ده الشكل الأساسي للمحل كله. أي موظف يقدر يختار شكل تاني لنفسه بس من «حسابي».') }}</p>
          <UiAlert v-if="mineLook" tone="info">{{ $t('انت مختار لنفسك شكل «{0}» من «حسابي»، فده اللي هيفضل ظاهر عندك بعد الحفظ. باقي الموظفين هيشوفوا الشكل اللي هنا.', [mineLook]) }}</UiAlert>
          <div class="grid auto-3">
            <button v-for="l in s.looks" :key="l.key" type="button" class="pick look-card" :class="{ on: br.look === l.key, 'look-new': l.key === 'nashat' }" @click="pickLook(l)">
              <DecorSwatch v-if="l.key === 'nashat'" :decor="decorShown" />
              <span v-else class="look-prev" :class="'lp-' + l.key" aria-hidden="true"><i></i><i></i><i></i><b></b></span>
              <strong>{{ L(l) }}<span v-if="l.key === 'nashat'" class="look-tag">{{ decorName(decorShown) }}</span></strong>
              <span v-if="locale === 'ar'" class="caption t-2">{{ l.desc }}</span>
            </button>
          </div>
          <!-- «شكل نشاطك»: which trade's decor; the store's own comes first -->
          <div v-if="br.look === 'nashat'" class="stack sm-gap decor-pick">
            <h3>{{ $t('الديكور') }}</h3>
            <p class="caption t-2">{{ $t('كل ديكور بألوانه وخطه وخلفية مرسومة من حاجات النشاط. اللي عليه «نشاطك» هو اللي على مقاس محلك.') }}</p>
            <div class="decor-grid" role="radiogroup" :aria-label="$t('الديكور')">
              <button v-for="d in decorChoices" :key="d.key" type="button" role="radio" class="pick decor-card" :class="{ on: decorShown === d.key }" :aria-checked="decorShown === d.key" @click="pickDecor(d.key)">
                <DecorSwatch :decor="d.key" />
                <span class="decor-card-name"><strong class="sm">{{ locale === 'en' ? d.en : d.ar }}</strong><span v-if="d.key === ownDecor" class="look-tag">{{ $t('نشاطك') }}</span></span>
              </button>
            </div>
          </div>
          <!-- «صورة الواجهة»: what the first screen and the login open on — the drawing of the goods, a professional photo of the trade,
               or the owner's own pictures (web/src/ui/decor/hero.ts) -->
          <div v-if="br.look === 'nashat'" class="stack sm-gap hero-pick">
            <h3>{{ $t('صورة الواجهة') }}</h3>
            <p class="caption t-2">{{ $t('اللي بيظهر في أول الصفحة الرئيسية وجنب شاشة الدخول. الرسمة زي ما هي، أو صورة احترافية للنشاط، أو صور من عندك.') }}</p>
            <div class="hero-grid" role="radiogroup" :aria-label="$t('صورة الواجهة')">
              <button type="button" role="radio" class="pick hero-card" :class="{ on: br.hero === 'art' }" :aria-checked="br.hero === 'art'" @click="pickHero('art', 0)">
                <span class="hero-card-img hero-card-art"><DecorArt :decor="decorShown" /></span>
                <span class="hero-card-name">{{ $t('رسمة البضاعة') }}</span>
              </button>
              <button v-for="(ph, i) in photosOf(decorShown)" :key="ph.src" type="button" role="radio" class="pick hero-card" :class="{ on: br.hero === 'photo' && br.hero_pick === i }" :aria-checked="br.hero === 'photo' && br.hero_pick === i" @click="pickHero('photo', i)">
                <img class="hero-card-img" :src="ph.src" :style="{ objectPosition: ph.pos }" alt="" loading="lazy" decoding="async" />
                <span class="hero-card-name">{{ $t('صورة احترافية {0}', [i + 1]) }}</span>
              </button>
              <div v-for="(u, i) in ownHero" :key="u.id" class="hero-card own" :class="{ on: br.hero === 'own' && br.hero_pick === i }">
                <button type="button" role="radio" class="hero-card-pickbtn" :aria-checked="br.hero === 'own' && br.hero_pick === i" @click="pickHero('own', i)">
                  <img class="hero-card-img" :src="u.url" alt="" loading="lazy" decoding="async" />
                  <span class="hero-card-name">{{ $t('صورتك {0}', [i + 1]) }}</span>
                </button>
                <button v-if="can('settings.manage')" type="button" class="hero-del" :aria-label="$t('امسح الصورة دي')" :title="$t('امسح الصورة دي')" @click="removeHero(u.id)"><UiIcon name="trash" :size="16" /></button>
              </div>
              <label v-if="can('settings.manage') && ownHero.length < 6" class="pick hero-card hero-add" :class="{ loading: heroBusy }">
                <span class="hero-card-img hero-add-box"><UiIcon name="upload" :size="22" /><span>{{ heroBusy ? $t('بيرفع…') : $t('ارفع صورة من الجهاز') }}</span></span>
                <span class="hero-card-name">{{ $t('صور من عندك ({0} من 6)', [ownHero.length]) }}</span>
                <input type="file" accept="image/png,image/jpeg,image/webp" class="sr-only" :disabled="heroBusy" @change="uploadHero" />
              </label>
            </div>
            <p class="caption t-3">{{ $t('الأحسن صورة عريضة وواضحة، 1600 بكسل أو أكبر، ولحد 8 ميجا. اختيار الصورة بيتحفظ مع «حفظ الهوية»، والصورة اللي بترفعها بتظهر على طول.') }}</p>
          </div>
          <div class="form-grid">
            <UiField :label="$t('اللون')" :hint="$t('بيظهر في الأزرار والكاشير وتطبيق العميل')" v-slot="x">
              <div class="hstack"><input :id="x.id" type="color" v-model="br.brand" class="color-in" @input="preview" /><UiInput v-model="br.brand" mono :aria-label="$t('كود اللون')" style="max-width:130px" @update:model-value="preview" /></div>
            </UiField>
            <UiField :label="$t('الوضع الافتراضي للموظفين')" v-slot="x"><UiSelect :id="x.id" v-model="br.mode" :options="[{ value: 'light', label: $t('فاتح') }, { value: 'dark', label: $t('داكن') }, { value: 'auto', label: $t('حسب الجهاز') }]" @update:model-value="preview" /></UiField>
            <UiField v-if="br.look === 'pro'" :label="$t('القايمة الجانبية')" :hint="$t('غامقة زي النسخة الحالية، أو فاتحة زي لوحات UPLINKO التانية')" v-slot="x"><UiSelect :id="x.id" v-model="br.side" :options="[{ value: 'dark', label: $t('غامقة') }, { value: 'light', label: $t('فاتحة') }]" @update:model-value="preview" /></UiField>
          </div>
          <div class="row"><span v-for="c in swatches" :key="c" class="sw" role="button" tabindex="0" :style="{ background: c }" :aria-label="c" @click="br.brand = c; preview()" @keydown.enter="br.brand = c; preview()"></span></div>
        </div>
      </section>
      <section class="panel">
        <div class="panel-head"><h2>{{ $t('اللوجو') }}</h2></div>
        <div class="panel-body logo-row">
          <div class="logo-box"><img v-if="s.branding.logo_url" :src="s.branding.logo_url" :alt="$t('لوجو {place}')" /><span v-else class="caption t-3">{{ $t('مفيش لوجو') }}</span></div>
          <div class="stack sm-gap">
            <p class="sm t-2">{{ $t('PNG أو JPG أو WebP لحد 8 ميجا. بنحوّله تلقائيًا لنسخ خفيفة للشاشة والإيصال.') }}</p>
            <div class="row">
              <label class="ui-btn secondary" :class="{ loading: uploading }"><UiIcon name="upload" :size="16" />{{ s.branding.logo_url ? $t('تغيير اللوجو') : $t('رفع اللوجو') }}<input type="file" accept="image/png,image/jpeg,image/webp,image/gif" class="sr-only" :disabled="!can('settings.manage') || uploading" @change="uploadLogo" /></label>
              <UiButton v-if="s.branding.logo_url && can('settings.manage')" variant="ghost" icon="trash" @click="removeLogo">{{ $t('حذف') }}</UiButton>
            </div>
          </div>
        </div>
      </section>
      <section class="panel">
        <div class="panel-head"><h2>{{ $t('الإيصال والطابعة والدرج') }}</h2></div>
        <div class="panel-body row between">
          <span class="sm t-2">{{ $t('شكل الإيصال بمعاينة، وتوصيل الطابعة الحرارية ودرج الفلوس.') }}</span>
          <UiButton variant="outline" icon="printer" to="/devices">{{ $t('افتح الإعداد') }}</UiButton>
        </div>
      </section>
      <div class="row" v-if="can('settings.manage')"><UiButton variant="primary" :loading="busy" @click="saveBranding">{{ $t('حفظ الهوية') }}</UiButton><UiButton variant="ghost" @click="resetPreview">{{ $t('تراجع') }}</UiButton></div>
    </div>

    <!-- profile -->
    <section v-else-if="tab === 'profile'" class="panel settle">
      <div class="panel-head"><h2>{{ $t('بيانات {place}') }}</h2><span class="caption t-3 mono ltr">{{ s.code }} · {{ s.slug }}</span></div>
      <form class="panel-body stack" @submit.prevent="saveProfile">
        <div class="form-grid">
          <UiField :label="$t('اسم {place}')" required v-slot="x"><UiInput :id="x.id" v-model="pf.name" /></UiField>
          <UiField :label="$t('الاسم القانوني')" v-slot="x"><UiInput :id="x.id" v-model="pf.legal_name" /></UiField>
          <UiField :label="$t('رقم التسجيل الضريبي')" v-slot="x"><UiInput :id="x.id" v-model="pf.tax_number" mono /></UiField>
          <UiField :label="$t('السجل التجاري')" v-slot="x"><UiInput :id="x.id" v-model="pf.commercial_register" mono /></UiField>
          <UiField :label="$t('تليفون {place}')" v-slot="x"><UiInput :id="x.id" v-model="pf.phone" mono inputmode="tel" /></UiField>
          <UiField :label="$t('البريد الإلكتروني')" v-slot="x"><UiInput :id="x.id" v-model="pf.email" mono type="email" /></UiField>
          <UiField :label="$t('الموقع الإلكتروني')" v-slot="x"><UiInput :id="x.id" v-model="pf.website" mono /></UiField>
          <UiField :label="$t('المدينة')" v-slot="x"><UiInput :id="x.id" v-model="pf.city" /></UiField>
        </div>
        <UiField :label="$t('العنوان')" v-slot="x"><UiTextarea :id="x.id" v-model="pf.address" :rows="2" /></UiField>
        <div class="row" v-if="can('settings.manage')"><UiButton type="submit" variant="primary" :loading="busy">{{ $t('حفظ') }}</UiButton></div>
      </form>
    </section>

    <!-- localization -->
    <section v-else-if="tab === 'localization'" class="panel settle">
      <div class="panel-head"><h2>{{ $t('العملة واللغة والمنطقة الزمنية') }}</h2></div>
      <form class="panel-body stack" @submit.prevent="saveLoc">
        <div class="form-grid">
          <UiField :label="$t('العملة')" v-slot="x"><UiSelect :id="x.id" v-model="lf.currency" :options="currencies" /></UiField>
          <UiField :label="$t('الدولة')" v-slot="x"><UiSelect :id="x.id" v-model="lf.country" :options="countries" /></UiField>
          <UiField :label="$t('المنطقة الزمنية')" v-slot="x"><UiSelect :id="x.id" v-model="lf.timezone" :options="zones" /></UiField>
          <UiField :label="$t('لغة الإيصالات ورسائل العملاء')" :hint="$t('بتتطبق على الإيصال ورسائل الواتساب لما يشتغلوا (المرحلة 4 و5)')" v-slot="x"><UiSelect :id="x.id" v-model="lf.locale" :options="[{ value: 'ar', label: 'العربية' }, { value: 'en', label: 'English' }]" /></UiField>
        </div>
        <div class="row" v-if="can('settings.manage')"><UiButton type="submit" variant="primary" :loading="busy">{{ $t('حفظ') }}</UiButton></div>
      </form>
    </section>

    <!-- catalogue: shared UPLINKO catalogue, scale barcodes, custom product fields -->
    <div v-else-if="tab === 'catalog'" class="stack lg settle">
      <UiSkeleton v-if="!cf" :lines="6" />
      <template v-else>
        <section class="panel">
          <div class="panel-head"><h2>{{ $t('كتالوج UPLINKO المشترك') }}</h2></div>
          <div class="panel-body stack">
            <UiSwitch v-model="cf.share_global" :label="$t('شارك واستفيد من صور المنتجات')" :hint="$t('لما ترفع صورة لصنف عليه باركود حقيقي، اسمه وصورته بيتبعتوا لـ UPLINKO للمراجعة، ولما يتقبلوا بيوصلوا لكل المحلات. وبالعكس، أي صنف عندك من غير صورة بياخد صورته من الكتالوج. الأسعار والمخزون وبيانات {your_place} عمرها ما بتتشارك.')" />
          </div>
        </section>
        <section v-if="hasModule('weights')" class="panel">
          <div class="panel-head"><h2>{{ $t('باركود الميزان') }}</h2><span class="caption t-3">{{ $t('للأصناف اللي بتتوزن وتتلزق عليها ورقة من الميزان') }}</span></div>
          <div class="panel-body stack">
            <UiSwitch v-model="cf.scale.enabled" :label="$t('قراءة باركود الميزان في الكاشير')" />
            <template v-if="cf.scale.enabled">
              <div class="form-grid">
                <UiField :label="$t('بداية الباركود (Prefix)')" :hint="$t('غالبًا 21 أو 22 أو 23، حسب إعداد الميزان')" v-slot="x"><ChipsInput :id="x.id" v-model="cf.scale.prefixes" mono /></UiField>
                <UiField :label="$t('عدد أرقام كود الصنف (PLU)')" v-slot="x"><UiSelect :id="x.id" v-model="cf.scale.plu_length" :options="[4, 5, 6].map((n) => ({ value: n, label: String(n) }))" /></UiField>
                <UiField :label="$t('عدد أرقام القيمة')" v-slot="x"><UiSelect :id="x.id" v-model="cf.scale.value_length" :options="[4, 5, 6].map((n) => ({ value: n, label: String(n) }))" /></UiField>
                <UiField :label="$t('القيمة المطبوعة')" v-slot="x"><UiSelect :id="x.id" v-model="cf.scale.mode" :options="[{ value: 'weight', label: $t('الوزن بالجرام') }, { value: 'price', label: $t('السعر بالقرش') }]" /></UiField>
              </div>
              <p class="caption" :class="scaleOk ? 't-3' : 't-bad'">{{ scaleOk ? $t('الشكل: بداية + كود الصنف + القيمة + رقم تحقق = 13 رقم') : $t('المجموع لازم يبقى 13 رقم: بداية + كود الصنف + القيمة + رقم التحقق') }}</p>
              <div class="hstack"><UiInput v-model="scaleTest" mono :placeholder="$t('جرّب: امسح ورقة من الميزان')" class="grow" @enter="testScale" /><UiButton @click="testScale">{{ $t('تجربة') }}</UiButton></div>
              <UiAlert v-if="scaleResult" :tone="scaleResult.ok ? 'success' : 'warning'">{{ scaleResult.text }}</UiAlert>
            </template>
          </div>
        </section>
        <section class="panel">
          <div class="panel-head"><h2>{{ $t('حقول إضافية للأصناف') }}</h2><UiButton size="sm" icon="plus" :disabled="cf.product_fields.length >= 30" @click="cf.product_fields.push({ key: '', label: '', type: 'text', options: [], required: false })">{{ $t('حقل') }}</UiButton></div>
          <div class="panel-body stack">
            <p class="caption t-3">{{ $t('مثال: «بلد المنشأ» للسوبر ماركت، «الخامة» للملابس، «الذاكرة» للموبايلات. بتظهر في صفحة الصنف.') }}</p>
            <p v-if="!cf.product_fields.length" class="sm t-2">{{ $t('مفيش حقول إضافية.') }}</p>
            <div v-for="(fd, i) in cf.product_fields" :key="i" class="fd-row">
              <UiInput v-model="fd.label" :placeholder="$t('اسم الحقل')" @update:model-value="(v: string) => !fd.key_locked && (fd.key = slug(v, i))" />
              <UiInput v-model="fd.key" mono :placeholder="'key'" style="max-width:140px" />
              <UiSelect v-model="fd.type" :options="[{ value: 'text', label: $t('نص') }, { value: 'number', label: $t('رقم') }, { value: 'select', label: $t('اختيار') }, { value: 'boolean', label: $t('نعم / لا') }]" />
              <ChipsInput v-if="fd.type === 'select'" v-model="fd.options" :placeholder="$t('الاختيارات')" class="grow" />
              <UiSwitch v-model="fd.required" :label="$t('مطلوب')" />
              <UiButton icon="trash" variant="ghost" :aria-label="$t('حذف')" @click="cf.product_fields.splice(i, 1)" />
            </div>
          </div>
        </section>
        <div class="row" v-if="can('settings.manage')"><UiButton variant="primary" :loading="busy" :disabled="cf.scale.enabled && !scaleOk" @click="saveCatalog">{{ $t('حفظ') }}</UiButton></div>
      </template>
    </div>

    <!-- inventory -->
    <div v-else-if="tab === 'inventory'" class="stack lg settle">
      <UiSkeleton v-if="!inv" :lines="6" />
      <template v-else>
        <section class="panel">
          <div class="panel-head"><h2>{{ $t('قواعد المخزون') }}</h2></div>
          <div class="panel-body stack">
            <UiSwitch v-model="inv.allow_negative" :label="$t('اسمح بالرصيد السالب')" :hint="$t('لو مقفول، النظام بيرفض أي صرف أكتر من الموجود. سيبه مقفول إلا لو بتدخل بياناتك على مراحل.')" />
            <UiField :label="$t('التسويات من القيمة دي وفوق ({0}) تحتاج موافقة مدير', [currencyLabel(s?.currency)])" :hint="$t('صفر = من غير موافقة خالص. بتتحسب بتكلفة البضاعة، والمدير لازم يكون معاه صلاحية «الموافقة على العمليات الحساسة».')" v-slot="x">
              <UiInput :id="x.id" v-model.number="inv.approval_value" type="number" min="0" />
            </UiField>
          </div>
        </section>
        <section class="panel">
          <div class="panel-head"><h2>{{ $t('التنبيهات') }}</h2></div>
          <div class="panel-body stack">
            <div class="form-grid">
              <UiField :label="$t('«قرب ينتهي» يبدأ قبل الانتهاء بكام يوم')" v-slot="x"><UiInput :id="x.id" v-model.number="inv.near_expiry_days" type="number" min="1" max="365" /></UiField>
              <UiField :label="$t('الصنف يعتبر راكد لو ماتحركش كام يوم')" v-slot="x"><UiInput :id="x.id" v-model.number="inv.dead_stock_days" type="number" min="7" max="730" /></UiField>
            </div>
          </div>
        </section>
        <div class="row" v-if="can('settings.manage')"><UiButton variant="primary" :loading="busy" @click="saveInventory">{{ $t('حفظ') }}</UiButton></div>
      </template>
    </div>

    <!-- pos -->
    <div v-else-if="tab === 'pos'" class="stack lg settle">
      <UiSkeleton v-if="!posf" :lines="6" />
      <template v-else>
        <section class="panel">
          <div class="panel-head"><h2>{{ $t('شكل شاشة الكاشير') }}</h2></div>
          <div class="panel-body stack">
            <UiField :label="$t('الشكل')" :hint="$t('«حسب الشكل العام» بيختار: الوردية = مسح وكيبورد، الرف = شبكة صور، السوق = لمس. وكل نقطة بيع تقدر تخالف ده من صفحة الفروع.')" v-slot="x">
              <UiSelect :id="x.id" v-model="posf.layout" :options="[{ value: 'auto', label: $t('حسب الشكل العام') }, { value: 'scan', label: $t('مسح وكيبورد') }, { value: 'grid', label: $t('شبكة صور') }, { value: 'touch', label: $t('لمس') }]" />
            </UiField>
            <UiField :label="$t('سطر تحت الإيصال')" :hint="$t('بيتطبع في آخر كل إيصال. مثال: «الاستبدال خلال ١٤ يوم بالفاتورة».')" v-slot="x"><UiInput :id="x.id" v-model="posf.receipt_footer" /></UiField>
          </div>
        </section>
        <section class="panel">
          <div class="panel-head"><h2>{{ $t('الصلاحيات وقت البيع') }}</h2></div>
          <div class="panel-body stack">
            <UiField :label="$t('أقصى خصم للكاشير (%)')" :hint="$t('فوق النسبة دي لازم مدير يدخل اسمه وكلمة مروره على الشاشة. صفر = أي خصم محتاج موافقة.')" v-slot="x">
              <UiInput :id="x.id" v-model.number="posf.max_discount_pct" type="number" min="0" max="100" />
            </UiField>
            <UiSwitch v-model="posf.price_override" :label="$t('السماح بتغيير السعر وقت البيع')" :hint="$t('بيفضل محتاج صلاحية «تغيير السعر وقت البيع» أو موافقة مدير.')" />
            <UiSwitch v-model="posf.require_shift" :label="$t('لازم وردية مفتوحة قبل البيع')" :hint="$t('سيبه مفتوح عشان الدرج يتحاسب صح آخر اليوم.')" />
            <UiField :label="$t('الفاتورة المعلّقة تفضل كام ساعة')" v-slot="x"><UiInput :id="x.id" v-model.number="posf.park_hours" type="number" min="1" max="168" /></UiField>
          </div>
        </section>
        <div class="row" v-if="can('settings.manage')"><UiButton variant="primary" :loading="busy" @click="savePos">{{ $t('حفظ') }}</UiButton></div>

        <!-- quick sale: an amount instead of items (src/modules/pos/quick.ts) -->
        <section v-if="qf" class="panel">
          <div class="panel-head"><h2>{{ $t('البيع السريع') }}</h2><span class="caption t-3">{{ $t('بيع بالمبلغ من غير أصناف') }}</span></div>
          <div class="panel-body stack">
            <p class="caption t-2">{{ $t('الكاشير يكتب قيمة مشتريات الزبون ويدوس Enter: الفاتورة تتقفل كاش وتتطبع، والكاشير يرجع لوحده على فاتورة جديدة (F9 كارت، F10 محفظة، و+ لمبلغ تاني في نفس الفاتورة، وEsc يلغي المبالغ اللي اتكتبت). مفيش خصم من المخزن، والفاتورة والتقارير بتطلع باسم القسم.') }}</p>
            <UiSwitch v-model="qf.enabled" :label="$t('تشغيل البيع السريع')" :hint="$t('ولما يبقى شغال، كتابة رقم القسم وEnter في خانة الباركود بتفتحه في أي وقت.')" />
            <template v-if="qf.enabled">
              <UiSwitch v-model="qf.start" :label="$t('الكاشير يفتح على خانة المبلغ على طول')" :hint="$t('لو مقفول، الكاشير بيفتح عادي وتكتب 1 وEnter عشان تفتح البيع السريع.')" />
              <span class="label">{{ $t('الأقسام') }}</span>
              <p class="caption t-3">{{ $t('كل قسم له رقم من 1 لـ 9 واسم بيطلع في الفاتورة والتقارير. في الكاشير ↑ و↓ بينقلوا بينهم.') }}</p>
              <div v-for="(d, i) in qf.departments" :key="i" class="row" style="align-items:flex-end;gap:10px;flex-wrap:nowrap">
                <UiField :label="$t('الرقم')" v-slot="x" style="width:96px;flex:none"><UiSelect :id="x.id" v-model="d.code" :options="codeOptions(d)" /></UiField>
                <UiField :label="$t('الاسم في الفاتورة')" v-slot="x" class="grow"><UiInput :id="x.id" v-model="d.name" :placeholder="$t('زي: مشتريات')" /></UiField>
                <UiButton v-if="qf.departments.length > 1" variant="ghost" icon="trash" :aria-label="$t('حذف القسم')" @click="qf.departments.splice(i, 1)" />
              </div>
              <div><UiButton v-if="qf.departments.length < 9" variant="outline" icon="plus" @click="addDept">{{ $t('قسم تاني') }}</UiButton></div>
            </template>
            <div class="row" v-if="can('settings.manage')"><UiButton variant="primary" :loading="busy" :disabled="!quickOk" @click="saveQuick">{{ $t('احفظ البيع السريع') }}</UiButton></div>
          </div>
        </section>
      </template>
    </div>

    <!-- services -->
    <div v-else-if="tab === 'services'" class="stack lg settle">
      <UiSkeleton v-if="!sv" :lines="6" />
      <template v-else>
        <section class="panel">
          <div class="panel-head"><h2>{{ $t('الحجز والمواعيد') }}</h2></div>
          <div class="panel-body stack">
            <div class="form-grid">
              <UiField :label="$t('الميعاد كل كام دقيقة')" :hint="$t('المقاسات اللي الأوقات بتتعرض بيها: 15 دقيقة معناها 10:00، 10:15، 10:30…')" v-slot="x">
                <UiSelect :id="x.id" v-model.number="sv.slot_minutes" :options="[5, 10, 15, 20, 30, 60].map((n) => ({ value: n, label: $t('{0} دقيقة', [n]) }))" />
              </UiField>
              <UiField :label="$t('فاصل بين الميعاد واللي بعده (دقيقة)')" :hint="$t('وقت التنضيف والتحضير. بيتحسب جوه الأوقات المتاحة.')" v-slot="x">
                <UiInput :id="x.id" v-model.number="sv.buffer_minutes" type="number" min="0" max="240" />
              </UiField>
              <UiField :label="$t('أقرب ميعاد بعد كام دقيقة من دلوقتي')" :hint="$t('عشان محدش يحجز ميعاد بعد خمس دقايق.')" v-slot="x">
                <UiInput :id="x.id" v-model.number="sv.lead_minutes" type="number" min="0" max="20160" />
              </UiField>
              <UiField :label="$t('الحجز متاح لقدام كام يوم')" v-slot="x">
                <UiInput :id="x.id" v-model.number="sv.horizon_days" type="number" min="1" max="365" />
              </UiField>
            </div>
            <UiSwitch v-model="sv.online_booking" :label="$t('{customer} يحجز بنفسه من التطبيق')" :hint="$t('لو مقفول، الحجز من عندك بس.')" />
            <UiField :label="$t('العربون % من قيمة الحجز')" :hint="$t('صفر = مفيش عربون. العربون بيدخل الدرج يوم الحجز وبيتخصم من الفاتورة يوم الخدمة.')" v-slot="x">
              <UiInput :id="x.id" v-model.number="sv.deposit_pct" type="number" min="0" max="100" />
            </UiField>
          </div>
        </section>
        <section class="panel">
          <div class="panel-head"><h2>{{ $t('التنبيهات') }}</h2></div>
          <div class="panel-body stack">
            <UiField :label="$t('فكّر العميل بميعاده قبله بكام ساعة')" :hint="$t('صفر = مفيش تفكير. بيتبعت على واتساب لو القالب مفعّل.')" v-slot="x">
              <UiInput :id="x.id" v-model.number="sv.reminder_hours" type="number" min="0" max="168" />
            </UiField>
            <UiField :label="$t('نبّه اللي في الدور قبل دوره بكام واحد')" :hint="$t('صفر = مفيش تنبيه.')" v-slot="x">
              <UiInput :id="x.id" v-model.number="sv.queue_notify_ahead" type="number" min="0" max="10" />
            </UiField>
          </div>
        </section>
        <section class="panel">
          <div class="panel-head">
            <h2>{{ $t('الإجازات والغياب') }}</h2>
            <UiButton v-if="can('user.manage')" size="sm" icon="plus" @click="openOff">{{ $t('إجازة') }}</UiButton>
          </div>
          <div class="panel-body flush">
            <UiEmpty v-if="!timeOff.length" icon="calendar" :title="$t('مفيش إجازات مسجّلة')" :text="$t('الإجازة بتشيل الأوقات من الحجز، للكل أو لواحد بعينه.')" />
            <div v-for="o in timeOff" :key="o.id" class="p-row">
              <span class="stack grow" style="gap:0">
                <strong class="sm">{{ o.user_name || $t('الكل') }}<span v-if="o.branch_name" class="t-3"> — {{ o.branch_name }}</span></strong>
                <span class="caption t-3">{{ fmtDate(o.starts_at, true) }} → {{ fmtDate(o.ends_at, true) }}<template v-if="o.reason"> · {{ o.reason }}</template></span>
              </span>
              <UiButton v-if="can('user.manage')" size="sm" variant="ghost" icon="trash" :aria-label="$t('حذف')" @click="dropOff(o)" />
            </div>
          </div>
        </section>
        <div class="row" v-if="can('settings.manage')"><UiButton variant="primary" :loading="busy" @click="saveServices">{{ $t('حفظ') }}</UiButton></div>
      </template>

      <UiModal :open="offOpen" :title="$t('إجازة أو غياب')" @close="offOpen = false">
        <div class="stack">
          <UiField :label="$t('مين')" v-slot="x"><UiSelect :id="x.id" v-model="off.user_id" :options="[{ value: '', label: $t('الكل') }, ...svStaff.map((u) => ({ value: u.id, label: u.name }))]" /></UiField>
          <div class="form-grid">
            <UiField :label="$t('من')" required v-slot="x"><UiInput :id="x.id" v-model="off.from" type="datetime-local" /></UiField>
            <UiField :label="$t('لحد')" required v-slot="x"><UiInput :id="x.id" v-model="off.to" type="datetime-local" /></UiField>
          </div>
          <UiField :label="$t('السبب')" v-slot="x"><UiInput :id="x.id" v-model="off.reason" /></UiField>
        </div>
        <template #footer>
          <UiButton variant="primary" :loading="busy" :disabled="!off.from || !off.to" @click="saveOff">{{ $t('تسجيل') }}</UiButton>
          <UiButton variant="ghost" @click="offOpen = false">{{ $t('إلغاء') }}</UiButton>
        </template>
      </UiModal>
    </div>

    <!-- tax -->
    <section v-else-if="tab === 'tax'" class="panel settle">
      <div class="panel-head"><h2>{{ $t('الضريبة') }}</h2></div>
      <form class="panel-body stack" @submit.prevent="saveTax">
        <UiSwitch v-model="tf.enabled" :label="$t('تطبيق ضريبة القيمة المضافة')" :hint="$t('هتتطبق على الأصناف الخاضعة للضريبة في الكاشير والفواتير (من المرحلة الرابعة).')" />
        <div class="form-grid" v-if="tf.enabled">
          <UiField :label="$t('النسبة الافتراضية %')" v-slot="x"><UiInput :id="x.id" v-model="tf.rate" mono inputmode="decimal" /></UiField>
          <UiField :label="$t('الأسعار')" v-slot="x"><UiSelect :id="x.id" v-model="tf.inclusive" :options="[{ value: true, label: $t('شاملة الضريبة') }, { value: false, label: $t('قبل الضريبة (تتضاف على الفاتورة)') }]" /></UiField>
        </div>
        <div class="row" v-if="can('settings.manage')"><UiButton type="submit" variant="primary" :loading="busy">{{ $t('حفظ') }}</UiButton></div>
      </form>
    </section>

    <!-- WhatsApp: linking the shop's number to UPLINKO WA, its settings and its texts, as one section of Administration -->
    <WhatsAppSection v-else-if="tab === 'whatsapp'" embedded class="settle" />

    <!-- the Windows program's own updates: what is waiting, «حدّث دلوقتي», a file from a flash drive -->
    <UpdatesPanel v-else-if="tab === 'updates'" class="settle" />
    <MenuSettings v-else-if="tab === 'menu'" class="settle" />
    <PayQrSettings v-else-if="tab === 'payqr'" class="settle" />
    <NetworkSettings v-else-if="tab === 'network'" class="settle" />
    <SalesPulseSettings v-else-if="tab === 'phone'" class="settle" />
    <ScaleSettings v-else-if="tab === 'scale'" class="settle" />

    <!-- the printers of this PC, fixed once: nothing asks which printer again -->
    <PrintSetup v-else-if="tab === 'printing'" class="settle" />

    <!-- the licence of this PC: until when, «اتأكد دلوقتي», moving it to a new PC (the Windows program's owner) -->
    <LicensePanel v-else-if="tab === 'license'" class="settle" />

    <!-- where the backup goes on this PC, a flash drive beside it, and when (the Windows program's owner) -->
    <BackupPanel v-else-if="tab === 'backup'" class="settle" />

    <!-- «صفّر بيانات المحل» after trying the program at a shop (the Windows program's owner) -->
    <ResetDataPanel v-else-if="tab === 'reset'" class="settle" />

    <!-- security: «قفل الإدارة» -->
    <section v-else-if="tab === 'security'" class="panel settle">
      <div class="panel-head"><h2>{{ $t('قفل الإدارة') }}</h2></div>
      <div class="panel-body stack">
        <UiSwitch :model-value="lockOn" :disabled="!can('settings.manage') || lockBusy" :label="$t('اطلب كلمة سر المالك قبل فتح الإدارة')" :hint="$t('الموظفين والأدوار والفروع وخصائص النظام والإعدادات والطابعة وسجل التدقيق. بتفضل مفتوحة ربع ساعة وانت شغال فيها.')" @update:model-value="saveLock" />
        <div v-if="lockOn" class="row"><UiButton icon="lock" @click="lockNow">{{ $t('اقفل الإدارة دلوقتي') }}</UiButton></div>
      </div>
    </section>
  </div>
</template>
<script setup lang="ts">
import { computed, defineAsyncComponent, onBeforeUnmount, onMounted, reactive, ref, watch } from 'vue';
import { useRoute, useRouter } from 'vue-router';
import PageHeader from '../../shell/PageHeader.vue';
import { UiAlert, UiTabs, UiField, UiInput, UiSelect, UiTextarea, UiSwitch, UiButton, UiIcon, UiSkeleton, UiError, UiEmpty, UiModal, currencyLabel, fmtDate, toast, confirm } from '../../ui';
import { api, errText } from '../../api';
import { applyMine, can, hasModule, loadMe, me } from '../session';
import { lockAdminNow } from '../adminLock';
const WhatsAppSection = defineAsyncComponent(() => import('./WhatsApp.vue'));
const UpdatesPanel = defineAsyncComponent(() => import('../components/UpdatesPanel.vue'));
const MenuSettings = defineAsyncComponent(() => import('../components/MenuSettings.vue'));
const PayQrSettings = defineAsyncComponent(() => import('../components/PayQrSettings.vue'));
const NetworkSettings = defineAsyncComponent(() => import('../components/NetworkSettings.vue'));
const SalesPulseSettings = defineAsyncComponent(() => import('../components/SalesPulseSettings.vue'));
const ScaleSettings = defineAsyncComponent(() => import('../components/ScaleSettings.vue'));
const ResetDataPanel = defineAsyncComponent(() => import('../components/ResetDataPanel.vue'));
const BackupPanel = defineAsyncComponent(() => import('../components/BackupPanel.vue'));
const LicensePanel = defineAsyncComponent(() => import('../components/LicensePanel.vue'));
const PrintSetup = defineAsyncComponent(() => import('../components/PrintSetup.vue'));
import ChipsInput from '../components/ChipsInput.vue';
import { applyTheme, decorDefaults, LOOK_DEFAULTS, LOOK_NAMES, theme } from '../../theme';
import DecorSwatch from '../../ui/decor/DecorSwatch.vue';
import DecorArt from '../../ui/decor/DecorArt.vue';
import { photosOf } from '../../ui/decor/photos';
import { DECOR_LIST, DECORS, decorFor, type DecorKey } from '../../ui/decor/decors';
import { t, L, locale } from '../../i18n';

const route = useRoute(); const router = useRouter();
const tabs = computed(() => [{ key: 'branding', label: t('الشكل والهوية') }, { key: 'profile', label: t('بيانات {place}') }, { key: 'localization', label: t('العملة واللغة') }, { key: 'tax', label: t('الضريبة') }, { key: 'catalog', label: t('الكتالوج والباركود') }, ...(hasModule('inventory') ? [{ key: 'inventory', label: t('المخزون') }] : []), ...(hasModule('pos') ? [{ key: 'pos', label: t('الكاشير') }, { key: 'payqr', label: t('كود الدفع') }, ...(hasModule('weights') ? [{ key: 'scale', label: t('الميزان') }] : [])] : []), { key: 'printing', label: t('الطابعة') }, { key: 'menu', label: t('القايمة الجانبية') }, ...(hasModule('appointments') ? [{ key: 'services', label: t('الخدمات والمواعيد') }] : []), ...(hasModule('whatsapp') && can('whatsapp.manage') ? [{ key: 'whatsapp', label: t('واتساب') }] : []), { key: 'security', label: t('الأمان') }, ...(me.value?.edition === 'desktop' && me.value?.user?.is_owner ? [{ key: 'network', label: t('الشبكة') }, { key: 'phone', label: t('المبيعات على موبايلك') }, { key: 'license', label: t('الترخيص') }, { key: 'backup', label: t('النسخ الاحتياطي') }, { key: 'updates', label: t('التحديثات') }, { key: 'reset', label: t('تصفير البيانات') }] : [])]);
/** «قفل الإدارة»: the effective state comes from /me (on by default in the Windows program); turning it off is itself a locked change. */
const lockOn = computed(() => !!me.value?.admin_lock?.on);
const lockBusy = ref(false);
async function saveLock(v: boolean) {
  lockBusy.value = true;
  try { await api.put('/api/v1/settings/security', { admin_lock: v }); await loadMe(); toast.success(v ? t('قفل الإدارة اشتغل') : t('قفل الإدارة اتلغى')); }
  catch (e) { toast.error(errText(e)); } finally { lockBusy.value = false; }
}
async function lockNow() { await lockAdminNow(); toast.info(t('الإدارة اتقفلت')); router.push('/'); }
const tab = ref((route.params.section as string) || 'branding');
watch(tab, (v) => router.replace(`/settings/${v}`));
const s = ref<any>(null); const loading = ref(true); const error = ref<any>(null); const busy = ref(false); const uploading = ref(false);
const br = reactive({ look: 'wardiya', mode: 'dark', brand: '#F2B233', side: 'dark', decor: null as DecorKey | null, receipt_header: '', receipt_footer: '', hero: 'art' as 'art' | 'photo' | 'own', hero_pick: 0 });
const heroBusy = ref(false);
/** the owner's own pictures, with their ids (to remove one) */
const ownHero = computed(() => { const ids: string[] = s.value?.branding?.hero_media || []; const urls: string[] = s.value?.branding?.hero_urls || []; return ids.map((id, i) => ({ id, url: urls[i] })).filter((x) => x.url); });
/** «شكل نشاطك»: the store's own trade's decor, the one it shows (chosen or its own), and every decor with its own first */
const ownDecor = computed<DecorKey>(() => decorFor(s.value?.business_template));
const decorShown = computed<DecorKey>(() => br.decor || ownDecor.value);
const decorChoices = computed(() => [DECORS[ownDecor.value], ...DECOR_LIST.filter((d) => d.key !== ownDecor.value)]);
const decorName = (k: DecorKey) => (locale.value === 'en' ? DECORS[k].en : DECORS[k].ar);
const pf = reactive<any>({}); const lf = reactive<any>({}); const tf = reactive<any>({ enabled: false, rate: 14, inclusive: true });
const swatches = ['#F2B233', '#0B5FD6', '#0F5C45', '#B4432A', '#6B3FA0', '#0E7490', '#C2410C', '#1C1B19'];
const currencies = ['EGP', 'SAR', 'AED', 'KWD', 'QAR', 'BHD', 'OMR', 'JOD', 'USD', 'EUR'].map((c) => ({ value: c, label: c }));
const countries = [['EG', 'مصر'], ['SA', 'السعودية'], ['AE', 'الإمارات'], ['KW', 'الكويت'], ['QA', 'قطر'], ['BH', 'البحرين'], ['OM', 'عُمان'], ['JO', 'الأردن']].map(([value, label]) => ({ value, label: t(label) }));
const zones = ['Africa/Cairo', 'Asia/Riyadh', 'Asia/Dubai', 'Asia/Kuwait', 'Asia/Qatar', 'Asia/Bahrain', 'Asia/Muscat', 'Asia/Amman', 'Europe/London', 'UTC'].map((z) => ({ value: z, label: z }));

function fill(x: any) {
  s.value = x;
  Object.assign(br, { look: x.branding.look || 'wardiya', mode: x.branding.mode || 'dark', brand: x.branding.brand || '#F2B233', side: x.branding.side || 'dark', decor: x.branding.decor || null, receipt_header: x.branding.receipt_header || '', receipt_footer: x.branding.receipt_footer || '', hero: x.branding.hero === 'photo' || x.branding.hero === 'own' ? x.branding.hero : 'art', hero_pick: Number(x.branding.hero_pick) || 0 });
  Object.assign(pf, { name: x.name, legal_name: x.legal_name || '', tax_number: x.tax_number || '', commercial_register: x.commercial_register || '', phone: x.phone || '', email: x.email || '', website: x.website || '', city: x.city || '', address: x.address || '' });
  Object.assign(lf, { currency: x.currency, country: x.country, timezone: x.timezone, locale: x.locale });
  Object.assign(tf, x.settings?.tax || { enabled: false, rate: 14, inclusive: true });
}
async function load() { error.value = null; try { fill(await api.get('/api/v1/settings')); } catch (e) { error.value = e; } finally { loading.value = false; } }

let dirty = false;
/** this owner's own look, when they chose one in «حسابي» (it stays on their screen whatever the store's is) */
const mineLook = computed(() => { const k = me.value?.user.preferences?.look as keyof typeof LOOK_NAMES | undefined; return k && LOOK_NAMES[k] ? (locale.value === 'en' ? LOOK_NAMES[k].en : LOOK_NAMES[k].ar) : ''; });
function preview() { if (/^#[0-9a-f]{6}$/i.test(br.brand)) { dirty = true; applyTheme({ look: br.look as any, brand: br.brand, side: br.side as any, decor: decorShown.value, mode: me.value?.user.preferences?.mode || (br.mode as any) }, false); } }
/** a colour that came with a look or a decor (not one the owner picked) follows the new choice */
const isDefaultBrand = (c: string) => swatches.includes(c) || Object.values(LOOK_DEFAULTS).some((x) => x.brand === c) || DECOR_LIST.some((d) => d.brand === c);
function pickLook(l: any) {
  br.look = l.key;
  const def = l.key === 'nashat' ? decorDefaults(decorShown.value) : { brand: LOOK_DEFAULTS[l.key as 'wardiya'].brand, mode: l.mode };
  if (!s.value.branding.brand || isDefaultBrand(br.brand)) br.brand = def.brand;
  br.mode = def.mode; preview();
}
function pickDecor(k: DecorKey) {
  br.decor = k === ownDecor.value ? null : k;
  const def = decorDefaults(k);
  if (isDefaultBrand(br.brand)) br.brand = def.brand;
  br.mode = def.mode; preview();
}
function resetPreview() { fill(s.value); dirty = false; applyMine(); }
async function saveBranding() {
  busy.value = true;
  try { fill(await api.put('/api/v1/settings/branding', { look: br.look, mode: br.mode, brand: br.brand, side: br.side, decor: br.decor, receipt_header: br.receipt_header || null, receipt_footer: br.receipt_footer || null, hero: br.hero, hero_pick: br.hero_pick })); dirty = false; await loadMe(); toast.success(t('تم حفظ الهوية، والشكل الجديد اتطبّق على كل الموظفين')); }
  catch (e) { toast.error(errText(e)); } finally { busy.value = false; }
}
function pickHero(mode: 'art' | 'photo' | 'own', i: number) { br.hero = mode; br.hero_pick = i; dirty = true; }
async function uploadHero(e: Event) {
  const input = e.target as HTMLInputElement; const file = input.files?.[0]; input.value = '';
  if (!file) return;
  if (file.size > 8 * 1024 * 1024) return toast.error(t('الصورة أكبر من 8 ميجا. اختار صورة أصغر.'));
  heroBusy.value = true;
  try { const x = await api.upload('/api/v1/settings/branding/hero-photos', file, file.name); const keep = { ...br }; fill(x); Object.assign(br, { ...keep, hero: 'own', hero_pick: ownHero.value.length - 1 }); await loadMe(); toast.success(t('الصورة اترفعت وبقت صورة الواجهة')); }
  catch (err) { toast.error(errText(err)); } finally { heroBusy.value = false; }
}
async function removeHero(id: string) {
  if (!(await confirm({ title: t('تمسح الصورة دي؟'), confirmLabel: t('امسح'), danger: true }))) return;
  try { const keep = { ...br }; const x = await api.del(`/api/v1/settings/branding/hero-photos/${id}`); fill(x); Object.assign(br, { ...keep, hero: x.branding.hero || 'art', hero_pick: Number(x.branding.hero_pick) || 0 }); await loadMe(); }
  catch (err) { toast.error(errText(err)); }
}
async function uploadLogo(e: Event) {
  const file = (e.target as HTMLInputElement).files?.[0]; (e.target as HTMLInputElement).value = '';
  if (!file) return;
  if (file.size > 8 * 1024 * 1024) return toast.error(t('الملف أكبر من 8 ميجا'));
  uploading.value = true;
  try { await api.upload('/api/v1/settings/branding/logo', file, file.name); await load(); await loadMe(); toast.success(t('تم رفع اللوجو')); }
  catch (err) { toast.error(errText(err)); } finally { uploading.value = false; }
}
async function removeLogo() { if (!(await confirm({ title: t('حذف اللوجو؟'), confirmLabel: t('حذف'), danger: true }))) return; try { await api.del('/api/v1/settings/branding/logo'); await load(); await loadMe(); } catch (e) { toast.error(errText(e)); } }
async function saveProfile() { busy.value = true; try { fill(await api.put('/api/v1/settings/profile', { ...pf })); await loadMe(); toast.success(t('تم الحفظ')); } catch (e) { toast.error(errText(e)); } finally { busy.value = false; } }
async function saveLoc() { busy.value = true; try { fill(await api.put('/api/v1/settings/localization', { ...lf })); toast.success(t('تم الحفظ')); } catch (e) { toast.error(errText(e)); } finally { busy.value = false; } }
async function saveTax() { busy.value = true; try { fill(await api.put('/api/v1/settings/tax', { enabled: tf.enabled, rate: Number(tf.rate), inclusive: tf.inclusive === true || tf.inclusive === 'true' })); toast.success(t('تم الحفظ')); } catch (e) { toast.error(errText(e)); } finally { busy.value = false; } }
// ---- catalogue settings
const cf = ref<any>(null); const scaleTest = ref(''); const scaleResult = ref<any>(null);
const scaleOk = computed(() => !!cf.value && cf.value.scale.prefixes.length > 0 && cf.value.scale.prefixes.every((p: string) => /^\d+$/.test(p) && p.length + Number(cf.value.scale.plu_length) + Number(cf.value.scale.value_length) + 1 === 13));
const slug = (v: string, i: number) => (v.toLowerCase().replace(/[^a-z0-9]+/g, '_').replace(/^_|_$/g, '') || `field_${i + 1}`).slice(0, 30);
watch(tab, async (v) => { if (v === 'catalog' && !cf.value) { const m = await api.get('/api/v1/catalog/meta'); cf.value = { share_global: m.settings.share_global, scale: { ...m.settings.scale }, product_fields: (m.settings.product_fields || []).map((x: any) => ({ ...x, options: x.options || [], key_locked: true })) }; } }, { immediate: true });
// ---- till settings
const posf = ref<any>(null);
watch(tab, async (v) => { if (v === 'pos' && !posf.value) { const b = await api.get('/api/v1/pos/boot'); posf.value = { ...b.settings }; fillQuick(b.quick); } }, { immediate: true });
// ---- quick sale: on or off, where the till opens, the departments (src/modules/pos/quick.ts)
const qf = ref<any>(null);
function fillQuick(q: any) {
  qf.value = { enabled: !!q?.enabled, start: q?.start !== false, departments: (q?.departments || []).map((d: any) => ({ code: String(d.code), name: d.name })) };
  if (!qf.value.departments.length) qf.value.departments = [{ code: '1', name: t('مشتريات') }];
}
const quickOk = computed(() => !!qf.value && (!qf.value.enabled || (qf.value.departments.every((d: any) => d.name.trim()) && new Set(qf.value.departments.map((d: any) => d.code)).size === qf.value.departments.length)));
const codeOptions = (d: any) => '123456789'.split('').filter((c) => c === d.code || !qf.value.departments.some((x: any) => x.code === c)).map((c) => ({ value: c, label: c }));
function addDept() { const used = new Set(qf.value.departments.map((d: any) => d.code)); const c = '123456789'.split('').find((x) => !used.has(x)); if (c) qf.value.departments.push({ code: c, name: '' }); }
async function saveQuick() {
  busy.value = true;
  try {
    fillQuick(await api.put('/api/v1/pos/quick', { enabled: qf.value.enabled, start: qf.value.start, departments: qf.value.departments.map((d: any) => ({ code: d.code, name: d.name.trim() })) }));
    toast.success(qf.value.enabled ? t('البيع السريع شغال') : t('البيع السريع اتقفل'));
  } catch (e) { toast.error(errText(e)); } finally { busy.value = false; }
}
async function savePos() {
  busy.value = true;
  try {
    posf.value = await api.put('/api/v1/pos/settings', {
      max_discount_pct: Number(posf.value.max_discount_pct) || 0, price_override: !!posf.value.price_override,
      require_shift: !!posf.value.require_shift, park_hours: Number(posf.value.park_hours) || 24,
      receipt_footer: posf.value.receipt_footer || null, layout: posf.value.layout,
    });
    toast.success(t('تم الحفظ'));
  } catch (e) { toast.error(errText(e)); } finally { busy.value = false; }
}

// ---- inventory settings
const inv = ref<any>(null);
watch(tab, async (v) => { if (v === 'inventory' && !inv.value) inv.value = { ...(await api.get('/api/v1/inventory/meta')).settings }; }, { immediate: true });
async function saveInventory() {
  busy.value = true;
  try {
    inv.value = await api.put('/api/v1/inventory/settings', { allow_negative: !!inv.value.allow_negative, approval_value: Number(inv.value.approval_value) || 0, near_expiry_days: Number(inv.value.near_expiry_days), dead_stock_days: Number(inv.value.dead_stock_days) });
    toast.success(t('تم الحفظ'));
  } catch (e) { toast.error(errText(e)); } finally { busy.value = false; }
}

// ---- services settings
const sv = ref<any>(null); const timeOff = ref<any[]>([]); const svStaff = ref<any[]>([]);
const offOpen = ref(false);
const off = reactive({ user_id: '', from: '', to: '', reason: '' });
watch(tab, async (v) => {
  if (v !== 'services' || sv.value) return;
  try {
    const m = await api.get('/api/v1/services/meta');
    sv.value = { ...m.settings }; svStaff.value = m.staff || [];
    await loadOff();
  } catch (e) { toast.error(errText(e)); }
}, { immediate: true });
async function loadOff() {
  try { timeOff.value = (await api.get('/api/v1/time-off')).items; } catch { timeOff.value = []; }
}
async function saveServices() {
  busy.value = true;
  try {
    const r = await api.put('/api/v1/settings/services', {
      slot_minutes: Number(sv.value.slot_minutes), lead_minutes: Number(sv.value.lead_minutes) || 0,
      horizon_days: Number(sv.value.horizon_days), buffer_minutes: Number(sv.value.buffer_minutes) || 0,
      reminder_hours: Number(sv.value.reminder_hours) || 0, online_booking: !!sv.value.online_booking,
      deposit_pct: Number(sv.value.deposit_pct) || 0, queue_notify_ahead: Number(sv.value.queue_notify_ahead) || 0,
    });
    sv.value = { ...r.settings }; toast.success(t('تم الحفظ'));
  } catch (e) { toast.error(errText(e)); } finally { busy.value = false; }
}
function openOff() {
  const now = new Date(); now.setMinutes(0, 0, 0);
  const iso = (d: Date) => new Date(d.getTime() - d.getTimezoneOffset() * 60000).toISOString().slice(0, 16);
  const end = new Date(now.getTime() + 8 * 3600000);
  Object.assign(off, { user_id: '', from: iso(now), to: iso(end), reason: '' });
  offOpen.value = true;
}
async function saveOff() {
  busy.value = true;
  try {
    await api.post('/api/v1/time-off', {
      user_id: off.user_id || null, starts_at: new Date(off.from).toISOString(), ends_at: new Date(off.to).toISOString(),
      reason: off.reason.trim() || null,
    });
    offOpen.value = false; toast.success(t('اتسجلت')); await loadOff();
  } catch (e) { toast.error(errText(e)); } finally { busy.value = false; }
}
async function dropOff(o: any) {
  if (!(await confirm({ title: t('تحذف الإجازة دي؟'), message: t('الأوقات هترجع متاحة للحجز.'), danger: true }))) return;
  try { await api.del(`/api/v1/time-off/${o.id}`); await loadOff(); } catch (e) { toast.error(errText(e)); }
}

async function saveCatalog() {
  busy.value = true;
  try {
    await api.put('/api/v1/catalog/settings', { share_global: cf.value.share_global, scale: { ...cf.value.scale, plu_length: Number(cf.value.scale.plu_length), value_length: Number(cf.value.scale.value_length) }, product_fields: cf.value.product_fields.map((x: any) => ({ key: x.key, label: x.label, type: x.type, options: x.type === 'select' ? x.options : undefined, required: !!x.required })) });
    toast.success(t('تم الحفظ')); await loadMe(); cf.value.product_fields.forEach((x: any) => (x.key_locked = true));
  } catch (e) { toast.error(errText(e)); } finally { busy.value = false; }
}
async function testScale() {
  scaleResult.value = null;
  try { const r = await api.get(`/api/v1/catalog/scan?code=${encodeURIComponent(scaleTest.value.trim())}`); scaleResult.value = { ok: true, text: r.match === 'scale' ? t('«{0}»: {1} {2} = {3}', [r.name, r.quantity, r.unit, r.line_total]) : t('ده باركود عادي لـ «{0}»، مش ورقة ميزان', [r.name]) }; }
  catch (e) { scaleResult.value = { ok: false, text: t('مفيش صنف بالكود ده. اتأكد من إعداد الميزان ومن كود الصنف (PLU) في صفحة الصنف. ') + errText(e) }; }
}
onMounted(load);
onBeforeUnmount(() => { if (dirty && s.value) applyMine(); });
void theme;
</script>
<style>
.look-card{gap:8px}
.look-tag{display:inline-flex;align-items:center;height:20px;margin-inline-start:8px;padding:0 8px;border-radius:var(--r-pill);background:var(--brand-soft);color:var(--brand-text);font-size:11px;font-weight:600;vertical-align:2px}
.decor-pick{padding-top:6px;border-top:1px solid var(--line)}
.hero-pick{padding-top:6px;border-top:1px solid var(--line)}
.hero-grid{display:grid;grid-template-columns:repeat(auto-fill,minmax(180px,1fr));gap:12px}
.hero-card{position:relative;display:flex;flex-direction:column;gap:8px;padding:8px;border:1.5px solid var(--line);border-radius:var(--r-2);background:var(--tile);text-align:start;cursor:pointer}
.hero-card.on{border-color:var(--brand);box-shadow:0 0 0 2px color-mix(in srgb,var(--brand) 28%,transparent)}
.hero-card-img{display:block;width:100%;aspect-ratio:16/9;object-fit:cover;border-radius:calc(var(--r-2) - 4px);background:var(--tile-2)}
.hero-card-art{display:grid;place-items:center;overflow:hidden}
.hero-card-art .decor-art{width:100%;height:100%}
.hero-card-name{font-size:var(--fs-sm);font-weight:600;padding:0 2px 2px}
.hero-card.own{padding:0}
.hero-card-pickbtn{display:flex;flex-direction:column;gap:8px;padding:8px;border:0;background:none;color:inherit;text-align:start;cursor:pointer;border-radius:var(--r-2)}
.hero-del{position:absolute;top:14px;inset-inline-end:14px;display:grid;place-items:center;width:36px;height:36px;border:0;border-radius:50%;background:rgb(0 0 0 / .6);color:#fff;cursor:pointer}
.hero-del:hover{background:var(--bad)}
.hero-add-box{display:flex;flex-direction:column;align-items:center;justify-content:center;gap:6px;border:1.5px dashed var(--line-strong);color:var(--ink-2);font-size:var(--fs-sm);font-weight:600}
.hero-add.loading{opacity:.6;pointer-events:none}
.decor-grid{display:grid;grid-template-columns:repeat(auto-fill,minmax(150px,1fr));gap:10px}
.decor-card{padding:8px;gap:8px}
.decor-card .decor-sw{height:70px}
.decor-card-name{display:flex;align-items:center;justify-content:space-between;gap:6px}
.decor-card-name .look-tag{margin:0}
.sw{width:30px;height:30px;border-radius:50%;cursor:pointer;border:2px solid var(--tile);box-shadow:0 0 0 1px var(--line-strong)}
.sw:focus-visible{outline:2px solid var(--brand);outline-offset:2px}
.logo-row{display:flex;gap:18px;align-items:center;flex-wrap:wrap}
.logo-box{width:120px;height:120px;border-radius:var(--r-3);border:1px dashed var(--line-strong);display:grid;place-items:center;background:var(--tile-2);overflow:hidden}
.logo-box img{width:100%;height:100%;object-fit:contain}
label.ui-btn{cursor:pointer}
.fd-row{display:flex;gap:8px;align-items:center;flex-wrap:wrap;padding:10px;border:1px solid var(--line);border-radius:var(--r-2)}
.fd-row > .ui-input-wrap{flex:1 1 180px}
.fd-row > select.ui-control{width:auto}
</style>
