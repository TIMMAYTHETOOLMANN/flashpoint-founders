# FLASHPOINT — Founder's Edition Launch Checklist

This repository (`C:\Users\timot\Downloads\FLASHPOINT-founders`) is a **completely separate, standalone Git repository** isolated from your personal job-search workspace (`C:\Users\timot\Downloads\FLASHPOINT` on `feat/flashpoint-v4`).

## 1. Wire Stripe & Intake ($0)
1. Create a **$5** one-time **Stripe Payment Link** in your Stripe Dashboard.
   - Set the post-payment redirect URL to `https://<your-pages-domain>/intake.html` (or your Google Form URL).
2. Create a **Google Form** (optional, recommended for file uploads) with:
   - Name, Email, Stripe Receipt ID, Target Job URL, Résumé upload/text, and explicit consent checkboxes.
3. Update `storefront/config.js`:
   - Set `stripePaymentLink` to your `https://buy.stripe.com/...` URL.
   - Set `externalIntakeUrl` to your Google Form URL (or leave empty to use `intake.html`).
   - Set `supportEmail` to your dedicated support email.

## 2. Deploy to Cloudflare Pages ($0, Private Core Safe)
Deploy **only** the `storefront/` folder so your private FLASHPOINT engine, `profile.json`, `vault.enc`, and `flashpoint.db` are never published:
- **Option A (CLI):**
  ```powershell
  npx wrangler pages deploy storefront --project-name flashpoint-founders
  ```
- **Option B (GitHub Private Repo):**
  Push `feat/founders-edition` to a **private** GitHub repository and set Cloudflare Pages' **Build output directory** to `storefront` (no build command needed).

## 3. Customer Isolation Protocol (Path A Fulfillment)
When a customer pays $5:
1. Never load their data into `C:\Users\timot\Downloads\FLASHPOINT\ajaas\data\profile.json` or your personal `flashpoint.db`.
2. Create a dedicated folder per order (e.g. `customers/order_<id>/`) in this separate worktree, run document tailoring/audit against that isolated profile, and delete the folder after 30 days (or upon request).
