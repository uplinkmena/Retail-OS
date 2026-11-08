-- UPLINKO Retail OS — «صورة الواجهة»: the owner's own pictures behind the first screen and the login (Ibrahim 2026-11-08: «عايز يكون
-- في إمكانية أضيف صور مخصوص من الجهاز»). Stored like the logo (public, the login shows them before anyone signs in); the store keeps
-- up to six in branding.hero_media, in order. The professional photos ship with the program and need no row.
ALTER TABLE media_assets DROP CONSTRAINT IF EXISTS media_assets_kind_check;
ALTER TABLE media_assets ADD CONSTRAINT media_assets_kind_check
  CHECK (kind IN ('logo', 'favicon', 'product', 'category', 'avatar', 'document', 'payment_proof', 'order_photo', 'nursery', 'pet', 'job', 'hero'));
