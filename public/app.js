// Sewa Jakarta front-end. Google Maps when a key is configured, Leaflet/OSM otherwise.
const $ = (s, el = document) => el.querySelector(s);
const $$ = (s, el = document) => [...el.querySelectorAll(s)];
const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const rp = (n) => n == null ? '—' : n >= 1e6 ? `Rp${(n / 1e6).toLocaleString('id', { maximumFractionDigits: 1 })} jt` : `Rp${Math.round(n / 1e3)} rb`;
const rpFull = (n) => `Rp${Number(n).toLocaleString('id')}`;
const digits = (s) => String(s || '').replace(/\D/g, '');

const JAKARTA = { lat: -6.2088, lng: 106.8456 };
const TYPE_COLORS = { kos: '#e4572e', kontrakan: '#f39c12', apartemen: '#2e86ab', rumah: '#27ae60' };
const FURN = { kosongan: 'Kosongan', semi: 'Semi-furnished', full: 'Full-furnished' };

const OWN_KEY = 'sewajakarta.owned';
const owned = () => { try { return JSON.parse(localStorage.getItem(OWN_KEY) || '{}'); } catch { return {}; } };
const saveOwned = (id, token) => { const o = owned(); o[id] = token; localStorage.setItem(OWN_KEY, JSON.stringify(o)); };
const dropOwned = (id) => { const o = owned(); delete o[id]; localStorage.setItem(OWN_KEY, JSON.stringify(o)); };

const state = { cfg: null, rents: [], stats: {}, region: '', types: new Set(), pick: null, pickMode: false, sub: null };

async function api(path, opts = {}) {
  const res = await fetch(path, { ...opts, headers: { 'Content-Type': 'application/json', ...(opts.headers || {}) } });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(data.error || `HTTP ${res.status}`);
  return data;
}

// ---------- map adapters ----------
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
    restriction: { latLngBounds: { north: -5.95, south: -6.5, west: 106.5, east: 107.15 }, strictBounds: false },
  });
  const info = new g.InfoWindow();
  let markers = [], pickMarker = null, searchMarker = null;
  return {
    clear() { markers.forEach((m) => m.setMap(null)); markers = []; },
    add({ lat, lng, color, html, strong }) {
      const m = new g.Marker({ map, position: { lat, lng }, icon: {
        path: g.SymbolPath.CIRCLE, scale: strong ? 8 : 6.5, fillColor: color, fillOpacity: .9, strokeColor: strong ? '#111' : '#fff', strokeWeight: strong ? 2 : 1.5 } });
      m.addListener('click', () => { info.setContent(html); info.open({ map, anchor: m }); });
      markers.push(m);
    },
    onClick(cb) { map.addListener('click', (e) => cb(e.latLng.lat(), e.latLng.lng())); },
    setPick(lat, lng) { if (!pickMarker) pickMarker = new g.Marker({ map }); pickMarker.setPosition({ lat, lng }); pickMarker.setMap(map); },
    clearPick() { pickMarker?.setMap(null); },
    fit(points) {
      if (!points.length) return;
      const b = new g.LatLngBounds(); points.forEach((p) => b.extend(p)); map.fitBounds(b, 40);
    },
    setCursor(c) { map.setOptions({ draggableCursor: c }); },
    focus(lat, lng, html) {
      map.setCenter({ lat, lng }); map.setZoom(17);
      if (!searchMarker) searchMarker = new g.Marker({ map });
      searchMarker.setPosition({ lat, lng }); searchMarker.setMap(map);
      info.setContent(html); info.open({ map, anchor: searchMarker });
    },
    clearFocus() { searchMarker?.setMap(null); info.close(); },
  };
}

