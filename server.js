// Sewa Jakarta — crowdsourced, verified rent map for Jakarta.
// Zero dependencies: node:http + node:sqlite (Node 22.5+).
import http from 'node:http';
import { DatabaseSync } from 'node:sqlite';
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { REGIONS, KECAMATAN, locate, distanceKm } from './lib/kecamatan.js';
import { BENCHMARKS } from './lib/benchmarks.js';
import { makeAreaPages } from './lib/areas.js';
import { SPOTS } from './lib/spots.js';

const ROOT = path.dirname(fileURLToPath(import.meta.url));
const PUBLIC = path.join(ROOT, 'public');
const DATA = process.env.DATA_DIR || process.env.RAILWAY_VOLUME_MOUNT_PATH || path.join(ROOT, 'data');
const PROOFS = path.join(DATA, 'proofs');
const PHOTOS = path.join(DATA, 'photos');
fs.mkdirSync(PROOFS, { recursive: true });
fs.mkdirSync(PHOTOS, { recursive: true });

const env = process.env;
const PORT = Number(env.PORT || 3000);
const IS_PROD = env.NODE_ENV === 'production';
const SECRET = env.APP_SECRET || 'dev-secret-change-me';
const ADMIN_TOKEN = env.ADMIN_TOKEN || (IS_PROD ? '' : 'admin-dev');
// Cloudflare Turnstile bot check: active only when both keys are set.
const TURNSTILE = env.TURNSTILE_SITE_KEY && env.TURNSTILE_SECRET_KEY ? { site: env.TURNSTILE_SITE_KEY, secret: env.TURNSTILE_SECRET_KEY } : null;
// Email (Resend) is needed for landlord / seeker listings: we email a link to confirm and manage them.
const EMAIL_ENABLED = !!(env.RESEND_API_KEY && env.EMAIL_FROM);
if (IS_PROD) {
  const missing = [!env.APP_SECRET && 'APP_SECRET'].filter(Boolean);
  if (missing.length) { console.error(`Missing required env vars for production: ${missing.join(', ')}`); process.exit(1); }
}

// ---------- database ----------
const db = new DatabaseSync(path.join(DATA, 'sewa.db'));
db.exec(`
PRAGMA journal_mode = WAL;
CREATE TABLE IF NOT EXISTS rents (
  id            TEXT PRIMARY KEY,
  created_at    INTEGER NOT NULL,
  region        TEXT NOT NULL,
  kecamatan     TEXT NOT NULL,
  lat           REAL NOT NULL,
  lng           REAL NOT NULL,
  type          TEXT NOT NULL,           -- kos | kontrakan | apartemen | rumah
  bedrooms      INTEGER NOT NULL,
  price         INTEGER NOT NULL,        -- as entered
  period        TEXT NOT NULL,           -- bulan | tahun
  rent_monthly  INTEGER NOT NULL,        -- normalised IDR / month
  deposit_months REAL,
  furnished     TEXT,                    -- kosongan | semi | full
  size_m2       INTEGER,
  includes      TEXT,                    -- csv: listrik,air,wifi,ac,kebersihan,parkir
  building      TEXT,
  note          TEXT,
  via_broker    INTEGER,                 -- 1 = found via makelar/agent, 0 = direct
  broker_fee    INTEGER,                 -- IDR paid to broker, if any
  move_in_year  INTEGER,
  email         TEXT,                    -- plaintext only until verified, then wiped
  email_hash    TEXT NOT NULL,
  ip_hash       TEXT NOT NULL,
  otp_hash      TEXT,
  otp_expires   INTEGER,
  otp_attempts  INTEGER NOT NULL DEFAULT 0,
  owner_token_hash TEXT,
  status        TEXT NOT NULL,           -- unverified | visible | flagged | hidden
  flag_reason   TEXT,
  proof_status  TEXT NOT NULL DEFAULT 'none', -- none | pending | approved | rejected
  proof_file    TEXT,
  is_demo       INTEGER NOT NULL DEFAULT 0
);
CREATE INDEX IF NOT EXISTS rents_status ON rents(status);
CREATE TABLE IF NOT EXISTS reports (
  rent_id TEXT NOT NULL, ip_hash TEXT NOT NULL, reason TEXT, created_at INTEGER NOT NULL,
  PRIMARY KEY (rent_id, ip_hash)
);
`);

db.exec(`
CREATE TABLE IF NOT EXISTS listings (
  id            TEXT PRIMARY KEY,
  kind          TEXT NOT NULL,            -- owner (place for rent) | seeker (looking for a place)
  created_at    INTEGER NOT NULL,
  confirmed_at  INTEGER,
  expires_at    INTEGER,
  status        TEXT NOT NULL,            -- pending | live | done | expired | hidden
  region        TEXT NOT NULL,
  kecamatan     TEXT NOT NULL,
  lat           REAL NOT NULL,
  lng           REAL NOT NULL,
  type          TEXT,                     -- owner: one type; seeker: csv of wanted types
  bedrooms      INTEGER,                  -- owner: rooms; seeker: minimum rooms
  price         INTEGER,                  -- owner: as entered
  period        TEXT,
  rent_monthly  INTEGER,                  -- owner: asking IDR/month; seeker: max budget IDR/month
  radius_km     REAL,                     -- seeker
  deposit_months REAL,
  furnished     TEXT,
  size_m2       INTEGER,
  includes      TEXT,
  building      TEXT,
  note          TEXT,
  photos        TEXT,                     -- csv of file names in DATA/photos
  name          TEXT,
  email         TEXT NOT NULL,
  whatsapp      TEXT NOT NULL,
  manage_token_hash TEXT NOT NULL,
  ip_hash       TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS listings_status ON listings(status, kind);
CREATE TABLE IF NOT EXISTS listing_reports (
  listing_id TEXT NOT NULL, ip_hash TEXT NOT NULL, reason TEXT, created_at INTEGER NOT NULL,
  PRIMARY KEY (listing_id, ip_hash)
);
CREATE TABLE IF NOT EXISTS spot_votes (spot_id TEXT NOT NULL, ip_hash TEXT NOT NULL, created_at INTEGER NOT NULL);
CREATE INDEX IF NOT EXISTS spot_votes_spot ON spot_votes(spot_id, created_at);
CREATE TABLE IF NOT EXISTS contact_views (ip_hash TEXT NOT NULL, listing_id TEXT NOT NULL, created_at INTEGER NOT NULL);
`);

// Migration: rows can now be anonymous (no email). Existing rows were email-based.
try { db.exec('ALTER TABLE rents ADD COLUMN verified INTEGER NOT NULL DEFAULT 1'); } catch { /* already exists */ }

