// Sewa Jakarta front-end. Google Maps when a key is configured, Leaflet/OSM otherwise.
const $ = (s, el = document) => el.querySelector(s);
const $$ = (s, el = document) => [...el.querySelectorAll(s)];
const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const rp = (n) => n == null ? '—' : n >= 1e6 ? `Rp${(n / 1e6).toLocaleString('id', { maximumFractionDigits: 1 })} jt` : `Rp${Math.round(n / 1e3)} rb`;
const rpShort = (n) => n >= 1e6 ? `${(n / 1e6).toLocaleString('id', { maximumFractionDigits: 1 })}jt` : `${Math.round(n / 1e3)}rb`;
const rpFull = (n) => `Rp${Number(n).toLocaleString('id')}`;
const digits = (s) => String(s || '').replace(/\D/g, '');
// In-app browsers (Gmail, Instagram, TikTok…) often silently block alert/confirm/prompt,
// so the site never uses them: messages are toasts, confirmations are a second tap.
function toast(msg) {
  let el = document.getElementById('toast');
  if (!el) { el = document.createElement('div'); el.id = 'toast'; el.className = 'toast'; el.setAttribute('role', 'status'); document.body.append(el); }
  el.textContent = msg; el.hidden = false; clearTimeout(toast.t); toast.t = setTimeout(() => { el.hidden = true; }, 4500);
}
function armed(btn, label) {
  if (btn.dataset.armed) return true;
  btn.dataset.armed = '1'; btn.dataset.label = btn.textContent; btn.textContent = label; btn.classList.add('armed');
  setTimeout(() => { if (btn.isConnected) { delete btn.dataset.armed; btn.textContent = btn.dataset.label; btn.classList.remove('armed'); } }, 5000);
  return false;
}
const REASONS = {
  rent: ['Harga tidak masuk akal', 'Spam / data palsu', 'Lokasi salah'],
  listing: ['Ini makelar', 'Sudah tersewa', 'Penipuan', 'Foto / info palsu'],
};
const median = (v) => { if (!v.length) return null; const s = [...v].sort((a, b) => a - b); return s[s.length >> 1]; };
const ago = (t) => { const d = Math.floor((Date.now() - t) / 864e5); return d < 1 ? 'hari ini' : d < 31 ? `${d} hari lalu` : d < 365 ? `${Math.floor(d / 30)} bulan lalu` : `${Math.floor(d / 365)} tahun lalu`; };

const JAKARTA = { lat: -6.2088, lng: 106.8456 };
const TYPE_COLORS = { kos: '#e4572e', kontrakan: '#d98a00', apartemen: '#2e6fab', rumah: '#1f8a4c' };
const FURN = { kosongan: 'Kosongan', semi: 'Semi-furnished', full: 'Full-furnished' };
const INC = { listrik: 'Listrik', air: 'Air', wifi: 'WiFi', ac: 'AC', kebersihan: 'IPL/kebersihan', parkir: 'Parkir' };
const bedShort = (r) => r.type === 'kos' ? 'Kos' : r.bedrooms === 0 ? 'Studio' : `${r.bedrooms}KT`;

// Rail layer (data: OpenStreetMap contributors, baked into /transit.json).
const RAIL = { mrt: { label: 'MRT', color: '#1d4ed8' }, lrt: { label: 'LRT', color: '#0f9d8a' }, krl: { label: 'KRL', color: '#d22630' }, ka: { label: 'Stasiun KA', color: '#d22630' } };

// ---------- 🔥 hangout spots ----------
let spotsOn = localStorage.getItem('sewajakarta.spots') !== '0';
// Heat 0..1 from votes (log scale): 0 votes = pale ember, ~50+ votes = deep red blaze.
const heatOf = (v) => Math.min(1, Math.log2(1 + v) / Math.log2(51));
function spotHtmlPin(sp) {
  const h = heatOf(sp.votes), size = Math.round(16 + 30 * h);
  // Hue slides yellow (48) -> orange -> red (2); glow grows with heat.
  const hue = Math.round(48 - 46 * h), glow = Math.round(4 + 22 * h);
  return `<div class="ember" style="--s:${size}px;--hue:${hue};--glow:${glow}px;--a:${(0.35 + 0.5 * h).toFixed(2)}">
    <span class="dot"></span><b>${esc(sp.name)}${sp.votes ? ` · 🔥${sp.votes}` : ''}</b></div>`;
}
function nearbyRent(sp, km = 2) {
  const near = state.rents.filter((r) => !r.unusual && !r.reports && Math.hypot((r.lat - sp.lat) * 111, (r.lng - sp.lng) * 110) <= km);
  return Object.entries(state.cfg.types).map(([k, n]) => { const v = near.filter((r) => r.type === k).map((r) => r.rent_monthly); return v.length ? [n, median(v), v.length] : null; }).filter(Boolean);
}
function spotPopupHtml(sp) {
  const rents = nearbyRent(sp);
  const avail = state.listings.filter((l) => l.kind === 'owner' && Math.hypot((l.lat - sp.lat) * 111, (l.lng - sp.lng) * 110) <= 2).length;
  return `<div class="pop spotpop">
    <div class="title">🔥 ${esc(sp.name)}</div>
    <div class="meta">${esc(sp.vibe)}</div>
    <div class="heat"><b data-heat="${esc(sp.id)}">${sp.votes}</b> upvote dalam 30 hari terakhir</div>
    <button class="btn ${sp.voted ? '' : 'primary '}wide" data-vote="${esc(sp.id)}" ${sp.voted ? 'disabled' : ''}>${sp.voted ? '✅ Kamu sudah upvote hari ini' : `🔥 Upvote ${esc(sp.name)}`}</button>
    <div class="lbl">Mau tinggal dekat sini? Sewa dalam ±2 km:</div>
    ${rents.length ? `<div class="facts2">${rents.map(([n, m, c]) => `<span>${n}</span><b>${rp(m)} <small>(${c})</small></b>`).join('')}</div>` : '<p class="why">Belum ada data sewa di sekitar sini. Tinggal dekat sini? Bagikan sewamu 🙏</p>'}
    ${avail ? `<div class="meta">🟢 ${avail} tempat tersedia di sekitar sini</div>` : ''}
    <button class="btn wide" data-zoom-spot="${esc(sp.id)}">Lihat sewa di sekitar ${esc(sp.name)}</button>
  </div>`;
}
function openSpot(sp) { state.map.popup(sp.lat, sp.lng, spotPopupHtml(sp)); }
async function voteSpot(id, btn) {
  btn.disabled = true;
  try {
    const r = await api(`/api/spots/${id}/vote`, { method: 'POST' });
    const sp = state.spots.find((x) => x.id === id); sp.votes = r.votes; sp.voted = true;
    btn.textContent = '🔥 Makasih! Apinya makin besar'; btn.classList.remove('primary');
    const h = document.querySelector(`[data-heat="${id}"]`); if (h) h.textContent = r.votes;
    render();
  } catch (e) { btn.disabled = false; toast(e.message); }
}
function toggleSpots() {
  spotsOn = !spotsOn; localStorage.setItem('sewajakarta.spots', spotsOn ? '1' : '0');
  $('#btn-spots').classList.toggle('on', spotsOn); render();
}
let railData = null, railOn = false;
async function toggleRail() {
  try {
    railData = railData || await fetch('/transit.json').then((r) => { if (!r.ok) throw new Error(); return r.json(); });
    railOn = !railOn; state.map.rail(railData, railOn);
    $('#btn-rail').classList.toggle('on', railOn); localStorage.setItem('sewajakarta.rail', railOn ? '1' : '');
  } catch { toast('Data jalur kereta belum tersedia.'); }
}

