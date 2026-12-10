import { BANDS, bandFromFreq, parseAdif, buildAdif, buildCsv } from './adif.js';

const $ = (s, el = document) => el.querySelector(s);
const $$ = (s, el = document) => [...el.querySelectorAll(s)];
const F = (id) => $('#f-' + id);
const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const store = {
  get(k, d) { try { const v = localStorage.getItem(k); return v === null ? d : JSON.parse(v); } catch { return d; } },
  set(k, v) { try { localStorage.setItem(k, JSON.stringify(v)); } catch { /* storage unavailable */ } },
};

let config = { station: 'E25YMZ', grid: '' };

// ---------------- API ----------------
async function api(path, { method = 'GET', body, allow401 = false } = {}) {
  const opts = { method, headers: { 'X-LogBook': '1' }, credentials: 'same-origin' };
  if (body !== undefined) { opts.headers['content-type'] = 'application/json'; opts.body = JSON.stringify(body); }
  const r = await fetch(path, opts);
  let data = null;
  try { data = await r.json(); } catch { /* not JSON */ }
  if (r.status === 401 && !allow401) { showLogin(); throw new Error('กรุณาเข้าสู่ระบบ'); }
  if (!r.ok) throw new Error(data?.error || `HTTP ${r.status}`);
  return data;
}

function toast(msg, kind = 'ok') {
  const t = $('#toast');
  t.textContent = msg;
  t.className = 'show ' + kind;
  clearTimeout(toast.t);
  toast.t = setTimeout(() => { t.className = ''; }, 2500);
}

// ---------------- clock ----------------
function utcNow() {
  const iso = new Date().toISOString();
  return { date: iso.slice(0, 10), time: iso.slice(11, 16), full: iso.slice(11, 19) };
}
function tick() {
  const n = utcNow();
  $('#utc').textContent = n.full;
  if ($('#realtime').checked) { F('date').value = n.date; F('time').value = n.time; }
  updateTimer();
}
setInterval(tick, 1000);

// ---------------- views ----------------
function showLogin() {
  $('#login').hidden = false;
  $('#nav').hidden = true;
  $$('.tab').forEach((t) => { t.hidden = true; });
  $('#password').focus();
}
function showApp() {
  $('#login').hidden = true;
  $('#nav').hidden = false;
  showTab('entry');
}
function showTab(name) {
  $$('.tab').forEach((t) => { t.hidden = t.id !== 'tab-' + name; });
  $$('#nav [data-tab]').forEach((b) => b.classList.toggle('active', b.dataset.tab === name));
  if (name === 'entry') { loadRecent(); loadStats(); F('call').focus(); }
  if (name === 'log') loadLog(1);
}
$$('#nav [data-tab]').forEach((b) => b.addEventListener('click', () => showTab(b.dataset.tab)));

$('#loginForm').addEventListener('submit', async (e) => {
  e.preventDefault();
  $('#loginErr').textContent = '';
  try {
    await api('/api/login', { method: 'POST', body: { password: $('#password').value }, allow401: true });
    $('#password').value = '';
    showApp();
  } catch (err) { $('#loginErr').textContent = err.message; }
});
$('#logoutBtn').addEventListener('click', async () => {
  await api('/api/logout', { method: 'POST' }).catch(() => {});
  showLogin();
});

// ---------------- entry form ----------------
function fillBands(sel, withAll) {
  sel.innerHTML = (withAll ? '<option value="">ทุกย่าน</option>' : '') + BANDS.map(([b]) => `<option>${b}</option>`).join('');
}

function setDefaultRst() {
  const m = F('mode').value.toUpperCase();
  const r = ['CW', 'RTTY', 'PSK31'].includes(m) ? '599' : ['FT8', 'FT4', 'JS8'].includes(m) ? '-10' : '59';
  F('rst_sent').value = r;
  F('rst_rcvd').value = r;
}

const AUTO_FIELDS = ['name', 'qth', 'gridsquare'];
let lookupTimer;
let lookupSeq = 0;

