-- UPLINKO Retail OS — the professional look («احترافي») for every store.
-- Each store keeps its colour, its light/dark choice and its till layout: a store whose till followed its old
-- look ('auto') is pinned to that look's layout first (الوردية → scan, السوق → touch, الرف → grid).
UPDATE tenants
   SET settings = jsonb_set(coalesce(settings, '{}'::jsonb), '{pos}',
         coalesce(settings->'pos', '{}'::jsonb) || jsonb_build_object('layout',
           CASE branding->>'look' WHEN 'wardiya' THEN 'scan' WHEN 'souq' THEN 'touch' ELSE 'grid' END), true)
 WHERE coalesce(settings->'pos'->>'layout', 'auto') = 'auto' AND coalesce(branding->>'look', '') IN ('wardiya', 'raff', 'souq');
UPDATE tenants SET branding = coalesce(branding, '{}'::jsonb) || '{"look":"pro"}'::jsonb
 WHERE coalesce(branding->>'look', '') IN ('wardiya', 'raff', 'souq');
