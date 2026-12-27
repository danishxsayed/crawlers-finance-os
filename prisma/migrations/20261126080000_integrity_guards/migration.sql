-- Database-level guards: these hold even if application code has a bug.

-- 1. Append-only tables: audit trail and earned-revenue ledger.
CREATE OR REPLACE FUNCTION forbid_update_delete() RETURNS trigger AS $$
BEGIN
  RAISE EXCEPTION '% is append-only: % is not allowed', TG_TABLE_NAME, TG_OP;
END;
$$ LANGUAGE plpgsql;

CREATE TRIGGER audit_logs_append_only
  BEFORE UPDATE OR DELETE ON audit_logs
  FOR EACH ROW EXECUTE FUNCTION forbid_update_delete();

CREATE TRIGGER revenue_entries_append_only
  BEFORE UPDATE OR DELETE ON revenue_entries
  FOR EACH ROW EXECUTE FUNCTION forbid_update_delete();

-- 2. Issued documents and posted money rows are never physically deleted.
CREATE OR REPLACE FUNCTION forbid_delete_posted() RETURNS trigger AS $$
BEGIN
  IF (TG_TABLE_NAME = 'invoices' AND OLD.invoice_number IS NOT NULL)
     OR TG_TABLE_NAME IN ('payments', 'transactions', 'payment_allocations') THEN
    RAISE EXCEPTION 'Posted financial records in % cannot be deleted; reverse or void them instead', TG_TABLE_NAME;
  END IF;
  RETURN OLD;
END;
$$ LANGUAGE plpgsql;

CREATE TRIGGER invoices_no_delete BEFORE DELETE ON invoices FOR EACH ROW EXECUTE FUNCTION forbid_delete_posted();
CREATE TRIGGER payments_no_delete BEFORE DELETE ON payments FOR EACH ROW EXECUTE FUNCTION forbid_delete_posted();
CREATE TRIGGER transactions_no_delete BEFORE DELETE ON transactions FOR EACH ROW EXECUTE FUNCTION forbid_delete_posted();
CREATE TRIGGER payment_allocations_no_delete BEFORE DELETE ON payment_allocations FOR EACH ROW EXECUTE FUNCTION forbid_delete_posted();

-- 3. Sanity checks on amounts.
ALTER TABLE payments ADD CONSTRAINT payments_amounts_valid
  CHECK (amount_received >= 0 AND tds_amount >= 0 AND gross_amount = amount_received + tds_amount
         AND gross_amount > 0 AND unallocated_amount >= 0 AND unallocated_amount <= gross_amount);
ALTER TABLE payment_allocations ADD CONSTRAINT payment_allocations_positive CHECK (allocated_amount > 0);
ALTER TABLE invoices ADD CONSTRAINT invoices_balance_valid CHECK (balance_due >= 0 AND amount_paid >= 0 AND amount_credited >= 0);
ALTER TABLE transactions ADD CONSTRAINT transactions_amount_positive CHECK (amount > 0);
ALTER TABLE expenses ADD CONSTRAINT expenses_amount_positive CHECK (amount > 0);
ALTER TABLE project_milestones ADD CONSTRAINT milestones_amount_positive CHECK (amount > 0);

-- 4. Never keep plain-text TOTP secrets: encrypted values are "v1:" prefixed.
ALTER TABLE users ADD CONSTRAINT users_totp_encrypted
  CHECK ((totp_secret_enc IS NULL OR totp_secret_enc LIKE 'v1:%')
     AND (totp_pending_enc IS NULL OR totp_pending_enc LIKE 'v1:%'));