F('call').addEventListener('input', (e) => {
  const pos = e.target.selectionStart;
  e.target.value = e.target.value.toUpperCase().replace(/\s/g, '');
  e.target.setSelectionRange(pos, pos);
  clearTimeout(lookupTimer);
  lookupTimer = setTimeout(lookup, 300);
});
F('freq').addEventListener('input', () => {
  const b = bandFromFreq(F('freq').value);
  if (b && b !== F('band').value) { F('band').value = b; store.set('lb.band', b); lookup(); }
});
F('band').addEventListener('change', () => { store.set('lb.band', F('band').value); lookup(); });
F('mode').addEventListener('change', () => {
  F('mode').value = F('mode').value.toUpperCase().trim();
  store.set('lb.mode', F('mode').value);
  setDefaultRst();
  lookup();
});
AUTO_FIELDS.forEach((k) => F(k).addEventListener('input', () => { delete F(k).dataset.auto; }));

$('#realtime').addEventListener('change', () => {
  const rt = $('#realtime').checked;
  F('date').disabled = rt;
  F('time').disabled = rt;
  if (!rt) F('date').focus();
});

async function lookup() {
  const call = F('call').value.trim();
  const seq = ++lookupSeq;
  // Clear anything filled in automatically for a previous callsign
  AUTO_FIELDS.forEach((k) => { if (F(k).dataset.auto) { F(k).value = ''; delete F(k).dataset.auto; } });
  if (call.length < 3) { $('#history').innerHTML = ''; return; }
  const p = new URLSearchParams({ call, band: F('band').value, mode: F('mode').value });
  if (contestOn()) p.set('contest', $('#c-id').value.trim());
  try {
    const d = await api('/api/lookup?' + p);
    if (seq !== lookupSeq) return; // a newer lookup is on its way
    const last = d.rows[0];
    if (last) {
      AUTO_FIELDS.forEach((k) => {
        if (!F(k).value && last[k]) { F(k).value = last[k]; F(k).dataset.auto = '1'; }
      });
    }
    renderHistory(d);
  } catch { /* lookup is best-effort */ }
}

function renderHistory(d) {
  const box = $('#history');
  if (!d.total) { box.innerHTML = '<span class="badge new">NEW</span> ยังไม่เคยติดต่อสถานีนี้'; return; }
  let badge = '';
  if (d.dupe) {
    badge = contestOn()
      ? '<span class="badge dupe">DUPE</span> ติดต่อแล้วใน contest นี้ (band/mode เดียวกัน) · '
      : '<span class="badge worked">WORKED</span> เคยติดต่อ band/mode นี้แล้ว · ';
  }
  box.innerHTML = `${badge}เคยติดต่อ ${d.total} ครั้ง · ล่าสุด: `
    + d.rows.slice(0, 4).map((r) => `<span class="mono">${esc(r.qso_date)} ${esc(r.time_on)} ${esc(r.band)} ${esc(r.mode)}</span>`).join(' | ');
}

function clearEntry() {
  ['call', 'srx', 'name', 'qth', 'gridsquare', 'comment'].forEach((k) => { F(k).value = ''; delete F(k).dataset.auto; });
  $('#history').innerHTML = '';
  F('call').focus();
}
$('#clearBtn').addEventListener('click', clearEntry);
document.addEventListener('keydown', (e) => {
  if (e.key === 'Escape' && !$('#tab-entry').hidden && !$('#editDlg').open) { e.preventDefault(); clearEntry(); }
});

