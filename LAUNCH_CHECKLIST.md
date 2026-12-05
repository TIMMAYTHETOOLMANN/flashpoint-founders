# FLASHPOINT — Founder's Edition Launch Checklist

This repository (`C:\Users\timot\Downloads\FLASHPOINT-founders`) is a **standalone Git repository** isolated from your private `FLASHPOINT` workspace.

## 1. Pre-Launch Configuration (`storefront/config.js`)
Before publishing as a live purchasable service, set:
- `stripePaymentLink`: Live `https://buy.stripe.com/...` Payment Link for **$5** (one-time, per application package). Set Stripe's post-payment redirect to `https://<your-domain>/intake.html`.
- `intakeEndpoint`: `"/api/intake"` (backed by `functions/api/intake.js` + `INTAKE_WEBHOOK_URL` secret in Cloudflare Pages) **or** set `externalIntakeUrl` to a vetted HTTPS form provider.
- `supportEmail`: A real, monitored support email address.

## 2. Intake Payload & Destination (`functions/api/intake.js`)
`POST /api/intake` validates fields, exact `consentVersion` (`"2026-12-05-v1"`), honeypot, per-isolate rate limit, and résumé file (`<= 5 MB`, `.pdf/.doc/.docx/.txt` + magic-byte signature), then forwards `multipart/form-data` over **HTTPS only** (`redirect: "manual"`) to `INTAKE_WEBHOOK_URL` with:
- `fullName`, `email`, `paymentRef`, `jobUrl`, `notes`
- `processingConsent` (`"accepted"`), `policyConsent` (`"accepted"`), `consentVersion`, `submittedAt` (server UTC ISO timestamp)
- `resumeFile` (original filename and binary contents)

**Security rule:** Verify access controls, 30-day retention, and deletion on your chosen `INTAKE_WEBHOOK_URL` destination before enabling live intake. Also configure a Cloudflare WAF Rate Limiting rule on `/api/intake` for edge-wide spam protection. Never log résumé contents or expose `INTAKE_WEBHOOK_URL` in frontend JS.

## 3. Manual Payment Verification Procedure (Initial Launch)
1. Customer completes the **$5** Stripe Payment Link and submits `/intake.html`.
2. **Do not treat `paymentRef` or form submission as proof of payment.**
3. Open **Stripe Dashboard → Payments** and manually confirm a **Succeeded ($5.00)** charge matching the customer's email or receipt reference before starting fulfillment.
4. *(Future milestone)* Automated Stripe checkout/webhook verification can be added later once server-side Stripe secrets and order storage are introduced.

## 4. Deploy & Verify on Cloudflare Pages Staging ($0)
- **Build output directory:** `storefront` (no build command); `functions/api/intake.js` deploys automatically.
- Set `INTAKE_WEBHOOK_URL` in Cloudflare Pages → **Settings → Environment variables**.
- Run end-to-end staging tests against the deployed Cloudflare URL:
  - [ ] Valid `POST /api/intake` succeeds and `resumeFile` arrives intact at `INTAKE_WEBHOOK_URL` and can be retrieved and deleted.
  - [ ] Missing/false consent, missing fields, invalid email, `http://` job URL, empty/oversized/unsupported file, and honeypot trigger return `400`.
  - [ ] Missing `INTAKE_WEBHOOK_URL` returns `503`; failed/unreachable upstream returns `502` without exposing secrets.
  - [ ] Live `$5` Stripe checkout routes to `/intake.html` and manual payment confirmation succeeds.
