# FLASHPOINT Founder's Edition — Operator Runbook

Use the **Cloudflare Dashboard** (protected with MFA) and **Stripe Dashboard** as your private operator console.
Initial intake starts a **3-day cardless free trial** (`trial_no_card` / `trial_requested`). Post-trial continuation is **$6.67/month** via Stripe.

---

## 1. Locate New 3-Day Trial Requests (`trial_requested`)
In **Cloudflare Dashboard → Storage & Databases → D1 → `flashpoint-orders-prod` (or `staging`) → Console**:
```sql
SELECT
  order_id,
  created_at,
  full_name,
  email,
  target_roles,
  target_compensation,
  location_preference,
  payment_status,
  fulfillment_status,
  original_filename,
  file_scan_status
FROM orders
WHERE fulfillment_status = 'trial_requested'
ORDER BY created_at DESC;
```

## 2. Activate 3-Day Trial & Retrieve Résumé from Private R2
1. Query the random `r2_object_key`:
```sql
SELECT order_id, original_filename, file_extension, verified_signature_type, file_scan_status, r2_object_key
FROM orders
WHERE order_id = 'REPLACE_ORDER_ID';
```
2. Download `r2_object_key` from **Cloudflare Dashboard → R2 → `flashpoint-intake-prod` (or `staging`)**.
   - **Security Reminder:** Signature checks are format screening only, not malware scanning. Uploads are marked `unverified_quarantined` until you inspect them safely.
3. Mark the trial active for 3 days:
```sql
UPDATE orders
SET
  fulfillment_status = 'trial_active',
  trial_started_at = strftime('%Y-%m-%dT%H:%M:%fZ', 'now'),
  trial_ends_at = strftime('%Y-%m-%dT%H:%M:%fZ', 'now', '+3 days'),
  operator_note = '3-day cardless trial activated'
WHERE order_id = 'REPLACE_ORDER_ID'
  AND fulfillment_status = 'trial_requested';
```

## 3. Day-3 Trial Expiration & $6.67/mo Continuation
When `trial_ends_at` arrives:
- Send the customer their Day-3 summary + **$6.67/month** Stripe Payment Link.
- If they do not subscribe, mark `trial_expired` and set the 30-day `deletion_deadline`:
```sql
UPDATE orders
SET
  fulfillment_status = 'trial_expired',
  deletion_deadline = strftime('%Y-%m-%dT%H:%M:%fZ', 'now', '+30 days'),
  operator_note = '3-day trial ended; awaiting optional $6.67/mo subscription'
WHERE order_id = 'REPLACE_ORDER_ID';
```
- If they subscribe in Stripe (**Stripe Dashboard → Payments → Succeeded $6.67**), mark `paid_verified`:
```sql
UPDATE orders
SET
  payment_status = 'paid_verified',
  fulfillment_status = 'in_progress',
  payment_verified_at = strftime('%Y-%m-%dT%H:%M:%fZ', 'now'),
  operator_note = 'Verified $6.67/mo Stripe subscription'
WHERE order_id = 'REPLACE_ORDER_ID';
```

## 4. Identify Records Past 30-Day Deletion Deadline
```sql
SELECT order_id, r2_object_key, delivered_at, deletion_deadline, fulfillment_status
FROM orders
WHERE deletion_deadline IS NOT NULL
  AND deletion_deadline <= strftime('%Y-%m-%dT%H:%M:%fZ', 'now')
  AND fulfillment_status != 'deleted';
```

## 5. Permanently Delete R2 Objects & Scrub Personal Data in D1
1. Delete `r2_object_key` (and any deliverables) in **R2 Dashboard**.
2. Scrub all personal identifying fields in **D1 Console**:
```sql
UPDATE orders
SET
  full_name = NULL,
  email = NULL,
  target_roles = NULL,
  target_compensation = NULL,
  location_preference = NULL,
  job_url = NULL,
  notes = NULL,
  customer_payment_ref = NULL,
  original_filename = NULL,
  r2_object_key = NULL,
  fulfillment_status = 'deleted',
  deleted_at = strftime('%Y-%m-%dT%H:%M:%fZ', 'now'),
  operator_note = 'R2 objects and personal fields deleted per 30-day policy'
WHERE order_id = 'REPLACE_ORDER_ID';
```

## 6. Exception Handling (Refunds, Duplicates, Invalid Files)
- **Refunds:** Issue the $6.67 refund in Stripe Dashboard, then update D1:
```sql
UPDATE orders
SET payment_status = 'refunded', fulfillment_status = 'rejected', operator_note = 'Refunded in Stripe'
WHERE order_id = 'REPLACE_ORDER_ID';
```
- **Duplicate / Invalid Files:** Mark `rejected` in D1 and delete the R2 object immediately.
