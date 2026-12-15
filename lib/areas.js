// Server-rendered, Google-readable pages: /sewa (all areas) and /sewa/<kecamatan>.
// Each page shows real renter data for that kecamatan (or clearly-labelled published
// references while data is thin) and links into the live map.

const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
export const slugify = (name) => name.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '');
const rp = (n) => (n == null ? '—' : n >= 1e6 ? `Rp${(n / 1e6).toLocaleString('id', { maximumFractionDigits: 1 })} jt` : `Rp${Math.round(n / 1e3)} rb`);
const MONTHS = ['Januari', 'Februari', 'Maret', 'April', 'Mei', 'Juni', 'Juli', 'Agustus', 'September', 'Oktober', 'November', 'Desember'];
const today = () => { const d = new Date(); return `${d.getDate()} ${MONTHS[d.getMonth()]} ${d.getFullYear()}`; };

export function makeAreaPages({ db, CLEAN, LISTING_CLEAN, trimmed, percentile, REGIONS, KECAMATAN, TYPES, BENCHMARKS, distanceKm }) {
  const bySlug = new Map(KECAMATAN.map((k) => [slugify(k.name), k]));

  function statsFor(rows) {
    return Object.fromEntries(Object.keys(TYPES).map((t) => {
      const v = trimmed(rows.filter((r) => r.type === t).map((r) => r.rent_monthly));
      return [t, v.length ? { n: v.length, median: percentile(v, 0.5), p25: percentile(v, 0.25), p75: percentile(v, 0.75) } : { n: 0 }];
    }));
  }

  function layout({ title, description, canonical, body }) {
    return `<!doctype html><html lang="id"><head>
<meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1">
<title>${esc(title)}</title>
<meta name="description" content="${esc(description)}">
<link rel="canonical" href="${esc(canonical)}">
<meta property="og:title" content="${esc(title)}"><meta property="og:description" content="${esc(description)}">
<link rel="icon" href="data:image/svg+xml,<svg xmlns='http://www.w3.org/2000/svg' viewBox='0 0 100 100'><text y='.9em' font-size='90'>🏠</text></svg>">
<link rel="stylesheet" href="/app.css">
</head><body class="kelola area-page"><main class="kelola-wrap wide">
<header class="area-top"><a href="/" class="brand-link"><b>Sewa<span>Jakarta</span></b></a><a class="btn primary" href="/">Buka peta</a></header>
${body}
<footer class="small muted">Data dari penyewa yang membagikan sewanya secara anonim di <a href="/">sewajakarta.net</a>. Harga tahunan dibagi 12. Referensi publik ditandai jelas beserta sumbernya. Diperbarui ${today()}.</footer>
</main></body></html>`;
  }

  function areaPage(k, base) {
    const region = REGIONS[k.region];
    const rows = db.prepare(`SELECT type, rent_monthly, via_broker FROM rents WHERE ${CLEAN} AND kecamatan=?`).all(k.name);
    const cityRows = db.prepare(`SELECT type, rent_monthly FROM rents WHERE ${CLEAN} AND region=?`).all(k.region);
    const s = statsFor(rows), city = statsFor(cityRows);
    const avail = db.prepare(`SELECT COUNT(*) n FROM listings WHERE kind='owner' AND kecamatan=? AND ${LISTING_CLEAN}`).get(k.name).n;
    const seekers = db.prepare(`SELECT COUNT(*) n FROM listings WHERE kind='seeker' AND kecamatan=? AND ${LISTING_CLEAN}`).get(k.name).n;
    const known = rows.filter((r) => r.via_broker != null);
    const brokerPct = known.length >= 3 ? Math.round((known.filter((r) => r.via_broker === 1).length / known.length) * 100) : null;
    const refs = BENCHMARKS.filter((b) => (b.unit || 'month') === 'month' && (b.region === k.region || b.region === 'jakarta'));
    const near = KECAMATAN.filter((x) => x !== k).map((x) => ({ ...x, d: distanceKm(k.lat, k.lng, x.lat, x.lng) })).sort((a, b) => a.d - b.d).slice(0, 6);
    const mapLink = `/#kec=${encodeURIComponent(k.name)}`;

    const rowsHtml = Object.entries(TYPES).map(([t, info]) => {
      const a = s[t], c = city[t];
      const here = a.n ? `<b>${rp(a.median)}</b><span class="small muted">${a.n >= 4 ? `umumnya ${rp(a.p25)}–${rp(a.p75)} · ` : ''}${a.n} data</span>`
        : '<span class="muted">Belum ada data</span>';
      const cityCell = c.n ? `${rp(c.median)} <span class="small muted">(${c.n})</span>` : '<span class="muted">—</span>';
      return `<tr><th>${esc(info.label)}</th><td>${here}</td><td>${cityCell}</td></tr>`;
    }).join('');

    const kosMed = s.kos.n ? s.kos.median : null;
    const total = rows.length;
    const faq = [
      [`Berapa harga kos di ${k.name}?`, kosMed
        ? `Dari ${s.kos.n} data penyewa, median sewa kos di Kecamatan ${k.name} sekitar ${rp(kosMed)} per bulan.`
        : `Belum ada data kos dari penyewa di ${k.name}. ${city.kos.n ? `Sebagai gambaran, median kos di ${region.name} dari ${city.kos.n} data adalah ${rp(city.kos.median)} per bulan.` : 'Bantu jadi yang pertama mengisi lewat peta.'}`],
      [`Bagaimana tahu harga sewa di ${k.name} wajar atau kemahalan?`,
        `Pakai fitur “Cek harga wajar” di peta: pilih Kec. ${k.name}, jenis hunian, dan harga yang ditawarkan. Hasilnya dibandingkan dengan harga yang benar-benar dibayar penyewa lain, bukan harga iklan.`],
      [`Apakah bisa cari kos atau kontrakan di ${k.name} tanpa makelar?`,
        `Bisa. Pemilik memasang tempat langsung di peta (pin hijau) dan kamu menghubungi mereka lewat WhatsApp. ${avail ? `Saat ini ada ${avail} tempat tersedia di ${k.name}.` : `Kamu juga bisa pasang pin “Saya cari sewa” supaya pemilik di sekitar ${k.name} yang menghubungimu.`}`],
    ];

    const body = `
<nav class="crumbs small"><a href="/sewa">Harga sewa Jakarta</a> › <a href="/sewa#${k.region}">${esc(region.name)}</a> › ${esc(k.name)}</nav>
<h1>Harga sewa kos, kontrakan &amp; apartemen di ${esc(k.name)}, ${esc(region.name)}</h1>
<p class="lead">Berapa yang <b>benar-benar dibayar</b> penyewa di Kecamatan ${esc(k.name)} — bukan harga iklan atau harga makelar. ${total ? `Sejauh ini ada <b>${total}</b> data sewa dari penyewa di sini.` : 'Belum ada data dari penyewa di sini — jadilah yang pertama, 30 detik dan anonim.'}</p>
<div class="card">
  <table class="area-table"><thead><tr><th>Jenis</th><th>${esc(k.name)} (median/bulan)</th><th>${esc(region.name)}</th></tr></thead><tbody>${rowsHtml}</tbody></table>
  ${brokerPct != null ? `<p class="small"><b>${brokerPct}%</b> penyewa di ${esc(k.name)} mendapat tempatnya lewat makelar.</p>` : ''}
  <div class="row2"><a class="btn primary" href="${mapLink}">Lihat ${esc(k.name)} di peta</a><a class="btn" href="${mapLink}">+ Isi sewamu di sini</a></div>
</div>
${avail || seekers ? `<div class="card"><p>🟢 <b>${avail}</b> tempat tersedia langsung dari pemilik · 🔎 <b>${seekers}</b> orang sedang mencari sewa di ${esc(k.name)}.</p><a class="btn" href="${mapLink}">Lihat di peta</a></div>` : ''}
${refs.length ? `<div class="card"><h2>Referensi publik (${esc(region.name)})</h2><p class="small muted">Angka dari laporan/berita, bukan data penyewa di situs ini. Dipakai sebagai pembanding sampai data penyewa cukup.</p>
  <ul class="refs">${refs.map((r) => `<li><b>${esc(TYPES[r.type].label)}${r.region === 'jakarta' ? ' (DKI Jakarta)' : ''}:</b> ${r.low === r.high ? `rata-rata ${rp(r.low)}` : `${rp(r.low)}–${rp(r.high)}`}/bulan${r.basis === 'asking' ? ' (harga penawaran)' : ''} — <a href="${esc(r.url)}" rel="noopener nofollow" target="_blank">${esc(r.source)}</a>, ${esc(r.period)}</li>`).join('')}</ul></div>` : ''}
<div class="card faq"><h2>Pertanyaan umum</h2>${faq.map(([q, a]) => `<h3>${esc(q)}</h3><p>${esc(a)}</p>`).join('')}</div>
<div class="card"><h2>Kecamatan terdekat</h2><p class="chips">${near.map((x) => `<a class="chip" href="/sewa/${slugify(x.name)}">${esc(x.name)}</a>`).join('')}</p></div>`;

    return layout({
      title: `Harga Sewa Kos & Kontrakan di ${k.name}, ${region.name} — data asli penyewa | Sewa Jakarta`,
      description: kosMed
        ? `Median sewa kos di ${k.name}: ${rp(kosMed)}/bulan dari ${s.kos.n} data penyewa. Lihat harga kontrakan, apartemen & rumah, cek harga wajar, dan sewa langsung pemilik tanpa makelar.`
        : `Harga sewa kos, kontrakan, apartemen & rumah di ${k.name}, ${region.name}, dari penyewa langsung. Cek harga wajar dan cari tempat tanpa makelar. Gratis & anonim.`,
      canonical: `${base}/sewa/${slugify(k.name)}`,
      body,
    });
  }

  function indexPage(base) {
    const counts = new Map(db.prepare(`SELECT kecamatan, COUNT(*) n FROM rents WHERE ${CLEAN} GROUP BY kecamatan`).all().map((r) => [r.kecamatan, r.n]));
    const all = db.prepare(`SELECT region, type, rent_monthly FROM rents WHERE ${CLEAN}`).all();
    const body = `
<h1>Harga sewa di Jakarta per kecamatan</h1>
<p class="lead">Harga kos, kontrakan, apartemen, dan rumah yang <b>benar-benar dibayar</b> penyewa di 42 kecamatan DKI Jakarta. Dikumpulkan secara anonim, tanpa makelar. Total <b>${all.length}</b> data sewa.</p>
${Object.entries(REGIONS).map(([rk, r]) => {
    const st = statsFor(all.filter((x) => x.region === rk));
    return `<div class="card" id="${rk}"><h2>${esc(r.name)}</h2>
  <p class="small muted">${Object.entries(TYPES).map(([t, i]) => `${i.label}: <b>${st[t].n ? rp(st[t].median) : '—'}</b>`).join(' · ')}</p>
  <p class="chips">${KECAMATAN.filter((k) => k.region === rk).map((k) => `<a class="chip" href="/sewa/${slugify(k.name)}">${esc(k.name)}${counts.get(k.name) ? ` <span class="muted">(${counts.get(k.name)})</span>` : ''}</a>`).join('')}</p></div>`;
  }).join('')}`;
    return layout({
      title: 'Harga Sewa Kos, Kontrakan & Apartemen di Jakarta per Kecamatan — Sewa Jakarta',
      description: 'Harga sewa asli dari penyewa di 42 kecamatan Jakarta: kos, kontrakan, apartemen, rumah. Cek harga wajar dan sewa langsung pemilik tanpa makelar.',
      canonical: `${base}/sewa`,
      body,
    });
  }

  function sitemap(base) {
    const urls = ['/', '/sewa', ...KECAMATAN.map((k) => `/sewa/${slugify(k.name)}`)];
    return `<?xml version="1.0" encoding="UTF-8"?>\n<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">\n${urls.map((u) => `  <url><loc>${base}${u}</loc><changefreq>daily</changefreq></url>`).join('\n')}\n</urlset>\n`;
  }

  // Returns {type, body} for a handled path, null otherwise.
  return function handle(pathname, base) {
    if (pathname === '/robots.txt') return { type: 'text/plain; charset=utf-8', body: `User-agent: *\nDisallow: /api/\nDisallow: /kelola.html\nDisallow: /admin\nSitemap: ${base}/sitemap.xml\n` };
    if (pathname === '/sitemap.xml') return { type: 'application/xml; charset=utf-8', body: sitemap(base) };
    if (pathname === '/sewa' || pathname === '/sewa/') return { type: 'text/html; charset=utf-8', body: indexPage(base) };
    const m = /^\/sewa\/([a-z0-9-]+)\/?$/.exec(pathname);
    if (m && bySlug.has(m[1])) return { type: 'text/html; charset=utf-8', body: areaPage(bySlug.get(m[1]), base) };
    return null;
  };
}
