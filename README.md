# Sewa Jakarta

A crowdsourced map of what renters in Jakarta actually pay, so people can negotiate with real numbers and skip brokers (makelar). It covers all five mainland cities: Jakarta Pusat, Utara, Barat, Selatan and Timur (42 kecamatan). Kepulauan Seribu is left out.

The UI is in Bahasa Indonesia. The app has no dependencies beyond Node.js 22.5+, because it uses the built-in `node:sqlite`.

## Run it

```bash
cp .env.example .env      # optional in dev
npm start                 # http://localhost:3000
npm run seed:demo         # optional: 126 fake pins labelled DEMO, to see the UI
npm run unseed:demo       # remove them before launch
```

- **Map:** with `GOOGLE_MAPS_API_KEY` set, the app uses Google Maps. Without it, it falls back to OpenStreetMap, so it still works.
- **Email codes:** with `RESEND_API_KEY` and `EMAIL_FROM` set, codes are sent by email. In dev mode the code is printed in the console and shown in the form.
- **Admin:** go to `/admin`. In dev the token is `admin-dev`. Set `ADMIN_TOKEN` in production.

### Getting a Google Maps key
1. Go to console.cloud.google.com, create a project and enable **Maps JavaScript API**.
2. Under Credentials, create an API key. **Restrict it** to HTTP referrers (`yourdomain.id/*`) and to the Maps JavaScript API only.
3. Set a budget alert. Google gives a monthly free tier for Maps loads; check current pricing.

### Deploy on Railway
The repo includes a `Dockerfile` and `railway.json` (with a health check at `/api/health`).