async function leafletAdapter(el) {
  const css = document.createElement('link'); css.rel = 'stylesheet'; css.href = 'https://unpkg.com/leaflet@1.9.4/dist/leaflet.css'; document.head.append(css);
  await loadScript('https://unpkg.com/leaflet@1.9.4/dist/leaflet.js');
  const map = L.map(el, { zoomControl: true }).setView([JAKARTA.lat, JAKARTA.lng], 12);
  L.tileLayer('https://{s}.tile.openstreetmap.org/{z}/{x}/{y}.png', { maxZoom: 19, attribution: '&copy; OpenStreetMap' }).addTo(map);
  const layer = L.layerGroup().addTo(map);
  let pickMarker = null, searchMarker = null;
  return {
    clear() { layer.clearLayers(); },
    add({ lat, lng, color, html, strong }) {
      L.circleMarker([lat, lng], { radius: strong ? 8 : 6.5, color: strong ? '#111' : '#fff', weight: strong ? 2 : 1.5, fillColor: color, fillOpacity: .9 })
        .bindPopup(html).addTo(layer);
    },
    onClick(cb) { map.on('click', (e) => cb(e.latlng.lat, e.latlng.lng)); },
    setPick(lat, lng) { if (!pickMarker) pickMarker = L.marker([lat, lng]); pickMarker.setLatLng([lat, lng]).addTo(map); },
    clearPick() { pickMarker?.remove(); },
    fit(points) { if (points.length) map.fitBounds(points.map((p) => [p.lat, p.lng]), { padding: [40, 40] }); },
    setCursor(c) { el.style.cursor = c; },
    focus(lat, lng, html) {
      map.setView([lat, lng], 17);
      if (!searchMarker) searchMarker = L.marker([lat, lng]);
      searchMarker.setLatLng([lat, lng]).addTo(map).bindPopup(html).openPopup();
    },
    clearFocus() { searchMarker?.remove(); },
  };
}

// ---------- region lookup (mirrors server/lib/kecamatan.js) ----------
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

// ---------- rendering ----------
function popupHtml(r) {
  const t = state.cfg.types[r.type];
  const bed = r.bedrooms === 0 ? 'Studio' : `${r.bedrooms} KT`;
  const inc = r.includes.length ? `Termasuk: ${r.includes.map(esc).join(', ')}` : '';
  const badges = [
    r.is_demo ? '<span class="badge demo">DEMO</span>' : '',
    r.trust === 'bukti' ? '<span class="badge proof">✓ Bukti dicek</span>' : r.trust === 'email' ? '<span class="badge">✓ Terverifikasi</span>' : '<span class="badge anon">Anonim</span>',
    r.via_broker === 1 ? `<span class="badge broker">Lewat makelar${r.broker_fee ? ' · fee ' + rp(r.broker_fee) : ''}</span>` : r.via_broker === 0 ? '<span class="badge direct">Langsung pemilik</span>' : '',
  ].join('');
  const date = new Date(r.created_at).toLocaleDateString('id', { month: 'short', year: 'numeric' });
  return `<div class="pop">
    <div class="price">${rp(r.rent_monthly)} <small>/ bulan</small></div>
    ${r.period === 'tahun' ? `<div class="meta">Dibayar ${rpFull(r.price)} / tahun</div>` : ''}
    <div><b>${esc(t)}</b> · ${bed}${r.size_m2 ? ` · ${r.size_m2} m²` : ''}${r.furnished ? ` · ${FURN[r.furnished]}` : ''}</div>
    <div class="meta">${esc(r.kecamatan)}, ${esc(state.cfg.regions[r.region].name)}${r.building ? ` · ${esc(r.building)}` : ''}</div>
    ${r.deposit_months != null ? `<div class="meta">Deposit ${r.deposit_months} bln</div>` : ''}
    ${inc ? `<div class="meta">${inc}</div>` : ''}
    ${r.note ? `<div class="note">“${esc(r.note)}”</div>` : ''}
    <div>${badges}</div>
    <div class="foot"><span class="meta small">${date}${r.move_in_year ? ` · masuk ${r.move_in_year}` : ''}</span>
      ${owned()[r.id] ? `<a href="#" class="own" data-delete="${esc(r.id)}">Hapus pin saya</a>` : `<a href="#" data-report="${esc(r.id)}">Laporkan</a>`}</div>
  </div>`;
}

function filtered() {
  const bed = $('#f-bed').value, max = +$('#f-max').value || Infinity;
  return state.rents.filter((r) =>
    (!state.region || r.region === state.region) &&
    (!state.types.size || state.types.has(r.type)) &&
    (bed === '' || (bed === '3' ? r.bedrooms >= 3 : r.bedrooms === +bed)) &&
    r.rent_monthly <= max &&
    (!$('#f-proof').checked || r.trust === 'bukti') &&
    (!$('#f-direct').checked || r.via_broker === 0) &&
    (!$('#f-verified').checked || r.trust !== 'anonim'));
}

function render(fit = false) {
  const list = filtered();
  state.map.clear();
  for (const r of list) state.map.add({ lat: r.lat, lng: r.lng, color: TYPE_COLORS[r.type], html: popupHtml(r), strong: r.trust === 'bukti' });
  $('#count').textContent = `· ${list.length} data`;
  if (fit && list.length) state.map.fit(list);
  renderBroker(list);
}

