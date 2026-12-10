import { adifToQso, bandFromFreq } from '../public/js/adif.js';
import { checkPassword, createToken, verifyToken, getCookie } from './auth.js';

const COOKIE = 'lb_session';
const SESSION_TTL = 60 * 60 * 24 * 30; // 30 days
const COLS = ['call', 'qso_date', 'time_on', 'band', 'mode', 'freq', 'rst_sent', 'rst_rcvd',
  'name', 'qth', 'gridsquare', 'contest_id', 'stx', 'srx', 'comment'];
const CALL_RE = /^[A-Z0-9]+(\/[A-Z0-9]+)*$/;

class HttpError extends Error {
  constructor(status, message) { super(message); this.status = status; }
}

const json = (data, status = 200, headers = {}) => new Response(JSON.stringify(data), {
  status,
  headers: { 'content-type': 'application/json; charset=utf-8', 'cache-control': 'no-store', ...headers },
});

const station = (env) => (env.STATION_CALLSIGN || 'E25YMZ').toUpperCase();

export default {
  async fetch(request, env) {
    const url = new URL(request.url);
    if (!url.pathname.startsWith('/api/')) return env.ASSETS.fetch(request);
    try {
      return await route(request, env, url);
    } catch (e) {
      if (e instanceof HttpError) return json({ error: e.message }, e.status);
      console.error(e);
      return json({ error: 'เกิดข้อผิดพลาดภายในเซิร์ฟเวอร์' }, 500);
    }
  },
};

async function route(request, env, url) {
  const p = url.pathname;
  const m = request.method;

  // Every state-changing request must carry a custom header: a cross-site form cannot send it (CSRF guard)
  if (m !== 'GET' && request.headers.get('x-logbook') !== '1') throw new HttpError(403, 'Missing X-LogBook header');

  // ---- public ----
  if (p === '/api/config' && m === 'GET') return config(env);
  if (p === '/api/public/search' && m === 'GET') return publicSearch(env, url);
  if (p === '/api/login' && m === 'POST') return login(request, env);
  if (p === '/api/logout' && m === 'POST') {
    return json({ ok: true }, 200, { 'set-cookie': `${COOKIE}=; Path=/; HttpOnly; Secure; SameSite=Strict; Max-Age=0` });
  }
  if (p === '/api/me' && m === 'GET') return json({ loggedIn: await isAuthed(request, env) });

  // ---- admin (password protected) ----
  if (!(await isAuthed(request, env))) throw new HttpError(401, 'กรุณาเข้าสู่ระบบ');

  if (p === '/api/qso' && m === 'GET') return listQso(env, url);
  if (p === '/api/qso' && m === 'POST') return createQso(env, await readJson(request));
  const idMatch = p.match(/^\/api\/qso\/(\d+)$/);
  if (idMatch) {
    const id = Number(idMatch[1]);
    if (m === 'GET') return getQso(env, id);
    if (m === 'PUT') return updateQso(env, id, await readJson(request));
    if (m === 'DELETE') return deleteQso(env, id);
  }
  if (p === '/api/lookup' && m === 'GET') return lookup(env, url);
  if (p === '/api/contest/next' && m === 'GET') return nextSerial(env, url.searchParams.get('contest'));
  if (p === '/api/stats' && m === 'GET') return stats(env);
  if (p === '/api/import' && m === 'POST') return importAdif(env, await readJson(request));
  if (p === '/api/export' && m === 'GET') return exportRows(env, url);

  throw new HttpError(404, 'Not found');
}

// ---------------- helpers ----------------
async function readJson(request) {
  if (!(request.headers.get('content-type') || '').includes('application/json')) {
    throw new HttpError(415, 'Content-Type ต้องเป็น application/json');
  }
  try { return await request.json(); } catch { throw new HttpError(400, 'JSON ไม่ถูกต้อง'); }
}

async function isAuthed(request, env) {
  if (!env.SESSION_SECRET) return false;
  return verifyToken(env.SESSION_SECRET, getCookie(request, COOKIE));
}

