-- UPLINK Retail OS — M10 the till that keeps working when the line goes down.
--
-- One idea carries this whole file: a sale that happened is a fact, and a fact is not allowed to happen
-- twice. The till gives every action it takes an id of its own before it tries to send it, and the server
-- keeps those ids in an append-only book (`offline_actions`). A replay of an id the server already knows
-- returns what happened the first time instead of doing it again — which is what makes a flaky connection,
-- a refreshed tab and a cashier pressing "sync" four times all harmless.
--
-- The second idea is that the money taken offline is the truth, even when the server would have priced the
-- basket differently. The invoice keeps what the customer actually paid, the difference is written on it as
-- `offline_variance`, and somebody is told — rather than the server quietly rewriting a receipt a customer
-- is holding.

/* ---------- every action a till took while it was on its own ---------- */
CREATE TABLE offline_actions (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id uuid NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
  client_id text NOT NULL,                             -- made by the till, one per action, never reused
  kind text NOT NULL CHECK (kind IN ('sale', 'shift_close', 'cash_move')),
  register_id uuid,
  user_id uuid,
  taken_at timestamptz NOT NULL,                       -- when the till really did it, not when it arrived
  received_at timestamptz NOT NULL DEFAULT now(),
  status text NOT NULL CHECK (status IN ('applied', 'refused')),
  entity_id uuid,                                      -- the sale, shift or movement it produced
  code text,                                           -- the number it was given, so the till can print it
  error text,                                          -- why it was refused, in the cashier's own words
  payload jsonb NOT NULL,                              -- exactly what the till sent, kept as evidence
  UNIQUE (tenant_id, client_id),
  FOREIGN KEY (tenant_id, register_id) REFERENCES registers (tenant_id, id),
  FOREIGN KEY (tenant_id, user_id) REFERENCES users (tenant_id, id)
);
CREATE INDEX offline_actions_recent ON offline_actions (tenant_id, received_at DESC);
CREATE INDEX offline_actions_register ON offline_actions (tenant_id, register_id, taken_at DESC);
CREATE TRIGGER offline_actions_no_update BEFORE UPDATE OR DELETE ON offline_actions FOR EACH ROW EXECUTE FUNCTION audit_append_only();
SELECT enable_tenant_rls('offline_actions');

/* ---------- what an invoice remembers about having been taken blind ---------- */
ALTER TABLE sales ADD COLUMN client_id text;
ALTER TABLE sales ADD COLUMN offline_at timestamptz;                 -- the moment the till took the money
ALTER TABLE sales ADD COLUMN offline_variance numeric(14,2) NOT NULL DEFAULT 0;  -- paid − what the server would have charged
CREATE UNIQUE INDEX sales_client_id ON sales (tenant_id, client_id) WHERE client_id IS NOT NULL;
CREATE INDEX sales_offline ON sales (tenant_id, offline_at DESC) WHERE offline_at IS NOT NULL;

/* ---------- the register's own copy of the shop, and when it was last refreshed ---------- */
ALTER TABLE registers ADD COLUMN offline_enabled boolean NOT NULL DEFAULT false;
ALTER TABLE registers ADD COLUMN synced_at timestamptz;              -- last time this till pulled a snapshot

/* ---------- a repair part is spoken for from the moment the customer agrees ---------- */
-- Until now a part was written on a ticket and only left the shelf at handover, which is right for the
-- books and wrong for the shelf: somebody else could sell it in between. The reservation is the same one
-- orders use, so there is one answer to "how many can I actually sell".
ALTER TABLE repair_parts ADD COLUMN reservation_id uuid;
ALTER TABLE repair_parts ADD CONSTRAINT repair_parts_reservation_fk
  FOREIGN KEY (tenant_id, reservation_id) REFERENCES stock_reservations (tenant_id, id) ON DELETE SET NULL;
