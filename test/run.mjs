// Runs the Worker against an in-memory SQLite database that mimics the D1 API.
// Usage: npm test   (Node 22+)
import { DatabaseSync } from 'node:sqlite';
import { readFileSync } from 'node:fs';
import assert from 'node:assert/strict';
import worker from '../src/index.js';
import { parseAdif, buildAdif, buildCsv } from '../public/js/adif.js';

const sqlite = new DatabaseSync(':memory:');
sqlite.exec(readFileSync(new URL('../schema.sql', import.meta.url), 'utf8'));

function stmt(sql, args = []) {
  const exec = () => {
    const s = sqlite.prepare(sql);
    if (/^\s*select/i.test(sql)) return { results: s.all(...args), meta: { changes: 0 } };
    const r = s.run(...args);
    return { results: [], meta: { changes: Number(r.changes), last_row_id: Number(r.lastInsertRowid) } };
  };
  return {
    bind: (...a) => stmt(sql, a),
    all: async () => exec(),
    run: async () => exec(),
    first: async () => exec().results[0] ?? null,
    _exec: exec,
  };
}
const env = {
  DB: { prepare: (sql) => stmt(sql), batch: async (list) => list.map((s) => s._exec()) },
  ASSETS: { fetch: async () => new Response('asset') },
  STATION_CALLSIGN: 'E25YMZ', MY_GRIDSQUARE: '', ADMIN_PASSWORD: 'test-pass', SESSION_SECRET: 'secret-123',
};

let cookie = '';
async function call(method, path, body, extraHeaders = {}) {
  const headers = { 'x-logbook': '1', cookie, ...extraHeaders };
  if (body !== undefined) headers['content-type'] = 'application/json';
  const res = await worker.fetch(new Request('https://log.test' + path, { method, headers, body: body === undefined ? undefined : JSON.stringify(body) }), env);
  const sc = res.headers.get('set-cookie');
  if (sc) cookie = sc.split(';')[0];
  return { status: res.status, data: await res.json().catch(() => null) };
}

let r;
r = await call('GET', '/api/qso');                                   assert.equal(r.status, 401);
r = await call('POST', '/api/login', { password: 'wrong' });         assert.equal(r.status, 401);
r = await call('POST', '/api/login', { password: 'test-pass' }, { 'x-logbook': '' }); assert.equal(r.status, 403);
r = await call('POST', '/api/login', { password: 'test-pass' });     assert.equal(r.status, 200);
r = await call('GET', '/api/me');                                    assert.equal(r.data.loggedIn, true);

// create
r = await call('POST', '/api/qso', { call: 'hs8jk', qso_date: '2026-11-20', time_on: '10:05', band: '', freq: '145.500', mode: 'fm', rst_sent: '59', rst_rcvd: '59', name: 'อนันต์', qth: 'ชุมพร', gridsquare: 'nk90' });
assert.equal(r.status, 201); assert.equal(r.data.qso.call, 'HS8JK'); assert.equal(r.data.qso.band, '2m'); assert.equal(r.data.qso.gridsquare, 'NK90');
const firstId = r.data.id;
r = await call('POST', '/api/qso', { call: 'E20DX', qso_date: '2026-11-21', time_on: '13:40', band: '40m', mode: 'SSB' }); assert.equal(r.status, 201);
r = await call('POST', '/api/qso', { call: 'bad call!', qso_date: '2026-11-21', time_on: '13:40', band: '40m', mode: 'SSB' }); assert.equal(r.status, 400);
r = await call('POST', '/api/qso', { call: 'E20DX', qso_date: '2026-11-21', time_on: '25:00', band: '40m', mode: 'SSB' }); assert.equal(r.status, 400);

// contest serials (auto-assigned when STX is empty)
r = await call('POST', '/api/qso', { call: 'HS3QR', qso_date: '2026-11-22', time_on: '01:00', band: '2m', mode: 'FM', contest_id: 'CQDX' }); assert.equal(r.data.qso.stx, 1);
r = await call('GET', '/api/contest/next?contest=CQDX');             assert.equal(r.data.next, 2);
r = await call('POST', '/api/qso', { call: 'HS8JK/P', qso_date: '2026-11-22', time_on: '01:02', band: '2m', mode: 'FM', contest_id: 'CQDX', stx: '2', srx: '015' }); assert.equal(r.data.qso.stx, 2);

