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

const ROOT = path.dirname(fileURLToPath(import.meta.url));
const PUBLIC = path.join(ROOT, 'public');
const DATA = process.env.DATA_DIR || process.env.RAILWAY_VOLUME_MOUNT_PATH || path.join(ROOT, 'data');
const PROOFS = path.join(DATA, 'proofs');
fs.mkdirSync(PROOFS, { recursive: true });

const env = process.env;
const PORT = Number(env.PORT || 3000);
const IS_PROD = env.NODE_ENV === 'production';
const SECRET = env.APP_SECRET || 'dev-secret-change-me';
const ADMIN_TOKEN = env.ADMIN_TOKEN || (IS_PROD ? '' : 'admin-dev');
const EMAIL_ENABLED = Boolean(env.RESEND_API_KEY && env.EMAIL_FROM);
// Cloudflare Turnstile bot check: active only when both keys are set.
const TURNSTILE = env.TURNSTILE_SITE_KEY && env.TURNSTILE_SECRET_KEY ? { site: env.TURNSTILE_SITE_KEY, secret: env.TURNSTILE_SECRET_KEY } : null;
if (IS_PROD) {
  const missing = [!env.APP_SECRET && 'APP_SECRET', !env.ADMIN_TOKEN && 'ADMIN_TOKEN',
    !env.RESEND_API_KEY && 'RESEND_API_KEY', !env.EMAIL_FROM && 'EMAIL_FROM'].filter(Boolean);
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
    trust: r.proof_status === 'approved' ? 'bukti' : r.verified ? 'email' : 'anonim', is_demo: !!r.is_demo,
  };
}

async function sendOtpEmail(to, code) {
  if (!EMAIL_ENABLED) {
    console.log(`[dev email] OTP for ${to}: ${code}`);
    return;
  }
  const res = await fetch('https://api.resend.com/emails', {
    method: 'POST',
    headers: { Authorization: `Bearer ${env.RESEND_API_KEY}`, 'Content-Type': 'application/json' },
    body: JSON.stringify({
      from: env.EMAIL_FROM, to,
      subject: `Kode verifikasi Sewa Jakarta: ${code}`,
      text: `Kode verifikasi kamu: ${code}\n\nBerlaku 15 menit. Abaikan email ini jika kamu tidak mengirim data sewa.\n\nEmail kamu tidak akan ditampilkan dan dihapus setelah verifikasi.`,
    }),
  });
  if (!res.ok) throw new Error(`Email send failed: ${res.status}`);
}

function issueOtp(id, email) {
  const code = String(crypto.randomInt(0, 1_000_000)).padStart(6, '0');
  db.prepare('UPDATE rents SET otp_hash=?, otp_expires=?, otp_attempts=0 WHERE id=?')
    .run(hmac(id + code), now() + 15 * 60_000, id);
  return sendOtpEmail(email, code).then(() => code);
}

// ---------- data quality ----------
// Pins anyone has reported are left out of all statistics, even while still visible.
const CLEAN = `status='visible' AND id NOT IN (SELECT rent_id FROM reports)`;
// Trim the extreme 10% at each end once there's enough data, so a few trolls barely move medians.
function trimmed(values) {
  const v = [...values].sort((a, b) => a - b);
  if (v.length < 10) return v;
  const k = Math.floor(v.length * 0.1);
  return v.slice(k, v.length - k);
}

