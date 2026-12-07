# Swipit

**Live site: [swipit.in](https://swipit.in)**

Swipit links your cards and picks the best card, coupon and cashback for every flight, hotel and purchase.
Fintech + travel + shopping in one app (demo data, no real payments).

## What's inside
- `public/` — the website (`index.html` plus scripts in `public/js/`, videos in `public/media/`)
- `api/`, `netlify/functions/` — the backend (accounts, cards, flights, AI chat)
- `supabase/` — database setup
- `mobile/` — Android and iPhone app

## Notes
Never store raw card numbers or CVVs; use a PCI-DSS tokenisation provider and a licensed payment aggregator.
