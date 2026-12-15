// Sewa Jakarta front-end. Google Maps when a key is configured, Leaflet/OSM otherwise.
const $ = (s, el = document) => el.querySelector(s);
const $$ = (s, el = document) => [...el.querySelectorAll(s)];
const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const rp = (n) => n == null ? '—' : n >= 1e6 ? `Rp${(n / 1e6).toLocaleString('id', { maximumFractionDigits: 1 })} jt` : `Rp${Math.round(n / 1e3)} rb`;
const rpShort = (n) => n >= 1e6 ? `${(n / 1e6).toLocaleString('id', { maximumFractionDigits: 1 })}jt` : `${Math.round(n / 1e3)}rb`;
const rpFull = (n) => `Rp${Number(n).toLocaleString('id')}`;
const digits = (s) => String(s || '').replace(/\D/g, '');
const median = (v) => { if (!v.length) return null; const s = [...v].sort((a, b) => a - b); return s[s.length >> 1]; };
const ago = (t) => { const d = Math.floor((Date.now() - t) / 864e5); return d < 1 ? 'hari ini' : d < 31 ? `${d} hari lalu` : d < 365 ? `${Math.floor(d / 30)} bulan lalu` : `${Math.floor(d / 365)} tahun lalu`; };

const JAKARTA = { lat: -6.2088, lng: 106.8456 };
const TYPE_COLORS = { kos: '#e4572e', kontrakan: '#d98a00', apartemen: '#2e6fab', rumah: '#1f8a4c' };
const FURN = { kosongan: 'Kosongan', semi: 'Semi-furnished', full: 'Full-furnished' };
const INC = { listrik: 'Listrik', air: 'Air', wifi: 'WiFi', ac: 'AC', kebersihan: 'IPL/kebersihan', parkir: 'Parkir' };
const bedShort = (r) => r.type === 'kos' ? 'Kos' : r.bedrooms === 0 ? 'Studio' : `${r.bedrooms}KT`;

const OWN_KEY = 'sewajakarta.owned';
const owned = () => { try { return JSON.parse(localStorage.getItem(OWN_KEY) || '{}'); } catch { return {}; } };
const saveOwned = (id, token) => { const o = owned(); o[id] = token; localStorage.setItem(OWN_KEY, JSON.stringify(o)); };
const dropOwned = (id) => { const o = owned(); delete o[id]; localStorage.setItem(OWN_KEY, JSON.stringify(o)); };

const state = {
  cfg: null, rents: [], stats: {}, refs: [], pick: null, pickMode: false,
  f: { region: '', types: new Set(), bed: '', max: 0, direct: false },
};

async function api(path, opts = {}) {
  const res = await fetch(path, { ...opts, headers: { 'Content-Type': 'application/json', ...(opts.headers || {}) } });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(data.error || `HTTP ${res.status}`);
  return data;
}

// ---------- map adapters ----------
// Both adapters expose: label(lat,lng,html,onClick), clear, popup(lat,lng,html), closePopup, onClick,
// onZoom, zoom, setView, fit, setPick, clearPick, setCursor.
function loadScript(src) {
  return new Promise((ok, fail) => { const s = document.createElement('script'); s.src = src; s.onload = ok; s.onerror = fail; document.head.append(s); });
}

async function googleAdapter(el, key) {
  await new Promise((ok, fail) => {
    window.__gmReady = ok;
    loadScript(`https://maps.googleapis.com/maps/api/js?key=${encodeURIComponent(key)}&callback=__gmReady&v=weekly&language=id&region=ID`).catch(fail);
  });
  const g = google.maps;
  const map = new g.Map(el, {
    center: JAKARTA, zoom: 12, mapTypeControl: false, streetViewControl: false, fullscreenControl: false, clickableIcons: false,
    zoomControlOptions: { position: g.ControlPosition.RIGHT_BOTTOM }, gestureHandling: 'greedy',
    restriction: { latLngBounds: { north: -5.95, south: -6.5, west: 106.5, east: 107.15 }, strictBounds: false },
  });
  class Label extends g.OverlayView {
    constructor(pos, html, onClick) { super(); this.pos = pos; this.html = html; this.cb = onClick; }
    onAdd() {
      this.div = document.createElement('div'); this.div.className = 'gm-label'; this.div.innerHTML = this.html;
      this.div.addEventListener('click', (e) => { e.stopPropagation(); this.cb?.(); });
      this.getPanes().overlayMouseTarget.append(this.div);
    }
    draw() { const p = this.getProjection().fromLatLngToDivPixel(this.pos); if (p) { this.div.style.left = p.x + 'px'; this.div.style.top = p.y + 'px'; } }
    onRemove() { this.div?.remove(); }
  }
  const info = new g.InfoWindow();
  let infoOpen = false; info.addListener('closeclick', () => { infoOpen = false; });
  let labels = [], pickMarker = null;
  return {
    clear() { labels.forEach((l) => l.setMap(null)); labels = []; },
    label(lat, lng, html, onClick) { const l = new Label(new g.LatLng(lat, lng), html, onClick); l.setMap(map); labels.push(l); },
    popup(lat, lng, html) { info.setContent(html); info.setPosition({ lat, lng }); info.open({ map }); infoOpen = true; },
    closePopup() { info.close(); infoOpen = false; },
    onClick(cb) { map.addListener('click', (e) => { if (infoOpen) { info.close(); infoOpen = false; return; } cb(e.latLng.lat(), e.latLng.lng()); }); },
    onZoom(cb) { map.addListener('idle', cb); },
    zoom() { return map.getZoom(); },
    setView(lat, lng, z) { map.setCenter({ lat, lng }); map.setZoom(z); },
    fit(points) { if (!points.length) return; const b = new g.LatLngBounds(); points.forEach((p) => b.extend(p)); map.fitBounds(b, 60); },
    setPick(lat, lng) { if (!pickMarker) pickMarker = new g.Marker({ map }); pickMarker.setPosition({ lat, lng }); pickMarker.setMap(map); },
    clearPick() { pickMarker?.setMap(null); },
    setCursor(c) { map.setOptions({ draggableCursor: c || null }); },
  };
}

