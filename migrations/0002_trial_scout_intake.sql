-- FLASHPOINT Founder's Edition — D1 Migration 0002 (3-Day Cardless Trial + $6.67/mo)
-- Apply to staging: run in Cloudflare D1 Console for flashpoint-orders-staging

PRAGMA foreign_keys = OFF;

CREATE TABLE IF NOT EXISTS orders_v2 (
  order_id TEXT PRIMARY KEY,
  created_at TEXT NOT NULL,
  submitted_at TEXT NOT NULL,

  -- Customer & scout target preferences (scrubbed upon deletion)
  full_name TEXT,
  email TEXT,
  target_roles TEXT,
  target_compensation TEXT,
  location_preference TEXT,
  job_url TEXT,
  notes TEXT,
  customer_payment_ref TEXT,

  -- Explicit payment & fulfillment state machines
  payment_status TEXT NOT NULL DEFAULT 'trial_no_card'
    CHECK (payment_status IN ('trial_no_card', 'payment_pending', 'paid_verified', 'refund_pending', 'refunded')),
  fulfillment_status TEXT NOT NULL DEFAULT 'trial_requested'
    CHECK (fulfillment_status IN ('trial_requested', 'trial_active', 'trial_expired', 'awaiting_payment', 'in_progress', 'delivered', 'rejected', 'deletion_due', 'deleted')),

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

  -- Trial, payment verification, delivery, and 30-day retention lifecycle
  trial_started_at TEXT,
  trial_ends_at TEXT,
  payment_verified_at TEXT,
  operator_note TEXT,
  delivered_at TEXT,
  deletion_deadline TEXT,
  deleted_at TEXT
);

INSERT INTO orders_v2 (
  order_id, created_at, submitted_at,
  full_name, email, job_url, notes, customer_payment_ref,
  payment_status, fulfillment_status,
  processing_consent, policy_consent, consent_version,
  original_filename, file_extension, verified_signature_type,
  file_scan_status, r2_object_key, file_size,
  payment_verified_at, operator_note, delivered_at, deletion_deadline, deleted_at
)
SELECT
  order_id, created_at, submitted_at,
  full_name, email, job_url, notes, customer_payment_ref,
  payment_status, fulfillment_status,
  processing_consent, policy_consent, consent_version,
  original_filename, file_extension, verified_signature_type,
  file_scan_status, r2_object_key, file_size,
  payment_verified_at, operator_note, delivered_at, deletion_deadline, deleted_at
FROM orders;

DROP TABLE orders;
ALTER TABLE orders_v2 RENAME TO orders;

CREATE INDEX IF NOT EXISTS idx_orders_payment_status ON orders(payment_status);
CREATE INDEX IF NOT EXISTS idx_orders_fulfillment_status ON orders(fulfillment_status);
CREATE INDEX IF NOT EXISTS idx_orders_deletion_deadline ON orders(deletion_deadline);
CREATE INDEX IF NOT EXISTS idx_orders_created_at ON orders(created_at);

PRAGMA foreign_keys = ON;
