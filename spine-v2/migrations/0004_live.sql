CREATE TABLE live_trainings (
  seq INTEGER PRIMARY KEY AUTOINCREMENT,
  id TEXT NOT NULL UNIQUE,
  user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  report_id TEXT REFERENCES posture_assessments(id) ON DELETE SET NULL,
  request_id TEXT NOT NULL,
  exercise TEXT NOT NULL CHECK (exercise IN ('squat','balance','general')),
  side TEXT NOT NULL CHECK (side IN ('left','right')),
  joint TEXT NOT NULL CHECK (joint IN ('knee','hip','elbow')),
  metric_version TEXT NOT NULL,
  request_summary TEXT NOT NULL CHECK (json_valid(request_summary)),
  created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now')),
  UNIQUE(user_id,request_id)
);
CREATE INDEX live_trainings_owner ON live_trainings(user_id, created_at DESC, seq DESC);
CREATE INDEX live_trainings_comparison ON live_trainings(user_id, exercise, side, joint, metric_version, created_at DESC, seq DESC);
CREATE INDEX live_trainings_source_report ON live_trainings(report_id);