const OWN_KEY = 'sewajakarta.owned';
const owned = () => { try { return JSON.parse(localStorage.getItem(OWN_KEY) || '{}'); } catch { return {}; } };
const saveOwned = (id, token) => { const o = owned(); o[id] = token; localStorage.setItem(OWN_KEY, JSON.stringify(o)); };
const dropOwned = (id) => { const o = owned(); delete o[id]; localStorage.setItem(OWN_KEY, JSON.stringify(o)); };

const LAYERS = { rent: 'Harga sewa (data)', owner: 'Tempat tersedia', seeker: 'Pencari sewa' };
const freshFilters = () => ({ region: '', types: new Set(), bed: '', max: 0, direct: false, layers: new Set(Object.keys(LAYERS)) });
const state = {
  cfg: null, rents: [], listings: [], stats: {}, refs: [], pick: null, pickMode: false, pickFor: 'rent',
  f: freshFilters(),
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
      if (this.z) this.div.style.zIndex = this.z;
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
    label(lat, lng, html, onClick, z = 0) { const l = new Label(new g.LatLng(lat, lng), html, onClick); l.z = z; l.setMap(map); labels.push(l); },
    popup(lat, lng, html) { info.setContent(html); info.setPosition({ lat, lng }); info.open({ map }); infoOpen = true; },
    closePopup() { info.close(); infoOpen = false; },
    refit() {},
    rail(data, on) {
      if (!this._rail) {
        this._rail = [];
        for (const l of data.lines) this._rail.push(new g.Polyline({ path: l.c.map(([lat, lng]) => ({ lat, lng })), strokeColor: RAIL[l.k].color, strokeWeight: 3, strokeOpacity: .85, clickable: false }));
        for (const st of data.stations) {
          const m = new g.Marker({ position: { lat: st.a, lng: st.o }, title: `${RAIL[st.k].label} ${st.n}`,
            icon: { path: g.SymbolPath.CIRCLE, scale: 4, fillColor: '#fff', fillOpacity: 1, strokeColor: RAIL[st.k].color, strokeWeight: 2 } });
          m.addListener('click', () => { info.setContent(`<b>${esc(st.n)}</b><br><span style="color:#666">${RAIL[st.k].label}</span>`); info.open({ map, anchor: m }); infoOpen = true; });
          this._rail.push(m);
        }
      }
      this._rail.forEach((o) => o.setMap(on ? map : null));
    },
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
  let pickMarker = null, lastClose = 0, cur = null;
  map.on('popupclose', () => { lastClose = Date.now(); });
  return {
    clear() { layer.clearLayers(); },
    label(lat, lng, html, onClick, z = 0) {
      const m = L.marker([lat, lng], { icon: L.divIcon({ className: 'lf-label', html, iconSize: null }), riseOnHover: true, zIndexOffset: z }).addTo(layer);
      if (onClick) m.on('click', onClick);
    },
    popup(lat, lng, html) {
      cur = L.popup({ maxWidth: 320, minWidth: 250, autoPanPaddingTopLeft: [10, 130] }).setLatLng([lat, lng]).setContent(html).openOn(map);
      setTimeout(() => this.refit(), 300);
      cur.getElement().querySelectorAll('img').forEach((img) => img.addEventListener('load', () => this.refit(), { once: true }));
    },
    closePopup() { map.closePopup(); },
    rail(data, on) {
      if (!this._rail) {
        map.createPane('rail').style.zIndex = 450; // above tiles, below price labels
        this._rail = L.layerGroup();
        for (const l of data.lines) L.polyline(l.c, { pane: 'rail', color: RAIL[l.k].color, weight: 3.5, opacity: .85, interactive: false }).addTo(this._rail);
        for (const st of data.stations) {
          L.circleMarker([st.a, st.o], { pane: 'rail', radius: 4.5, color: RAIL[st.k].color, weight: 2.5, fillColor: '#fff', fillOpacity: 1 })
            .bindTooltip(`${RAIL[st.k].label} · ${esc(st.n)}`, { direction: 'top', offset: [0, -4] }).addTo(this._rail);
        }
      }
      on ? this._rail.addTo(map) : this._rail.remove();
    },
    // Keep the whole popup below the floating search bar (it can grow after photos/contacts load).
    refit() {
      if (!cur || !map.hasLayer(cur)) return;
      const top = cur.getElement().getBoundingClientRect().top, minTop = $('.topbar').getBoundingClientRect().bottom + 8;
      if (top < minTop) map.panBy([0, top - minTop], { animate: false });
    },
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
  if (!f.layers.has('rent')) return [];
  return state.rents.filter((r) =>
    (!f.region || r.region === f.region) &&
    (!f.types.size || f.types.has(r.type)) &&
    (f.bed === '' || (f.bed === '3' ? r.bedrooms >= 3 : r.bedrooms === +f.bed)) &&
    (!f.max || r.rent_monthly <= f.max) &&
    (!f.direct || r.via_broker === 0));
}
// Landlord listings follow the same filters (asking price); seekers only follow region/type.
function filteredListings() {
  const f = state.f;
  return state.listings.filter((l) => f.layers.has(l.kind) && (!f.region || l.region === f.region) && (l.kind === 'seeker'
    ? (!f.types.size || l.type.split(',').some((t) => f.types.has(t)))
    : (!f.types.size || f.types.has(l.type)) && (f.bed === '' || (f.bed === '3' ? l.bedrooms >= 3 : l.bedrooms === +f.bed)) && (!f.max || l.rent_monthly <= f.max)));
}
const filterActive = () => !!(state.f.region || state.f.types.size || state.f.bed !== '' || state.f.max || state.f.direct || state.f.layers.size < 3);

function renderFilterChips() {
  const f = state.f;
  const chip = (on, attrs, label, color) => `<button type="button" class="chip ${on ? 'on' : ''}" ${attrs}>${color ? `<span class="dot" style="background:${color}"></span>` : ''}${label}</button>`;
  $('#region-chips').innerHTML = chip(!f.region, 'data-f-region=""', 'Semua') +
    Object.entries(state.cfg.regions).map(([k, v]) => chip(f.region === k, `data-f-region="${k}"`, v.name.replace('Jakarta ', ''), v.color)).join('');
  $('#type-chips').innerHTML = Object.entries(state.cfg.types).map(([k, n]) => chip(f.types.has(k), `data-f-type="${k}"`, n, TYPE_COLORS[k])).join('');
  $('#bed-chips').innerHTML = [['', 'Semua'], ['0', 'Studio'], ['1', '1'], ['2', '2'], ['3', '3+']].map(([v, n]) => chip(f.bed === v, `data-f-bed="${v}"`, n)).join('');
  $('#max-chips').innerHTML = [[0, 'Semua'], [1.5e6, '≤ 1,5 jt'], [3e6, '≤ 3 jt'], [5e6, '≤ 5 jt'], [10e6, '≤ 10 jt'], [20e6, '≤ 20 jt']]
    .map(([v, n]) => chip(f.max === v, `data-f-max="${v}"`, n)).join('');
  $('#layer-chips').innerHTML = Object.entries(LAYERS).map(([k, n]) => chip(f.layers.has(k), `data-f-layer="${k}"`, n,
    k === 'owner' ? '#1f8a4c' : k === 'seeker' ? '#7b3fbf' : '#999')).join('');
  $('#f-direct').checked = f.direct;
  const n = filtered().length + filteredListings().length;
  $('#filter-apply').textContent = `Tampilkan ${n.toLocaleString('id')} pin`;
  $('#btn-avail').classList.toggle('on', f.layers.size === 1 && f.layers.has('owner'));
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

function listingPinHtml(l) {
  if (l.kind === 'seeker') return `<div class="pin seek" style="--c:#7b3fbf">🔎 <b>Cari</b> ≤${rpShort(l.rent_monthly)}</div>`;
  return `<div class="pin avail" style="--c:#1f8a4c"><i class="tag">TERSEDIA</i><b>${bedShort(l)}</b> ${rpShort(l.rent_monthly)}${l.photos.length ? ' 📷' : ''}</div>`;
}

// Area median from renters' real data, to put an asking price in context.
function areaContext(l) {
  const v = state.rents.filter((r) => r.kecamatan === l.kecamatan && r.type === l.type && !r.unusual && !r.reports &&
    (l.type === 'kos' || Math.min(r.bedrooms, 3) === Math.min(l.bedrooms, 3))).map((r) => r.rent_monthly);
  if (v.length < 3) return '';
  const m = median(v), d = Math.round((l.rent_monthly / m - 1) * 100);
  const word = Math.abs(d) < 10 ? 'sekitar' : d > 0 ? `${d}% di atas` : `${-d}% di bawah`;
  return `<div class="ctx ${d >= 25 ? 'hi' : d <= -10 ? 'lo' : ''}">📊 ${word} median sewa asli serupa di Kec. ${esc(l.kecamatan)} (${rp(m)}, ${v.length} data)</div>`;
}

function listingPopupHtml(l) {
  const contact = `<div class="contact" data-contact-box="${esc(l.id)}"><button class="btn primary wide" data-contact="${esc(l.id)}">Lihat kontak</button></div>`;
  const foot = `<div class="foot"><span>Dipasang ${ago(l.created_at)}</span><a href="#" data-lreport="${esc(l.id)}">Laporkan</a></div>`;
  const who = l.name ? `<b>${esc(l.name)}</b> · ` : '';
  if (l.kind === 'seeker') {
    const types = l.type.split(',').map((t) => state.cfg.types[t]).join(' / ');
    return `<div class="pop">
      <div class="kind seek">🔎 SEDANG MENCARI SEWA</div>
      <div class="price">≤ ${rp(l.rent_monthly)} <small>/ bulan</small></div>
      <div class="meta">${who}${esc(types)}${l.bedrooms ? ` · min. ${l.bedrooms} kamar` : ''} · radius ${l.radius_km} km dari Kec. ${esc(l.kecamatan)}</div>
      ${l.note ? `<div class="note">“${esc(l.note)}”</div>` : ''}
      <p class="why">Punya tempat yang cocok? Hubungi langsung. Tanpa makelar.</p>
      ${contact}${foot}</div>`;
  }
  const bed = l.type === 'kos' ? '' : l.bedrooms === 0 ? ' · Studio' : ` · ${l.bedrooms} kamar`;
  const facts = [['Deposit', l.deposit_months != null ? `${l.deposit_months} bulan` : '—'], ['Furnitur', l.furnished ? FURN[l.furnished] : '—'], ['Luas', l.size_m2 ? `${l.size_m2} m²` : '—']];
  return `<div class="pop">
    ${l.photos.length ? `<div class="gallery">${l.photos.map((u) => `<a href="${esc(u)}" target="_blank" rel="noopener"><img src="${esc(u)}" alt="Foto" loading="lazy"></a>`).join('')}</div>` : ''}
    <div class="kind avail">🟢 TERSEDIA · LANGSUNG PEMILIK</div>
    <div class="price">${rp(l.rent_monthly)} <small>/ bulan</small></div>
    <div class="meta">${who}${esc(state.cfg.types[l.type])}${bed}${l.period === 'tahun' ? ` · ${rpFull(l.price)}/tahun` : ''}</div>
    <div class="meta">${l.building ? `${esc(l.building)} · ` : ''}Kec. ${esc(l.kecamatan)}, ${esc(state.cfg.regions[l.region].name)}</div>
    ${areaContext(l)}
    ${l.note ? `<div class="note">“${esc(l.note)}”</div>` : ''}
    <div class="facts2">${facts.map(([k, v]) => `<span>${k}</span><b>${esc(v)}</b>`).join('')}</div>
    ${l.includes.length ? `<div class="meta small">Termasuk: ${l.includes.map((x) => esc(INC[x] || x)).join(', ')}</div>` : ''}
    ${contact}
    <div class="acts"><a class="act" href="https://www.google.com/maps/dir/?api=1&destination=${l.lat},${l.lng}" target="_blank" rel="noopener">Rute</a>
      <a class="act" href="#" data-lshare="${esc(l.id)}">Bagikan</a></div>
    ${l.reports ? `<div class="badges"><span class="badge rep">${l.reports} laporan</span></div>` : ''}
    ${foot}</div>`;
}

function openListing(l) { state.map.popup(l.lat, l.lng, listingPopupHtml(l)); setTimeout(() => state.map.refit?.(), 450); }

function render(fit = false) {
  const rents = filtered(), lists = filteredListings();
  const items = [
    ...rents.map((r) => ({ lat: r.lat, lng: r.lng, kind: 'rent', r, html: () => pinHtml(r), open: () => openPin(r) })),
    ...lists.map((l) => ({ lat: l.lat, lng: l.lng, kind: l.kind, r: l, html: () => listingPinHtml(l), open: () => openListing(l) })),
  ];
  state.map.clear();
  const z = state.map.zoom();
  if (z >= 15 || items.length < 40) {
    for (const it of items) state.map.label(it.lat, it.lng, it.html(), it.open);
  } else {
    // Group pins that would overlap into "N sewa" bubbles; tap to zoom in.
    const deg = (360 / (256 * 2 ** z)) * 96;
    const cells = new Map();
    for (const it of items) {
      const k = `${Math.floor(it.lng / deg)}:${Math.floor(it.lat / deg)}`;
      (cells.get(k) || cells.set(k, []).get(k)).push(it);
    }
    for (const g of cells.values()) {
      if (g.length === 1) { const it = g[0]; state.map.label(it.lat, it.lng, it.html(), it.open); continue; }
      const lat = g.reduce((a, r) => a + r.lat, 0) / g.length, lng = g.reduce((a, r) => a + r.lng, 0) / g.length;
      const nRent = g.filter((it) => it.kind === 'rent').length, nAvail = g.filter((it) => it.kind === 'owner').length;
      const med = median(g.filter((it) => it.kind === 'rent' && !it.r.unusual).map((it) => it.r.rent_monthly));
      state.map.label(lat, lng, `<div class="cluster"><b>${nRent ? `${nRent} sewa` : `${g.length} pin`}</b>${med ? `<span>median ${rpShort(med)}</span>` : ''}${nAvail ? `<i>${nAvail} tersedia</i>` : ''}</div>`,
        () => state.map.setView(lat, lng, Math.min(z + 2, 17)));
    }
  }
  if (spotsOn) for (const sp of state.spots || []) state.map.label(sp.lat, sp.lng, spotHtmlPin(sp), () => openSpot(sp), 5000);
  const avail = state.listings.filter((l) => l.kind === 'owner').length;
  $('#pin-count').textContent = filterActive()
    ? `${items.length.toLocaleString('id')} pin cocok dengan filter`
    : `${state.rents.length.toLocaleString('id')} sewa dipetakan${avail ? ` · ${avail} tersedia` : ''}`;
  if (fit && items.length) state.map.fit(items);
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
    <button class="btn primary wide" data-pin-here="${lat},${lng}" data-for="rent">+ Pin sewa yang kamu bayar di sini</button>
    ${state.cfg.listings ? `<button class="btn wide" data-pin-here="${lat},${lng}" data-for="owner">🏠 Sewakan tempatku di sini</button>
    <button class="btn wide" data-pin-here="${lat},${lng}" data-for="seeker">🔎 Saya cari sewa di sekitar sini</button>` : ''}
    <button class="btn wide" data-check-here="${esc(loc.name)}">Cek harga wajar di area ini</button>
    <a class="small" href="/sewa/${loc.name.toLowerCase().replace(/[^a-z0-9]+/g, '-')}">Semua harga sewa di Kec. ${esc(loc.name)} →</a>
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
  [state.rents, state.stats, state.refs, state.listings] = await Promise.all([api('/api/rents'), api('/api/stats'),
    api('/api/benchmarks').catch(() => []), state.cfg.listings ? api('/api/listings').catch(() => []) : []]);
  state.spots = await api('/api/spots').catch(() => state.spots || []);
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

const PICK_TEXT = {
  rent: 'Ketuk lokasi tempat tinggalmu di peta, atau cari namanya di atas',
  owner: 'Ketuk lokasi tempat yang mau kamu sewakan, atau cari namanya di atas',
  seeker: 'Ketuk area tempat kamu mau tinggal, atau cari namanya di atas',
};
function startPick(forWhat = 'rent') {
  state.pickFor = forWhat; $('#pick-text').textContent = PICK_TEXT[forWhat];
  $$('dialog[open]').forEach((d) => d.close());
  state.pickMode = true; $('#pick-hint').hidden = false; state.map.setCursor('crosshair'); state.map.closePopup();
  if (dlgAdd.open) dlgAdd.close();
}
function endPick() { state.pickMode = false; $('#pick-hint').hidden = true; state.map.setCursor(''); }

function openForm(lat, lng) {
  const loc = locate(lat, lng);
  if (!loc) { toast('Titik ini di luar DKI Jakarta (Pusat, Utara, Barat, Selatan, Timur). Coba titik lain.'); return false; }
  state.pick = { lat, lng, loc };
  state.map.closePopup(); state.map.setPick(lat, lng); endPick();
  $('#loc-label').textContent = `📍 Kec. ${loc.name}, ${state.cfg.regions[loc.region].name}`;
  showStep('form'); $('#add-error').textContent = '';
  dlgAdd.showModal();
  mountTurnstile().catch(() => {});
  return true;
}

function openFor(forWhat, lat, lng) {
  return forWhat === 'rent' ? openForm(lat, lng) : openListingForm(forWhat, lat, lng);
}

function onMapClick(lat, lng) {
  if (state.pickMode) { openFor(state.pickFor, lat, lng); return; }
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
function prefillBuilding(r, f = form) {
  if (f.closest('dialog').open && !f.building.value && !/^(jalan|jl\.?|gang|gg\.?)\s/i.test(r.name)) f.building.value = r.name.slice(0, 80);
}

function chooseResult(i) {
  const r = searchResults[i]; if (!r) return;
  closeResults(); $('#search-q').value = r.name; $('#search-q').blur();
  if (state.pickMode) { if (openFor(state.pickFor, r.lat, r.lng) && state.pickFor !== 'seeker') prefillBuilding(r, state.pickFor === 'owner' ? $('#form-owner') : form); return; }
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
// One widget per form; tokens are kept per container.
let turnstileId = null, turnstileToken = null;
const tsWidgets = {};
async function tsMount(sel) {
  const key = state.cfg.turnstileSiteKey; if (!key) return;
  if (!window.turnstile) await loadScript('https://challenges.cloudflare.com/turnstile/v0/api.js?render=explicit');
  const w = tsWidgets[sel] || (tsWidgets[sel] = { id: null, token: null });
  if (w.id !== null) { window.turnstile.reset(w.id); w.token = null; return; }
  w.id = window.turnstile.render(sel, {
    sitekey: key, language: 'id', appearance: 'interaction-only',
    callback: (t) => { w.token = t; if (sel === '#turnstile-box') turnstileToken = t; },
    'expired-callback': () => { w.token = null; if (sel === '#turnstile-box') turnstileToken = null; },
  });
  if (sel === '#turnstile-box') turnstileId = w.id;
}
const mountTurnstile = () => tsMount('#turnstile-box');
const tsToken = (sel) => tsWidgets[sel]?.token || null;
const tsReset = (sel) => { const w = tsWidgets[sel]; if (w?.id != null) { window.turnstile.reset(w.id); w.token = null; } };

// ---------- landlord listings / seeker pins ----------
const LFORM = { owner: { dlg: '#dlg-owner', form: '#form-owner', ts: '#dlg-owner .ts-box' }, seeker: { dlg: '#dlg-seek', form: '#form-seek', ts: '#dlg-seek .ts-box' } };
let ownerPhotos = []; // JPEG data URLs, resized in the browser

function openListingForm(kind, lat, lng) {
  const loc = locate(lat, lng);
  if (!loc) { toast('Titik ini di luar DKI Jakarta. Coba titik lain.'); return false; }
  const c = LFORM[kind], f = $(c.form);
  state.pick = { lat, lng, loc };
  state.map.closePopup(); state.map.setPick(lat, lng); endPick();
  $('.loc-label', f).textContent = `📍 Kec. ${loc.name}, ${state.cfg.regions[loc.region].name}`;
  $$('.step', f).forEach((s) => (s.hidden = s.dataset.step !== 'form'));
  $('.error', f).textContent = '';
  if (kind === 'owner') updateAreaHint();
  $(c.dlg).showModal();
  tsMount(c.ts).catch(() => {});
  return true;
}

function resetListingForm(kind) {
  const f = $(LFORM[kind].form); f.reset(); $$('details', f).forEach((d) => (d.open = false));
  if (kind === 'owner') { ownerPhotos = []; renderThumbs(); }
}

function updateAreaHint() {
  const f = $('#form-owner'), hint = $('.area-hint', f), loc = state.pick?.loc;
  const type = f.type.value; if (!loc || !type) { hint.textContent = ''; return; }
  const bed = +f.bedrooms.value;
  const v = state.rents.filter((r) => r.kecamatan === loc.name && r.type === type && !r.unusual && !r.reports &&
    (type === 'kos' || Math.min(r.bedrooms, 3) === Math.min(bed, 3))).map((r) => r.rent_monthly);
  hint.textContent = v.length >= 3 ? `📊 Sewa asli serupa di Kec. ${loc.name}: median ${rp(median(v))}/bulan (${v.length} data). Harga wajar lebih cepat laku.` : '';
}

function resizePhoto(file) {
  return new Promise((ok, fail) => {
    const img = new Image(), url = URL.createObjectURL(file);
    img.onload = () => {
      const scale = Math.min(1, 1280 / Math.max(img.width, img.height));
      const c = document.createElement('canvas'); c.width = Math.round(img.width * scale); c.height = Math.round(img.height * scale);
      c.getContext('2d').drawImage(img, 0, 0, c.width, c.height);
      URL.revokeObjectURL(url); ok(c.toDataURL('image/jpeg', 0.8));
    };
    img.onerror = () => { URL.revokeObjectURL(url); fail(new Error('Foto tidak bisa dibaca')); };
    img.src = url;
  });
}
function renderThumbs() {
  $('#owner-thumbs').innerHTML = ownerPhotos.map((d, i) => `<span class="thumb"><img src="${d}" alt=""><button type="button" data-rm-photo="${i}" aria-label="Hapus foto">×</button></span>`).join('');
  $('.add-photo').hidden = ownerPhotos.length >= 5;
}

async function submitListing(kind, e) {
  e.preventDefault();
  const c = LFORM[kind], f = $(c.form), fd = new FormData(f), err = (m) => { $('.error', f).textContent = m; };
  const body = Object.fromEntries([...fd.entries()].filter(([k]) => !['includes', 'types'].includes(k)));
  body.includes = fd.getAll('includes'); body.types = fd.getAll('types');
  if (kind === 'owner') {
    if (!body.type) return err('Pilih jenis hunian.');
    if (!digits(body.price)) return err('Isi harga sewa.');
    if (!body.is_owner) return err('Centang bahwa kamu pemilik/pengelola langsung.');
    body.price = digits(body.price); body.photos = ownerPhotos;
  } else {
    if (!body.types.length) return err('Pilih minimal satu jenis hunian.');
    if (!digits(body.budget)) return err('Isi budget maksimal.');
    body.budget = digits(body.budget);
  }
  if (!body.whatsapp || !body.email) return err('Isi WhatsApp dan email supaya bisa dihubungi.');
  Object.assign(body, { kind, lat: state.pick.lat, lng: state.pick.lng, turnstile: tsToken(c.ts) });
  const btn = $('button[type=submit]', f); btn.disabled = true; err('');
  try {
    const r = await api('/api/listings', { method: 'POST', body: JSON.stringify(body) });
    const sent = $('[data-step=sent]', f);
    sent.innerHTML = `<div class="done-emoji">📬</div><h3 class="center">Cek emailmu</h3>
      <p class="center">Kami kirim link ke <b>${esc(body.email)}</b>. Klik link itu untuk menayangkan ${kind === 'owner' ? 'iklanmu' : 'pencarianmu'} di peta.
      Tidak ada di inbox? Cek folder Spam/Promosi.</p>
      ${r.devLink ? `<p class="small center">Mode lokal: <a href="${esc(r.devLink)}">buka link konfirmasi</a></p>` : ''}
      <button type="button" class="btn primary wide" data-close>Oke</button>`;
    $$('.step', f).forEach((s) => (s.hidden = s.dataset.step !== 'sent'));
    state.map.clearPick(); resetListingForm(kind);
  } catch (e2) { err(e2.message); tsReset(c.ts); }
  finally { btn.disabled = false; }
}

async function showContact(id, box) {
  try {
    const c = await api(`/api/listings/${id}/contact`, { method: 'POST' });
    const l = state.listings.find((x) => x.id === id);
    const msg = l?.kind === 'seeker'
      ? `Halo${c.name ? ' ' + c.name : ''}, saya lihat pencarian sewamu di Sewa Jakarta. Saya punya tempat yang mungkin cocok.`
      : `Halo${c.name ? ' ' + c.name : ''}, saya lihat iklan ${l ? state.cfg.types[l.type] : 'tempat'} Anda di Sewa Jakarta${l ? ` (Kec. ${l.kecamatan}, ${rp(l.rent_monthly)}/bulan)` : ''}. Apakah masih tersedia?`;
    box.innerHTML = `<a class="btn wa wide" href="https://wa.me/${encodeURIComponent(c.whatsapp)}?text=${encodeURIComponent(msg)}" target="_blank" rel="noopener">WhatsApp +${esc(c.whatsapp)}</a>
      <a class="btn wide" href="mailto:${esc(c.email)}?subject=${encodeURIComponent('Sewa Jakarta')}&body=${encodeURIComponent(msg)}">Email ${esc(c.email)}</a>
      <p class="small muted">Jangan transfer uang sebelum melihat tempatnya langsung.</p>`;
    state.map.refit?.();
  } catch (e) { box.innerHTML = `<p class="error">${esc(e.message)}</p>`; }
}

function showReasons(link, kind, id) {
  const foot = link.closest('.foot');
  const box = document.createElement('div'); box.className = 'reasons'; box._orig = foot;
  box.innerHTML = `<span class="small muted">Apa masalahnya?</span>` +
    REASONS[kind].map((r) => `<button type="button" class="chip" data-send-report="${kind}:${esc(id)}" data-reason="${esc(r)}">${esc(r)}</button>`).join('') +
    `<button type="button" class="chip" data-send-report="${kind}:${esc(id)}">Batal</button>`;
  foot.replaceWith(box);
  state.map.refit?.();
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
      const [lat, lng] = pinHere.dataset.pinHere.split(',').map(Number), kind = pinHere.dataset.for || 'rent';
      if (kind === 'rent') resetForm(); else resetListingForm(kind);
      if (openFor(kind, lat, lng) && state.lastSearch && kind !== 'seeker') prefillBuilding(state.lastSearch, kind === 'owner' ? $('#form-owner') : form);
      state.lastSearch = null; return;
    }
    const vbtn = t.closest('[data-vote]');
    if (vbtn) { voteSpot(vbtn.dataset.vote, vbtn); return; }
    const zs = t.closest('[data-zoom-spot]');
    if (zs) { const sp = state.spots.find((x) => x.id === zs.dataset.zoomSpot); state.map.closePopup(); state.map.setView(sp.lat, sp.lng, 15); return; }
    const cbtn = t.closest('[data-contact]');
    if (cbtn) { cbtn.disabled = true; showContact(cbtn.dataset.contact, cbtn.closest('[data-contact-box]')); return; }
    const lshare = t.closest('[data-lshare]');
    if (lshare) {
      e.preventDefault();
      const l = state.listings.find((x) => x.id === lshare.dataset.lshare); if (!l) return;
      const url = `${siteUrl()}#listing=${l.id}`, txt = `Disewakan langsung pemilik: ${state.cfg.types[l.type]} di Kec. ${l.kecamatan}, ${rp(l.rent_monthly)}/bulan`;
      if (navigator.share) { navigator.share({ title: 'Sewa Jakarta', text: txt, url }).catch(() => {}); } else window.open(waLink(`${txt} ${url}`), '_blank', 'noopener');
      return;
    }
    const lrep = t.closest('[data-lreport]');
    if (lrep) {
      e.preventDefault();
      showReasons(lrep, 'listing', lrep.dataset.lreport); return;
    }
    const rmp = t.closest('[data-rm-photo]');
    if (rmp) { ownerPhotos.splice(+rmp.dataset.rmPhoto, 1); renderThumbs(); return; }
    const checkHere = t.closest('[data-check-here]');
    if (checkHere) { openCheck(checkHere.dataset.checkHere); return; }

    const share = t.closest('[data-share]');
    if (share) { e.preventDefault(); sharePin(share.dataset.share); return; }

    const del = t.closest('[data-delete]');
    if (del) {
      e.preventDefault();
      if (!armed(del, 'Yakin? Ketuk lagi untuk hapus')) return;
      try { await api(`/api/rents/${del.dataset.delete}/delete`, { method: 'POST', body: JSON.stringify({ ownerToken: owned()[del.dataset.delete] }) }); dropOwned(del.dataset.delete); state.map.closePopup(); refresh(); }
      catch (err) { toast(err.message); }
      return;
    }
    const rep = t.closest('[data-report]');
    if (rep) { e.preventDefault(); showReasons(rep, 'rent', rep.dataset.report); return; }
    const send = t.closest('[data-send-report]');
    if (send) {
      const [kind, id] = send.dataset.sendReport.split(':'), box = send.closest('.reasons');
      if (!send.dataset.reason) { box.replaceWith(box._orig); return; } // "Batal"
      try {
        await api(`/api/${kind === 'rent' ? 'rents' : 'listings'}/${id}/report`, { method: 'POST', body: JSON.stringify({ reason: send.dataset.reason }) });
        box.innerHTML = '<span class="small">✅ Terima kasih, laporan diterima. 3 laporan = otomatis hilang.</span>';
      } catch (err) { box.innerHTML = `<span class="small error">${esc(err.message)}</span>`; }
      return;
    }
    const go = t.closest('[data-goto-region]');
    if (go) { state.f.region = go.dataset.gotoRegion; $('#dlg-info').close(); renderFilterChips(); render(true); return; }

    const fc = t.closest('[data-f-region],[data-f-type],[data-f-bed],[data-f-max],[data-f-layer]');
    if (fc) {
      const d = fc.dataset, f = state.f;
      if (d.fLayer) { f.layers.has(d.fLayer) ? f.layers.delete(d.fLayer) : f.layers.add(d.fLayer); if (!f.layers.size) f.layers.add(d.fLayer); }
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

  $('#btn-add').onclick = () => { resetForm(); startPick('rent'); };
  $('#btn-filter').onclick = () => { renderFilterChips(); $('#dlg-filter').showModal(); };
  $('#dlg-filter').addEventListener('close', () => render(true));
  $('#f-direct').onchange = (e) => { state.f.direct = e.target.checked; renderFilterChips(); };
  $('#filter-clear').onclick = (e) => { e.preventDefault(); state.f = freshFilters(); renderFilterChips(); };
  $('#btn-avail').onclick = () => {
    const only = state.f.layers.size === 1 && state.f.layers.has('owner');
    state.f.layers = only ? new Set(Object.keys(LAYERS)) : new Set(['owner']);
    renderFilterChips(); render(!only && state.listings.some((l) => l.kind === 'owner'));
    if (!only && !state.listings.some((l) => l.kind === 'owner')) toast('Belum ada tempat tersedia. Punya tempat untuk disewakan? Ketuk "🏠 Sewakan tempatku".');
  };
  $('#btn-seek').onclick = () => { resetListingForm('seeker'); startPick('seeker'); };
  $('#btn-owner').onclick = () => { resetListingForm('owner'); startPick('owner'); };
  $('#form-owner').addEventListener('submit', (e) => submitListing('owner', e));
  $('#form-seek').addEventListener('submit', (e) => submitListing('seeker', e));
  $('#form-owner').addEventListener('change', (e) => { if (['type', 'bedrooms'].includes(e.target.name)) updateAreaHint(); });
  $('#owner-photos').addEventListener('change', async (e) => {
    const files = [...e.target.files].slice(0, 5 - ownerPhotos.length); e.target.value = '';
    for (const f of files) { try { ownerPhotos.push(await resizePhoto(f)); } catch (err) { toast(err.message); } }
    renderThumbs();
  });
  ['#dlg-owner', '#dlg-seek'].forEach((s) => $(s).addEventListener('close', () => { if (!state.pickMode) state.map.clearPick(); }));
  $('#btn-info').onclick = () => $('#dlg-info').showModal();
  $('#btn-help').onclick = () => $('#dlg-welcome').showModal();
  $('#dlg-welcome').addEventListener('close', () => localStorage.setItem('sewajakarta.welcomed', '1'));
  $('#link-about').onclick = (e) => { e.preventDefault(); $('#dlg-about').showModal(); };
  $('#btn-check').onclick = () => openCheck();
  $('#form-check').addEventListener('submit', runCheck);
  $('#dlg-check').addEventListener('click', (e) => { if (e.target.id === 'check-share') { $('#dlg-check').close(); resetForm(); startPick('rent'); } });
  $('#search').addEventListener('submit', (e) => { e.preventDefault(); runSearch(); });
  $('#search-results').addEventListener('keydown', (e) => { if (e.key === 'Enter' && e.target.dataset.result) chooseResult(+e.target.dataset.result); });
  $('#search-q').addEventListener('keydown', (e) => { if (e.key === 'Escape') closeResults(); });
  $('#btn-repick').onclick = (e) => { e.preventDefault(); startPick('rent'); };
  $('#pick-cancel').onclick = () => { endPick(); state.map.clearPick(); };
  $('#btn-rail').onclick = toggleRail;
  $('#btn-spots').onclick = toggleSpots; $('#btn-spots').classList.toggle('on', spotsOn);
  $('#btn-me').onclick = () => {
    if (!navigator.geolocation) return toast('Browser ini tidak mendukung lokasi.');
    navigator.geolocation.getCurrentPosition((p) => state.map.setView(p.coords.latitude, p.coords.longitude, 15),
      () => toast('Lokasi tidak bisa diambil. Izinkan akses lokasi di browser, atau cari alamat di kotak pencarian.'), { timeout: 10000 });
  };
  dlgAdd.addEventListener('close', () => { if (!state.pickMode) state.map.clearPick(); });
  form.addEventListener('change', (e) => { if (e.target.name === 'via_broker') $('.broker-fee').hidden = e.target.value !== '1'; });
  [form.price, form.broker_fee, $('#form-check').price, $('#form-owner').price, $('#form-seek').budget].forEach(moneyInput);
  const wa = waLink(SHARE_TEXT + siteUrl());
  $('#btn-share-wa').href = wa; $('#btn-share-wa2').href = wa;
}

(async function init() {
  state.cfg = await api('/api/config');
  if (state.cfg.donateUrl) { const d = $('#btn-donate'); d.href = state.cfg.donateUrl; d.hidden = false; }
  if (state.cfg.promo) { const p = $('#promo'); p.hidden = false; p.textContent = state.cfg.promo.text; if (state.cfg.promo.url) p.href = state.cfg.promo.url; }
  try { state.map = state.cfg.mapsKey ? await googleAdapter($('#map'), state.cfg.mapsKey) : await leafletAdapter($('#map')); }
  catch { state.map = await leafletAdapter($('#map')); }
  if (!state.cfg.listings) $$('[data-needs-listings]').forEach((el) => (el.hidden = true));
  state.map.onClick(onMapClick);
  if (localStorage.getItem('sewajakarta.rail')) toggleRail();
  state.map.onZoom(() => state.rents.length && render());
  wire();
  await refresh();
  const kec = decodeURIComponent(location.hash).match(/^#kec=(.+)$/);
  const kk = kec && state.cfg.kecamatan.find((k) => k.name === kec[1]);
  if (kk) { localStorage.setItem('sewajakarta.welcomed', '1'); state.map.setView(kk.lat, kk.lng, 15); setTimeout(() => state.map.popup(kk.lat, kk.lng, spotHtml(kk.lat, kk.lng, kk)), 300); }
  const deep = location.hash.match(/^#(pin|listing)=([\w-]+)/);
  const r = deep && (deep[1] === 'pin' ? state.rents : state.listings).find((x) => x.id === deep[2]);
  if (r) { state.map.setView(r.lat, r.lng, 16); setTimeout(() => (deep[1] === 'pin' ? openPin(r) : openListing(r)), 300); }
  else if (!kk && !localStorage.getItem('sewajakarta.welcomed')) $('#dlg-welcome').showModal();
})();
