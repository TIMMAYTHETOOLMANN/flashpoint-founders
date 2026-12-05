# FLASHPOINT — Founder's Edition Launch Checklist

This repository (`C:\Users\timot\Downloads\FLASHPOINT-founders`) is a **standalone Git repository** isolated from your private `FLASHPOINT` workspace.

## 1. Pre-Launch Configuration (`storefront/config.js`)
Before publishing as a live purchasable service, set:
- `stripePaymentLink`: Live `https://buy.stripe.com/...` Payment Link for **$5** (one-time, per application package). Set Stripe's post-payment redirect to `https://<your-domain>/intake.html`.
- `intakeEndpoint`: `"/api/intake"` (backed by `functions/api/intake.js` + `INTAKE_WEBHOOK_URL` secret in Cloudflare Pages) **or** set `externalIntakeUrl` to a vetted HTTPS form provider.
- `supportEmail`: A real, monitored support email address.

## 2. Deploy to Cloudflare Pages ($0)
- **Build output directory:** `storefront` (no build command).
- **Pages Functions:** `functions/api/intake.js` is automatically deployed by Cloudflare Pages when deploying from the repository root with build output directory `storefront`.
- Set `INTAKE_WEBHOOK_URL` in Cloudflare Pages → **Settings → Environment variables**.

## 3. Commercial Launch Validation
- [ ] $5 per application package description is consistent across `index.html`, `intake.html`, `terms.html`, and Stripe.
- [ ] Checkout button is active and routes to the live Stripe Payment Link.
- [ ] Stripe payment return routes to `/intake.html`.
- [ ] Test intake submission (`POST /api/intake` or external HTTPS form) reaches the intended destination.
- [ ] Customer files are processed in an isolated order folder separate from personal `profile.json`, `vault.enc`, and `flashpoint.db`.
- [ ] Support contact information is real and monitored.
