// Seeds clearly-labelled DEMO pins so you can see the UI before real data arrives.
// Demo rows are flagged is_demo=1, shown with a "DEMO" badge, and removed with `npm run unseed:demo`.
// Never launch publicly with demo data still in the database.
import { DatabaseSync } from 'node:sqlite';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import crypto from 'node:crypto';
import { KECAMATAN } from '../lib/kecamatan.js';

const ROOT = path.join(path.dirname(fileURLToPath(import.meta.url)), '..');
const DATA = process.env.DATA_DIR || process.env.RAILWAY_VOLUME_MOUNT_PATH || path.join(ROOT, 'data');
const db = new DatabaseSync(path.join(DATA, 'sewa.db'));

if (process.argv[2] === 'clear') {
  const n = db.prepare('DELETE FROM rents WHERE is_demo=1').run().changes;
  console.log(`Removed ${n} demo rows.`);
  process.exit(0);
}

// Rough monthly price bands (IDR) per type, scaled by a region factor. Illustrative only.
const BASE = { kos: [900e3, 3.5e6], kontrakan: [1.2e6, 4e6], apartemen: [3.5e6, 15e6], rumah: [4e6, 25e6] };
const FACTOR = { pusat: 1.25, selatan: 1.35, barat: 1.0, utara: 1.05, timur: 0.85 };
let seed = 42;
const rnd = () => ((seed = (seed * 16807) % 2147483647) / 2147483647);
const pick = (a) => a[Math.floor(rnd() * a.length)];
const ins = db.prepare(`INSERT INTO rents (id, created_at, region, kecamatan, lat, lng, type, bedrooms, price, period, rent_monthly,
  deposit_months, furnished, includes, via_broker, broker_fee, move_in_year, email_hash, ip_hash, status, is_demo, note)
  VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,'demo','demo','visible',1,'Data contoh (DEMO)')`);
let n = 0;
for (const k of KECAMATAN) {
  for (let i = 0; i < 3; i++) {
    const type = pick(['kos', 'kos', 'kontrakan', 'apartemen', 'rumah']);
    const [lo, hi] = BASE[type];
    const monthly = Math.round(((lo + rnd() * (hi - lo)) * FACTOR[k.region]) / 50e3) * 50e3;
    const yearly = type === 'kontrakan' && rnd() < 0.5;
    const broker = rnd() < 0.35;
    ins.run(crypto.randomBytes(6).toString('base64url'), Date.now() - Math.floor(rnd() * 200) * 86400000,
      k.region, k.name, k.lat + (rnd() - 0.5) * 0.02, k.lng + (rnd() - 0.5) * 0.02, type,
      type === 'kos' ? 1 : 1 + Math.floor(rnd() * 3), yearly ? monthly * 12 : monthly, yearly ? 'tahun' : 'bulan', monthly,
      type === 'kos' ? 1 : pick([1, 2, 3]), pick(['kosongan', 'semi', 'full']),
      type === 'kos' ? 'listrik,air,wifi' : pick(['air', null, 'kebersihan']),
      broker ? 1 : 0, broker ? Math.round(monthly * 0.5 / 50e3) * 50e3 : null, 2026);
    n++;
  }
}
console.log(`Inserted ${n} DEMO rows.`);