1. **Resend (email codes):** sign up at resend.com and create an API key. Until you own a domain you can only send to your own address. Verify a domain before launch.
2. **Railway:** sign up at railway.com with GitHub. Click **New Project → Deploy from GitHub repo** and pick this repo.
3. **Volume:** right-click the service → **Attach Volume**, mount path `/data`. The database lives here. Without it, every redeploy wipes all data.
4. **Variables** (service → Variables):
   | Name | Value |
   |---|---|
   | `NODE_ENV` | `production` |
   | `DATA_DIR` | `/data` |
   | `APP_SECRET` | output of `openssl rand -hex 32` |
   | `ADMIN_TOKEN` | output of `openssl rand -hex 16` (keep it safe; it's your admin password) |
   | `RESEND_API_KEY` | from Resend |
   | `EMAIL_FROM` | `Sewa Jakarta <onboarding@resend.dev>` for testing, then your own domain |
   | `TRUST_PROXY` | `1` |
   | `GOOGLE_MAPS_API_KEY` | optional; OpenStreetMap is used without it |
   In production the server **refuses to start** if `APP_SECRET`, `ADMIN_TOKEN`, `RESEND_API_KEY` or `EMAIL_FROM` is missing.
5. **Public URL:** service → Settings → Networking → **Generate Domain**. You get `something.up.railway.app`.
6. **Google Maps key:** restrict it to that domain (and later your own).
7. **Later, your own domain:** Settings → Networking → Custom Domain, then add the CNAME record Railway shows at your registrar.

Back up the database now and then. Railway volumes have a backups tab, or you can download the CSV export from `/admin`.

## How verification works

| Layer | What it does |
|---|---|
| Email code (OTP) | Every submission must be confirmed with a 6-digit code. The plaintext email is **deleted after verification**. Only an HMAC hash is kept, to stop duplicates. |
| Plausibility range | Monthly rents outside a sane range for each type are rejected outright (for example kos Rp300k–25jt). |
| Outlier review | A rent more than 3× above or below the median for its region, type and bedroom count (once there are 5 or more peers) goes to admin review and is hidden until approved. |
| Rate limits | Max 3 entries per email, 5 per network per day. Disposable email domains are blocked. A honeypot field catches bots. |
| Community reports | 3 reports from different IPs hide a pin until an admin looks at it. Reporters are capped at 10 reports a day to stop report-bombing. |
| Document proof (optional) | The renter uploads a receipt, contract or transfer slip with personal details blurred. An admin approves it and the pin gets a **"Bukti dicek"** badge. **The file is deleted right after review.** |
| Privacy | Public pins are moved randomly by about 100 m. Email, IP and exact coordinates are never exposed by the public API. |

Yearly payments, which are common for kontrakan, are converted to a monthly figure. The app also asks whether the renter used a makelar and what fee they paid. That gives you a headline stat ("X% used a broker, median fee Rp Y") that fits the mission.

## How bengaluru.rent got its data

From their own site (homepage FAQ and About page, read Dec 2026):

- **It's 100% crowdsourced.** They describe no scraping and no imported listings. Renters click the map and drop a pin with what they pay. They claim 5,000–8,000+ pins.
- **Their verification is light.** It uses plausible ranges per BHK, outlier flags at 3× the area median, auto-hiding after 3 community reports, IP rate limits, and junk email and phone filters. Their Terms say all data is "user-reported and unverified". The verification here is stricter: email OTP is required, and document proof is an option.
- **Stack:** Netlify, Supabase, Resend and Google Maps. A solo developer built it in April 2026 with help from Claude.
- **Extra features that drive engagement:** owners can list flats, seekers can drop "looking for" pins, and there are locality ratings and to-let board photos. Consider these for v2.

## Plan for gathering data

Crowdsourcing has a cold-start problem: nobody submits to an empty map. Suggested order:

1. **Seed it yourself (week 0).** Get 20–50 real entries from friends, family, coworkers and WhatsApp groups before posting anywhere public. Don't launch with demo data (`npm run unseed:demo`).
2. **Reddit (week 1).** Post on r/indonesia and r/jakarta. Check each sub's self-promo rules first and message the mods if unsure. Lead with the problem (makelar markups) and a stat from your seed data, not with "I built an app". Drafts are in `docs/reddit-post.md`.
3. **Where Jakarta renters actually are:**
   - X/Twitter: reply to "info kos" and "cari kontrakan" threads, and to the big "menfess" base accounts where people ask about housing.
   - TikTok and Threads: a short "berapa sewa kosmu?" video with the map on screen.
   - Facebook groups: "Info Kost Jakarta" and "Kontrakan Jakarta".
   - Telegram and WhatsApp groups for office workers and university alumni.
   - Campus groups near UI Salemba, Trisakti, Binus and Atma Jaya.
4. **Give something back.** Post a monthly "Laporan Sewa Jakarta" summary (median rent by region, % via broker). Data journalists and media like Kompas, Tirto, Katadata and Narasi pick up this kind of report, and each one brings a new wave of submissions.
5. **Don't scrape Mamikos, Rumah123, OLX or 99.co.** It violates their Terms, and asking prices aren't actual rents anyway. Real paid prices are the whole point of this site.

## Legal note (Indonesia)

Indonesia's Personal Data Protection Law (UU PDP, No. 27/2022) applies. This app keeps very little personal data: it hashes emails, deletes proof files and blurs locations. Before launch you should still publish a short privacy policy (Kebijakan Privasi) that says what is collected, why, how long it is kept, and a contact for deletion requests.

## Later: your cleaning service

Setting `PROMO_TEXT` and `PROMO_URL` shows a sponsor card in the sidebar. It's a natural spot for a "Pindahan? Bersih-bersih kos/apartemen" offer once your business exists. People who just moved, or are about to move out (deposit returns!), are exactly the right audience. Keep it clearly labelled so the site stays trustworthy.

## Files
- `server.js`: HTTP server, API, verification, admin endpoints
- `lib/kecamatan.js`: the 5 regions and 42 kecamatan centroids, plus point-to-region lookup
- `public/`: map UI (`index.html`, `app.js`, `app.css`) and admin panel (`admin.html`, `admin.js`)
- `scripts/demo-data.js`: seeds and clears DEMO data
- `data/`: SQLite database and pending proof uploads (gitignored; back it up)