async function leafletAdapter(el) {
  const css = document.createElement('link'); css.rel = 'stylesheet'; css.href = 'https://unpkg.com/leaflet@1.9.4/dist/leaflet.css'; document.head.append(css);
  await loadScript('https://unpkg.com/leaflet@1.9.4/dist/leaflet.js');
  const map = L.map(el, { zoomControl: false }).setView([JAKARTA.lat, JAKARTA.lng], 12);
  L.control.zoom({ position: 'bottomright' }).addTo(map);
  L.tileLayer('https://{s}.tile.openstreetmap.org/{z}/{x}/{y}.png', { maxZoom: 19, attribution: '&copy; OpenStreetMap' }).addTo(map);
  const layer = L.layerGroup().addTo(map);
  let pickMarker = null, lastClose = 0;
  map.on('popupclose', () => { lastClose = Date.now(); });
  return {
    clear() { layer.clearLayers(); },
    label(lat, lng, html, onClick) {
      const m = L.marker([lat, lng], { icon: L.divIcon({ className: 'lf-label', html, iconSize: null }), riseOnHover: true }).addTo(layer);
      if (onClick) m.on('click', onClick);
    },
    popup(lat, lng, html) { L.popup({ maxWidth: 320, minWidth: 250, autoPanPaddingTopLeft: [10, 120] }).setLatLng([lat, lng]).setContent(html).openOn(map); },
    closePopup() { map.closePopup(); },
    onClick(cb) { map.on('click', (e) => { if (Date.now() - lastClose < 350) return; cb(e.latlng.lat, e.latlng.lng); }); },
    onZoom(cb) { map.on('zoomend', cb); },
    zoom() { return map.getZoom(); },
    setView(lat, lng, z) { map.setView([lat, lng], z); },
    fit(points) { if (points.length) map.fitBounds(points.map((p) => [p.lat, p.lng]), { padding: [60, 60], maxZoom: 16 }); },
    setPick(lat, lng) { if (!pickMarker) pickMarker = L.marker([lat, lng]); pickMarker.setLatLng([lat, lng]).addTo(map); },
    clearPick() { pickMarker?.remove(); },
    setCursor(c) { el.style.cursor = c; },
  };
}

// ---------- region lookup (mirrors server lib/kecamatan.js) ----------
function locate(lat, lng) {
  if (lat < -6.38 || lat > -6.08 || lng < 106.68 || lng > 106.99) return null;
  const R = 6371, rad = (d) => d * Math.PI / 180;
  let best = null;
  for (const k of state.cfg.kecamatan) {
    const dLat = rad(k.lat - lat), dLng = rad(k.lng - lng);
    const h = Math.sin(dLat / 2) ** 2 + Math.cos(rad(lat)) * Math.cos(rad(k.lat)) * Math.sin(dLng / 2) ** 2;
    const d = 2 * R * Math.asin(Math.sqrt(h));
    if (!best || d < best.d) best = { ...k, d };
  }
  return best && best.d <= 4.5 ? best : null;
}

// ---------- filters ----------
function filtered() {
  const f = state.f;
  return state.rents.filter((r) =>
    (!f.region || r.region === f.region) &&
    (!f.types.size || f.types.has(r.type)) &&
    (f.bed === '' || (f.bed === '3' ? r.bedrooms >= 3 : r.bedrooms === +f.bed)) &&
    (!f.max || r.rent_monthly <= f.max) &&
    (!f.direct || r.via_broker === 0));
}
const filterActive = () => !!(state.f.region || state.f.types.size || state.f.bed !== '' || state.f.max || state.f.direct);

