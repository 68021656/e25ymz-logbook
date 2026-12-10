-- E25YMZ LogBook — D1 (SQLite) schema
-- Run once:  npx wrangler d1 execute e25ymz-logbook --remote --file=./schema.sql

CREATE TABLE IF NOT EXISTS qso (
  id               INTEGER PRIMARY KEY AUTOINCREMENT,
  station_callsign TEXT    NOT NULL DEFAULT 'E25YMZ',
  call             TEXT    NOT NULL,          -- callsign of the other station
  qso_date         TEXT    NOT NULL,          -- YYYY-MM-DD (UTC)
  time_on          TEXT    NOT NULL,          -- HH:MM (UTC)
  band             TEXT    NOT NULL,          -- e.g. 40m, 2m, 70cm
  mode             TEXT    NOT NULL,          -- e.g. SSB, FM, CW, FT8
  freq             REAL,                      -- MHz
  rst_sent         TEXT,
  rst_rcvd         TEXT,
  name             TEXT,
  qth              TEXT,
  gridsquare       TEXT,
  contest_id       TEXT,                      -- contest / portable activation name
  stx              INTEGER,                   -- serial number sent
  srx              TEXT,                      -- serial / exchange received
  comment          TEXT,
  created_at       TEXT    NOT NULL DEFAULT (datetime('now')),
  updated_at       TEXT
);

CREATE INDEX IF NOT EXISTS idx_qso_call    ON qso (call);
CREATE INDEX IF NOT EXISTS idx_qso_date    ON qso (qso_date, time_on);
CREATE INDEX IF NOT EXISTS idx_qso_contest ON qso (contest_id, stx);
