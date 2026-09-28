-- UPLINK Retail OS — M17: the customer types an order on WhatsApp and gets back a basket to confirm.
--
-- UPLINK WA already forwards every message a customer sends (event `message.received`, signed with the
-- store's webhook secret). Each one is written down once, by its provider id, whatever happens to it next:
-- most messages are conversation, not orders, and are left for the people in the WhatsApp inbox.
--
-- A message that reads like an order becomes a chat cart: the lines the shop's catalogue recognised, and
-- the words it did not. Ibrahim's rule: when every item is recognised the customer gets the basket back at
-- once with a link to confirm it; when anything is unclear the cart waits on the «طلبات الشات» screen for
-- somebody at the shop to fix it and send it. The link is the customer's key: only its hash is kept, it
-- expires, and opening it signs the customer into the shop's app as the number the message came from —
-- the same proof a WhatsApp code gives.

CREATE TABLE chat_carts (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id uuid NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
  code text NOT NULL,
  phone text NOT NULL,
  customer_id uuid,
  customer_label text,
  raw_text text NOT NULL,
  status text NOT NULL DEFAULT 'review' CHECK (status IN ('review', 'sent', 'opened', 'ordered', 'dismissed')),
  -- [{variant_id, name, qty, price, unit_label, said, source: rules|ai|staff}]
  lines jsonb NOT NULL DEFAULT '[]',
  -- [{said, qty, candidates: [{variant_id, name, price}]}] — what the catalogue could not settle
  unresolved jsonb NOT NULL DEFAULT '[]',
  parser text NOT NULL DEFAULT 'rules' CHECK (parser IN ('rules', 'ai')),
  review_reason text,
  token_hash text,
  token_expires_at timestamptz,
  sent_at timestamptz,
  sent_by text,
  opened_at timestamptz,
  order_id uuid,
  dismissed_reason text,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (tenant_id, id),
  UNIQUE (tenant_id, code)
);
CREATE INDEX chat_carts_list ON chat_carts (tenant_id, status, created_at DESC);
CREATE INDEX chat_carts_phone ON chat_carts (tenant_id, phone, created_at DESC);
CREATE UNIQUE INDEX chat_carts_token_uq ON chat_carts (token_hash) WHERE token_hash IS NOT NULL;
CREATE TRIGGER chat_carts_touch BEFORE UPDATE ON chat_carts FOR EACH ROW EXECUTE FUNCTION touch_updated_at();
SELECT enable_tenant_rls('chat_carts');

-- every inbound message, once. outcome: cart | ignored | rate_limited | off
CREATE TABLE chat_messages (
  id bigserial PRIMARY KEY,
  tenant_id uuid NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
  provider_message_id text NOT NULL,
  phone text NOT NULL,
  text text,
  kind text NOT NULL DEFAULT 'text',
  outcome text NOT NULL,
  chat_cart_id uuid,
  at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (tenant_id, provider_message_id)
);
CREATE INDEX chat_messages_phone ON chat_messages (tenant_id, phone, at DESC);
SELECT enable_tenant_rls('chat_messages');