function renderFilterChips() {
  const f = state.f;
  const chip = (on, attrs, label, color) => `<button type="button" class="chip ${on ? 'on' : ''}" ${attrs}>${color ? `<span class="dot" style="background:${color}"></span>` : ''}${label}</button>`;
  $('#region-chips').innerHTML = chip(!f.region, 'data-f-region=""', 'Semua') +
    Object.entries(state.cfg.regions).map(([k, v]) => chip(f.region === k, `data-f-region="${k}"`, v.name.replace('Jakarta ', ''), v.color)).join('');
  $('#type-chips').innerHTML = Object.entries(state.cfg.types).map(([k, n]) => chip(f.types.has(k), `data-f-type="${k}"`, n, TYPE_COLORS[k])).join('');
  $('#bed-chips').innerHTML = [['', 'Semua'], ['0', 'Studio'], ['1', '1'], ['2', '2'], ['3', '3+']].map(([v, n]) => chip(f.bed === v, `data-f-bed="${v}"`, n)).join('');
  $('#max-chips').innerHTML = [[0, 'Semua'], [1.5e6, '≤ 1,5 jt'], [3e6, '≤ 3 jt'], [5e6, '≤ 5 jt'], [10e6, '≤ 10 jt'], [20e6, '≤ 20 jt']]
    .map(([v, n]) => chip(f.max === v, `data-f-max="${v}"`, n)).join('');
  $('#f-direct').checked = f.direct;
  const n = filtered().length;
  $('#filter-apply').textContent = `Tampilkan ${n.toLocaleString('id')} sewa`;
  $('#filter-dot').hidden = !filterActive();
}

// ---------- pins ----------
function pinHtml(r) {
  const cls = ['pin', r.unusual ? 'odd' : '', owned()[r.id] ? 'mine' : ''].join(' ');
  return `<div class="${cls}" style="--c:${TYPE_COLORS[r.type]}">${r.reports ? `<i class="rep">${r.reports} laporan</i>` : ''}<b>${bedShort(r)}</b> ${rpShort(r.rent_monthly)}</div>`;
}

function popupHtml(r) {
  const t = state.cfg.types[r.type];
  const bed = r.type === 'kos' ? '' : r.bedrooms === 0 ? ' · Studio' : ` · ${r.bedrooms} kamar`;
  const facts = [
    ['Makelar', r.via_broker === 1 ? `Ya${r.broker_fee ? ` (fee ${rp(r.broker_fee)})` : ''}` : r.via_broker === 0 ? 'Tidak, langsung' : 'Tidak diisi'],
    ['Deposit', r.deposit_months != null ? `${r.deposit_months} bulan` : '—'],
    ['Furnitur', r.furnished ? FURN[r.furnished] : '—'],
    ['Luas', r.size_m2 ? `${r.size_m2} m²` : '—'],
  ];
  const badges = [
    r.is_demo ? '<span class="badge demo">DEMO</span>' : '',
    r.unusual ? '<span class="badge unusual">Harga tidak biasa — tidak dihitung</span>' : '',
    r.reports ? `<span class="badge rep">${r.reports} laporan</span>` : '',
  ].join('');
  const mine = owned()[r.id];
  return `<div class="pop">
    <div class="price">${rp(r.rent_monthly)} <small>/ bulan</small></div>
    <div class="meta">Sewa yang dibayar di sini · ${esc(t)}${bed}${r.period === 'tahun' ? ` · ${rpFull(r.price)}/tahun` : ''}</div>
    <div class="meta">${r.building ? `${esc(r.building)} · ` : ''}Kec. ${esc(r.kecamatan)}, ${esc(state.cfg.regions[r.region].name)}</div>
    ${badges ? `<div class="badges">${badges}</div>` : ''}
    <p class="why">Orang ini membagikan sewanya untuk transparansi — <b>bukan iklan</b>.</p>
    <div class="facts2">${facts.map(([k, v]) => `<span>${k}</span><b>${esc(v)}</b>`).join('')}</div>
    ${r.includes.length ? `<div class="meta small">Termasuk: ${r.includes.map((x) => esc(INC[x] || x)).join(', ')}</div>` : ''}
    ${r.note ? `<div class="note">“${esc(r.note)}”</div>` : ''}
    <div class="acts">
      <a class="act" href="https://www.google.com/maps/dir/?api=1&destination=${r.lat},${r.lng}" target="_blank" rel="noopener">Rute</a>
      <a class="act" href="#" data-share="${esc(r.id)}">Bagikan</a>
    </div>
    <div class="foot"><span>Dipin ${ago(r.created_at)}</span>
      ${mine ? `<a href="#" class="own" data-delete="${esc(r.id)}">Hapus pin saya</a>` : `<a href="#" data-report="${esc(r.id)}">Laporkan</a>`}</div>
  </div>`;
}