// Outlier check against clean peers. Anonymous pins get a tighter band than email-verified ones.
function autoCheck(r) {
  const peers = db.prepare(`SELECT rent_monthly FROM rents WHERE ${CLEAN} AND type=? AND region=? AND bedrooms=? AND id<>?`)
    .all(r.type, r.region, r.bedrooms, r.id).map((x) => x.rent_monthly);
  if (peers.length >= 5) {
    const m = median(peers), f = r.verified ? 3 : 2.5;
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
  // Email is optional: without it the pin goes up instantly as "anonim"; with it, it earns the ✓ badge.
  const email = String(b.email || '').trim().toLowerCase();
  if (email) {
    if (!/^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/.test(email) || email.length > 200) bad('Email tidak valid');
    if (DISPOSABLE.has(email.split('@')[1])) bad('Gunakan email asli, bukan email sementara.');
  }
  const includes = (Array.isArray(b.includes) ? b.includes : []).filter((x) => INCLUDES.includes(x));
  return {
    region: loc.region, kecamatan: loc.name, lat, lng, type, bedrooms, price, period, rent_monthly,
    deposit_months: deposit, furnished: FURNISHED.includes(b.furnished) ? b.furnished : null,
    size_m2: size, includes: includes.join(',') || null, building: text(b.building, 80),
    note: text(b.note, 280), via_broker: b.via_broker === true || b.via_broker === '1' ? 1 : b.via_broker === false || b.via_broker === '0' ? 0 : null,
    broker_fee: brokerFee, move_in_year: year, email: email || null,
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
  emailMode: EMAIL_ENABLED ? 'email' : 'dev',
  turnstileSiteKey: TURNSTILE?.site || null,
  donateUrl: /^https:\/\//.test(env.DONATE_URL || '') ? env.DONATE_URL : null,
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
  const rows = db.prepare(`SELECT * FROM rents WHERE status='visible' ORDER BY created_at DESC LIMIT 5000`).all();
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
  if (recentIp >= 5) throw new HttpError(429, 'Terlalu banyak kiriman dari jaringan ini hari ini. Coba lagi besok.');
  // Same network posting the same type at the same spot again = duplicate.
  const mine = db.prepare(`SELECT lat, lng, type FROM rents WHERE ip_hash=? AND status<>'hidden' AND created_at>?`).all(ipHash, now() - 30 * DAY);
  if (mine.some((x) => x.type === d.type && distanceKm(x.lat, x.lng, d.lat, d.lng) < 0.05)) bad('Kamu sudah mengirim data untuk lokasi ini.');
  const emailHash = d.email ? hmac('email:' + d.email) : 'anon:' + ipHash;
  if (d.email) {
    const byEmail = db.prepare(`SELECT lat, lng, type FROM rents WHERE email_hash=? AND status<>'hidden'`).all(emailHash);
    if (byEmail.length >= 3) bad('Satu email maksimal 3 data sewa.');
    if (byEmail.some((x) => x.type === d.type && distanceKm(x.lat, x.lng, d.lat, d.lng) < 0.05)) bad('Kamu sudah mengirim data untuk lokasi ini.');
  }

  const id = newId();
  db.prepare(`INSERT INTO rents (id, created_at, region, kecamatan, lat, lng, type, bedrooms, price, period, rent_monthly,
    deposit_months, furnished, size_m2, includes, building, note, via_broker, broker_fee, move_in_year, email, email_hash, ip_hash, status, verified)
    VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,'unverified',?)`)
    .run(id, now(), d.region, d.kecamatan, d.lat, d.lng, d.type, d.bedrooms, d.price, d.period, d.rent_monthly,
      d.deposit_months, d.furnished, d.size_m2, d.includes, d.building, d.note, d.via_broker, d.broker_fee,
      d.move_in_year, d.email, emailHash, ipHash, d.email ? 1 : 0);
  if (d.email) {
    const code = await issueOtp(id, d.email);
    return { id, region: d.region, kecamatan: d.kecamatan, needsVerify: true, ...(EMAIL_ENABLED || IS_PROD ? {} : { devCode: code }) };
  }
  // Anonymous: goes live right away unless the outlier check holds it for review.
  const flag = autoCheck(db.prepare('SELECT * FROM rents WHERE id=?').get(id));
  const ownerToken = crypto.randomBytes(18).toString('base64url');
  db.prepare('UPDATE rents SET status=?, flag_reason=?, owner_token_hash=? WHERE id=?')
    .run(flag ? 'flagged' : 'visible', flag, hmac('owner:' + ownerToken), id);
  return { id, region: d.region, kecamatan: d.kecamatan, needsVerify: false, status: flag ? 'flagged' : 'visible', ownerToken };
});

route('POST', '/api/rents/([\\w-]+)/resend', async ({ m }) => {
  const r = db.prepare(`SELECT * FROM rents WHERE id=? AND status='unverified'`).get(m[1]);
  if (!r) throw new HttpError(404, 'Data tidak ditemukan');
  if (r.otp_expires && r.otp_expires - 14 * 60_000 > now()) throw new HttpError(429, 'Tunggu 1 menit sebelum kirim ulang.');
  const code = await issueOtp(r.id, r.email);
  return { ok: true, ...(EMAIL_ENABLED || IS_PROD ? {} : { devCode: code }) };
});

route('POST', '/api/rents/([\\w-]+)/verify', ({ m, body }) => {
  const r = db.prepare(`SELECT * FROM rents WHERE id=? AND status='unverified'`).get(m[1]);
  if (!r) throw new HttpError(404, 'Data tidak ditemukan atau sudah diverifikasi');
  if (r.otp_attempts >= 5) throw new HttpError(429, 'Terlalu banyak percobaan. Minta kode baru.');
  if (!r.otp_expires || r.otp_expires < now()) bad('Kode kedaluwarsa. Minta kode baru.');
  const ok = crypto.timingSafeEqual(Buffer.from(hmac(r.id + String(body.code || '').trim())), Buffer.from(r.otp_hash));
  if (!ok) {
    db.prepare('UPDATE rents SET otp_attempts=otp_attempts+1 WHERE id=?').run(r.id);
    bad('Kode salah');
  }
  const flag = autoCheck(r);
  const ownerToken = crypto.randomBytes(18).toString('base64url');
  db.prepare(`UPDATE rents SET status=?, flag_reason=?, email=NULL, otp_hash=NULL, otp_expires=NULL, owner_token_hash=? WHERE id=?`)
    .run(flag ? 'flagged' : 'visible', flag, hmac('owner:' + ownerToken), r.id);
  return { ok: true, status: flag ? 'flagged' : 'visible', ownerToken };
});

const MIME_EXT = { 'image/jpeg': 'jpg', 'image/png': 'png', 'image/webp': 'webp', 'application/pdf': 'pdf' };
route('POST', '/api/rents/([\\w-]+)/proof', ({ m, body }) => {
  const r = db.prepare('SELECT * FROM rents WHERE id=?').get(m[1]);
  if (!r || !r.owner_token_hash || hmac('owner:' + body.ownerToken) !== r.owner_token_hash) throw new HttpError(403, 'Tidak diizinkan');
  if (r.proof_status === 'approved') bad('Bukti sudah disetujui');
  const match = /^data:([\w/+.-]+);base64,(.+)$/s.exec(String(body.file || ''));
  if (!match || !MIME_EXT[match[1]]) bad('Unggah JPG, PNG, WEBP, atau PDF');
  const buf = Buffer.from(match[2], 'base64');
  if (buf.length > 4 * 1024 * 1024) bad('Maksimal 4 MB');
  const name = `${r.id}-${crypto.randomBytes(4).toString('hex')}.${MIME_EXT[match[1]]}`;
  if (r.proof_file) fs.rmSync(path.join(PROOFS, r.proof_file), { force: true });
  fs.writeFileSync(path.join(PROOFS, name), buf);
  db.prepare(`UPDATE rents SET proof_status='pending', proof_file=? WHERE id=?`).run(name, r.id);
  return { ok: true };
});

route('POST', '/api/rents/([\\w-]+)/report', ({ m, body, ip }) => {
  const r = db.prepare(`SELECT id, verified FROM rents WHERE id=? AND status='visible'`).get(m[1]);
  if (!r) throw new HttpError(404, 'Data tidak ditemukan');
  const ipHash = hmac('ip:' + ip);
  const todays = db.prepare('SELECT COUNT(*) n FROM reports WHERE ip_hash=? AND created_at>?').get(ipHash, now() - DAY).n;
  if (todays >= 10) throw new HttpError(429, 'Terlalu banyak laporan hari ini.'); // report-bomb guard
  db.prepare('INSERT OR IGNORE INTO reports VALUES (?,?,?,?)').run(r.id, ipHash, text(body.reason, 200), now());
  const n = db.prepare('SELECT COUNT(*) n FROM reports WHERE rent_id=?').get(r.id).n;
  // Anonymous pins are hidden after 2 distinct reporters, email-verified ones after 3.
  if (n >= (r.verified ? 3 : 2)) db.prepare(`UPDATE rents SET status='flagged', flag_reason=? WHERE id=?`).run(`${n} laporan komunitas`, r.id);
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
const STATIC_TYPES = { '.html': 'text/html; charset=utf-8', '.js': 'text/javascript', '.css': 'text/css', '.svg': 'image/svg+xml', '.png': 'image/png', '.ico': 'image/x-icon' };

function readBody(req, limit = 6 * 1024 * 1024) {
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
  console.log(`Email: ${EMAIL_ENABLED ? 'Resend' : 'DEV MODE (codes printed here + shown in the form)'}`);
  if (!IS_PROD) console.log(`Admin panel: http://localhost:${PORT}/admin  (token: ${ADMIN_TOKEN})`);
  if (!env.GOOGLE_MAPS_API_KEY) console.log('No GOOGLE_MAPS_API_KEY set — falling back to OpenStreetMap tiles.');
  console.log(`Turnstile bot check: ${TURNSTILE ? 'ON' : 'off (set TURNSTILE_SITE_KEY + TURNSTILE_SECRET_KEY)'}`);
});
