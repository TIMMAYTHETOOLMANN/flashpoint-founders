# FLASHPOINT — Founder's Edition

Standalone storefront and launch workspace for **FLASHPOINT Founder's Edition** (**$5 per application package**, human-reviewed, one-time purchase).

This repository is completely separate from the private FLASHPOINT v4.x engine and contains no personal candidate profiles, encrypted vaults, or local automation state.

## Structure
- `storefront/` — Static HTML/CSS/JS site ready for Cloudflare Pages (`index.html`, `intake.html`, `privacy.html`, `terms.html`, `config.js`, `styles.css`).
- `functions/api/intake.js` — Cloudflare Pages Function for handling `POST /api/intake` (`multipart/form-data`) submissions without exposing secrets in frontend JavaScript.
- `LAUNCH_CHECKLIST.md` — Stripe Payment Link, intake endpoint, Cloudflare Pages deployment, and commercial launch validation checklist.

## Local Preview
Serve `storefront/` with any static server:
```powershell
python -m http.server 8080 --directory storefront
```