function render(fit = false) {
  const list = filtered();
  state.map.clear();
  const z = state.map.zoom();
  if (z >= 15 || list.length < 40) {
    for (const r of list) state.map.label(r.lat, r.lng, pinHtml(r), () => openPin(r));
  } else {
    // Group pins that would overlap into "N sewa" bubbles; tap to zoom in.
    const deg = (360 / (256 * 2 ** z)) * 96;
    const cells = new Map();
    for (const r of list) {
      const k = `${Math.floor(r.lng / deg)}:${Math.floor(r.lat / deg)}`;
      (cells.get(k) || cells.set(k, []).get(k)).push(r);
    }
    for (const g of cells.values()) {
      if (g.length === 1) { const r = g[0]; state.map.label(r.lat, r.lng, pinHtml(r), () => openPin(r)); continue; }
      const lat = g.reduce((a, r) => a + r.lat, 0) / g.length, lng = g.reduce((a, r) => a + r.lng, 0) / g.length;
      const med = median(g.filter((r) => !r.unusual).map((r) => r.rent_monthly));
      state.map.label(lat, lng, `<div class="cluster"><b>${g.length} sewa</b>${med ? `<span>median ${rpShort(med)}</span>` : ''}</div>`,
        () => state.map.setView(lat, lng, Math.min(z + 2, 17)));
    }
  }
  $('#pin-count').textContent = filterActive()
    ? `${list.length.toLocaleString('id')} dari ${state.rents.length.toLocaleString('id')} sewa (filter aktif)`
    : `${state.rents.length.toLocaleString('id')} sewa dipetakan`;
  if (fit && list.length) state.map.fit(list);
}

function openPin(r) { state.map.popup(r.lat, r.lng, popupHtml(r)); }

// What a tap on an empty spot shows: the area's numbers, plus "pin your rent here".
function spotHtml(lat, lng, loc) {
  const near = state.rents.filter((r) => r.kecamatan === loc.name && !r.unusual && !r.reports);
  const rows = Object.entries(state.cfg.types).map(([k, n]) => {
    const v = near.filter((r) => r.type === k).map((r) => r.rent_monthly);
    return v.length ? `<span>${n}</span><b>${rp(median(v))} <small>(${v.length})</small></b>` : '';
  }).join('');
  return `<div class="pop spot">
    <div class="title">📍 Kec. ${esc(loc.name)}</div>
    <div class="meta">${esc(state.cfg.regions[loc.region].name)}</div>
    ${rows ? `<div class="facts2">${rows}</div><div class="meta small">Median sewa/bulan (jumlah data)</div>` : '<p class="why">Belum ada data di kecamatan ini. Jadi yang pertama!</p>'}
    <button class="btn primary wide" data-pin-here="${lat},${lng}">+ Pin sewa yang kamu bayar di sini</button>
    <button class="btn wide" data-check-here="${esc(loc.name)}">Cek harga wajar di area ini</button>
  </div>`;
}

// ---------- stats / info ----------
function renderStats() {
  $('#stats').innerHTML = Object.entries(state.cfg.regions).map(([k, v]) => {
    const s = state.stats[k]; if (!s) return '';
    const rows = Object.entries(s.byType).map(([t, x]) => `<span>${state.cfg.types[t]}: <b>${x.median ? rp(x.median) : '—'}</b></span>`).join('');
    return `<button type="button" class="stat" data-goto-region="${k}"><span class="name"><span class="dot" style="background:${v.color}"></span>${v.name}</span>
      <span class="muted small">${s.count} data</span><span class="rows">${rows}</span></button>`;
  }).join('');
  const known = state.rents.filter((r) => r.via_broker != null);
  if (known.length < 3) { $('#broker-box').innerHTML = ''; return; }
  const viaBroker = known.filter((r) => r.via_broker === 1);
  const medFee = median(viaBroker.map((r) => r.broker_fee).filter(Boolean));
  $('#broker-box').innerHTML = `<div class="broker"><b>${Math.round(viaBroker.length / known.length * 100)}%</b> penyewa di peta dapat tempatnya lewat makelar.
    ${medFee ? `<br>Median fee makelar: <b>${rp(medFee)}</b>.` : ''}</div>`;
}

function renderCounters() {
  const t = state.stats._totals; if (!t) return;
  const big = (n) => n >= 1e9 ? `Rp${(n / 1e9).toLocaleString('id', { maximumFractionDigits: 1 })} M` : rp(n);
  $('#counters').innerHTML = `<div><b>${t.count.toLocaleString('id')}</b>sewa asli dipetakan</div>
    <div><b>${big(t.monthlySum)}</b>sewa per bulan di peta</div>
    <div><b>${t.kecamatan ?? '—'}</b>kecamatan tercakup</div>
    <div><b>${t.directPct == null ? '—' : t.directPct + '%'}</b>langsung pemilik</div>
    <div><b>Rp0</b>biaya, selamanya</div>
    <div><b>0</b>login / email</div>`;
}

