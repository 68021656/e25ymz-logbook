// Shared ADIF / CSV helpers — used by both the Worker (src/index.js) and the browser (log.js)

export const BANDS = [
  ['2190m', 0.1357, 0.1378], ['630m', 0.472, 0.479], ['160m', 1.8, 2.0], ['80m', 3.5, 4.0],
  ['60m', 5.06, 5.45], ['40m', 7.0, 7.3], ['30m', 10.1, 10.15], ['20m', 14.0, 14.35],
  ['17m', 18.068, 18.168], ['15m', 21.0, 21.45], ['12m', 24.89, 24.99], ['10m', 28.0, 29.7],
  ['6m', 50, 54], ['4m', 70, 71], ['2m', 144, 148], ['1.25m', 222, 225], ['70cm', 420, 450],
  ['33cm', 902, 928], ['23cm', 1240, 1300], ['13cm', 2300, 2450],
];

export function bandFromFreq(mhz) {
  const f = Number(mhz);
  if (!f) return '';
  const b = BANDS.find(([, lo, hi]) => f >= lo && f <= hi);
  return b ? b[0] : '';
}

// ADIF 3.1: FT4/JS8/FST4/Q65 are SUBMODEs of MFSK; USB/LSB are SUBMODEs of SSB
const MFSK_SUB = new Set(['FT4', 'JS8', 'FST4', 'Q65']);
const SSB_SUB = new Set(['USB', 'LSB']);

export function toAdifMode(mode) {
  const m = String(mode || '').toUpperCase();
  if (MFSK_SUB.has(m)) return { mode: 'MFSK', submode: m };
  if (SSB_SUB.has(m)) return { mode: 'SSB', submode: m };
  return { mode: m, submode: '' };
}

export function fromAdifMode(mode, submode) {
  const m = String(mode || '').toUpperCase();
  const s = String(submode || '').toUpperCase();
  return m === 'MFSK' && s ? s : m;
}

// Parse an ADI file. Field lengths are counted in bytes (UTF-8), as most loggers write them.
export function parseAdif(input) {
  const bytes = typeof input === 'string' ? new TextEncoder().encode(input) : input;
  const dec = new TextDecoder();
  const records = [];
  let rec = {};
  let i = 0;
  const n = bytes.length;
  while (i < n) {
    if (bytes[i] !== 60) { i++; continue; }            // '<'
    const close = bytes.indexOf(62, i);                 // '>'
    if (close < 0) break;
    const parts = dec.decode(bytes.subarray(i + 1, close)).split(':');
    const tag = parts[0].trim().toLowerCase();
    i = close + 1;
    if (tag === 'eoh') { rec = {}; continue; }
    if (tag === 'eor') {
      if (Object.keys(rec).length) records.push(rec);
      rec = {};
      continue;
    }
    const len = parseInt(parts[1], 10);
    if (tag && Number.isFinite(len) && len >= 0) {
      rec[tag] = dec.decode(bytes.subarray(i, i + len)).trim();
      i += len;
    }
  }
  return records;
}

// ADIF record (lower-case keys) -> LogBook QSO object (validated later by the Worker)
export function adifToQso(r) {
  const d = String(r.qso_date || '').replace(/\D/g, '');
  const t = String(r.time_on || '').replace(/\D/g, '');
  const freq = r.freq ? Number(r.freq) : null;
  return {
    call: r.call,
    qso_date: d.length === 8 ? `${d.slice(0, 4)}-${d.slice(4, 6)}-${d.slice(6, 8)}` : '',
    time_on: t.length >= 4 ? `${t.slice(0, 2)}:${t.slice(2, 4)}` : '',
    band: String(r.band || bandFromFreq(freq) || '').toLowerCase(),
    mode: fromAdifMode(r.mode, r.submode),
    freq,
    rst_sent: r.rst_sent,
    rst_rcvd: r.rst_rcvd,
    name: r.name,
    qth: r.qth,
    gridsquare: r.gridsquare,
    contest_id: r.contest_id,
    stx: r.stx,
    srx: r.srx_string || r.srx,
    comment: r.comment || r.notes,
  };
}

const te = new TextEncoder();
function fld(name, val) {
  if (val === null || val === undefined || val === '') return '';
  const s = String(val);
  return `<${name}:${te.encode(s).length}>${s} `;
}

export function buildAdif(rows, { station = '', grid = '' } = {}) {
  const iso = new Date().toISOString();
  const ts = `${iso.slice(0, 10).replace(/-/g, '')} ${iso.slice(11, 19).replace(/:/g, '')}`;
  let out = `ADIF export from ${station} LogBook\n`
    + fld('ADIF_VER', '3.1.4') + fld('PROGRAMID', 'E25YMZ-LogBook')
    + fld('CREATED_TIMESTAMP', ts) + '<EOH>\n\n';
  for (const q of rows) {
    const { mode, submode } = toAdifMode(q.mode);
    const srx = q.srx ?? '';
    out += fld('CALL', q.call)
      + fld('QSO_DATE', String(q.qso_date || '').replace(/-/g, ''))
      + fld('TIME_ON', String(q.time_on || '').replace(':', ''))
      + fld('BAND', q.band) + fld('MODE', mode) + fld('SUBMODE', submode) + fld('FREQ', q.freq)
      + fld('RST_SENT', q.rst_sent) + fld('RST_RCVD', q.rst_rcvd)
      + fld('NAME', q.name) + fld('QTH', q.qth) + fld('GRIDSQUARE', q.gridsquare)
      + fld('CONTEST_ID', q.contest_id) + fld('STX', q.stx)
      + (/^\d+$/.test(String(srx)) ? fld('SRX', srx) : fld('SRX_STRING', srx))
      + fld('STATION_CALLSIGN', q.station_callsign || station) + fld('MY_GRIDSQUARE', grid)
      + fld('COMMENT', q.comment) + '<EOR>\n';
  }
  return out;
}

export const CSV_COLS = ['qso_date', 'time_on', 'call', 'band', 'mode', 'freq', 'rst_sent', 'rst_rcvd',
  'name', 'qth', 'gridsquare', 'contest_id', 'stx', 'srx', 'comment'];

export function buildCsv(rows) {
  const cell = (v) => {
    if (v === null || v === undefined) return '';
    let s = String(v);
    if (/^[=+@]/.test(s)) s = "'" + s;                  // guard against spreadsheet formula injection
    return /[",\r\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
  };
  const lines = [CSV_COLS.join(','), ...rows.map((r) => CSV_COLS.map((c) => cell(r[c])).join(','))];
  return '﻿' + lines.join('\r\n') + '\r\n';      // BOM so Excel reads Thai correctly
}
