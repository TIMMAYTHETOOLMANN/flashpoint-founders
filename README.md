# FLASHPOINT — Founder's Edition

Standalone storefront and Cloudflare-native intake system for **FLASHPOINT Founder's Edition** (**$5 per application package**, human-reviewed, one-time purchase).

This repository is completely separate from the private FLASHPOINT v4.x engine and contains no personal candidate profiles, encrypted vaults, or local automation state.

## Architecture
- `storefront/` — Static HTML/CSS/JS site served by Cloudflare Pages (`index.html`, `intake.html`, `privacy.html`, `terms.html`, `config.js`, `styles.css`).
- `functions/api/intake.js` — Cloudflare Pages Function (`POST /api/intake`) validating Turnstile, consent, fields, and file signatures, storing uploads in private R2 (`PRIVATE_UPLOADS`) and order records in D1 (`DB`).
- `migrations/0001_initial_orders.sql` — D1 schema for `orders` (`payment_pending` → `paid_verified` → `in_progress` → `delivered` → `deleted`).
- `docs/OPERATOR_RUNBOOK.md` — Manual Stripe payment verification, R2 retrieval, delivery, and 30-day deletion procedures.
- `wrangler.toml` — Preview/Staging and Production D1/R2 binding configuration template.

## Local Tests
```powershell
node --test tests/intake.test.mjs
```
