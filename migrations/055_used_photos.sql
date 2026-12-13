-- UPLINKO Retail OS — photos, optional, never public: the used device's own photos and the seller's ID card at purchase (the shop's
-- protection if a device turns out stolen), and the two kinds the staff module uses (a person's photo, the camera's picture at each
-- clock-in). Media of these kinds are served only through their module's own routes, to those allowed to see them.

ALTER TABLE ug_devices ADD COLUMN photos uuid[] NOT NULL DEFAULT '{}';
ALTER TABLE ug_purchases ADD COLUMN id_photos uuid[] NOT NULL DEFAULT '{}';

ALTER TABLE media_assets DROP CONSTRAINT IF EXISTS media_assets_kind_check;
ALTER TABLE media_assets ADD CONSTRAINT media_assets_kind_check
  CHECK (kind IN ('logo', 'favicon', 'product', 'category', 'avatar', 'document', 'payment_proof', 'order_photo', 'nursery', 'pet', 'job', 'hero', 'rx',
                  'used', 'id_card', 'staff', 'attendance'));
