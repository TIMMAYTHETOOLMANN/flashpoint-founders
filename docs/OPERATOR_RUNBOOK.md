# FLASHPOINT Founder's Edition — Operator Runbook

Use the **Cloudflare Dashboard** (protected with MFA) and **Stripe Dashboard** as your private operator console.
Never fulfill an order until you have manually confirmed a matching **$5.00 Succeeded** payment in Stripe.

---

## 1. Locate New Orders (`payment_pending`)
In **Cloudflare Dashboard → Storage & Databases → D1 → `flashpoint-orders-prod` (or `staging`) → Console**:
```sql
SELECT
  order_id,
  created_at,
  full_name,
  email,
  customer_payment_ref,
  payment_status,
  fulfillment_status,
  original_filename,
  file_scan_status
FROM orders
WHERE payment_status = 'payment_pending'
ORDER BY created_at DESC;
```

## 2. Verify Payment in Stripe & Mark `paid_verified`
1. Open **Stripe Dashboard → Payments** and locate a **Succeeded ($5.00)** charge matching the customer's email or `customer_payment_ref`.
2. **Never** treat `customer_payment_ref` alone as proof of payment.
3. Once confirmed in Stripe, mark the order `paid_verified` and `in_progress`:
```sql
UPDATE orders
SET
  payment_status = 'paid_verified',
  fulfillment_status = 'in_progress',
  payment_verified_at = strftime('%Y-%m-%dT%H:%M:%fZ', 'now'),
  operator_note = 'Verified $5 charge in Stripe Dashboard'
WHERE order_id = 'REPLACE_ORDER_ID'
  AND payment_status = 'payment_pending';
```

## 3. Retrieve the Uploaded Résumé from Private R2
1. Query the random `r2_object_key` for the verified order:
```sql
SELECT order_id, original_filename, file_extension, verified_signature_type, file_scan_status, r2_object_key
FROM orders
WHERE order_id = 'REPLACE_ORDER_ID';
```
2. Open **Cloudflare Dashboard → R2 → `flashpoint-intake-prod` (or `staging`)** and download the object at `r2_object_key`.
3. **Security Reminder:** Signature checks (`pdf_header`, `docx_zip_header`, etc.) are format screening only, not malware scanning. Uploads are marked `unverified_quarantined` until you inspect them safely.

## 4. Fulfill, Deliver & Set 30-Day Deletion Deadline
1. Prepare the application package (job analysis, tailored résumé, cover letter, field mapping, readiness review) in an isolated local order folder.
2. Optionally store deliverables in R2 under `deliverables/<order_id>/` (private bucket).
3. Deliver the package to the customer's `email` and mark the order `delivered` with a 30-day `deletion_deadline`:
```sql
UPDATE orders
SET
  fulfillment_status = 'delivered',
  delivered_at = strftime('%Y-%m-%dT%H:%M:%fZ', 'now'),
  deletion_deadline = strftime('%Y-%m-%dT%H:%M:%fZ', 'now', '+30 days')
WHERE order_id = 'REPLACE_ORDER_ID'
  AND payment_status = 'paid_verified';
```

## 5. Identify Orders Past 30-Day Deletion Deadline
Run this query regularly to find orders eligible for deletion:
```sql
SELECT order_id, r2_object_key, delivered_at, deletion_deadline, fulfillment_status
FROM orders
WHERE deletion_deadline IS NOT NULL
  AND deletion_deadline <= strftime('%Y-%m-%dT%H:%M:%fZ', 'now')
  AND fulfillment_status != 'deleted';
```

## 6. Permanently Delete R2 Objects & Scrub Personal Data in D1
1. In **R2 Dashboard**, delete `r2_object_key` (and any `deliverables/<order_id>/` objects).
2. In **D1 Console**, scrub all personal identifying fields and mark the order `deleted`:
```sql
UPDATE orders
SET
  full_name = NULL,
  email = NULL,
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
*(Delete any local fulfillment folder for that order as well.)*

## 7. Exception Handling (Refunds, Duplicates, Invalid Files, Unpaid Orders)
- **Refunds:** Issue the $5 refund in Stripe Dashboard, then update D1:
```sql
UPDATE orders
SET payment_status = 'refunded', fulfillment_status = 'rejected', operator_note = 'Refunded in Stripe'
WHERE order_id = 'REPLACE_ORDER_ID';
```
- **Duplicate / Unpaid / Invalid Files:** Mark `rejected` in D1 and delete the R2 object immediately:
```sql
UPDATE orders
SET fulfillment_status = 'rejected', operator_note = 'Unpaid / duplicate / invalid file'
WHERE order_id = 'REPLACE_ORDER_ID';
```