function clean(v, max = 200) {
  if (v === undefined || v === null) return null;
  const s = String(v).trim();
  return s ? s.slice(0, max) : null;
}

function normalizeCall(v) {
  const c = (clean(v, 20) || '').toUpperCase();
  if (c.length < 3 || !CALL_RE.test(c)) throw new HttpError(400, `Callsign ไม่ถูกต้อง: ${c || '(ว่าง)'}`);
  return c;
}

function normalizeQso(b) {
  const q = {};
  q.call = normalizeCall(b.call);
  q.qso_date = clean(b.qso_date, 10);
  if (!/^\d{4}-\d{2}-\d{2}$/.test(q.qso_date || '')) throw new HttpError(400, `วันที่ไม่ถูกต้อง (${q.call})`);
  q.time_on = clean(b.time_on, 5);
  if (!/^([01]\d|2[0-3]):[0-5]\d$/.test(q.time_on || '')) throw new HttpError(400, `เวลาไม่ถูกต้อง (${q.call})`);
  q.freq = b.freq === '' || b.freq == null ? null : Number(b.freq);
  if (q.freq !== null && !(q.freq > 0 && q.freq < 300000)) throw new HttpError(400, 'ความถี่ไม่ถูกต้อง');
  q.band = (clean(b.band, 10) || bandFromFreq(q.freq) || '').toLowerCase();
  if (!q.band) throw new HttpError(400, `กรุณาระบุย่านความถี่ (${q.call})`);
  q.mode = (clean(b.mode, 12) || '').toUpperCase();
  if (!q.mode) throw new HttpError(400, `กรุณาระบุโหมด (${q.call})`);
  q.rst_sent = clean(b.rst_sent, 10);
  q.rst_rcvd = clean(b.rst_rcvd, 10);
  q.name = clean(b.name, 80);
  q.qth = clean(b.qth, 120);
  q.gridsquare = clean(b.gridsquare, 10)?.toUpperCase() ?? null;
  if (q.gridsquare && !/^[A-R]{2}(\d{2}([A-X]{2}(\d{2})?)?)?$/.test(q.gridsquare)) {
    throw new HttpError(400, `Grid square ไม่ถูกต้อง: ${q.gridsquare}`);
  }
  q.contest_id = clean(b.contest_id, 40);
  q.stx = b.stx === '' || b.stx == null ? null : parseInt(b.stx, 10);
  if (q.stx !== null && !(Number.isInteger(q.stx) && q.stx >= 0)) throw new HttpError(400, 'เลข serial ที่ส่ง (STX) ไม่ถูกต้อง');
  q.srx = clean(b.srx, 20);
  q.comment = clean(b.comment, 500);
  return q;
}

function buildFilter(sp) {
  const where = [];
  const args = [];
  const q = sp.get('q')?.trim();
  if (q) {
    where.push('(call LIKE ? OR name LIKE ? OR qth LIKE ? OR comment LIKE ?)');
    const like = `%${q}%`;
    args.push(like, like, like, like);
  }
  const band = sp.get('band')?.trim();
  if (band) { where.push('band = ?'); args.push(band.toLowerCase()); }
  const mode = sp.get('mode')?.trim();
  if (mode) { where.push('mode = ?'); args.push(mode.toUpperCase()); }
  const contest = sp.get('contest')?.trim();
  if (contest) { where.push('contest_id = ?'); args.push(contest); }
  const from = sp.get('from');
  if (/^\d{4}-\d{2}-\d{2}$/.test(from || '')) { where.push('qso_date >= ?'); args.push(from); }
  const to = sp.get('to');
  if (/^\d{4}-\d{2}-\d{2}$/.test(to || '')) { where.push('qso_date <= ?'); args.push(to); }
  return { where: where.length ? `WHERE ${where.join(' AND ')}` : '', args };
}

const insertSql = `INSERT INTO qso (station_callsign, ${COLS.join(', ')}) VALUES (?, ${COLS.map(() => '?').join(', ')})`;

// ---------------- handlers ----------------
async function config(env) {
  const r = await env.DB.prepare('SELECT COUNT(*) AS n FROM qso').first();
  return json({ station: station(env), grid: env.MY_GRIDSQUARE || '', total: r?.n ?? 0 });
}