// ---------- helpers ----------
const now = () => Date.now();
const DAY = 86400000;
const hmac = (s) => crypto.createHmac('sha256', SECRET).update(String(s)).digest('hex');
const newId = () => crypto.randomBytes(6).toString('base64url');
const median = (xs) => {
  if (!xs.length) return null;
  const s = [...xs].sort((a, b) => a - b), m = s.length >> 1;
  return s.length % 2 ? s[m] : Math.round((s[m - 1] + s[m]) / 2);
};

const TYPES = {
  kos:       { label: 'Kos',       min: 300_000,   max: 25_000_000 },
  kontrakan: { label: 'Kontrakan', min: 500_000,   max: 30_000_000 },
  apartemen: { label: 'Apartemen', min: 1_500_000, max: 150_000_000 },
  rumah:     { label: 'Rumah',     min: 1_000_000, max: 500_000_000 },
};
const INCLUDES = ['listrik', 'air', 'wifi', 'ac', 'kebersihan', 'parkir'];
const FURNISHED = ['kosongan', 'semi', 'full'];
const DISPOSABLE = new Set(['mailinator.com', 'tempmail.com', '10minutemail.com', 'guerrillamail.com',
  'yopmail.com', 'trashmail.com', 'temp-mail.org', 'getnada.com', 'sharklasers.com', 'dispostable.com',
  'maildrop.cc', 'throwawaymail.com', 'fakeinbox.com', 'emailondeck.com', 'mohmal.com']);

function clientIp(req) {
  const fwd = env.TRUST_PROXY ? String(req.headers['x-forwarded-for'] || '').split(',')[0].trim() : '';
  return fwd || req.socket.remoteAddress || 'unknown';
}

// Public coordinates are blurred (~100–150 m) so a pin never reveals someone's exact door.
function fuzz(row) {
  const h = crypto.createHash('sha256').update(row.id + SECRET).digest();
  const jitter = (b) => ((b / 255) - 0.5) * 0.0018;
  return {
    lat: Math.round((row.lat + jitter(h[0])) * 1e4) / 1e4,
    lng: Math.round((row.lng + jitter(h[1])) * 1e4) / 1e4,
  };
}

function publicRow(r) {
  return {
    id: r.id, created_at: r.created_at, region: r.region, kecamatan: r.kecamatan, ...fuzz(r),
    type: r.type, bedrooms: r.bedrooms, price: r.price, period: r.period, rent_monthly: r.rent_monthly,
    deposit_months: r.deposit_months, furnished: r.furnished, size_m2: r.size_m2,
    includes: r.includes ? r.includes.split(',') : [], building: r.building, note: r.note,
    via_broker: r.via_broker, broker_fee: r.broker_fee, move_in_year: r.move_in_year,
    unusual: !!r.flag_reason, is_demo: !!r.is_demo, reports: r.report_count || 0,
  };
}


// ---------- data quality ----------
// Pins anyone has reported are left out of all statistics, even while still visible.
const CLEAN = `status='visible' AND flag_reason IS NULL AND id NOT IN (SELECT rent_id FROM reports)`;
// Trim the extreme 10% at each end once there's enough data, so a few trolls barely move medians.
function trimmed(values) {
  const v = [...values].sort((a, b) => a - b);
  if (v.length < 10) return v;
  const k = Math.floor(v.length * 0.1);
  return v.slice(k, v.length - k);
}

// Unusual-price check against clean peers: such pins stay on the map with a label but don't count in stats.
function autoCheck(r) {
  const peers = db.prepare(`SELECT rent_monthly FROM rents WHERE ${CLEAN} AND type=? AND region=? AND bedrooms=? AND id<>?`)
    .all(r.type, r.region, r.bedrooms, r.id).map((x) => x.rent_monthly);
  if (peers.length >= 5) {
    const m = median(peers), f = 3;
    if (r.rent_monthly > m * f) return `${f}x di atas median area (${m})`;
    if (r.rent_monthly < m / f) return `${f}x di bawah median area (${m})`;
  }
  return null;
}

async function verifyTurnstile(token, ip) {
  if (!TURNSTILE) return;
  if (!token) bad('Selesaikan cek keamanan (Turnstile) dulu.');
  const res = await fetch('https://challenges.cloudflare.com/turnstile/v0/siteverify', {
    method: 'POST',
    body: new URLSearchParams({ secret: TURNSTILE.secret, response: String(token), remoteip: ip }),
  }).then((r) => r.json()).catch(() => null);
  if (!res?.success) bad('Cek keamanan gagal. Muat ulang halaman dan coba lagi.');
}

// ---------- validation ----------
class HttpError extends Error { constructor(status, msg) { super(msg); this.status = status; } }
const bad = (msg) => { throw new HttpError(400, msg); };
const int = (v) => (v === '' || v == null ? null : Number.isFinite(+v) ? Math.round(+v) : NaN);
const text = (v, max) => (v == null ? null : String(v).replace(/[\u0000-\u001f]/g, ' ').trim().slice(0, max) || null);

function validateSubmission(b) {
  if (b.website) bad('Spam terdeteksi'); // honeypot
  const lat = +b.lat, lng = +b.lng;
  const loc = Number.isFinite(lat) && Number.isFinite(lng) ? locate(lat, lng) : null;
  if (!loc) bad('Lokasi harus berada di dalam DKI Jakarta (5 kota administrasi).');
  const type = String(b.type || '');
  if (!TYPES[type]) bad('Jenis hunian tidak valid');
  const bedrooms = int(b.bedrooms);
  if (!(bedrooms >= 0 && bedrooms <= 10)) bad('Jumlah kamar tidak valid');
  const period = b.period === 'tahun' ? 'tahun' : 'bulan';
  const price = int(b.price);
  if (!(price > 0)) bad('Harga sewa wajib diisi');
  const rent_monthly = period === 'tahun' ? Math.round(price / 12) : price;
  const t = TYPES[type];
  if (rent_monthly < t.min || rent_monthly > t.max)
    bad(`Harga ${t.label} per bulan di luar rentang wajar (Rp${t.min.toLocaleString('id')}–Rp${t.max.toLocaleString('id')}).`);
  const deposit = b.deposit_months === '' || b.deposit_months == null ? null : +b.deposit_months;
  if (deposit != null && !(deposit >= 0 && deposit <= 24)) bad('Deposit tidak valid');
  const size = int(b.size_m2);
  if (size != null && !(size >= 4 && size <= 2000)) bad('Luas tidak valid');
  const year = int(b.move_in_year);
  const thisYear = new Date().getFullYear();
  if (year != null && !(year >= thisYear - 5 && year <= thisYear + 1)) bad(`Tahun masuk harus ${thisYear - 5}–${thisYear + 1}`);
  const brokerFee = int(b.broker_fee);
  if (brokerFee != null && !(brokerFee >= 0 && brokerFee <= 500_000_000)) bad('Fee makelar tidak valid');
  const includes = (Array.isArray(b.includes) ? b.includes : []).filter((x) => INCLUDES.includes(x));
  return {
    region: loc.region, kecamatan: loc.name, lat, lng, type, bedrooms, price, period, rent_monthly,
    deposit_months: deposit, furnished: FURNISHED.includes(b.furnished) ? b.furnished : null,
    size_m2: size, includes: includes.join(',') || null, building: text(b.building, 80),
    note: text(b.note, 280), via_broker: b.via_broker === true || b.via_broker === '1' ? 1 : b.via_broker === false || b.via_broker === '0' ? 0 : null,
    broker_fee: brokerFee, move_in_year: year,
  };
}

