-- UPLINKO Retail OS — M36 the shop's price screen (شاشة الأسعار). docs/SIGNAGE.md
--
-- A TV on the wall showing today's prices: a link with a key the shop minted (only its hash is kept), opened once in the TV's
-- browser and left there. The board shows the products of the categories chosen, at their current prices, and reloads by itself.
-- It shows nothing else about the shop: no stock, no costs, no customers.

CREATE TABLE price_boards (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id uuid NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
  name text NOT NULL,                                  -- «شاشة اللحمة»
  title text,                                          -- what the screen says on top: «أسعار النهارده»
  token_hash text NOT NULL UNIQUE,
  token_hint text NOT NULL,
  category_ids uuid[] NOT NULL DEFAULT '{}',           -- empty: every category
  show_photos boolean NOT NULL DEFAULT true,
  note text,                                           -- a line along the bottom: «التوصيل مجاناً فوق 500»
  status text NOT NULL DEFAULT 'active' CHECK (status IN ('active', 'revoked')),
  last_seen_at timestamptz,
  created_by uuid,
  created_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (tenant_id, id)
);
SELECT enable_tenant_rls('price_boards');
