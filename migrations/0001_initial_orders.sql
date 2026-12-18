-- FLASHPOINT Founder's Edition — D1 Order Schema (Migration 0001)
-- Apply to staging: wrangler d1 migrations apply flashpoint-orders-staging --remote
-- Apply to prod:    wrangler d1 migrations apply flashpoint-orders-prod --remote

CREATE TABLE IF NOT EXISTS orders (
  order_id TEXT PRIMARY KEY,
  created_at TEXT NOT NULL,
  submitted_at TEXT NOT NULL,

  -- Customer & target role details (scrubbed upon deletion)
  full_name TEXT,
  email TEXT,
  job_url TEXT,
  notes TEXT,
  customer_payment_ref TEXT,

  -- Explicit payment & fulfillment state machines
  -- payment_status: payment_pending | paid_verified | refund_pending | refunded
  -- fulfillment_status: awaiting_payment | in_progress | delivered | rejected | deletion_due | deleted
  payment_status TEXT NOT NULL DEFAULT 'payment_pending'
    CHECK (payment_status IN ('payment_pending', 'paid_verified', 'refund_pending', 'refunded')),
  fulfillment_status TEXT NOT NULL DEFAULT 'awaiting_payment'
    CHECK (fulfillment_status IN ('awaiting_payment', 'in_progress', 'delivered', 'rejected', 'deletion_due', 'deleted')),

  -- Consent & audit metadata
  processing_consent TEXT NOT NULL,
  policy_consent TEXT NOT NULL,
  consent_version TEXT NOT NULL,

  -- Uploaded file metadata (stored privately in R2 under random r2_object_key)
  original_filename TEXT,
  file_extension TEXT NOT NULL,
  verified_signature_type TEXT NOT NULL,
  file_scan_status TEXT NOT NULL DEFAULT 'unverified_quarantined',
  r2_object_key TEXT,
  file_size INTEGER NOT NULL,

  -- Operator verification, delivery, and 30-day retention lifecycle
  payment_verified_at TEXT,
  operator_note TEXT,
  delivered_at TEXT,
  deletion_deadline TEXT,
  deleted_at TEXT
);

CREATE INDEX IF NOT EXISTS idx_orders_payment_status ON orders(payment_status);
CREATE INDEX IF NOT EXISTS idx_orders_fulfillment_status ON orders(fulfillment_status);
CREATE INDEX IF NOT EXISTS idx_orders_deletion_deadline ON orders(deletion_deadline);
CREATE INDEX IF NOT EXISTS idx_orders_created_at ON orders(created_at);
