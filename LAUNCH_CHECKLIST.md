# FLASHPOINT — Founder's Edition Launch Checklist

This repository (`C:\Users\timot\Downloads\FLASHPOINT-founders`) is a **standalone Git repository** isolated from your private `FLASHPOINT` workspace.

## 1. Staging Resources (`flashpoint-founders` Preview Environment)
1. **D1 Database:** `flashpoint-orders-staging` (`8a5d1d52-d3aa-462e-8639-430a0e84ec76`) → apply `migrations/0001_initial_orders.sql` and `migrations/0002_trial_scout_intake.sql`.
2. **R2 Bucket:** `flashpoint-intake-staging` (private, Public Access disabled).
3. **Pages Bindings (Preview):** `DB`, `PRIVATE_UPLOADS`, `TURNSTILE_SECRET_KEY`.
4. **Frontend Config (`storefront/config.js`):** `turnstileSiteKey` set; `stripePaymentLink: ""` during staging.

## 2. Production Resources (Only After Staging Passes)
1. **D1 Database:** `flashpoint-orders-prod` → apply `migrations/0001_initial_orders.sql` and `migrations/0002_trial_scout_intake.sql`.
2. **R2 Bucket:** `flashpoint-intake-prod` (private).
3. **Turnstile Widget:** Production widget + `TURNSTILE_SECRET_KEY` (Production secret).
4. **Cloudflare WAF:** Configure one Free-plan rate-limiting rule on `/api/intake` once on your production hostname.
5. **Stripe & Support:** Set live **$6.67/month** `stripePaymentLink` (for Day-3 post-trial continuation) and real `supportEmail` in `storefront/config.js`.

## 3. Staging Verification Checklist
- [ ] Valid `POST /api/intake` with Turnstile token creates a `trial_no_card` / `trial_requested` row in `flashpoint-orders-staging` and stores the résumé in `flashpoint-intake-staging` under a random `r2_object_key`.
- [ ] Response returns `orderId`, `paymentStatus: "trial_no_card"`, and `fulfillmentStatus: "trial_requested"` without exposing `r2_object_key` or secrets.
- [ ] Downloaded R2 object matches the uploaded résumé byte-for-byte.
- [ ] Missing/expired Turnstile token, missing/false consent, missing target criteria, invalid email, `http://` sample URL, and empty/oversized/spoofed files are rejected (`400`/`403`).
- [ ] Manual deletion procedure in [OPERATOR_RUNBOOK.md](docs/OPERATOR_RUNBOOK.md) removes the R2 object and scrubs personal fields in D1.
