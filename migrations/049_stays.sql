-- UPLINKO Retail OS — M35 furnished apartments and small hotels (شقق مفروشة وفندق صغير), on the rental engine. docs/STAYS.md
--
-- A unit (an apartment, a room) is a rental piece priced by the night: a stay holds it from the night of arrival to the
-- night before departure, so the next guest arrives the day this one leaves. Check-in is the handover (the rest paid, the
-- security held); check-out is the return. Between guests the unit is cleaned: it leaves «dirty» and is marked «clean».
-- Every guest who stays is written down with an ID, as the police register asks.

ALTER TABLE rental_items DROP CONSTRAINT IF EXISTS rental_items_pricing_check;
ALTER TABLE rental_items ADD CONSTRAINT rental_items_pricing_check CHECK (pricing IN ('per_rental', 'per_day', 'per_night'));

ALTER TABLE rental_units ADD COLUMN clean_state text NOT NULL DEFAULT 'clean' CHECK (clean_state IN ('clean', 'dirty', 'cleaning'));
ALTER TABLE rental_units ADD COLUMN cleaned_at timestamptz;
ALTER TABLE rental_units ADD COLUMN cleaned_by text;

CREATE TABLE st_guests (                              -- سجل النزلاء: who stayed, with what ID
  id bigserial PRIMARY KEY,
  tenant_id uuid NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
  order_id uuid NOT NULL,
  name text NOT NULL,
  id_kind text NOT NULL DEFAULT 'national' CHECK (id_kind IN ('national', 'passport')),
  id_number text NOT NULL,
  nationality text,
  phone text,
  relation text,                                       -- «زوجة»، «ابن»
  by_label text,
  at timestamptz NOT NULL DEFAULT now(),
  FOREIGN KEY (tenant_id, order_id) REFERENCES rental_orders (tenant_id, id)
);
SELECT enable_tenant_rls('st_guests');
CREATE INDEX st_guests_order ON st_guests (tenant_id, order_id);
