-- UPLINK Retail OS — M14: the tax authority's copy of the receipt.
--
-- Egypt's e-invoicing system (ETA) wants every receipt as a document in its own shape, submitted, and then
-- either accepted or rejected with reasons. Two decisions shape these tables:
--
-- **The document is frozen when it is built.** The sale it describes may be returned next week; the tax
-- authority received what it received, and a resubmission must send the same bytes. So `document` is
-- stored, not rebuilt.
--
-- **Every submission is written down and never edited.** A rejection is an argument with the state, and an
-- argument with the state is one to have from a record.
--
-- Nothing here changes how a sale is made. A shop with the module off, or with no credentials yet, sells
-- exactly as before; the queue simply stays empty.

ALTER TABLE products ADD COLUMN item_code text;                 -- the GS1 GTIN or the shop's own EGS code
ALTER TABLE products ADD COLUMN item_code_type text CHECK (item_code_type IN ('GS1', 'EGS'));

CREATE TABLE eta_documents (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id uuid NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
  sale_id uuid NOT NULL,
  branch_id uuid,
  kind text NOT NULL CHECK (kind IN ('receipt', 'return_receipt')),
  -- the receipt's own identity in the tax system: a UUID derived from the document, chained to the previous one
  receipt_uuid text NOT NULL,
  previous_uuid text,
  -- the document twice: as jsonb so a screen can read it, and as the exact text that was hashed and sent —
  -- jsonb reorders keys and normalises numbers, and the tax authority hashes bytes, not meaning
  document jsonb NOT NULL,
  payload text NOT NULL,
  status text NOT NULL DEFAULT 'queued' CHECK (status IN ('queued', 'submitted', 'accepted', 'rejected', 'failed', 'skipped')),
  submission_id text,          -- what ETA called the batch
  long_id text,                -- what ETA called the receipt once it was accepted
  attempts integer NOT NULL DEFAULT 0,
  next_attempt_at timestamptz NOT NULL DEFAULT now(),
  error text,
  built_at timestamptz NOT NULL DEFAULT now(),
  submitted_at timestamptz,
  decided_at timestamptz,
  UNIQUE (tenant_id, sale_id),
  UNIQUE (tenant_id, receipt_uuid),
  UNIQUE (tenant_id, id)
);
CREATE INDEX eta_documents_due ON eta_documents (next_attempt_at) WHERE status IN ('queued', 'submitted');
CREATE INDEX eta_documents_list ON eta_documents (tenant_id, built_at DESC);
SELECT enable_tenant_rls('eta_documents');

CREATE TABLE eta_submissions (
  id bigserial PRIMARY KEY,
  tenant_id uuid NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
  document_id uuid NOT NULL,
  at timestamptz NOT NULL DEFAULT now(),
  provider text NOT NULL,          -- sandbox | eta
  environment text,                -- preprod | prod
  request_sha text,                -- of the bytes sent, never the bytes of a credential
  http_status integer,
  outcome text NOT NULL,           -- sent | accepted | rejected | error
  detail jsonb NOT NULL DEFAULT '{}',
  FOREIGN KEY (tenant_id, document_id) REFERENCES eta_documents (tenant_id, id) ON DELETE CASCADE
);
CREATE INDEX eta_submissions_doc ON eta_submissions (tenant_id, document_id, at);
CREATE TRIGGER eta_submissions_append_only BEFORE UPDATE OR DELETE ON eta_submissions FOR EACH ROW EXECUTE FUNCTION audit_append_only();
SELECT enable_tenant_rls('eta_submissions');
