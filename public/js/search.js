const $ = (s) => document.querySelector(s);
const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));

const clock = () => { $('#utc').textContent = new Date().toISOString().slice(11, 19); };
clock();
setInterval(clock, 1000);

fetch('/api/config').then((r) => r.json()).then((c) => {
  document.querySelectorAll('.station').forEach((e) => { e.textContent = c.station; });
  document.title = `${c.station} — Log Search`;
  $('#total').textContent = c.total;
}).catch(() => {});

async function search(call) {
  const out = $('#result');
  out.innerHTML = '<p class="empty">กำลังค้นหา…</p>';
  try {
    const r = await fetch('/api/public/search?call=' + encodeURIComponent(call));
    const d = await r.json();
    if (!r.ok) throw new Error(d.error || 'ค้นหาไม่สำเร็จ');
    history.replaceState(null, '', '?call=' + encodeURIComponent(d.call));
    if (!d.rows.length) {
      out.innerHTML = `<div class="card empty">ไม่พบ QSO ของ <b class="mono">${esc(d.call)}</b> ใน log ของ ${esc(d.station)}<br>Not in log — please check your callsign.</div>`;
      return;
    }
    out.innerHTML = `
      <p>พบ <b>${d.rows.length}</b> QSO ระหว่าง <b class="mono">${esc(d.call)}</b> กับ <b class="mono">${esc(d.station)}</b></p>
      <div class="table-wrap"><table>
        <thead><tr><th>Date (UTC)</th><th>Time (UTC)</th><th>Callsign</th><th>Band</th><th>Mode</th><th>RST sent</th></tr></thead>
        <tbody>${d.rows.map((q) => `<tr><td>${esc(q.qso_date)}</td><td>${esc(q.time_on)}</td><td class="call">${esc(q.call)}</td><td>${esc(q.band)}</td><td>${esc(q.mode)}</td><td>${esc(q.rst_sent)}</td></tr>`).join('')}</tbody>
      </table></div>`;
  } catch (e) {
    out.innerHTML = `<div class="card empty">${esc(e.message)}</div>`;
  }
}

$('#call').addEventListener('input', (e) => { e.target.value = e.target.value.toUpperCase().replace(/\s/g, ''); });
$('#searchForm').addEventListener('submit', (e) => {
  e.preventDefault();
  const call = $('#call').value.trim();
  if (call) search(call);
});

const initial = new URLSearchParams(location.search).get('call');
if (initial) { $('#call').value = initial.toUpperCase(); search(initial); }