// ---------- routes ----------
const routes = [];
const route = (method, pattern, handler) => routes.push({ method, re: new RegExp(`^${pattern}$`), handler });

route('GET', '/api/health', () => ({ ok: true }));

route('GET', '/api/config', () => ({
  mapsKey: env.GOOGLE_MAPS_API_KEY || null,
  promo: env.PROMO_TEXT ? { text: env.PROMO_TEXT, url: env.PROMO_URL || null } : null,
  regions: REGIONS, kecamatan: KECAMATAN, types: Object.fromEntries(Object.entries(TYPES).map(([k, v]) => [k, v.label])),
  turnstileSiteKey: TURNSTILE?.site || null,
  donateUrl: /^https:\/\//.test(env.DONATE_URL || '') ? env.DONATE_URL : null,
  listings: !IS_PROD || EMAIL_ENABLED,
}));

// ---------- place search (OpenStreetMap Nominatim, proxied + cached) ----------
// Nominatim usage policy: max 1 request/second, identify the app, cache results, no
// search-as-you-type. We search on Enter only, cache for a day, and queue upstream calls.
const geoCache = new Map();
const geoHits = new Map(); // ip_hash -> [timestamps]
let geoChain = Promise.resolve(), geoLast = 0;
const JAKARTA_VIEWBOX = '106.68,-6.08,106.99,-6.38';

function nominatim(q) {
  const run = async () => {
    const wait = geoLast + 1100 - now();
    if (wait > 0) await new Promise((r) => setTimeout(r, wait));
    geoLast = now();
    const url = 'https://nominatim.openstreetmap.org/search?' + new URLSearchParams({
      q, format: 'jsonv2', limit: '6', countrycodes: 'id', viewbox: JAKARTA_VIEWBOX, bounded: '1',
      'accept-language': 'id', addressdetails: '0',
    });
    const res = await fetch(url, { headers: { 'User-Agent': 'SewaJakarta/0.1 (crowdsourced rent map)' } });
    if (!res.ok) throw new HttpError(502, 'Pencarian lokasi sedang tidak tersedia. Coba lagi sebentar.');
    return res.json();
  };
  const p = geoChain.then(run, run);
  geoChain = p.catch(() => {});
  return p;
}

route('GET', '/api/geocode', async ({ url, ip }) => {
  const q = String(url.searchParams.get('q') || '').replace(/\s+/g, ' ').trim().slice(0, 120);
  if (q.length < 3) bad('Ketik minimal 3 huruf');
  const key = q.toLowerCase();
  const hit = geoCache.get(key);
  if (hit && hit.t > now() - DAY) return hit.v;
  const ipHash = hmac('ip:' + ip);
  const recent = (geoHits.get(ipHash) || []).filter((t) => t > now() - 60_000);
  if (recent.length >= 20) throw new HttpError(429, 'Terlalu banyak pencarian. Tunggu sebentar.');
  geoHits.set(ipHash, [...recent, now()]);
  const raw = await nominatim(q + (/jakarta/i.test(q) ? '' : ', Jakarta'));
  const v = raw
    .map((r) => ({ name: r.name || r.display_name.split(',')[0], address: r.display_name, lat: +r.lat, lng: +r.lon }))
    .filter((r) => locate(r.lat, r.lng));
  if (geoCache.size > 5000) geoCache.clear();
  geoCache.set(key, { t: now(), v });
  return v;
});

// ---------- "Is my rent fair?" checker ----------
// Compares a price against verified entries of the same type/bedroom bucket, widening
// from kecamatan -> city -> all Jakarta until there are enough comparables. Nothing is stored.
const MIN_COMPARABLES = 5;
const bedBucket = (type, b) => (type === 'kos' ? 'any' : b >= 3 ? '3+' : String(b));
const percentile = (sorted, p) => {
  if (!sorted.length) return null;
  const i = (sorted.length - 1) * p, lo = Math.floor(i), hi = Math.ceil(i);
  return Math.round(sorted[lo] + (sorted[hi] - sorted[lo]) * (i - lo));
};

route('GET', '/api/check', ({ url }) => {
  const q = Object.fromEntries(url.searchParams);
  const type = String(q.type || '');
  if (!TYPES[type]) bad('Jenis hunian tidak valid');
  const bedrooms = int(q.bedrooms);
  if (!(bedrooms >= 0 && bedrooms <= 10)) bad('Jumlah kamar tidak valid');
  const price = int(String(q.price || '').replace(/\D/g, ''));
  if (!(price > 0)) bad('Masukkan harga sewa');
  const monthly = q.period === 'tahun' ? Math.round(price / 12) : price;
  const kec = KECAMATAN.find((k) => k.name === q.kecamatan);
  if (!kec) bad('Pilih kecamatan');

  const bucket = bedBucket(type, bedrooms);
  const all = db.prepare(`SELECT region, kecamatan, bedrooms, rent_monthly FROM rents WHERE ${CLEAN} AND type=?`).all(type)
    .filter((r) => bedBucket(type, r.bedrooms) === bucket);
  const levels = [
    { level: 'kecamatan', label: `Kec. ${kec.name}`, rows: all.filter((r) => r.kecamatan === kec.name) },
    { level: 'kota', label: REGIONS[kec.region].name, rows: all.filter((r) => r.region === kec.region) },
    { level: 'jakarta', label: 'seluruh DKI Jakarta', rows: all },
  ];
  const base = { type, bedrooms: bucket, monthly, kecamatan: kec.name, region: kec.region };
  const used = levels.find((l) => l.rows.length >= MIN_COMPARABLES);
  if (used) {
    const v = trimmed(used.rows.map((r) => r.rent_monthly));
    const below = v.filter((x) => x < monthly).length, equal = v.filter((x) => x === monthly).length;
    const pct = Math.round(((below + equal / 2) / v.length) * 100);
    return {
      ...base, source: 'data', level: used.level, area: used.label, n: v.length, percentile: pct,
      p10: percentile(v, 0.1), p25: percentile(v, 0.25), median: percentile(v, 0.5), p75: percentile(v, 0.75), p90: percentile(v, 0.9),
      verdict: pct <= 25 ? 'murah' : pct < 75 ? 'wajar' : pct < 90 ? 'tinggi' : 'mahal',
    };
  }
  // Not enough verified data yet: fall back to published reference ranges, if any.
  const monthlyRefs = BENCHMARKS.filter((b) => (b.unit || 'month') === 'month' && b.type === type);
  const ref = monthlyRefs.find((b) => b.region === kec.region) || monthlyRefs.find((b) => b.region === 'jakarta');
  if (ref) {
    const point = ref.low === ref.high;
    return {
      ...base, source: 'benchmark', n: levels[2].rows.length, ref,
      // A single published average can't say what's "fair", so only report the difference.
      diffPct: point ? Math.round((monthly / ref.low - 1) * 100) : null,
      verdict: point ? 'banding' : monthly < ref.low ? 'murah' : monthly <= ref.high ? 'wajar' : monthly <= ref.high * 1.3 ? 'tinggi' : 'mahal',
    };
  }
  return { ...base, source: 'none', n: levels[2].rows.length, needed: MIN_COMPARABLES };
});

