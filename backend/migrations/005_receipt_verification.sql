ALTER TABLE payments ADD COLUMN receipt_reference_hash TEXT;
ALTER TABLE payments ADD COLUMN receipt_image_hash TEXT;
CREATE UNIQUE INDEX payments_receipt_reference ON payments(receipt_reference_hash) WHERE receipt_reference_hash IS NOT NULL;
CREATE UNIQUE INDEX payments_receipt_image ON payments(receipt_image_hash) WHERE receipt_image_hash IS NOT NULL;

CREATE TABLE payment_receipts (
  id TEXT PRIMARY KEY,
  payment_id INTEGER NOT NULL REFERENCES payments(id),
  image_hash TEXT NOT NULL,
  summary TEXT NOT NULL DEFAULT '{}',
  status TEXT NOT NULL CHECK(status IN ('REVIEW','VERIFIED')),
  created_at INTEGER NOT NULL,
  deleted_at INTEGER
);
CREATE INDEX payment_receipts_payment ON payment_receipts(payment_id, created_at DESC);
CREATE INDEX payment_receipts_retention ON payment_receipts(created_at) WHERE deleted_at IS NULL;