function renderChips() {
  const rc = $('#region-chips');
  rc.innerHTML = [['', 'Semua', '#999'], ...Object.entries(state.cfg.regions).map(([k, v]) => [k, v.name.replace('Jakarta ', ''), v.color])]
    .map(([k, n, c]) => `<button class="chip ${state.region === k ? 'on' : ''}" data-region="${k}"><span class="dot" style="background:${c}"></span>${n}</button>`).join('');
  $('#type-chips').innerHTML = Object.entries(state.cfg.types)
    .map(([k, n]) => `<button class="chip ${state.types.has(k) ? 'on' : ''}" data-type="${k}"><span class="dot" style="background:${TYPE_COLORS[k]}"></span>${n}</button>`).join('');
}

function renderStats() {
  const out = Object.entries(state.cfg.regions).map(([k, v]) => {
    const s = state.stats[k]; if (!s) return '';
    const rows = Object.entries(s.byType).map(([t, x]) => `<span>${state.cfg.types[t]}: <b>${x.median ? rp(x.median) : '—'}</b></span>`).join('');
    return `<div class="stat" data-region="${k}"><span class="name"><span class="dot" style="background:${v.color}"></span>${v.name}</span>
      <span class="muted small">${s.count} data</span><div class="rows">${rows}</div></div>`;
  }).join('');
  $('#stats').innerHTML = out;
}

function renderCounters() {
  const t = state.stats._totals; if (!t) return;
  const big = (n) => n >= 1e9 ? `Rp${(n / 1e9).toLocaleString('id', { maximumFractionDigits: 1 })} M` : rp(n);
  $('#counters').innerHTML = `<div><b>${t.count.toLocaleString('id')}</b>sewa asli dipetakan</div>
    <div><b>${big(t.monthlySum)}</b>sewa/bulan di peta</div>
    <div><b>${t.directPct == null ? '—' : t.directPct + '%'}</b>tanpa makelar</div>`;
}

function renderBroker(list) {
  const known = list.filter((r) => r.via_broker != null);
  if (known.length < 3) { $('#broker-box').innerHTML = ''; return; }
  const viaBroker = known.filter((r) => r.via_broker === 1);
  const fees = viaBroker.map((r) => r.broker_fee).filter(Boolean).sort((a, b) => a - b);
  const medFee = fees.length ? fees[fees.length >> 1] : null;
  $('#broker-box').innerHTML = `<div class="broker"><b>${Math.round(viaBroker.length / known.length * 100)}%</b> penyewa di filter ini lewat makelar.
    ${medFee ? `<br>Median fee makelar: <b>${rp(medFee)}</b>.` : ''}<br><span class="small">Bagikan datamu agar lebih banyak orang bisa sewa langsung.</span></div>`;
}

function renderRefs() {
  const refs = state.refs || [];
  $('#ref-box').hidden = !refs.length;
  const area = (r) => r.area || (r.region === 'jakarta' ? 'DKI Jakarta' : state.cfg.regions[r.region]?.name);
  $('#ref-list').innerHTML = refs.map((r) => `<div class="ref-item"><b>${esc(state.cfg.types[r.type])}${r.bedrooms ? ` · ${r.bedrooms === '0' ? 'studio' : r.bedrooms + ' KT'}` : ''} · ${esc(area(r))}</b>
    ${r.unit === 'm2' ? `${rp(r.low)}/m²/bulan` : `${r.high !== r.low ? `${rp(r.low)} – ${rp(r.high)}` : `rata-rata ${rp(r.low)}`}/bulan`}${r.basis === 'asking' ? ' <span class="muted">(harga penawaran)</span>' : ''}<br>
    <a href="${esc(r.url)}" target="_blank" rel="noopener">${esc(r.source)} · ${esc(r.period)}</a></div>`).join('');
}

async function refresh(fit = false) {
  [state.rents, state.stats, state.refs] = await Promise.all([api('/api/rents'), api('/api/stats'), api('/api/benchmarks').catch(() => [])]);
  renderRefs(); renderCounters();
  $('#demo-banner').hidden = !(state.rents.length && state.rents.every((r) => r.is_demo));
  renderStats(); render(fit);
}

// ---------- submission flow ----------
const dlgAdd = $('#dlg-add'), form = $('#form-add');
function showStep(name) { $$('.step', form).forEach((s) => (s.hidden = s.dataset.step !== name)); }