async function login(request, env) {
  if (!env.ADMIN_PASSWORD || !env.SESSION_SECRET) {
    throw new HttpError(500, 'ยังไม่ได้ตั้งค่า ADMIN_PASSWORD และ SESSION_SECRET');
  }
  const body = await readJson(request);
  if (!(await checkPassword(env.SESSION_SECRET, body.password ?? '', env.ADMIN_PASSWORD))) {
    await new Promise((r) => setTimeout(r, 800)); // slow down guessing
    throw new HttpError(401, 'รหัสผ่านไม่ถูกต้อง');
  }
  const token = await createToken(env.SESSION_SECRET, SESSION_TTL);
  return json({ ok: true }, 200, {
    'set-cookie': `${COOKIE}=${token}; Path=/; HttpOnly; Secure; SameSite=Strict; Max-Age=${SESSION_TTL}`,
  });
}

async function publicSearch(env, url) {
  const call = normalizeCall(url.searchParams.get('call'));
  // Match the exact call plus portable variants such as HS8JK/P or E2/HS8JK — and return no personal data
  const { results } = await env.DB.prepare(
    `SELECT call, qso_date, time_on, band, mode, rst_sent FROM qso
     WHERE call = ? OR call LIKE ? OR call LIKE ? OR call LIKE ?
     ORDER BY qso_date DESC, time_on DESC LIMIT 200`,
  ).bind(call, `${call}/%`, `%/${call}`, `%/${call}/%`).all();
  return json({ station: station(env), call, rows: results });
}

async function listQso(env, url) {
  const sp = url.searchParams;
  const { where, args } = buildFilter(sp);
  const page = Math.max(1, parseInt(sp.get('page'), 10) || 1);
  const size = Math.min(200, Math.max(1, parseInt(sp.get('size'), 10) || 50));
  const [count, rows] = await env.DB.batch([
    env.DB.prepare(`SELECT COUNT(*) AS n FROM qso ${where}`).bind(...args),
    env.DB.prepare(`SELECT * FROM qso ${where} ORDER BY qso_date DESC, time_on DESC, id DESC LIMIT ? OFFSET ?`)
      .bind(...args, size, (page - 1) * size),
  ]);
  return json({ total: count.results[0].n, page, size, rows: rows.results });
}

async function getQso(env, id) {
  const row = await env.DB.prepare('SELECT * FROM qso WHERE id = ?').bind(id).first();
  if (!row) throw new HttpError(404, 'ไม่พบ QSO');
  return json(row);
}

async function createQso(env, body) {
  const q = normalizeQso(body);
  if (q.contest_id && q.stx === null) {
    const r = await env.DB.prepare('SELECT COALESCE(MAX(stx), 0) + 1 AS next FROM qso WHERE contest_id = ?')
      .bind(q.contest_id).first();
    q.stx = r.next;
  }
  const res = await env.DB.prepare(insertSql).bind(station(env), ...COLS.map((c) => q[c])).run();
  return json({ id: res.meta.last_row_id, qso: q }, 201);
}

async function updateQso(env, id, body) {
  const q = normalizeQso(body);
  const res = await env.DB.prepare(
    `UPDATE qso SET ${COLS.map((c) => `${c} = ?`).join(', ')}, updated_at = datetime('now') WHERE id = ?`,
  ).bind(...COLS.map((c) => q[c]), id).run();
  if (!res.meta.changes) throw new HttpError(404, 'ไม่พบ QSO');
  return json({ id, qso: q });
}

async function deleteQso(env, id) {
  const res = await env.DB.prepare('DELETE FROM qso WHERE id = ?').bind(id).run();
  if (!res.meta.changes) throw new HttpError(404, 'ไม่พบ QSO');
  return json({ ok: true });
}