route('GET', '/api/benchmarks', () => BENCHMARKS);

route('GET', '/api/rents', () => {
  const rows = db.prepare(`SELECT r.*, (SELECT COUNT(*) FROM reports WHERE rent_id = r.id) AS report_count
    FROM rents r WHERE status='visible' ORDER BY created_at DESC LIMIT 5000`).all();
  return rows.map(publicRow);
});

route('GET', '/api/stats', () => {
  const rows = db.prepare(`SELECT region, kecamatan, type, rent_monthly, via_broker FROM rents WHERE ${CLEAN}`).all();
  const known = rows.filter((x) => x.via_broker != null);
  const out = {
    _totals: {
      count: db.prepare(`SELECT COUNT(*) n FROM rents WHERE status='visible'`).get().n,
      monthlySum: rows.reduce((a, x) => a + x.rent_monthly, 0),
      directPct: known.length ? Math.round((known.filter((x) => x.via_broker === 0).length / known.length) * 100) : null,
      kecamatan: new Set(rows.map((x) => x.kecamatan)).size,
    },
  };
  for (const reg of Object.keys(REGIONS)) {
    const r = rows.filter((x) => x.region === reg);
    out[reg] = {
      count: r.length,
      byType: Object.fromEntries(Object.keys(TYPES).map((t) => {
        const v = r.filter((x) => x.type === t).map((x) => x.rent_monthly);
        return [t, { count: v.length, median: median(trimmed(v)) }];
      })),
    };
  }
  return out;
});

route('POST', '/api/rents', async ({ body, ip }) => {
  const d = validateSubmission(body);
  await verifyTurnstile(body.turnstile, ip);
  const ipHash = hmac('ip:' + ip);
  const recentIp = db.prepare('SELECT COUNT(*) n FROM rents WHERE ip_hash=? AND created_at>?').get(ipHash, now() - DAY).n;
  if (recentIp >= 10) throw new HttpError(429, 'Terlalu banyak kiriman dari jaringan ini hari ini. Coba lagi besok.');
  // Same network posting the same type at the same spot again = duplicate.
  const mine = db.prepare(`SELECT lat, lng, type FROM rents WHERE ip_hash=? AND status<>'hidden' AND created_at>?`).all(ipHash, now() - 30 * DAY);
  if (mine.some((x) => x.type === d.type && distanceKm(x.lat, x.lng, d.lat, d.lng) < 0.05)) bad('Kamu sudah mengirim data untuk lokasi ini.');

  const id = newId();
  const ownerToken = crypto.randomBytes(18).toString('base64url');
  db.prepare(`INSERT INTO rents (id, created_at, region, kecamatan, lat, lng, type, bedrooms, price, period, rent_monthly,
    deposit_months, furnished, size_m2, includes, building, note, via_broker, broker_fee, move_in_year, email_hash, ip_hash, status, verified, owner_token_hash)
    VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,'visible',0,?)`)
    .run(id, now(), d.region, d.kecamatan, d.lat, d.lng, d.type, d.bedrooms, d.price, d.period, d.rent_monthly,
      d.deposit_months, d.furnished, d.size_m2, d.includes, d.building, d.note, d.via_broker, d.broker_fee,
      d.move_in_year, 'anon:' + ipHash, ipHash, hmac('owner:' + ownerToken));
  const unusual = autoCheck(db.prepare('SELECT * FROM rents WHERE id=?').get(id));
  if (unusual) db.prepare('UPDATE rents SET flag_reason=? WHERE id=?').run(unusual, id);
  return { id, region: d.region, kecamatan: d.kecamatan, ownerToken, unusual: !!unusual };
});



const MIME_EXT = { 'image/jpeg': 'jpg', 'image/png': 'png', 'image/webp': 'webp', 'application/pdf': 'pdf' };

route('POST', '/api/rents/([\\w-]+)/report', ({ m, body, ip }) => {
  const r = db.prepare(`SELECT id, verified FROM rents WHERE id=? AND status='visible'`).get(m[1]);
  if (!r) throw new HttpError(404, 'Data tidak ditemukan');
  const ipHash = hmac('ip:' + ip);
  const todays = db.prepare('SELECT COUNT(*) n FROM reports WHERE ip_hash=? AND created_at>?').get(ipHash, now() - DAY).n;
  if (todays >= 10) throw new HttpError(429, 'Terlalu banyak laporan hari ini.'); // report-bomb guard
  db.prepare('INSERT OR IGNORE INTO reports VALUES (?,?,?,?)').run(r.id, ipHash, text(body.reason, 200), now());
  const n = db.prepare('SELECT COUNT(*) n FROM reports WHERE rent_id=?').get(r.id).n;
  // 3 different people report it -> it disappears automatically. No admin step.
  if (n >= 3) db.prepare(`UPDATE rents SET status='hidden' WHERE id=?`).run(r.id);
  return { ok: true };
});

// The browser that posted a pin keeps its owner token and can delete it.
route('POST', '/api/rents/([\\w-]+)/delete', ({ m, body }) => {
  const r = db.prepare('SELECT * FROM rents WHERE id=?').get(m[1]);
  if (!r || !r.owner_token_hash || hmac('owner:' + body.ownerToken) !== r.owner_token_hash) throw new HttpError(403, 'Tidak diizinkan');
  if (r.proof_file) fs.rmSync(path.join(PROOFS, r.proof_file), { force: true });
  db.prepare('DELETE FROM rents WHERE id=?').run(r.id);
  db.prepare('DELETE FROM reports WHERE rent_id=?').run(r.id);
  return { ok: true };
});