function renderRefs() {
  const refs = state.refs || [];
  $('#ref-box').hidden = !refs.length;
  const area = (r) => r.area || (r.region === 'jakarta' ? 'DKI Jakarta' : state.cfg.regions[r.region]?.name);
  $('#ref-list').innerHTML = refs.map((r) => `<div class="ref-item"><b>${esc(state.cfg.types[r.type])} · ${esc(area(r))}</b>
    ${r.unit === 'm2' ? `${rp(r.low)}/m²/bulan` : `${r.high !== r.low ? `${rp(r.low)} – ${rp(r.high)}` : `rata-rata ${rp(r.low)}`}/bulan`}${r.basis === 'asking' ? ' <span class="muted">(harga penawaran)</span>' : ''}<br>
    <a href="${esc(r.url)}" target="_blank" rel="noopener">${esc(r.source)} · ${esc(r.period)}</a></div>`).join('');
}

async function refresh(fit = false) {
  [state.rents, state.stats, state.refs] = await Promise.all([api('/api/rents'), api('/api/stats'), api('/api/benchmarks').catch(() => [])]);
  renderRefs(); renderCounters(); renderStats();
  $('#demo-banner').hidden = !(state.rents.length && state.rents.every((r) => r.is_demo));
  render(fit);
}

// ---------- share ----------
const siteUrl = () => location.origin + '/';
const waLink = (text) => `https://wa.me/?text=${encodeURIComponent(text)}`;
const SHARE_TEXT = 'Cek berapa sih harga sewa asli di Jakarta — dari penyewa langsung, bukan makelar. Tambahin sewamu juga (anonim): ';

async function sharePin(id) {
  const r = state.rents.find((x) => x.id === id); if (!r) return;
  const url = `${siteUrl()}#pin=${id}`;
  const text = `${state.cfg.types[r.type]} di Kec. ${r.kecamatan}: ${rp(r.rent_monthly)}/bulan (data penyewa, Sewa Jakarta)`;
  if (navigator.share) { try { await navigator.share({ title: 'Sewa Jakarta', text, url }); return; } catch { return; } }
  window.open(waLink(`${text} ${url}`), '_blank', 'noopener');
}

// ---------- submission flow ----------
const dlgAdd = $('#dlg-add'), form = $('#form-add');
function showStep(name) { $$('.step', form).forEach((s) => (s.hidden = s.dataset.step !== name)); }

function startPick() {
  state.pickMode = true; $('#pick-hint').hidden = false; state.map.setCursor('crosshair'); state.map.closePopup();
  if (dlgAdd.open) dlgAdd.close();
}
function endPick() { state.pickMode = false; $('#pick-hint').hidden = true; state.map.setCursor(''); }

function openForm(lat, lng) {
  const loc = locate(lat, lng);
  if (!loc) { alert('Titik ini di luar DKI Jakarta (Pusat, Utara, Barat, Selatan, Timur). Coba titik lain.'); return false; }
  state.pick = { lat, lng, loc };
  state.map.closePopup(); state.map.setPick(lat, lng); endPick();
  $('#loc-label').textContent = `📍 Kec. ${loc.name}, ${state.cfg.regions[loc.region].name}`;
  showStep('form'); $('#add-error').textContent = '';
  dlgAdd.showModal();
  mountTurnstile().catch(() => {});
  return true;
}

function onMapClick(lat, lng) {
  if (state.pickMode) { openForm(lat, lng); return; }
  const loc = locate(lat, lng);
  if (!loc) return;
  state.map.popup(lat, lng, spotHtml(lat, lng, loc));
}

form.addEventListener('submit', async (e) => {
  e.preventDefault();
  const fd = new FormData(form);
  const err = (m) => { $('#add-error').textContent = m; };
  if (!fd.get('type')) return err('Pilih jenis hunian.');
  if (!digits(fd.get('price'))) return err('Isi harga sewa.');
  const body = Object.fromEntries([...fd.entries()].filter(([k]) => k !== 'includes'));
  body.includes = fd.getAll('includes');
  body.price = digits(body.price); body.broker_fee = digits(body.broker_fee);
  Object.assign(body, { lat: state.pick.lat, lng: state.pick.lng, turnstile: turnstileToken });
  const btn = $('button[type=submit]', form); btn.disabled = true; err('');
  try {
    const r = await api('/api/rents', { method: 'POST', body: JSON.stringify(body) });
    saveOwned(r.id, r.ownerToken);
    $('#done-msg').textContent = `Sewamu sudah tampil di peta${r.unusual ? ' (dengan label “harga tidak biasa” karena jauh dari rata-rata area)' : ''}. Makin banyak yang berbagi, makin susah makelar menggoreng harga. Kamu bisa menghapus pinmu kapan saja dari HP/laptop ini.`;
    showStep('done'); state.map.clearPick(); refresh();
  } catch (e2) { err(e2.message); if (turnstileId !== null) { window.turnstile.reset(turnstileId); turnstileToken = null; } }
  finally { btn.disabled = false; }
});

function resetForm() { form.reset(); $('.broker-fee').hidden = true; $('details.more', form).open = false; }

// ---------- place search ----------
let searchResults = [];
function closeResults() { $('#search-results').hidden = true; }