async function lookup(env, url) {
  const sp = url.searchParams;
  const call = normalizeCall(sp.get('call'));
  const band = sp.get('band')?.toLowerCase() || null;
  const mode = sp.get('mode')?.toUpperCase() || null;
  const contest = sp.get('contest')?.trim() || null;
  const stmts = [
    env.DB.prepare('SELECT COUNT(*) AS n FROM qso WHERE call = ?').bind(call),
    env.DB.prepare('SELECT * FROM qso WHERE call = ? ORDER BY qso_date DESC, time_on DESC LIMIT 10').bind(call),
  ];
  if (band && mode) {
    stmts.push(contest
      ? env.DB.prepare('SELECT COUNT(*) AS n FROM qso WHERE call = ? AND band = ? AND mode = ? AND contest_id = ?')
        .bind(call, band, mode, contest)
      : env.DB.prepare('SELECT COUNT(*) AS n FROM qso WHERE call = ? AND band = ? AND mode = ?').bind(call, band, mode));
  }
  const [count, rows, dupe] = await env.DB.batch(stmts);
  return json({
    call,
    total: count.results[0].n,
    rows: rows.results,
    dupe: dupe ? dupe.results[0].n > 0 : false,
  });
}

async function nextSerial(env, contest) {
  const id = clean(contest, 40);
  const r = await env.DB.prepare('SELECT COALESCE(MAX(stx), 0) + 1 AS next FROM qso WHERE contest_id IS ?')
    .bind(id).first();
  return json({ contest: id, next: r.next });
}

async function stats(env) {
  const [totals, bands, modes] = await env.DB.batch([
    env.DB.prepare('SELECT COUNT(*) AS total, COUNT(DISTINCT call) AS calls, MIN(qso_date) AS first, MAX(qso_date) AS last FROM qso'),
    env.DB.prepare('SELECT band, COUNT(*) AS n FROM qso GROUP BY band ORDER BY n DESC'),
    env.DB.prepare('SELECT mode, COUNT(*) AS n FROM qso GROUP BY mode ORDER BY n DESC'),
  ]);
  return json({ ...totals.results[0], bands: bands.results, modes: modes.results });
}

// The browser parses the ADIF file and sends records in chunks, keeping each request well inside Worker CPU limits
async function importAdif(env, body) {
  const records = Array.isArray(body.records) ? body.records : [];
  if (records.length > 500) throw new HttpError(413, 'ส่งได้ครั้งละไม่เกิน 500 รายการ');
  const offset = Number(body.offset) || 0;
  const valid = [];
  const errors = [];
  records.forEach((r, i) => {
    try {
      valid.push(normalizeQso(adifToQso(r || {})));
    } catch (e) {
      errors.push({ record: offset + i + 1, call: String(r?.call || ''), error: e.message });
    }
  });
  // Skip a record when the same call/date/time/band/mode is already in the log
  const sql = `INSERT INTO qso (station_callsign, ${COLS.join(', ')})
    SELECT ?, ${COLS.map(() => '?').join(', ')}
    WHERE NOT EXISTS (SELECT 1 FROM qso WHERE call = ? AND qso_date = ? AND time_on = ? AND band = ? AND mode = ?)`;
  let inserted = 0;
  for (let i = 0; i < valid.length; i += 100) {
    const stmts = valid.slice(i, i + 100).map((q) => env.DB.prepare(sql)
      .bind(station(env), ...COLS.map((c) => q[c]), q.call, q.qso_date, q.time_on, q.band, q.mode));
    const res = await env.DB.batch(stmts);
    inserted += res.reduce((s, r) => s + (r.meta.changes || 0), 0);
  }
  return json({ received: records.length, inserted, duplicates: valid.length - inserted, errors });
}

async function exportRows(env, url) {
  const { where, args } = buildFilter(url.searchParams);
  const page = Math.max(1, parseInt(url.searchParams.get('page'), 10) || 1);
  const size = 2000;
  const { results } = await env.DB.prepare(
    `SELECT * FROM qso ${where} ORDER BY qso_date, time_on, id LIMIT ? OFFSET ?`,
  ).bind(...args, size, (page - 1) * size).all();
  return json({ page, size, station: station(env), grid: env.MY_GRIDSQUARE || '', rows: results });
}