// ---------- landlord listings + seeker pins ----------
// No accounts. Each listing needs a real email + WhatsApp. We email a private "kelola" link:
// opening it puts the listing live (proves the email is real) and later lets the poster
// mark it rented/found, renew it, or delete it.
const LISTING_DAYS = { owner: 30, seeker: 60 };
const MAX_PHOTOS = 5, MAX_PHOTO_BYTES = 1_500_000;
const LISTING_CLEAN = `status='live' AND id NOT IN (SELECT listing_id FROM listing_reports GROUP BY listing_id HAVING COUNT(*) >= 3)`;

function siteUrl(req) {
  if (env.PUBLIC_URL) return env.PUBLIC_URL.replace(/\/$/, '');
  if (IS_PROD) return 'https://sewajakarta.net'; // one canonical address for emails and Google
  const host = String(req.headers['x-forwarded-host'] || req.headers.host || 'localhost:' + PORT);
  return `${IS_PROD ? 'https' : 'http'}://${host}`;
}

async function sendEmail(to, subject, body) {
  if (!EMAIL_ENABLED) { console.log(`[dev email] to=${to}\n  ${subject}\n  ${body.replace(/\n/g, '\n  ')}`); return; }
  const res = await fetch('https://api.resend.com/emails', {
    method: 'POST',
    headers: { Authorization: `Bearer ${env.RESEND_API_KEY}`, 'Content-Type': 'application/json' },
    body: JSON.stringify({ from: env.EMAIL_FROM, to, subject, text: body }),
  });
  if (!res.ok) throw new HttpError(502, 'Email gagal dikirim. Coba lagi sebentar.');
}

const rpText = (n) => `Rp${Number(n).toLocaleString('id')}`;

function normEmail(v) {
  const e = String(v || '').trim().toLowerCase();
  if (!/^[^\s@]+@[^\s@]+\.[a-z]{2,}$/.test(e) || e.length > 120) bad('Email tidak valid');
  if (DISPOSABLE.has(e.split('@')[1])) bad('Gunakan email asli (bukan email sementara).');
  return e;
}
function normWhatsapp(v) {
  let d = String(v || '').replace(/\D/g, '');
  if (d.startsWith('0')) d = '62' + d.slice(1);
  if (d.startsWith('8')) d = '62' + d;
  if (!/^628\d{7,12}$/.test(d)) bad('Nomor WhatsApp tidak valid (cth. 0812xxxxxxx)');
  return d;
}

function savePhotos(id, list) {
  if (!Array.isArray(list)) return [];
  if (list.length > MAX_PHOTOS) bad(`Maksimal ${MAX_PHOTOS} foto`);
  return list.map((dataUrl, i) => {
    const m = /^data:image\/jpeg;base64,([A-Za-z0-9+/=]+)$/.exec(String(dataUrl));
    if (!m) bad('Format foto tidak didukung');
    const buf = Buffer.from(m[1], 'base64');
    // Real JPEG only (the browser re-encodes photos, which also strips GPS/EXIF data).
    if (buf.length > MAX_PHOTO_BYTES || buf[0] !== 0xff || buf[1] !== 0xd8 || buf[2] !== 0xff) bad('Foto tidak valid atau terlalu besar');
    const name = `${id}-${i}-${crypto.randomBytes(4).toString('hex')}.jpg`;
    fs.writeFileSync(path.join(PHOTOS, name), buf);
    return name;
  });
}
function dropPhotos(row) {
  for (const f of String(row.photos || '').split(',').filter(Boolean)) fs.rmSync(path.join(PHOTOS, f), { force: true });
}

function validateListing(b) {
  if (b.website) bad('Spam terdeteksi');
  const kind = b.kind === 'seeker' ? 'seeker' : 'owner';
  const lat = +b.lat, lng = +b.lng;
  const loc = Number.isFinite(lat) && Number.isFinite(lng) ? locate(lat, lng) : null;
  if (!loc) bad('Lokasi harus berada di dalam DKI Jakarta.');
  const d = {
    kind, region: loc.region, kecamatan: loc.name, lat, lng,
    email: normEmail(b.email), whatsapp: normWhatsapp(b.whatsapp), name: text(b.name, 40),
    note: text(b.note, 400),
  };
  if (kind === 'owner') {
    if (b.is_owner !== true && b.is_owner !== '1' && b.is_owner !== 'on') bad('Centang bahwa kamu pemilik/pengelola langsung (bukan makelar).');
    const s = validateSubmission({ ...b, price: String(b.price || '').replace(/\D/g, ''), via_broker: '0', broker_fee: '', move_in_year: '' });
    Object.assign(d, { type: s.type, bedrooms: s.bedrooms, price: s.price, period: s.period, rent_monthly: s.rent_monthly,
      deposit_months: s.deposit_months, furnished: s.furnished, size_m2: s.size_m2, includes: s.includes, building: s.building });
  } else {
    const types = (Array.isArray(b.types) ? b.types : [b.types]).filter((t) => TYPES[t]);
    if (!types.length) bad('Pilih minimal satu jenis hunian yang dicari');
    const budget = int(String(b.budget || '').replace(/\D/g, ''));
    if (!(budget >= 300_000 && budget <= 500_000_000)) bad('Isi budget maksimal per bulan');
    const rooms = int(b.bedrooms);
    const radius = [1, 3, 5, 10].includes(+b.radius_km) ? +b.radius_km : 3;
    Object.assign(d, { type: types.join(','), bedrooms: rooms >= 0 && rooms <= 5 ? rooms : 0, rent_monthly: budget, radius_km: radius });
  }
  return d;
}

function publicListing(r) {
  return {
    id: r.id, kind: r.kind, created_at: r.confirmed_at || r.created_at, expires_at: r.expires_at,
    region: r.region, kecamatan: r.kecamatan, ...fuzz(r),
    type: r.type, bedrooms: r.bedrooms, price: r.price, period: r.period, rent_monthly: r.rent_monthly, radius_km: r.radius_km,
    deposit_months: r.deposit_months, furnished: r.furnished, size_m2: r.size_m2,
    includes: r.includes ? r.includes.split(',') : [], building: r.building, note: r.note, name: r.name,
    photos: String(r.photos || '').split(',').filter(Boolean).map((f) => `/photos/${f}`),
    reports: r.report_count || 0,
  };
}

function matches(owner, seeker) {
  return seeker.type.split(',').includes(owner.type) &&
    owner.rent_monthly <= seeker.rent_monthly &&
    (owner.type === 'kos' || owner.bedrooms >= (seeker.bedrooms || 0)) &&
    distanceKm(owner.lat, owner.lng, seeker.lat, seeker.lng) <= seeker.radius_km;
}

function describe(r) {
  const rooms = r.type === 'kos' ? '' : r.bedrooms === 0 ? ', studio' : `, ${r.bedrooms} kamar`;
  return `${TYPES[r.type].label}${rooms} di Kec. ${r.kecamatan}, ${rpText(r.rent_monthly)}/bulan`;
}