$('#qsoForm').addEventListener('submit', async (e) => {
  e.preventDefault();
  const n = utcNow();
  const rt = $('#realtime').checked;
  const body = {
    call: F('call').value.trim(),
    qso_date: rt ? n.date : F('date').value,
    time_on: rt ? n.time : F('time').value,
    band: F('band').value,
    mode: F('mode').value,
    freq: F('freq').value,
    rst_sent: F('rst_sent').value,
    rst_rcvd: F('rst_rcvd').value,
    name: F('name').value,
    qth: F('qth').value,
    gridsquare: F('gridsquare').value,
    comment: F('comment').value,
  };
  if (contestOn()) {
    body.contest_id = $('#c-id').value.trim();
    body.stx = F('stx').value;
    body.srx = F('srx').value;
  }
  const btn = $('#saveBtn');
  btn.disabled = true;
  try {
    const r = await api('/api/qso', { method: 'POST', body });
    toast(`บันทึก ${r.qso.call} แล้ว`);
    if (contestOn()) { F('stx').value = (Number(r.qso.stx) || 0) + 1; sessionAdd(); }
    clearEntry();
    loadRecent();
    loadStats();
  } catch (err) {
    toast(err.message, 'err');
  } finally {
    btn.disabled = false;
    F('call').focus();
  }
});

// ---------------- contest / portable mode ----------------
const contestOn = () => $('#contestOn').checked;
let session = store.get('lb.session', { start: null, qsos: [] });

function applyContestUi() {
  $('#contestPanel').hidden = !contestOn();
  $$('.contest-only').forEach((el) => { el.hidden = !contestOn(); });
}
$('#contestOn').addEventListener('change', () => {
  applyContestUi();
  store.set('lb.contestOn', contestOn());
  if (contestOn()) refreshSerial();
  lookup();
});
$('#c-id').addEventListener('change', () => {
  store.set('lb.contestId', $('#c-id').value.trim());
  refreshSerial();
  lookup();
});
async function refreshSerial() {
  try {
    const d = await api('/api/contest/next?contest=' + encodeURIComponent($('#c-id').value.trim()));
    F('stx').value = d.next;
  } catch { /* ignore */ }
}

function saveSession() { store.set('lb.session', session); }
function sessionAdd() { if (session.start) { session.qsos.push(Date.now()); saveSession(); } }
$('#timerStart').addEventListener('click', () => { session = { start: Date.now(), qsos: [] }; saveSession(); updateTimer(); });
$('#timerStop').addEventListener('click', () => { session.start = null; saveSession(); updateTimer(); });

function updateTimer() {
  if (!session.start) {
    $('#timer').textContent = '00:00:00';
    $('#rate').textContent = `${session.qsos.length} QSO · หยุดอยู่`;
    return;
  }
  const s = Math.floor((Date.now() - session.start) / 1000);
  const pad = (x) => String(x).padStart(2, '0');
  $('#timer').textContent = `${pad(Math.floor(s / 3600))}:${pad(Math.floor(s / 60) % 60)}:${pad(s % 60)}`;
  const lastHour = session.qsos.filter((t) => Date.now() - t < 3600_000).length;
  $('#rate').textContent = `${session.qsos.length} QSO · ${lastHour} / ชม. ล่าสุด`;
}

// ---------------- recent & stats ----------------
const HEAD = '<thead><tr><th>วันที่</th><th>UTC</th><th>Callsign</th><th>Band</th><th>Mode</th><th>Freq</th><th>RST S/R</th><th>ชื่อ</th><th>QTH</th><th>Contest</th><th></th></tr></thead>';
function rowHtml(q, withActions) {
  const contest = q.contest_id || q.stx != null
    ? `${esc(q.contest_id || '')} ส่ง #${esc(q.stx ?? '-')}${q.srx ? ` · รับ ${esc(q.srx)}` : ''}` : '';
  const actions = withActions
    ? `<button class="sm" data-edit="${q.id}">แก้ไข</button> <button class="sm danger" data-del="${q.id}">ลบ</button>` : '';
  return `<tr><td>${esc(q.qso_date)}</td><td class="mono">${esc(q.time_on)}</td><td class="call">${esc(q.call)}</td>
    <td>${esc(q.band)}</td><td>${esc(q.mode)}</td><td class="mono">${esc(q.freq)}</td>
    <td class="mono">${esc(q.rst_sent)}/${esc(q.rst_rcvd)}</td><td>${esc(q.name)}</td><td>${esc(q.qth)}</td>
    <td>${contest}</td><td>${actions}</td></tr>`;
}