// lookup + dupe
r = await call('GET', '/api/lookup?call=HS8JK&band=2m&mode=FM');     assert.equal(r.data.total, 1); assert.equal(r.data.dupe, true);
r = await call('GET', '/api/lookup?call=HS3QR&band=2m&mode=FM&contest=CQDX'); assert.equal(r.data.dupe, true);
r = await call('GET', '/api/lookup?call=HS3QR&band=40m&mode=FM&contest=CQDX'); assert.equal(r.data.dupe, false);

// list / filter / stats
r = await call('GET', '/api/qso?band=2m');                           assert.equal(r.data.total, 3);
r = await call('GET', '/api/qso?q=ชุมพร');                            assert.equal(r.data.total, 1);
r = await call('GET', '/api/stats');                                 assert.equal(r.data.total, 4); assert.equal(r.data.calls, 4);

// update / delete
r = await call('PUT', `/api/qso/${firstId}`, { call: 'HS8JK', qso_date: '2026-11-20', time_on: '10:06', band: '2m', mode: 'FM', comment: 'แก้ไข' }); assert.equal(r.status, 200);
r = await call('GET', `/api/qso/${firstId}`);                        assert.equal(r.data.time_on, '10:06'); assert.equal(r.data.comment, 'แก้ไข');

// public search finds portable variants and hides personal fields
cookie = '';
r = await call('GET', '/api/public/search?call=hs8jk');              assert.equal(r.data.rows.length, 2); assert.equal(r.data.rows[0].name, undefined);
r = await call('GET', '/api/config');                                assert.equal(r.data.total, 4);
r = await call('POST', '/api/login', { password: 'test-pass' });

// ADIF import (incl. Thai UTF-8 byte lengths, MFSK/FT4 submode, duplicates, a bad record)
const adi = `Header text\n<ADIF_VER:5>3.1.4 <EOH>\n`
  + `<CALL:5>JA1XX <QSO_DATE:8>20261201 <TIME_ON:6>123456 <FREQ:6>14.074 <MODE:3>FT8 <RST_SENT:3>-10 <EOR>\n`
  + `<CALL:5>VK2AB <QSO_DATE:8>20261201 <TIME_ON:4>1300 <BAND:3>20m <MODE:4>MFSK <SUBMODE:3>FT4 <NAME:${new TextEncoder().encode('สมศรี').length}>สมศรี <EOR>\n`
  + `<CALL:5>JA1XX <QSO_DATE:8>20261201 <TIME_ON:4>1234 <BAND:3>20m <MODE:3>FT8 <EOR>\n`
  + `<CALL:5>HS8JK <QSO_DATE:8>20261120 <TIME_ON:4>1006 <BAND:2>2m <MODE:2>FM <EOR>\n`
  + `<CALL:3>XX! <QSO_DATE:8>20261201 <TIME_ON:4>1300 <BAND:3>20m <MODE:3>FT8 <EOR>\n`;
const recs = parseAdif(adi);
assert.equal(recs.length, 5); assert.equal(recs[1].name, 'สมศรี');
r = await call('POST', '/api/import', { records: recs, offset: 0 });
assert.deepEqual([r.data.inserted, r.data.duplicates, r.data.errors.length], [2, 2, 1]);
r = await call('GET', '/api/qso?q=VK2AB');                           assert.equal(r.data.rows[0].mode, 'FT4'); assert.equal(r.data.rows[0].name, 'สมศรี');
r = await call('GET', '/api/qso?q=JA1XX');                           assert.equal(r.data.rows[0].band, '20m');

// export round trip
r = await call('GET', '/api/export');
const out = buildAdif(r.data.rows, { station: 'E25YMZ' });
const back = parseAdif(out);
assert.equal(back.length, 6);
const vk = back.find((x) => x.call === 'VK2AB');
assert.equal(vk.mode, 'MFSK'); assert.equal(vk.submode, 'FT4'); assert.equal(vk.name, 'สมศรี');
assert.ok(buildCsv(r.data.rows).includes('-10'));

r = await call('DELETE', `/api/qso/${firstId}`);                     assert.equal(r.status, 200);
r = await call('POST', '/api/logout');
r = await call('GET', '/api/qso');                                   assert.equal(r.status, 401);

console.log('All tests passed ✔');