// A landlord listing just went live: tell seekers nearby whose wishes fit (max 50 emails).
async function notifySeekers(owner, base) {
  const seekers = db.prepare(`SELECT * FROM listings WHERE kind='seeker' AND ${LISTING_CLEAN}`).all().filter((s) => matches(owner, s)).slice(0, 50);
  for (const s of seekers) {
    await sendEmail(s.email, `Ada tempat baru yang cocok: ${describe(owner)}`,
      `Halo${s.name ? ' ' + s.name : ''},\n\nAda tempat yang baru dipasang pemiliknya dan cocok dengan pencarianmu:\n\n${describe(owner)}\n${base}/#listing=${owner.id}\n\nHubungi pemiliknya langsung lewat tombol "Lihat kontak". Tanpa makelar.\n\nSudah dapat tempat? Matikan pencarianmu di link kelola yang kami kirim sebelumnya.\n\n— Sewa Jakarta`).catch(() => {});
  }
}

route('POST', '/api/listings', async ({ body, ip, req }) => {
  if (IS_PROD && !EMAIL_ENABLED) throw new HttpError(503, 'Fitur ini belum aktif.');
  const d = validateListing(body);
  await verifyTurnstile(body.turnstile, ip);
  const ipHash = hmac('ip:' + ip);
  if (db.prepare('SELECT COUNT(*) n FROM listings WHERE ip_hash=? AND created_at>?').get(ipHash, now() - DAY).n >= 5)
    throw new HttpError(429, 'Terlalu banyak kiriman dari jaringan ini hari ini. Coba lagi besok.');
  if (db.prepare(`SELECT COUNT(*) n FROM listings WHERE email=? AND kind=? AND status IN ('pending','live')`).get(d.email, d.kind).n >= (d.kind === 'owner' ? 10 : 2))
    bad(d.kind === 'owner' ? 'Email ini sudah punya 10 iklan aktif.' : 'Email ini sudah punya 2 pencarian aktif.');

  const id = newId();
  const photos = d.kind === 'owner' ? savePhotos(id, body.photos) : [];
  const token = crypto.randomBytes(18).toString('base64url');
  db.prepare(`INSERT INTO listings (id, kind, created_at, status, region, kecamatan, lat, lng, type, bedrooms, price, period, rent_monthly,
    radius_km, deposit_months, furnished, size_m2, includes, building, note, photos, name, email, whatsapp, manage_token_hash, ip_hash)
    VALUES (?,?,?,'pending',?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)`)
    .run(id, d.kind, now(), d.region, d.kecamatan, d.lat, d.lng, d.type, d.bedrooms, d.price ?? null, d.period ?? null, d.rent_monthly,
      d.radius_km ?? null, d.deposit_months ?? null, d.furnished ?? null, d.size_m2 ?? null, d.includes ?? null, d.building ?? null,
      d.note, photos.join(',') || null, d.name, d.email, d.whatsapp, hmac('manage:' + token), ipHash);

  const link = `${siteUrl(req)}/kelola.html#${id}.${token}`;
  const what = d.kind === 'owner' ? 'iklan sewamu' : 'pencarian sewamu';
  try {
    await sendEmail(d.email, `Satu klik lagi untuk menayangkan ${what} — Sewa Jakarta`,
      `Halo${d.name ? ' ' + d.name : ''},\n\nBuka link ini untuk menayangkan ${what} di peta:\n${link}\n\nSimpan email ini. Link yang sama dipakai untuk menandai ${d.kind === 'owner' ? '"sudah tersewa"' : '"sudah dapat tempat"'}, memperpanjang, atau menghapusnya. Jangan bagikan link ini.\n\nKalau kamu tidak merasa mengirim apa pun, abaikan saja email ini — tidak akan tayang.\n\n— Sewa Jakarta`);
  } catch (e) { dropPhotos({ photos: photos.join(',') }); db.prepare('DELETE FROM listings WHERE id=?').run(id); throw e; }
  return { id, kind: d.kind, kecamatan: d.kecamatan, ...(EMAIL_ENABLED ? {} : { devLink: link }) };
});

route('GET', '/api/listings', () => db.prepare(`SELECT l.*, (SELECT COUNT(*) FROM listing_reports WHERE listing_id=l.id) AS report_count
  FROM listings l WHERE ${LISTING_CLEAN} ORDER BY confirmed_at DESC LIMIT 3000`).all().map(publicListing));

// Contact details are only sent on request and rate-limited, so scrapers can't harvest numbers in bulk.
route('POST', '/api/listings/([\\w-]+)/contact', ({ m, ip }) => {
  const r = db.prepare(`SELECT id, email, whatsapp, name FROM listings WHERE id=? AND ${LISTING_CLEAN}`).get(m[1]);
  if (!r) throw new HttpError(404, 'Iklan tidak ditemukan atau sudah tidak aktif');
  const ipHash = hmac('ip:' + ip);
  db.prepare('DELETE FROM contact_views WHERE created_at<?').run(now() - DAY);
  if (db.prepare('SELECT COUNT(DISTINCT listing_id) n FROM contact_views WHERE ip_hash=?').get(ipHash).n >= 40)
    throw new HttpError(429, 'Terlalu banyak kontak dibuka hari ini. Coba lagi besok.');
  db.prepare('INSERT INTO contact_views VALUES (?,?,?)').run(ipHash, r.id, now());
  return { email: r.email, whatsapp: r.whatsapp, name: r.name };
});

route('POST', '/api/listings/([\\w-]+)/report', ({ m, body, ip }) => {
  const r = db.prepare(`SELECT id FROM listings WHERE id=? AND status='live'`).get(m[1]);
  if (!r) throw new HttpError(404, 'Iklan tidak ditemukan');
  const ipHash = hmac('ip:' + ip);
  if (db.prepare('SELECT COUNT(*) n FROM listing_reports WHERE ip_hash=? AND created_at>?').get(ipHash, now() - DAY).n >= 10)
    throw new HttpError(429, 'Terlalu banyak laporan hari ini.');
  db.prepare('INSERT OR IGNORE INTO listing_reports VALUES (?,?,?,?)').run(r.id, ipHash, text(body.reason, 200), now());
  if (db.prepare('SELECT COUNT(*) n FROM listing_reports WHERE listing_id=?').get(r.id).n >= 3) {
    const row = db.prepare('SELECT * FROM listings WHERE id=?').get(r.id);
    dropPhotos(row); db.prepare(`UPDATE listings SET status='hidden', photos=NULL WHERE id=?`).run(r.id);
  }
  return { ok: true };
});

