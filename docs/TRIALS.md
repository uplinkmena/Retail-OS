# التجارب المجانية (14 يوم) — جزء Retail OS

الاتفاق الكامل بين الموقع وUPLINKO Control وRetail OS في `/root/uplinko-trials-contract.md` على web01. هنا §3 و§4.

## §3 — Control بيفتح النشاط

`POST http://retail-os:3000/api/v1/platform/trials/provision` (جوه شبكة docker `proxy` بس — أي نداء جاي من البوابة العامة بيرجع 404).

- التوقيع: `X-UCC-Timestamp: <unix seconds>` و`X-UCC-Signature: sha256=<hex HMAC-SHA256(secret, ts + "." + rawBody)>`. أقل من 5 دقايق، مقارنة timing-safe، أي تغيير في الـ body بعد التوقيع = 401.
- السر: `/root/.uplinko-trial-keys/retail-provision.secret` (root, 600). `deploy/portainer.sh` بيقراه وقت النشر ويحطه في `TRIAL_PROVISION_SECRET` للـ stack — مش في `.env` ومش في git ومابيتطبعش.
- الـ body زي الاتفاق: `request_id, tenant_ref, license_key, owner_name, owner_phone, business_name, business_type, city, locale`.
- **Idempotent على `request_id`:** أول مرة 201، أي تكرار 200 بنفس النتيجة (`again: true`) من غير نشاط تاني. لو فشل في النص (النشاط اتعمل والترخيص لأ)، التكرار بيكمّل من مكانه.
- اللي بيحصل: `createStore` بنوع النشاط ← صاحب حساب اسم المستخدم بتاعه رقم الموبايل المحلي (01xxxxxxxxx) ← `activate(license_key)` على النشاط ده بالطريق العادي مع Control ← لينك ترحيب لمرة واحدة ← واتساب من رقم UPLINKO.
- الرد: `{ business_id, slug, login_url, app_url, license: {mode, plan, expires_at}, welcome_sent }`.
- لو رسالة الترحيب ماطلعتش (مفتاح واتساب UPLINKO مش متحط مثلًا) الرد فيه كمان `welcome_url` — لينك الدخول لمرة واحدة — عشان Control يعرضه لابراهيم يبعته بنفسه. مابيتخزنش عندنا (الـ hash بس)، وكل تكرار لنفس الطلب لحد ما الرسالة تطلع بيعمل لينك جديد ويوقف القديم.
- إعادة المحاولة بتستخدم نفس بصمة السيرفر في التفعيل، فبتاخد نفس الـ slot في الترخيص (max_activations 1)؛ ولو الترخيص اتحفظ قبل كده، التفعيل مابيتكررش أصلًا.
- `GET http://retail-os:3000/api/v1/platform/trials/types` (نفس التوقيع، body فاضي) بيرجع قايمة الأنواع.

### أنواع الأنشطة المتاحة للتجربة
supermarket، grocery، roastery، fashion، electronics، mobile-repair، computer-service، salon، barber، restaurant، sweets، bakery، sports-club، nursery، events-hall، rental، laundry، perfumes، vet-pets، bookshop، general-retail. (enterprise-retail وcustom لأ — مش self-serve.)

### لينك الترحيب
`{public_url}/welcome?t=<token>` — التوكن بيتخزن hash بس. بيعرض كود المحل واسم المستخدم، والعميل يختار كلمة السر (مرتين) ويدخل على طول. بيشتغل مرة واحدة، وصلاحيته من «إعدادات التجارب» (افتراضي 7 أيام).

## §4 — انتهاء التجربة
- ترخيص `typ=trial` لما يخلص (أو يتلغي/يتوقف) ← النشاط ده بس **suspended** مهما كان `rb` في الترخيص. اللي مجرد ماقدرش يجدد الـ lease (Control واقع) مابيتقفلش — ده offline grace زي أي عميل.
- المقفول: كل طلبات الموظفين بترجع `403 trial_ended` ما عدا `/me` والتفضيلات و«اتحقق تاني»؛ تطبيق العميل بيقول «المحل ده مقفول مؤقتًا»؛ الواجهة بتعرض شاشة «التجربة المجانية خلصت» بزرار «اشترك على واتساب» و«اشتركت؟ اتحقق تاني».
- رسايل (من رقم UPLINKO، مرة واحدة لكل ترخيص): تذكير قبل النهاية بـ N أيام (افتراضي 3)، ورسالة لما يتقفل — الاتنين فيهم لينك wa.me لرقم الاشتراك برسالة جاهزة.
- لو ابراهيم مدّ أو حوّل الترخيص: النشاط المقفول بيطلب lease جديد كل ربع ساعة (أو فورًا من «اتحقق تاني») وبيرجع يشتغل.
- طول ما التجربة شغالة: في الشريط اللي فوق «تجربة مجانية — باقي X يوم» (بيبقى برتقاني آخر 3 أيام).

## إصلاح مهم في الترخيص اتعمل مع ده
قبل كده كان فيه كود installation واحد للنسخة كلها، وأي تفعيل (حتى لمحل واحد) كان بيكتب فوقه — فتفعيل تجربة كان ممكن يخلّي ترخيص النسخة كلها يتجدد بترخيص التجربة. دلوقتي ترخيص المحل بيحفظ الـ installation بتاعه في صفه (`licenses.installation`) ويجدد بيه، وترخيص النسخة بيفضل بكوده. اللي اتفعّل قبل كده من غير كود خاص بيفضل شغال زي ما هو.

**متوقع من Control:** كل تفعيل بيرجع `installation.code`، و`/licenses/lease {installation}` بيرجع ترخيص الـ installation ده بالظبط.

## إعداد لازم قبل أول تجربة (لوحة المنصة ← «التجارب المجانية»)
- مفتاح UPLINK WA لعميل UPLINKO نفسه (من غيره التجربة بتتفتح بس من غير رسالة ترحيب ولا تذكير).
- رقم الاشتراك (اللي زرار «اشترك» بيفتح عليه واتساب).
- زرار «ابعت رسالة تجربة» يتأكد إن الرسايل بتطلع.
- ترخيص النسخة نفسها (installation) لازم حد المحلات بتاعه يسمح بعدد التجارب — كل تجربة محل.
