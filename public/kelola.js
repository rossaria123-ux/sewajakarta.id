// Private manage page, opened from the link we email. The token lives in the URL hash,
// so it is never sent to the server in a request line or Referer header.
const $ = (s) => document.querySelector(s);
const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const rp = (n) => `Rp${Number(n).toLocaleString('id')}`;
const date = (t) => new Date(t).toLocaleDateString('id', { day: 'numeric', month: 'long', year: 'numeric' });
const TYPES = { kos: 'Kos', kontrakan: 'Kontrakan', apartemen: 'Apartemen', rumah: 'Rumah' };
const [id, token] = location.hash.slice(1).split('.');
const box = $('#box');

async function call(action) {
  const res = await fetch(`/api/listings/${encodeURIComponent(id)}/manage`, {
    method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ token, action }),
  });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(data.error || 'Gagal');
  return data;
}

function render(l, justConfirmed) {
  if (l.deleted) { box.innerHTML = '<h2>Sudah dihapus 👋</h2><p>Iklan/pencarianmu dan fotonya sudah dihapus permanen.</p>'; return; }
  const owner = l.kind === 'owner';
  const what = owner
    ? `${TYPES[l.type]}${l.type === 'kos' ? '' : l.bedrooms === 0 ? ' · studio' : ` · ${l.bedrooms} kamar`} · ${rp(l.rent_monthly)}/bulan`
    : `Cari ${l.type.split(',').map((t) => TYPES[t]).join(' / ')} · maks. ${rp(l.rent_monthly)}/bulan · radius ${l.radius_km} km`;
  const STATUS = { live: 'Tayang di peta', pending: 'Belum tayang', done: owner ? 'Sudah tersewa' : 'Sudah dapat tempat', expired: 'Kedaluwarsa', hidden: 'Disembunyikan (dilaporkan)' };
  box.innerHTML = `
    ${justConfirmed ? `<h2>${owner ? 'Iklanmu sudah tayang! 🎉' : 'Pencarianmu sudah aktif! 🎉'}</h2>` : `<h2>${owner ? 'Kelola iklan' : 'Kelola pencarian'}</h2>`}
    <span class="status ${l.status}">${STATUS[l.status] || l.status}</span>
    <p><b>${esc(what)}</b><br><span class="muted">Kec. ${esc(l.kecamatan)}</span></p>
    <p class="small muted">Kontak yang ditampilkan: WhatsApp +${esc(l.whatsapp)} · ${esc(l.email)}</p>
    ${l.status === 'live' && l.expires_at ? `<p class="small">Aktif sampai <b>${date(l.expires_at)}</b>.</p>` : ''}
    ${l.matches ? `<div><b>${l.matches.length ? 'Sudah ada yang cocok:' : 'Belum ada tempat yang cocok.'}</b>
      ${l.matches.length ? `<ul>${l.matches.map((m) => `<li><a href="/#listing=${esc(m.id)}">${esc(m.text)}</a></li>`).join('')}</ul>` : '<p class="small muted">Kami akan email kamu begitu ada pemilik yang memasang tempat yang cocok.</p>'}</div>` : ''}
    ${l.status === 'live' ? `<a class="btn wide" href="/#listing=${esc(l.id)}">Lihat di peta</a>` : ''}
    ${['live', 'expired'].includes(l.status) ? `<button class="btn ${l.status === 'expired' ? 'primary ' : ''}wide" data-act="renew">Perpanjang ${owner ? 30 : 60} hari</button>` : ''}
    ${l.status === 'live' ? `<button class="btn wide" data-act="done">${owner ? '✅ Sudah tersewa — turunkan iklan' : '✅ Sudah dapat tempat — matikan pencarian'}</button>` : ''}
    <button class="btn wide danger" data-act="delete">Hapus permanen</button>
    <p class="error" id="err"></p>`;
}

box.addEventListener('click', async (e) => {
  const act = e.target.closest('[data-act]')?.dataset.act; if (!act) return;
  // Second tap confirms (in-app browsers like Gmail's often block confirm() popups silently).
  const btn = e.target.closest('[data-act]');
  if (act === 'delete' && !btn.dataset.armed) {
    btn.dataset.armed = '1'; btn.textContent = 'Yakin? Ketuk sekali lagi untuk hapus permanen'; btn.classList.add('armed');
    setTimeout(() => { if (btn.isConnected) { delete btn.dataset.armed; btn.textContent = 'Hapus permanen'; btn.classList.remove('armed'); } }, 6000);
    return;
  }
  btn.disabled = true;
  try { render(await call(act)); } catch (err) { btn.disabled = false; $('#err').textContent = err.message; }
});

(async () => {
  if (!id || !token) { box.innerHTML = '<p>Link tidak lengkap. Buka lagi link dari emailmu.</p>'; return; }
  try {
    const first = await call('view');
    if (first.status === 'pending') render(await call('confirm'), true); else render(first);
  } catch (err) { box.innerHTML = `<p>${esc(err.message)}</p><p><a href="/">Kembali ke peta</a></p>`; }
})();
