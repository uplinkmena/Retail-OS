SET app.bypass_rls = 'on';
-- spread the seeded sales over the last 14 days (the first four stay today), so the dashboard has a week to compare
WITH r AS (SELECT id, row_number() OVER (ORDER BY created_at, id) AS rn FROM sales)
UPDATE sales s SET completed_at = s.completed_at - (((r.rn * 5) % 13) * interval '1 day') - (((r.rn * 3) % 6) * interval '1 hour')
  FROM r WHERE r.id = s.id AND r.rn > 4;