// ----- private "kelola" (manage) link -----
function managed(m, body) {
  const r = db.prepare('SELECT * FROM listings WHERE id=?').get(m[1]);
  if (!r || hmac('manage:' + body.token) !== r.manage_token_hash) throw new HttpError(403, 'Link tidak valid atau iklan sudah dihapus.');
  return r;
}
const manageView = (r) => ({ ...publicListing(r), status: r.status, email: r.email, whatsapp: r.whatsapp });

route('POST', '/api/listings/([\\w-]+)/manage', async ({ m, body, req }) => {
  const r = managed(m, body);
  const days = LISTING_DAYS[r.kind];
  switch (body.action || 'view') {
    case 'view': break;
    case 'confirm':
      if (r.status === 'pending') {
        db.prepare(`UPDATE listings SET status='live', confirmed_at=?, expires_at=? WHERE id=?`).run(now(), now() + days * DAY, r.id);
        const live = db.prepare('SELECT * FROM listings WHERE id=?').get(r.id);
        if (r.kind === 'owner') notifySeekers(live, siteUrl(req)).catch(() => {});
      }
      break;
    case 'renew':
      if (!['live', 'expired'].includes(r.status)) bad('Iklan ini tidak bisa diperpanjang.');
      db.prepare(`UPDATE listings SET status='live', expires_at=? WHERE id=?`).run(now() + days * DAY, r.id); break;
    case 'done':
      dropPhotos(r); db.prepare(`UPDATE listings SET status='done', photos=NULL WHERE id=?`).run(r.id); break;
    case 'delete':
      dropPhotos(r); db.prepare('DELETE FROM listings WHERE id=?').run(r.id);
      db.prepare('DELETE FROM listing_reports WHERE listing_id=?').run(r.id);
      return { deleted: true };
    default: bad('Aksi tidak dikenal');
  }
  const fresh = db.prepare('SELECT * FROM listings WHERE id=?').get(r.id);
  const out = manageView(fresh);
  // Seekers see what's already available for them right away.
  if (fresh.kind === 'seeker' && fresh.status === 'live') {
    out.matches = db.prepare(`SELECT * FROM listings WHERE kind='owner' AND ${LISTING_CLEAN}`).all()
      .filter((o) => matches(o, fresh)).slice(0, 20).map((o) => ({ id: o.id, text: describe(o) }));
  }
  return out;
});

// Hourly housekeeping: expire old listings, drop unconfirmed ones after 2 days.
function housekeeping() {
  const stale = db.prepare(`SELECT * FROM listings WHERE (status='pending' AND created_at<?) OR (status='live' AND expires_at<?)`).all(now() - 2 * DAY, now());
  for (const r of stale) {
    if (r.status === 'pending') { dropPhotos(r); db.prepare('DELETE FROM listings WHERE id=?').run(r.id); }
    else db.prepare(`UPDATE listings SET status='expired' WHERE id=?`).run(r.id); // photos kept so it can be renewed
  }
  // Anything finished, expired or hidden for 60+ days is removed for good.
  for (const r of db.prepare(`SELECT * FROM listings WHERE status IN ('done','expired','hidden') AND COALESCE(expires_at, created_at)<?`).all(now() - 60 * DAY)) {
    dropPhotos(r); db.prepare('DELETE FROM listings WHERE id=?').run(r.id); db.prepare('DELETE FROM listing_reports WHERE listing_id=?').run(r.id);
  }
}
housekeeping();
setInterval(housekeeping, 3600_000).unref();

// ---------- 🔥 hangout spots: anonymous upvotes, heat = votes in the last 30 days ----------
route('GET', '/api/spots', ({ ip }) => {
  const ipHash = hmac('ip:' + ip);
  const heat = new Map(db.prepare('SELECT spot_id, COUNT(*) n FROM spot_votes WHERE created_at>? GROUP BY spot_id').all(now() - 30 * DAY).map((r) => [r.spot_id, r.n]));
  const mine = new Set(db.prepare('SELECT spot_id FROM spot_votes WHERE ip_hash=? AND created_at>?').all(ipHash, now() - DAY).map((r) => r.spot_id));
  return SPOTS.map((sp) => ({ ...sp, votes: heat.get(sp.id) || 0, voted: mine.has(sp.id) }));
});

route('POST', '/api/spots/([\\w-]+)/vote', ({ m, ip }) => {
  const sp = SPOTS.find((x) => x.id === m[1]);
  if (!sp) throw new HttpError(404, 'Tempat tidak ditemukan');
  const ipHash = hmac('ip:' + ip);
  if (db.prepare('SELECT 1 FROM spot_votes WHERE spot_id=? AND ip_hash=? AND created_at>?').get(sp.id, ipHash, now() - DAY))
    throw new HttpError(429, 'Kamu sudah upvote tempat ini hari ini. Besok lagi ya 🔥');
  if (db.prepare('SELECT COUNT(*) n FROM spot_votes WHERE ip_hash=? AND created_at>?').get(ipHash, now() - DAY).n >= 30)
    throw new HttpError(429, 'Batas upvote hari ini sudah habis.');
  db.prepare('INSERT INTO spot_votes VALUES (?,?,?)').run(sp.id, ipHash, now());
  db.prepare('DELETE FROM spot_votes WHERE created_at<?').run(now() - 60 * DAY);
  return { votes: db.prepare('SELECT COUNT(*) n FROM spot_votes WHERE spot_id=? AND created_at>?').get(sp.id, now() - 30 * DAY).n };
});

// ---------- Google-readable area pages (/sewa, /sewa/<kecamatan>, sitemap, robots) ----------
const areaPages = makeAreaPages({ db, CLEAN, LISTING_CLEAN, trimmed, percentile, REGIONS, KECAMATAN, TYPES, BENCHMARKS, distanceKm });

// ---------- admin ----------
function requireAdmin(req) {
  const tok = String(req.headers.authorization || '').replace(/^Bearer /, '');
  if (!ADMIN_TOKEN || tok.length !== ADMIN_TOKEN.length ||
      !crypto.timingSafeEqual(Buffer.from(tok), Buffer.from(ADMIN_TOKEN))) throw new HttpError(401, 'Unauthorized');
}

route('GET', '/api/admin/queue', ({ req }) => {
  requireAdmin(req);
  const rows = db.prepare(`SELECT r.*, (SELECT COUNT(*) FROM reports WHERE rent_id=r.id) reports FROM rents r
    WHERE status='flagged' OR proof_status='pending' ORDER BY created_at DESC LIMIT 200`).all();
  const counts = db.prepare('SELECT status, COUNT(*) n FROM rents GROUP BY status').all();
  return {
    counts: Object.fromEntries(counts.map((c) => [c.status, c.n])),
    items: rows.map((r) => ({ ...publicRow(r), lat: r.lat, lng: r.lng, status: r.status, flag_reason: r.flag_reason,
      proof_status: r.proof_status, has_proof: !!r.proof_file, reports: r.reports })),
  };
});