function startPick() {
  state.pickMode = true; $('#pick-hint').hidden = false; state.map.setCursor('crosshair');
  if (dlgAdd.open) dlgAdd.close();
  $('#panel').classList.remove('open');
}
function endPick() { state.pickMode = false; $('#pick-hint').hidden = true; state.map.setCursor(''); }

function onMapClick(lat, lng) {
  if (!state.pickMode) return;
  const loc = locate(lat, lng);
  if (!loc) { alert('Titik ini di luar DKI Jakarta (Pusat, Utara, Barat, Selatan, Timur). Coba titik lain.'); return; }
  state.pick = { lat, lng, loc };
  state.map.setPick(lat, lng);
  endPick();
  $('#loc-label').textContent = `📍 Kec. ${loc.name}, ${state.cfg.regions[loc.region].name}`;
  showStep('form'); $('#add-error').textContent = '';
  dlgAdd.showModal();
  mountTurnstile().catch(() => {});
}

form.addEventListener('submit', async (e) => {
  e.preventDefault();
  const fd = new FormData(form);
  const body = Object.fromEntries([...fd.entries()].filter(([k]) => k !== 'includes' && k !== 'code'));
  body.includes = fd.getAll('includes');
  body.price = digits(body.price); body.broker_fee = digits(body.broker_fee);
  Object.assign(body, { lat: state.pick.lat, lng: state.pick.lng, turnstile: turnstileToken });
  const btn = $('button[type=submit]', form); btn.disabled = true; $('#add-error').textContent = '';
  try {
    const r = await api('/api/rents', { method: 'POST', body: JSON.stringify(body) });
    state.sub = { id: r.id };
    if (r.needsVerify) {
      showDevCode(r.devCode);
      showStep('otp'); $('input[name=code]', form).focus();
    } else {
      state.sub.ownerToken = r.ownerToken; saveOwned(r.id, r.ownerToken);
      showDone(r.status, true);
    }
  } catch (err) { $('#add-error').textContent = err.message; if (turnstileId !== null) { window.turnstile.reset(turnstileId); turnstileToken = null; } }
  finally { btn.disabled = false; }
});

function showDevCode(code) {
  $('#devcode').hidden = !code;
  if (code) $('#devcode').textContent = `Mode pengembangan (email belum diatur): kodenya ${code}`;
}

$('#btn-verify').onclick = async () => {
  $('#otp-error').textContent = '';
  try {
    const r = await api(`/api/rents/${state.sub.id}/verify`, { method: 'POST', body: JSON.stringify({ code: digits($('input[name=code]', form).value) }) });
    state.sub.ownerToken = r.ownerToken; saveOwned(state.sub.id, r.ownerToken);
    showDone(r.status, false);
  } catch (err) { $('#otp-error').textContent = err.message; }
};

function showDone(status, anon) {
  $('#done-msg').textContent = status === 'visible'
    ? `Datamu sudah tampil di peta${anon ? ' sebagai “anonim”' : ' dengan lencana ✓'}. Terima kasih sudah membantu sesama penyewa! Kamu bisa menghapusnya kapan saja dari browser ini.`
    : 'Datamu cukup jauh dari harga rata-rata area ini, jadi akan dicek admin dulu sebelum tampil.';
  showStep('proof'); state.map.clearPick(); refresh();
}

$('#btn-resend').onclick = async () => {
  try { const r = await api(`/api/rents/${state.sub.id}/resend`, { method: 'POST' }); showDevCode(r.devCode); $('#otp-error').textContent = 'Kode baru dikirim.'; }
  catch (err) { $('#otp-error').textContent = err.message; }
};

$('#btn-proof').onclick = async () => {
  const f = $('#proof-file').files[0]; $('#proof-error').textContent = '';
  if (!f) { $('#proof-error').textContent = 'Pilih file dulu.'; return; }
  if (f.size > 4 * 1024 * 1024) { $('#proof-error').textContent = 'Maksimal 4 MB.'; return; }
  const file = await new Promise((ok) => { const fr = new FileReader(); fr.onload = () => ok(fr.result); fr.readAsDataURL(f); });
  try {
    await api(`/api/rents/${state.sub.id}/proof`, { method: 'POST', body: JSON.stringify({ file, ownerToken: state.sub.ownerToken }) });
    $('#done-title').textContent = 'Bukti terkirim 🙏';
    $('#done-msg').textContent = 'Admin akan mengecek dan menghapus file setelahnya. Lencana “Bukti dicek” akan muncul jika disetujui.';
    $('.proof-box').hidden = true; $('#btn-proof').hidden = true;
  } catch (err) { $('#proof-error').textContent = err.message; }
};

