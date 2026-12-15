const $ = (s) => document.querySelector(s);
const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const rp = (n) => `Rp${Number(n).toLocaleString('id')}`;
let token = sessionStorage.getItem('adminToken') || '';

async function api(path, opts = {}) {
  const res = await fetch(path, { ...opts, headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' } });
  if (res.status === 401) { sessionStorage.removeItem('adminToken'); $('#login').hidden = false; throw new Error('Token salah'); }
  if (!res.ok) throw new Error((await res.json().catch(() => ({}))).error || res.status);
  return res;
}

async function load() {
  const { counts, items } = await (await api('/api/admin/queue')).json();
  $('#login').hidden = true;
  $('#counts').innerHTML = Object.entries(counts).map(([k, v]) => `<span>${k}: <b>${v}</b></span>`).join('') + `<span>antrean: <b>${items.length}</b></span>`;
  $('#list').innerHTML = items.length ? items.map((r) => `
    <div class="item" data-id="${esc(r.id)}">
      <div>
        <b>${rp(r.rent_monthly)}/bln</b> · ${esc(r.type)} · ${r.bedrooms} KT · ${esc(r.kecamatan)} (${esc(r.region)})
        ${r.period === 'tahun' ? `<span class="muted"> — dibayar ${rp(r.price)}/thn</span>` : ''}
        <div class="muted small">${new Date(r.created_at).toLocaleString('id')} · status: ${esc(r.status)} · bukti: ${esc(r.proof_status)} · laporan: ${r.reports}
          · <a target="_blank" rel="noopener" href="https://www.google.com/maps?q=${r.lat},${r.lng}">lihat lokasi</a></div>
        ${r.flag_reason ? `<div class="why">⚑ ${esc(r.flag_reason)}</div>` : ''}
        ${r.building ? `<div class="small">Gedung: ${esc(r.building)}</div>` : ''}
        ${r.note ? `<div class="small">“${esc(r.note)}”</div>` : ''}
        ${r.has_proof ? `<button class="small" data-proof="${esc(r.id)}">Lihat bukti</button><div class="proof"></div>` : ''}
      </div>
      <div class="acts">
        ${r.status === 'flagged' ? '<button class="ok" data-act="approve">Tampilkan</button><button data-act="hide">Sembunyikan</button>' : ''}
        ${r.proof_status === 'pending' ? '<button class="ok" data-act="approve_proof">Bukti valid ✓</button><button data-act="reject_proof">Tolak bukti</button>' : ''}
        <button class="danger" data-act="delete">Hapus</button>
      </div>
    </div>`).join('') : '<p>Antrean kosong 🎉</p>';
}

document.addEventListener('click', async (e) => {
  const act = e.target.dataset.act, proofId = e.target.dataset.proof;
  try {
    if (act) {
      const id = e.target.closest('.item').dataset.id;
      if (act === 'delete' && !confirm('Hapus permanen data ini?')) return;
      await api(`/api/admin/rents/${id}`, { method: 'POST', body: JSON.stringify({ action: act }) });
      await load();
    } else if (proofId) {
      const res = await api(`/api/admin/proof/${proofId}`);
      const url = URL.createObjectURL(await res.blob());
      const box = e.target.nextElementSibling;
      box.innerHTML = res.headers.get('content-type') === 'application/pdf' ? `<iframe src="${url}" width="100%" height="420"></iframe>` : `<img src="${url}" alt="bukti">`;
    } else if (e.target.id === 'export') {
      e.preventDefault();
      const blob = await (await api('/api/admin/export.csv')).blob();
      const a = Object.assign(document.createElement('a'), { href: URL.createObjectURL(blob), download: 'sewa-jakarta.csv' }); a.click();
    }
  } catch (err) { alert(err.message); }
});

$('#login').addEventListener('submit', (e) => {
  e.preventDefault(); token = $('#token').value.trim(); sessionStorage.setItem('adminToken', token); load().catch((err) => alert(err.message));
});

if (token) load().catch(() => {});
