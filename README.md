# FLASHPOINT — Founder's Edition

Standalone storefront and launch workspace for **FLASHPOINT Founder's Edition** ($5 for 15-day full-stack access: automation, email monitoring, automated responses, résumé/cover letter refinement, and automated outreach).

This repository is completely separate from the personal FLASHPOINT v4.x engine and contains no personal candidate profiles, encrypted vaults, or local automation state.

## Structure
- `storefront/` — Static HTML/CSS/JS site ready for Cloudflare Pages (`index.html`, `intake.html`, `privacy.html`, `terms.html`, `config.js`, `styles.css`).
- `LAUNCH_CHECKLIST.md` — Stripe Payment Link, Google Form intake, Cloudflare Pages deployment, and isolated customer fulfillment checklist.

## Local Preview
Open `storefront/index.html` in a browser or serve `storefront/` with any static server:
```powershell
python -m http.server 8080 --directory storefront
```