route('GET', '/api/admin/proof/([\\w-]+)', ({ req, m }) => {
  requireAdmin(req);
  const r = db.prepare('SELECT proof_file FROM rents WHERE id=?').get(m[1]);
  if (!r?.proof_file) throw new HttpError(404, 'No proof');
  const ext = path.extname(r.proof_file).slice(1);
  const type = Object.entries(MIME_EXT).find(([, e]) => e === ext)[0];
  return { raw: fs.readFileSync(path.join(PROOFS, r.proof_file)), type };
});

route('POST', '/api/admin/rents/([\\w-]+)', ({ req, m, body }) => {
  requireAdmin(req);
  const r = db.prepare('SELECT * FROM rents WHERE id=?').get(m[1]);
  if (!r) throw new HttpError(404, 'Not found');
  const dropProof = () => r.proof_file && fs.rmSync(path.join(PROOFS, r.proof_file), { force: true });
  switch (body.action) {
    case 'approve': db.prepare(`UPDATE rents SET status='visible', flag_reason=NULL WHERE id=?`).run(r.id);
      db.prepare('DELETE FROM reports WHERE rent_id=?').run(r.id); break;
    case 'hide': db.prepare(`UPDATE rents SET status='hidden' WHERE id=?`).run(r.id); break;
    // Proof files are deleted right after review: we keep the verdict, not the document.
    case 'approve_proof': dropProof(); db.prepare(`UPDATE rents SET proof_status='approved', proof_file=NULL WHERE id=?`).run(r.id); break;
    case 'reject_proof': dropProof(); db.prepare(`UPDATE rents SET proof_status='rejected', proof_file=NULL WHERE id=?`).run(r.id); break;
    case 'delete': dropProof(); db.prepare('DELETE FROM rents WHERE id=?').run(r.id);
      db.prepare('DELETE FROM reports WHERE rent_id=?').run(r.id); break;
    default: bad('Unknown action');
  }
  return { ok: true };
});

route('GET', '/api/admin/export.csv', ({ req }) => {
  requireAdmin(req);
  const rows = db.prepare(`SELECT * FROM rents WHERE status='visible'`).all().map(publicRow);
  const cols = ['id', 'created_at', 'region', 'kecamatan', 'lat', 'lng', 'type', 'bedrooms', 'price', 'period', 'rent_monthly',
    'deposit_months', 'furnished', 'size_m2', 'includes', 'via_broker', 'broker_fee', 'move_in_year', 'trust'];
  const esc = (v) => (v == null ? '' : /[",\n]/.test(String(v)) ? `"${String(v).replace(/"/g, '""')}"` : String(v));
  return { raw: Buffer.from([cols.join(','), ...rows.map((r) => cols.map((c) => esc(Array.isArray(r[c]) ? r[c].join('|') : r[c])).join(','))].join('\n')), type: 'text/csv' };
});

// ---------- server ----------
const STATIC_TYPES = { '.json': 'application/json', '.html': 'text/html; charset=utf-8', '.js': 'text/javascript', '.css': 'text/css', '.svg': 'image/svg+xml', '.png': 'image/png', '.ico': 'image/x-icon' };

function readBody(req, limit = 10 * 1024 * 1024) {
  return new Promise((resolve, reject) => {
    let size = 0; const chunks = [];
    req.on('data', (c) => { size += c.length; if (size > limit) { reject(new HttpError(413, 'Payload too large')); req.destroy(); } else chunks.push(c); });
    req.on('end', () => {
      if (!chunks.length) return resolve({});
      try { resolve(JSON.parse(Buffer.concat(chunks).toString('utf8'))); } catch { reject(new HttpError(400, 'Invalid JSON')); }
    });
    req.on('error', reject);
  });
}

const server = http.createServer(async (req, res) => {
  const url = new URL(req.url, 'http://x');
  const headers = { 'X-Content-Type-Options': 'nosniff', 'Referrer-Policy': 'strict-origin-when-cross-origin' };
  try {
    if (url.pathname.startsWith('/api/')) {
      const r = routes.find((x) => x.method === req.method && x.re.test(url.pathname));
      if (!r) throw new HttpError(404, 'Not found');
      const body = req.method === 'POST' ? await readBody(req) : {};
      const out = await r.handler({ req, body, ip: clientIp(req), m: url.pathname.match(r.re), url });
      if (out?.raw) { res.writeHead(200, { ...headers, 'Content-Type': out.type, 'Cache-Control': 'no-store' }); return res.end(out.raw); }
      res.writeHead(200, { ...headers, 'Content-Type': 'application/json', 'Cache-Control': 'no-store' });
      return res.end(JSON.stringify(out));
    }
    if (req.method === 'GET') {
      const page = areaPages(url.pathname, siteUrl(req));
      if (page) { res.writeHead(200, { ...headers, 'Content-Type': page.type, 'Cache-Control': 'public, max-age=600' }); return res.end(page.body); }
    }
    const photo = /^\/photos\/([\w-]+\.jpg)$/.exec(url.pathname);
    if (photo) {
      const f = path.join(PHOTOS, photo[1]);
      if (!fs.existsSync(f)) throw new HttpError(404, 'Not found');
      res.writeHead(200, { ...headers, 'Content-Type': 'image/jpeg', 'Cache-Control': 'public, max-age=86400' });
      return fs.createReadStream(f).pipe(res);
    }
    let p = path.normalize(decodeURIComponent(url.pathname)).replace(/^([/\\])+/, '');
    if (!p || p.endsWith('/')) p += 'index.html';
    if (p === 'admin') p = 'admin.html';
    const file = path.join(PUBLIC, p);
    if (!file.startsWith(PUBLIC) || !fs.existsSync(file) || fs.statSync(file).isDirectory()) throw new HttpError(404, 'Not found');
    res.writeHead(200, { ...headers, 'Content-Type': STATIC_TYPES[path.extname(file)] || 'application/octet-stream' });
    fs.createReadStream(file).pipe(res);
  } catch (e) {
    const status = e.status || 500;
    if (status === 500) console.error(e);
    res.writeHead(status, { ...headers, 'Content-Type': 'application/json' });
    res.end(JSON.stringify({ error: status === 500 ? 'Server error' : e.message }));
  }
});

server.listen(PORT, () => {
  console.log(`Sewa Jakarta running on http://localhost:${PORT}`);
  if (!IS_PROD) console.log(`Admin panel: http://localhost:${PORT}/admin  (token: ${ADMIN_TOKEN})`);
  if (!env.GOOGLE_MAPS_API_KEY) console.log('No GOOGLE_MAPS_API_KEY set — falling back to OpenStreetMap tiles.');
  console.log(`Turnstile bot check: ${TURNSTILE ? 'ON' : 'off (set TURNSTILE_SITE_KEY + TURNSTILE_SECRET_KEY)'}`);
});
