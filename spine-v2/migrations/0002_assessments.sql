CREATE TABLE posture_assessments (
  seq INTEGER PRIMARY KEY AUTOINCREMENT,
  id TEXT NOT NULL UNIQUE,
  user_id TEXT NOT NULL REFERENCES users(id),
  request_id TEXT NOT NULL,
  overall_score REAL NOT NULL,
  head_forward_angle REAL,
  shoulder_level_diff REAL,
  spine_curvature REAL,
  pelvis_tilt REAL,
  risk_level TEXT NOT NULL CHECK (risk_level IN ('low','medium','high')),
  keypoints_data TEXT,
  ai_suggestions TEXT,
  analysis_json TEXT,
  views_json TEXT,
  algorithm_version TEXT,
  device_profile TEXT,
  created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now')),
  UNIQUE(user_id, request_id)
);
CREATE INDEX assessments_owner_latest ON posture_assessments(user_id, created_at DESC, seq DESC);

CREATE TABLE exercise_records (
  id TEXT PRIMARY KEY NOT NULL,
  user_id TEXT NOT NULL REFERENCES users(id),
  exercise_type TEXT NOT NULL,
  exercise_name TEXT NOT NULL,
  duration_minutes INTEGER NOT NULL,
  completion_rate REAL NOT NULL,
  created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now'))
);
CREATE INDEX exercise_owner_latest ON exercise_records(user_id, created_at DESC);
CREATE TABLE education_records (
  id TEXT PRIMARY KEY NOT NULL,
  user_id TEXT NOT NULL REFERENCES users(id),
  content_id TEXT NOT NULL,
  content_type TEXT NOT NULL,
  progress REAL NOT NULL,
  completed INTEGER NOT NULL,
  duration_seconds INTEGER NOT NULL,
  created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now')),
  UNIQUE(user_id, content_id)
);
CREATE TABLE ai_predictions (
  id TEXT PRIMARY KEY NOT NULL,
  user_id TEXT NOT NULL REFERENCES users(id),
  prediction_type TEXT NOT NULL,
  prediction_data TEXT NOT NULL,
  confidence_score REAL NOT NULL,
  created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now'))
);