async function runSearch() {
  const q = $('#search-q').value.trim();
  const list = $('#search-results');
  if (q.length < 3) { list.innerHTML = '<li class="note">Ketik minimal 3 huruf, lalu Enter.</li>'; list.hidden = false; return; }
  list.innerHTML = '<li class="note">Mencari…</li>'; list.hidden = false;
  try {
    searchResults = await api(`/api/geocode?q=${encodeURIComponent(q)}`);
    list.innerHTML = searchResults.length
      ? searchResults.map((r, i) => `<li tabindex="0" data-result="${i}"><b>${esc(r.name)}</b><span>${esc(r.address)}</span></li>`).join('')
        + '<li class="attrib">Data lokasi © OpenStreetMap</li>'
      : '<li class="note">Tidak ditemukan di DKI Jakarta. Coba nama gedung, jalan, atau kelurahan lain, atau ketuk langsung di peta.</li>';
  } catch (e) { list.innerHTML = `<li class="note">${esc(e.message)}</li>`; }
}

// Use the place name as the building name, unless it's just a street or the user typed one.
function prefillBuilding(r) {
  if (dlgAdd.open && !form.building.value && !/^(jalan|jl\.?|gang|gg\.?)\s/i.test(r.name)) form.building.value = r.name.slice(0, 80);
}

function chooseResult(i) {
  const r = searchResults[i]; if (!r) return;
  closeResults(); $('#search-q').value = r.name; $('#search-q').blur();
  if (state.pickMode) { if (openForm(r.lat, r.lng)) prefillBuilding(r); return; }
  state.map.setView(r.lat, r.lng, 16);
  const loc = locate(r.lat, r.lng);
  if (loc) setTimeout(() => { state.map.popup(r.lat, r.lng, spotHtml(r.lat, r.lng, loc).replace('📍 Kec.', `📍 ${esc(r.name)}<br><small>Kec.</small>`)); state.lastSearch = r; }, 50);
}

// ---------- fair-rent checker ----------
const VERDICT = {
  murah: ['Di bawah rata-rata 👍', 'Lebih murah dari kebanyakan sewa serupa.'],
  wajar: ['Wajar', 'Sesuai kisaran umum untuk hunian serupa.'],
  tinggi: ['Agak tinggi', 'Lebih mahal dari kebanyakan. Coba tawar, atau tanya apa saja yang sudah termasuk.'],
  mahal: ['Mahal ⚠️', 'Jauh di atas kebanyakan sewa serupa. Tanyakan alasannya sebelum setuju.'],
};

function fillKecamatan() {
  const sel = $('#check-kec');
  if (sel.options.length) return;
  sel.innerHTML = '<option value="">Pilih kecamatan…</option>' + Object.entries(state.cfg.regions).map(([k, r]) =>
    `<optgroup label="${esc(r.name)}">${state.cfg.kecamatan.filter((x) => x.region === k)
      .map((x) => `<option value="${esc(x.name)}">${esc(x.name)}</option>`).join('')}</optgroup>`).join('');
}

function openCheck(kec) {
  fillKecamatan(); if (kec) $('#check-kec').value = kec;
  $('#check-result').hidden = true; $('#check-error').textContent = '';
  state.map.closePopup(); $('#dlg-check').showModal();
}