const rowCache = new Map();
async function loadRecent() {
  try {
    const d = await api('/api/qso?size=15');
    d.rows.forEach((q) => rowCache.set(q.id, q));
    $('#recent').innerHTML = HEAD + '<tbody>' + (d.rows.length
      ? d.rows.map((q) => rowHtml(q, true)).join('')
      : '<tr><td colspan="11" class="empty">ยังไม่มี QSO — เริ่มบันทึกได้เลย</td></tr>') + '</tbody>';
  } catch { /* handled by api() */ }
}
async function loadStats() {
  try {
    const s = await api('/api/stats');
    $('#stats').innerHTML = `<span class="chip">ทั้งหมด <b>${s.total}</b> QSO</span><span class="chip"><b>${s.calls}</b> callsign</span>`
      + s.bands.map((b) => `<span class="chip">${esc(b.band)} <b>${b.n}</b></span>`).join('')
      + s.modes.map((m) => `<span class="chip">${esc(m.mode)} <b>${m.n}</b></span>`).join('');
  } catch { /* ignore */ }
}

// ---------------- full log ----------------
let logPage = 1;
let logPages = 1;
function formParams(form) {
  const p = new URLSearchParams();
  for (const [k, v] of new FormData(form)) if (String(v).trim()) p.set(k, String(v).trim());
  return p;
}
async function loadLog(page) {
  logPage = page;
  const p = formParams($('#fltForm'));
  p.set('page', page);
  p.set('size', 50);
  try {
    const d = await api('/api/qso?' + p);
    d.rows.forEach((q) => rowCache.set(q.id, q));
    logPages = Math.max(1, Math.ceil(d.total / d.size));
    $('#logTable').innerHTML = HEAD + '<tbody>' + (d.rows.length
      ? d.rows.map((q) => rowHtml(q, true)).join('')
      : '<tr><td colspan="11" class="empty">ไม่พบ QSO ตามเงื่อนไข</td></tr>') + '</tbody>';
    $('#pageInfo').textContent = `หน้า ${page} / ${logPages} · ${d.total} รายการ`;
    $('#prevPage').disabled = page <= 1;
    $('#nextPage').disabled = page >= logPages;
  } catch (err) { toast(err.message, 'err'); }
}
$('#fltForm').addEventListener('submit', (e) => { e.preventDefault(); loadLog(1); });
$('#fltForm').addEventListener('reset', () => setTimeout(() => loadLog(1)));
$('#prevPage').addEventListener('click', () => loadLog(Math.max(1, logPage - 1)));
$('#nextPage').addEventListener('click', () => loadLog(Math.min(logPages, logPage + 1)));

// edit / delete buttons (recent table and full log)
document.addEventListener('click', async (e) => {
  const edit = e.target.closest('[data-edit]');
  const del = e.target.closest('[data-del]');
  if (edit) openEdit(rowCache.get(Number(edit.dataset.edit)));
  if (del) {
    const q = rowCache.get(Number(del.dataset.del));
    if (!q || !confirm(`ลบ QSO กับ ${q.call} (${q.qso_date} ${q.time_on})?`)) return;
    try {
      await api('/api/qso/' + q.id, { method: 'DELETE' });
      toast(`ลบ ${q.call} แล้ว`);
      refreshAfterChange();
    } catch (err) { toast(err.message, 'err'); }
  }
});
function refreshAfterChange() {
  if (!$('#tab-log').hidden) loadLog(logPage);
  else { loadRecent(); loadStats(); }
}

let editingId = null;
function openEdit(q) {
  if (!q) return;
  editingId = q.id;
  const form = $('#editForm');
  for (const el of form.elements) if (el.name) el.value = q[el.name] ?? '';
  $('#editDlg').showModal();
}
$('#editCancel').addEventListener('click', () => $('#editDlg').close());
$('#editForm').addEventListener('submit', async (e) => {
  e.preventDefault();
  const body = Object.fromEntries(new FormData($('#editForm')));
  try {
    await api('/api/qso/' + editingId, { method: 'PUT', body });
    $('#editDlg').close();
    toast('แก้ไขแล้ว');
    refreshAfterChange();
  } catch (err) { toast(err.message, 'err'); }
});

