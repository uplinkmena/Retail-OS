-- UPLINKO Retail OS — every store in its own trade's look («شكل نشاطك»), Ibrahim 2026-11-08: «فعّل الأشكال والهوية لكل نظام».
-- A roastery among its nuts and seeds, a bakery among its bread (the goods pictures: web/src/ui/decor/art). Only the stores still on
-- «احترافي» move (037 put every store there); a store on any other look keeps it. A store that kept «احترافي»'s own gold takes its
-- trade's colour and side; a store with a colour of its own keeps that colour and its light/dark. New stores already start this way
-- (src/modules/platform/service.ts defaultBranding). The till keeps the layout it has: a store whose till followed its look ('auto')
-- is pinned first to the grid «احترافي» gave it, since «شكل نشاطك» would hand it its trade's layout instead.
UPDATE tenants
   SET settings = jsonb_set(coalesce(settings, '{}'::jsonb), '{pos}', coalesce(settings->'pos', '{}'::jsonb) || '{"layout":"grid"}'::jsonb, true)
 WHERE coalesce(branding->>'look', 'pro') = 'pro' AND coalesce(settings->'pos'->>'layout', 'auto') = 'auto';

WITH trade(template, decor, brand, mode) AS (VALUES
  ('FASHION', 'boutique', '#B0174F', 'light'),
  ('RENTAL', 'boutique', '#B0174F', 'light'),
  ('SPORTS_CLUB', 'gym', '#FF6A13', 'dark'),
  ('SUPERMARKET', 'market', '#15803D', 'light'),
  ('GROCERY', 'market', '#15803D', 'light'),
  ('ROASTERY', 'roastery', '#8B4513', 'light'),
  ('ELECTRONICS', 'tech', '#2563EB', 'light'),
  ('MOBILE_REPAIR', 'tech', '#2563EB', 'light'),
  ('COMPUTER_SERVICE', 'tech', '#2563EB', 'light'),
  ('SALON', 'beauty', '#9D3D74', 'light'),
  ('BARBER', 'barber', '#B3261E', 'light'),
  ('RESTAURANT', 'diner', '#C2410C', 'light'),
  ('SWEETS', 'sweets', '#C2255C', 'light'),
  ('NURSERY', 'kids', '#FFB020', 'light'),
  ('EVENTS_HALL', 'wedding', '#7A1E48', 'light'),
  ('LAUNDRY', 'laundry', '#0E7490', 'light'),
  ('BAKERY', 'bakery', '#B45309', 'light'),
  ('PERFUMES', 'oud', '#D4A944', 'dark'),
  ('AUTO_PARTS', 'garage', '#FACC15', 'dark'),
  ('BOOKSHOP', 'library', '#1E3A8A', 'light'),
  ('VET_PETS', 'pets', '#0F766E', 'light'),
  ('WORKSHOP', 'blueprint', '#EA580C', 'light'),
  ('TAILOR', 'atelier', '#7F1D1D', 'light'),
  ('PRINT_SHOP', 'press', '#D6006F', 'light'),
  ('GENERAL_RETAIL', 'shop', '#4F46E5', 'light'),
  ('CUSTOM', 'shop', '#4F46E5', 'light'),
  ('ENTERPRISE_RETAIL', 'mall', '#1F4E8C', 'light')
)
UPDATE tenants t
   SET branding = coalesce(t.branding, '{}'::jsonb) || jsonb_build_object('look', 'nashat')
       || CASE WHEN upper(coalesce(t.branding->>'brand', '#F2B233')) = '#F2B233'
               THEN jsonb_build_object('brand', coalesce(tr.brand, '#4F46E5'), 'mode', coalesce(tr.mode, 'light'))
               ELSE '{}'::jsonb END
  FROM (SELECT x.id, tr.brand, tr.mode FROM tenants x LEFT JOIN trade tr ON tr.template = x.business_template) tr
 WHERE tr.id = t.id AND coalesce(t.branding->>'look', 'pro') = 'pro';