function resetForm() {
  form.reset(); $('.proof-box').hidden = false; $('#btn-proof').hidden = false; $('#done-title').textContent = 'Terima kasih! ✅';
  $('.broker-fee').hidden = true; state.sub = null;
}

// ---------- place search ----------
let searchResults = [];
function closeResults() { $('#search-results').hidden = true; }

async function runSearch() {
  const q = $('#search-q').value.trim();
  const list = $('#search-results');
  if (q.length < 3) { list.innerHTML = '<li class="note">Ketik minimal 3 huruf.</li>'; list.hidden = false; return; }
  list.innerHTML = '<li class="note">Mencari…</li>'; list.hidden = false;
  $('#search-btn').disabled = true;
  try {
    searchResults = await api(`/api/geocode?q=${encodeURIComponent(q)}`);
    list.innerHTML = searchResults.length
      ? searchResults.map((r, i) => `<li tabindex="0" data-result="${i}"><b>${esc(r.name)}</b><span>${esc(r.address)}</span></li>`).join('')
        + '<li class="attrib">Data lokasi © OpenStreetMap</li>'
      : '<li class="note">Tidak ditemukan di DKI Jakarta. Coba nama gedung, jalan, atau kelurahan lain, atau klik langsung di peta.</li>';
  } catch (err) { list.innerHTML = `<li class="note">${esc(err.message)}</li>`; }
  finally { $('#search-btn').disabled = false; }
}

// Use the place name as the building name, unless it's just a street or the user typed one.
function prefillBuilding(r) {
  if (dlgAdd.open && !form.building.value && !/^(jalan|jl\.?|gang|gg\.?)\s/i.test(r.name)) form.building.value = r.name.slice(0, 80);
}