// ---------------- import / export ----------------
$('#importForm').addEventListener('submit', async (e) => {
  e.preventDefault();
  const file = $('#adifFile').files[0];
  if (!file) return;
  const out = $('#importResult');
  const btn = $('#importBtn');
  btn.disabled = true;
  try {
    const records = parseAdif(new Uint8Array(await file.arrayBuffer()));
    if (!records.length) throw new Error('ไม่พบ QSO ในไฟล์นี้ — ตรวจว่าเป็นไฟล์ ADIF (.adi)');
    let inserted = 0;
    let duplicates = 0;
    const errors = [];
    for (let i = 0; i < records.length; i += 300) {
      out.textContent = `กำลังนำเข้า ${i} / ${records.length} …`;
      const r = await api('/api/import', { method: 'POST', body: { records: records.slice(i, i + 300), offset: i } });
      inserted += r.inserted;
      duplicates += r.duplicates;
      errors.push(...r.errors);
    }
    out.innerHTML = `<span class="badge new">เสร็จ</span> พบ ${records.length} QSO · นำเข้าใหม่ <b>${inserted}</b> · ซ้ำ (ข้าม) ${duplicates} · ผิดพลาด ${errors.length}`
      + (errors.length ? '<br>' + errors.slice(0, 20).map((x) => `#${x.record} ${esc(x.call)}: ${esc(x.error)}`).join('<br>') : '');
    $('#adifFile').value = '';
    loadStats();
  } catch (err) {
    out.textContent = err.message;
  } finally {
    btn.disabled = false;
  }
});

function download(name, text, mime) {
  const url = URL.createObjectURL(new Blob([text], { type: mime }));
  const a = document.createElement('a');
  a.href = url;
  a.download = name;
  document.body.append(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}

$$('#exportForm [data-format]').forEach((b) => b.addEventListener('click', async () => {
  const fmt = b.dataset.format;
  const params = formParams($('#exportForm'));
  const msg = $('#exportMsg');
  msg.textContent = 'กำลังเตรียมไฟล์…';
  try {
    const rows = [];
    for (let page = 1; ; page++) {
      params.set('page', page);
      const d = await api('/api/export?' + params);
      rows.push(...d.rows);
      if (d.rows.length < d.size) break;
    }
    if (!rows.length) { msg.textContent = 'ไม่มี QSO ตามเงื่อนไข'; return; }
    const stamp = new Date().toISOString().slice(0, 10).replace(/-/g, '');
    if (fmt === 'adif') download(`${config.station}_${stamp}.adi`, buildAdif(rows, config), 'text/plain;charset=utf-8');
    else download(`${config.station}_${stamp}.csv`, buildCsv(rows), 'text/csv;charset=utf-8');
    msg.textContent = `ส่งออก ${rows.length} QSO แล้ว`;
  } catch (err) { msg.textContent = err.message; }
}));

// ---------------- start ----------------
async function init() {
  fillBands(F('band'));
  fillBands($('#flt-band'), true);
  fillBands($('#ex-band'), true);
  fillBands($('#e-band'));
  F('band').value = store.get('lb.band', '40m');
  F('mode').value = store.get('lb.mode', 'SSB');
  setDefaultRst();
  $('#contestOn').checked = store.get('lb.contestOn', false);
  $('#c-id').value = store.get('lb.contestId', '');
  applyContestUi();
  tick();
  try {
    config = await api('/api/config');
    $$('.station').forEach((e) => { e.textContent = config.station; });
    document.title = `${config.station} LogBook`;
  } catch { /* keep defaults */ }
  const me = await api('/api/me').catch(() => ({ loggedIn: false }));
  if (me.loggedIn) {
    showApp();
    if (contestOn()) refreshSerial();
  } else {
    showLogin();
  }
}
init();
