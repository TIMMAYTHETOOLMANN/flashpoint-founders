# FLASHPOINT — Founder's Edition Launch Checklist

This repository (`C:\Users\timot\Downloads\FLASHPOINT-founders`) is a **standalone Git repository** isolated from your private `FLASHPOINT` workspace.

## 1. Staging Resources to Create in Cloudflare (Isolated from Production)
1. **D1 Database:** `flashpoint-orders-staging` → apply `migrations/0001_initial_orders.sql`
2. **R2 Bucket:** `flashpoint-intake-staging` (keep **private**, no public access)
3. **Turnstile Widget:** Staging widget for your `*.pages.dev` preview hostname
4. **Pages Bindings (Preview environment):**
   - `DB` → `flashpoint-orders-staging`
   - `PRIVATE_UPLOADS` → `flashpoint-intake-staging`
   - `TURNSTILE_SECRET_KEY` (Encrypted Secret) → staging Turnstile secret
5. **Frontend Config (`storefront/config.js`):**
   - Set `turnstileSiteKey` to your staging Turnstile site key.
   - Keep `stripePaymentLink: ""` during staging until intake tests pass.

## 2. Production Resources (Only After Staging Passes)
1. **D1 Database:** `flashpoint-orders-prod` → apply `migrations/0001_initial_orders.sql`
2. **R2 Bucket:** `flashpoint-intake-prod` (private)
3. **Turnstile Widget:** Production widget + `TURNSTILE_SECRET_KEY` (Production secret)
4. **Cloudflare WAF:** Configure one Free-plan rate-limiting rule on `/api/intake` once on your production hostname.
5. **Stripe & Support:** Set live `stripePaymentLink` (one-time $5, redirecting to `/intake.html`) and real `supportEmail` in `storefront/config.js`.

## 3. Staging Verification Checklist
- [ ] Valid `POST /api/intake` with Turnstile token creates a `payment_pending` row in `flashpoint-orders-staging` and stores the file in `flashpoint-intake-staging` under a random `r2_object_key`.
- [ ] Response returns `orderId` and `paymentStatus: "payment_pending"` without exposing `r2_object_key` or secrets.
- [ ] Downloaded R2 object matches the uploaded résumé byte-for-byte.
- [ ] Missing/expired Turnstile token, missing/false consent, invalid email, `http://` job URL, empty/oversized/spoofed files are rejected (`400`/`403`).
- [ ] R2 object is not accessible via any public URL.
- [ ] Manual deletion procedure in [OPERATOR_RUNBOOK.md](docs/OPERATOR_RUNBOOK.md) removes the R2 object and scrubs personal fields in D1.
