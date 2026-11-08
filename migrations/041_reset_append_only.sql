-- UPLINKO Retail OS — «تصفير البيانات» can empty the records that are otherwise written once and never changed.
-- Found on a real Windows PC (second test, 2026-11-08): a shop that had sold an item with stock, kept a sale on the PC while the
-- database was away, or had an opening balance could not be reset: stock_moves, offline_actions, customer_ledger and 26 more tables
-- refuse UPDATE and DELETE (audit_append_only), so the reset failed with «خطأ داخلي في الخادم» and wiped nothing.
-- The reset (src/modules/platform/reset-data.ts) now says, inside its own transaction only, which shop it is wiping
-- (app.reset_tenant). Then, and only for that shop's rows, those tables may be emptied; every other change is refused as before.
-- The audit log itself is never wiped by the reset (it is in its KEEP list), and the platform's own log has no shop at all.
CREATE OR REPLACE FUNCTION audit_append_only() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF TG_OP IN ('DELETE', 'UPDATE') AND coalesce(current_setting('app.reset_tenant', true), '') <> '' THEN
    -- to_jsonb: a table with no tenant_id simply does not match (no error about a missing field)
    IF to_jsonb(OLD) ->> 'tenant_id' = current_setting('app.reset_tenant', true) THEN
      IF TG_OP = 'DELETE' THEN RETURN OLD; END IF;
      RETURN NEW;
    END IF;
  END IF;
  RAISE EXCEPTION 'audit log is append-only';
END $$;