function renderCheck(r) {
  const box = $('#check-result'); box.hidden = false;
  const what = `${state.cfg.types[r.type]}${r.type === 'kos' ? '' : ` · ${r.bedrooms === '0' ? 'studio' : r.bedrooms + ' KT'}`}`;
  const share = '<button type="button" class="btn wide" id="check-share">+ Bagikan harga sewamu juga</button>';
  if (r.source === 'none') {
    box.innerHTML = `<div class="verdict">Belum cukup data</div>
      <p class="small">Baru ada ${r.n} data ${esc(what)} di seluruh Jakarta. Kami butuh minimal ${r.needed} data serupa sebelum bisa menilai, supaya satu data aneh tidak menentukan harga “wajar”.</p>
      <p class="small">Bantu lengkapi: bagikan harga sewamu (anonim, 30 detik).</p>${share}`;
    return;
  }
  if (r.source === 'benchmark') {
    const refArea = esc(r.ref.area || state.cfg.regions[r.ref.region]?.name || 'DKI Jakarta');
    const src = `Sumber: <a href="${esc(r.ref.url)}" target="_blank" rel="noopener">${esc(r.ref.source)}</a>, ${esc(r.ref.period)}${r.ref.basis === 'asking' ? ' (harga penawaran)' : ''}.${r.ref.note ? ` <span class="muted">${esc(r.ref.note)}</span>` : ''}`;
    const head = r.verdict === 'banding'
      ? `<div class="verdict wajar">${Math.abs(r.diffPct)}% ${r.diffPct >= 0 ? 'di atas' : 'di bawah'} rata-rata publik</div>
         <p class="small">Rata-rata ${esc(what)} di ${refArea}: <b>${rp(r.ref.low)}</b>/bulan. Ini hanya satu angka rata-rata, jadi belum bisa menilai murah/mahal.</p>`
      : `<div class="verdict ${r.verdict}">${VERDICT[r.verdict][0]}</div><p class="small">${VERDICT[r.verdict][1]}</p>
         <p class="small">Kisaran ${esc(what)} di ${refArea}: <b>${rp(r.ref.low)} – ${rp(r.ref.high)}</b>/bulan.</p>`;
    box.innerHTML = `${head}<div class="ref-note"><b>Berdasarkan referensi publik</b>, belum dari data penyewa (baru ${r.n} data di peta). ${src}</div>${share}`;
    return;
  }
  const [title, msg] = VERDICT[r.verdict];
  const span = Math.max(r.p90 - r.p10, 1);
  const pos = Math.min(100, Math.max(0, ((r.monthly - r.p10) / span) * 100));
  box.innerHTML = `<div class="verdict ${r.verdict}">${title}</div>
    <p class="small">${msg} Harga ${rp(r.monthly)}/bulan lebih mahal dari <b>${r.percentile}%</b> ${esc(what)} di ${esc(r.area)}.</p>
    <div class="scale"><span class="you ${pos > 85 ? 'edge-r' : pos < 15 ? 'edge-l' : ''}" style="left:${pos}%"></span></div>
    <div class="scale-labels"><span>${rp(r.p10)}</span><span>${rp(r.p90)}</span></div>
    <div class="facts"><div>Tengah (median)<b>${rp(r.median)}</b></div><div>Kisaran umum<b>${rp(r.p25)}–${rp(r.p75)}</b></div><div>Dibanding<b>${r.n} data</b></div></div>
    <p class="muted small">Dari data penyewa di peta ini${r.level === 'kecamatan' ? '' : ` (data di Kec. ${esc(r.kecamatan)} belum cukup, jadi dibandingkan dengan ${esc(r.area)})`}. Harga tahunan dibagi 12.</p>${share}`;
}

async function runCheck(e) {
  e.preventDefault();
  const f = new FormData($('#form-check'));
  $('#check-error').textContent = '';
  if (!f.get('kecamatan')) { $('#check-error').textContent = 'Pilih kecamatan.'; return; }
  if (!digits(f.get('price'))) { $('#check-error').textContent = 'Masukkan harga.'; return; }
  const qs = new URLSearchParams({ kecamatan: f.get('kecamatan'), type: f.get('type'), bedrooms: f.get('bedrooms'), price: digits(f.get('price')), period: f.get('period') });
  try { renderCheck(await api('/api/check?' + qs)); } catch (err) { $('#check-error').textContent = err.message; }
}

// ---------- Turnstile (bot check) ----------
let turnstileId = null, turnstileToken = null;
async function mountTurnstile() {
  const key = state.cfg.turnstileSiteKey; if (!key) return;
  if (!window.turnstile) await loadScript('https://challenges.cloudflare.com/turnstile/v0/api.js?render=explicit');
  if (turnstileId !== null) { window.turnstile.reset(turnstileId); turnstileToken = null; return; }
  turnstileId = window.turnstile.render('#turnstile-box', {
    sitekey: key, language: 'id', appearance: 'interaction-only',
    callback: (t) => { turnstileToken = t; }, 'expired-callback': () => { turnstileToken = null; },
  });
}

// ---------- wiring ----------
const moneyInput = (el) => el.addEventListener('input', () => { const d = digits(el.value); el.value = d ? Number(d).toLocaleString('id') : ''; });