function chooseResult(i) {
  const r = searchResults[i]; if (!r) return;
  closeResults();
  $('#search-q').value = r.name;
  if (state.pickMode) { state.map.clearFocus(); onMapClick(r.lat, r.lng); prefillBuilding(r); return; }
  state.map.focus(r.lat, r.lng, `<div class="pop"><b>${esc(r.name)}</b><div class="meta small">${esc(r.address)}</div>
    <button class="primary small add-here" data-add-here="${i}">+ Tambah sewa di lokasi ini</button></div>`);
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

function renderCheck(r) {
  const box = $('#check-result'); box.hidden = false;
  const what = `${state.cfg.types[r.type]}${r.type === 'kos' ? '' : ` · ${r.bedrooms === '0' ? 'studio' : r.bedrooms + ' KT'}`}`;
  const share = '<button type="button" class="small" id="check-share">+ Bagikan harga sewamu juga</button>';
  if (r.source === 'none') {
    box.innerHTML = `<div class="verdict">Belum cukup data</div>
      <p class="small">Baru ada ${r.n} data ${esc(what)} terverifikasi di seluruh Jakarta. Kami butuh minimal ${r.needed} data serupa sebelum bisa menilai, supaya satu data aneh tidak menentukan harga “wajar”.</p>
      <p class="small">Bantu lengkapi: bagikan harga sewamu (anonim, 1 menit).</p>${share}`;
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
    box.innerHTML = `${head}<div class="ref-note"><b>Berdasarkan referensi publik</b>, belum dari data penyewa (baru ${r.n} data terverifikasi). ${src}</div>${share}`;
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
    <p class="muted small">Dari data penyewa terverifikasi${r.level === 'kecamatan' ? '' : ` (data di Kec. ${esc(r.kecamatan)} belum cukup, jadi dibandingkan dengan ${esc(r.area)})`}. Harga tahunan dibagi 12.</p>${share}`;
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
  if (!window.turnstile) {
    await loadScript('https://challenges.cloudflare.com/turnstile/v0/api.js?render=explicit');
  }
  if (turnstileId !== null) { window.turnstile.reset(turnstileId); turnstileToken = null; return; }
  turnstileId = window.turnstile.render('#turnstile-box', {
    sitekey: key, language: 'id', appearance: 'interaction-only',
    callback: (t) => { turnstileToken = t; }, 'expired-callback': () => { turnstileToken = null; },
  });
}

// ---------- wiring ----------
function wire() {
  document.addEventListener('click', async (e) => {
    const res = e.target.closest('[data-result]');
    if (res) { chooseResult(+res.dataset.result); return; }
    const addHere = e.target.closest('[data-add-here]');
    if (addHere) {
      const r = searchResults[+addHere.dataset.addHere];
      state.map.clearFocus(); resetForm(); state.pickMode = true; onMapClick(r.lat, r.lng); prefillBuilding(r); return;
    }
    if (!e.target.closest('#search')) closeResults();
    const del = e.target.closest('[data-delete]');
    if (del) {
      e.preventDefault();
      if (!confirm('Hapus pin ini secara permanen?')) return;
      try { await api(`/api/rents/${del.dataset.delete}/delete`, { method: 'POST', body: JSON.stringify({ ownerToken: owned()[del.dataset.delete] }) }); dropOwned(del.dataset.delete); refresh(); }
      catch (err) { alert(err.message); }
      return;
    }
    const t = e.target.closest('[data-region],[data-type],[data-report],[data-close]');
    if (!t) return;
    if (t.dataset.close !== undefined) { t.closest('dialog').close(); return; }
    if (t.dataset.report) {
      e.preventDefault();
      const reason = prompt('Kenapa data ini salah? (cth. harga tidak masuk akal, spam)');
      if (reason == null) return;
      try { await api(`/api/rents/${t.dataset.report}/report`, { method: 'POST', body: JSON.stringify({ reason }) }); alert('Terima kasih, laporan diterima.'); }
      catch (err) { alert(err.message); }
      return;
    }
    if (t.dataset.region !== undefined) { state.region = state.region === t.dataset.region ? '' : t.dataset.region; }
    if (t.dataset.type) { state.types.has(t.dataset.type) ? state.types.delete(t.dataset.type) : state.types.add(t.dataset.type); }
    renderChips(); render(true);
  });
  ['#f-bed', '#f-max', '#f-proof', '#f-direct', '#f-verified'].forEach((s) => $(s).addEventListener('change', () => render()));
  $('#btn-add').onclick = () => { resetForm(); startPick(); };
  $('#search').addEventListener('submit', (e) => { e.preventDefault(); runSearch(); });
  $('#btn-check').onclick = () => { fillKecamatan(); $('#check-result').hidden = true; $('#dlg-check').showModal(); };
  $('#form-check').addEventListener('submit', runCheck);
  $('#form-check').price.addEventListener('input', (e) => { const d = digits(e.target.value); e.target.value = d ? Number(d).toLocaleString('id') : ''; });
  $('#dlg-check').addEventListener('click', (e) => { if (e.target.id === 'check-share') { $('#dlg-check').close(); resetForm(); startPick(); } });
  $('#search-results').addEventListener('keydown', (e) => { if (e.key === 'Enter' && e.target.dataset.result) chooseResult(+e.target.dataset.result); });
  $('#search-q').addEventListener('keydown', (e) => { if (e.key === 'Escape') closeResults(); });
  $('#btn-repick').onclick = startPick;
  $('#pick-cancel').onclick = () => { endPick(); state.map.clearPick(); };
  $('#btn-about').onclick = $('#link-about').onclick = (e) => { e.preventDefault(); $('#dlg-about').showModal(); };
  $('#panel-toggle').onclick = () => $('#panel').classList.toggle('open');
  dlgAdd.addEventListener('close', () => { if (!state.pickMode) state.map.clearPick(); });
  form.addEventListener('change', (e) => { if (e.target.name === 'via_broker') $('.broker-fee').hidden = e.target.value !== '1'; });
  form.price.addEventListener('input', (e) => { const d = digits(e.target.value); e.target.value = d ? Number(d).toLocaleString('id') : ''; });
  form.broker_fee.addEventListener('input', (e) => { const d = digits(e.target.value); e.target.value = d ? Number(d).toLocaleString('id') : ''; });
}

(async function init() {
  state.cfg = await api('/api/config');
  if (state.cfg.donateUrl) { const d = $('#btn-donate'); d.href = state.cfg.donateUrl; d.hidden = false; }
  if (state.cfg.promo) { const p = $('#promo'); p.hidden = false; p.textContent = state.cfg.promo.text; if (state.cfg.promo.url) p.href = state.cfg.promo.url; }
  try { state.map = state.cfg.mapsKey ? await googleAdapter($('#map'), state.cfg.mapsKey) : await leafletAdapter($('#map')); }
  catch { state.map = await leafletAdapter($('#map')); }
  state.map.onClick(onMapClick);
  renderChips(); wire();
  await refresh();
})();
