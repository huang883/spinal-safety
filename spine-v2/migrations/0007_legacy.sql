CREATE TABLE legacy_import_rows (
  source_key TEXT NOT NULL,
  entity TEXT NOT NULL,
  legacy_id TEXT NOT NULL,
  raw_json TEXT NOT NULL CHECK(json_valid(raw_json)),
  raw_sha256 TEXT NOT NULL,
  active_table TEXT,
  active_id TEXT,
  disposition TEXT NOT NULL,
  created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now')),
  PRIMARY KEY(source_key,entity,legacy_id)
);
CREATE INDEX legacy_import_active ON legacy_import_rows(active_table,active_id);
