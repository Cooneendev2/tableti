-- Scan reports for the "last scanned location" prototype.
-- Run once against the D1 database (dashboard Console, or wrangler d1 execute).
-- Nothing here identifies the person who scanned the tag.

CREATE TABLE IF NOT EXISTS scan_reports (
  id              INTEGER PRIMARY KEY AUTOINCREMENT,
  tablet_id       TEXT NOT NULL,                  -- e.g. SEW01 (checked against src/tablets.js)
  home_location   TEXT NOT NULL,                  -- set by the server from src/tablets.js
  latitude        REAL NOT NULL CHECK (latitude BETWEEN -90 AND 90),
  longitude       REAL NOT NULL CHECK (longitude BETWEEN -180 AND 180),
  accuracy_metres REAL NOT NULL CHECK (accuracy_metres > 0),  -- radius reported by the phone
  scanned_at      TEXT NOT NULL                   -- UTC time set by the server, ISO 8601
);

CREATE INDEX IF NOT EXISTS scan_reports_by_tablet ON scan_reports (tablet_id, scanned_at);