function wire() {
  document.addEventListener('click', async (e) => {
    const t = e.target;
    const res = t.closest('[data-result]');
    if (res) { chooseResult(+res.dataset.result); return; }
    if (!t.closest('#search')) closeResults();

    const pinHere = t.closest('[data-pin-here]');
    if (pinHere) {
      const [lat, lng] = pinHere.dataset.pinHere.split(',').map(Number);
      resetForm(); if (openForm(lat, lng) && state.lastSearch) prefillBuilding(state.lastSearch);
      state.lastSearch = null; return;
    }
    const checkHere = t.closest('[data-check-here]');
    if (checkHere) { openCheck(checkHere.dataset.checkHere); return; }

    const share = t.closest('[data-share]');
    if (share) { e.preventDefault(); sharePin(share.dataset.share); return; }

    const del = t.closest('[data-delete]');
    if (del) {
      e.preventDefault();
      if (!confirm('Hapus pin ini secara permanen?')) return;
      try { await api(`/api/rents/${del.dataset.delete}/delete`, { method: 'POST', body: JSON.stringify({ ownerToken: owned()[del.dataset.delete] }) }); dropOwned(del.dataset.delete); state.map.closePopup(); refresh(); }
      catch (err) { alert(err.message); }
      return;
    }
    const rep = t.closest('[data-report]');
    if (rep) {
      e.preventDefault();
      const reason = prompt('Kenapa data ini salah? (cth. harga tidak masuk akal, spam)');
      if (reason == null) return;
      try { await api(`/api/rents/${rep.dataset.report}/report`, { method: 'POST', body: JSON.stringify({ reason }) }); alert('Terima kasih, laporan diterima. Pin yang dilaporkan 3 orang otomatis hilang.'); }
      catch (err) { alert(err.message); }
      return;
    }
    const go = t.closest('[data-goto-region]');
    if (go) { state.f.region = go.dataset.gotoRegion; $('#dlg-info').close(); renderFilterChips(); render(true); return; }

    const fc = t.closest('[data-f-region],[data-f-type],[data-f-bed],[data-f-max]');
    if (fc) {
      const d = fc.dataset, f = state.f;
      if (d.fRegion !== undefined) f.region = d.fRegion;
      if (d.fType) f.types.has(d.fType) ? f.types.delete(d.fType) : f.types.add(d.fType);
      if (d.fBed !== undefined) f.bed = d.fBed;
      if (d.fMax !== undefined) f.max = +d.fMax;
      renderFilterChips(); return;
    }
    const close = t.closest('[data-close]');
    if (close) { close.closest('dialog').close(); }
  });

  // Click on the dark backdrop closes a dialog.
  $$('dialog').forEach((d) => d.addEventListener('click', (e) => { if (e.target === d) d.close(); }));

  $('#btn-add').onclick = () => { resetForm(); startPick(); };
  $('#btn-filter').onclick = () => { renderFilterChips(); $('#dlg-filter').showModal(); };
  $('#dlg-filter').addEventListener('close', () => render(true));
  $('#f-direct').onchange = (e) => { state.f.direct = e.target.checked; renderFilterChips(); };
  $('#filter-clear').onclick = (e) => { e.preventDefault(); state.f = { region: '', types: new Set(), bed: '', max: 0, direct: false }; renderFilterChips(); };
  $('#btn-info').onclick = () => $('#dlg-info').showModal();
  $('#btn-help').onclick = () => $('#dlg-welcome').showModal();
  $('#dlg-welcome').addEventListener('close', () => localStorage.setItem('sewajakarta.welcomed', '1'));
  $('#link-about').onclick = (e) => { e.preventDefault(); $('#dlg-about').showModal(); };
  $('#btn-check').onclick = () => openCheck();
  $('#form-check').addEventListener('submit', runCheck);
  $('#dlg-check').addEventListener('click', (e) => { if (e.target.id === 'check-share') { $('#dlg-check').close(); resetForm(); startPick(); } });
  $('#search').addEventListener('submit', (e) => { e.preventDefault(); runSearch(); });
  $('#search-results').addEventListener('keydown', (e) => { if (e.key === 'Enter' && e.target.dataset.result) chooseResult(+e.target.dataset.result); });
  $('#search-q').addEventListener('keydown', (e) => { if (e.key === 'Escape') closeResults(); });
  $('#btn-repick').onclick = (e) => { e.preventDefault(); startPick(); };
  $('#pick-cancel').onclick = () => { endPick(); state.map.clearPick(); };
  $('#btn-me').onclick = () => {
    if (!navigator.geolocation) return alert('Browser ini tidak mendukung lokasi.');
    navigator.geolocation.getCurrentPosition((p) => state.map.setView(p.coords.latitude, p.coords.longitude, 15),
      () => alert('Lokasi tidak bisa diambil. Izinkan akses lokasi di browser, atau cari alamat di kotak pencarian.'), { timeout: 10000 });
  };
  dlgAdd.addEventListener('close', () => { if (!state.pickMode) state.map.clearPick(); });
  form.addEventListener('change', (e) => { if (e.target.name === 'via_broker') $('.broker-fee').hidden = e.target.value !== '1'; });
  [form.price, form.broker_fee, $('#form-check').price].forEach(moneyInput);
  const wa = waLink(SHARE_TEXT + siteUrl());
  $('#btn-share-wa').href = wa; $('#btn-share-wa2').href = wa;
}

(async function init() {
  state.cfg = await api('/api/config');
  if (state.cfg.donateUrl) { const d = $('#btn-donate'); d.href = state.cfg.donateUrl; d.hidden = false; }
  if (state.cfg.promo) { const p = $('#promo'); p.hidden = false; p.textContent = state.cfg.promo.text; if (state.cfg.promo.url) p.href = state.cfg.promo.url; }
  try { state.map = state.cfg.mapsKey ? await googleAdapter($('#map'), state.cfg.mapsKey) : await leafletAdapter($('#map')); }
  catch { state.map = await leafletAdapter($('#map')); }
  state.map.onClick(onMapClick);
  state.map.onZoom(() => state.rents.length && render());
  wire();
  await refresh();
  const deep = location.hash.match(/^#pin=([\w-]+)/);
  const r = deep && state.rents.find((x) => x.id === deep[1]);
  if (r) { state.map.setView(r.lat, r.lng, 16); setTimeout(() => openPin(r), 300); }
  else if (!localStorage.getItem('sewajakarta.welcomed')) $('#dlg-welcome').showModal();
})();
