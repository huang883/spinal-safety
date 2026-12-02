CREATE TABLE user_points (
  user_id TEXT PRIMARY KEY NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  balance INTEGER NOT NULL DEFAULT 0 CHECK(balance >= 0),
  total_earned INTEGER NOT NULL DEFAULT 0 CHECK(total_earned >= 0),
  total_spent INTEGER NOT NULL DEFAULT 0 CHECK(total_spent >= 0),
  consecutive_months INTEGER NOT NULL DEFAULT 0 CHECK(consecutive_months >= 0),
  last_detection_month TEXT,
  streak_start_month TEXT,
  updated_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now'))
);

CREATE TABLE points_logs (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  change_type TEXT NOT NULL CHECK(change_type IN ('detection','redeem','makeup','admin_adjust')),
  change_amount INTEGER NOT NULL,
  balance_after INTEGER NOT NULL CHECK(balance_after >= 0),
  reference_id TEXT,
  reference_type TEXT,
  description TEXT,
  operator_id TEXT REFERENCES users(id) ON DELETE SET NULL,
  reward_month TEXT,
  created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now'))
);
CREATE INDEX points_logs_owner ON points_logs(user_id, id DESC);
CREATE UNIQUE INDEX points_logs_detection_one_month ON points_logs(user_id,reward_month) WHERE change_type='detection';
CREATE UNIQUE INDEX points_logs_makeup_one_month ON points_logs(user_id,reward_month) WHERE change_type='makeup';

CREATE TABLE products (
  id TEXT PRIMARY KEY NOT NULL,
  name TEXT NOT NULL,
  description TEXT,
  image_url TEXT,
  points_required INTEGER NOT NULL CHECK(points_required > 0),
  min_consecutive_months INTEGER NOT NULL DEFAULT 3 CHECK(min_consecutive_months >= 0),
  stock INTEGER NOT NULL DEFAULT 0 CHECK(stock >= 0),
  category TEXT,
  is_active INTEGER NOT NULL DEFAULT 1 CHECK(is_active IN (0,1)),
  sort_order INTEGER NOT NULL DEFAULT 0,
  created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now')),
  updated_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now'))
);
CREATE TABLE redemption_orders (
  seq INTEGER PRIMARY KEY AUTOINCREMENT,
  id TEXT NOT NULL UNIQUE,
  user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  request_id TEXT NOT NULL,
  product_id TEXT NOT NULL,
  product_name TEXT NOT NULL,
  points_spent INTEGER NOT NULL CHECK(points_spent > 0),
  quantity INTEGER NOT NULL CHECK(quantity > 0),
  shipping_info TEXT NOT NULL CHECK(json_valid(shipping_info)),
  source TEXT NOT NULL DEFAULT 'live' CHECK(source IN ('live','import')),
  status TEXT NOT NULL DEFAULT 'pending' CHECK(status IN ('pending','processing','shipped','completed','cancelled')),
  admin_notes TEXT,
  created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now')),
  updated_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now')),
  UNIQUE(user_id, request_id)
);
CREATE INDEX redemption_orders_owner ON redemption_orders(user_id, seq DESC);

CREATE TABLE makeup_requests (
  seq INTEGER PRIMARY KEY AUTOINCREMENT,
  id TEXT NOT NULL UNIQUE,
  user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  target_month TEXT NOT NULL,
  status TEXT NOT NULL DEFAULT 'pending' CHECK(status IN ('pending','approved','rejected')),
  assessment_id TEXT UNIQUE,
  reviewed_by TEXT REFERENCES users(id) ON DELETE SET NULL,
  reviewed_at TEXT,
  reject_reason TEXT,
  completed_at TEXT,
  created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now')),
  UNIQUE(user_id, target_month)
);
CREATE INDEX makeup_requests_owner ON makeup_requests(user_id, seq DESC);

ALTER TABLE posture_assessments ADD COLUMN assessment_kind TEXT NOT NULL DEFAULT 'regular'
  CHECK(assessment_kind IN ('regular','import'));

CREATE TRIGGER award_regular_assessment
AFTER INSERT ON posture_assessments
WHEN NEW.assessment_kind='regular' AND strftime('%Y-%m',NEW.created_at) IS NOT NULL
BEGIN
  INSERT OR IGNORE INTO user_points(user_id) VALUES(NEW.user_id);
  UPDATE user_points SET
    streak_start_month=CASE WHEN strftime('%Y-%m',last_detection_month||'-01','+1 month')=strftime('%Y-%m',NEW.created_at)
      THEN COALESCE(streak_start_month,strftime('%Y-%m',NEW.created_at)) ELSE strftime('%Y-%m',NEW.created_at) END,
    consecutive_months=CASE WHEN strftime('%Y-%m',last_detection_month||'-01','+1 month')=strftime('%Y-%m',NEW.created_at)
      THEN consecutive_months+1 ELSE 1 END,
    balance=balance+10*(CASE WHEN strftime('%Y-%m',last_detection_month||'-01','+1 month')=strftime('%Y-%m',NEW.created_at)
      THEN consecutive_months+1 ELSE 1 END),
    total_earned=total_earned+10*(CASE WHEN strftime('%Y-%m',last_detection_month||'-01','+1 month')=strftime('%Y-%m',NEW.created_at)
      THEN consecutive_months+1 ELSE 1 END),
    last_detection_month=strftime('%Y-%m',NEW.created_at),
    updated_at=strftime('%Y-%m-%dT%H:%M:%fZ','now')
  WHERE user_id=NEW.user_id AND (last_detection_month IS NULL OR last_detection_month < strftime('%Y-%m',NEW.created_at));
  INSERT INTO points_logs(user_id,change_type,change_amount,balance_after,reference_id,reference_type,description,reward_month)
  SELECT NEW.user_id,'detection',10*consecutive_months,balance,NEW.id,'posture_assessment',
    '第'||consecutive_months||'个月连续检测奖励',last_detection_month
  FROM user_points
  WHERE user_id=NEW.user_id AND last_detection_month=strftime('%Y-%m',NEW.created_at) AND changes()=1;
END;

CREATE TRIGGER validate_makeup_assessment
BEFORE UPDATE OF assessment_id ON makeup_requests
WHEN OLD.assessment_id IS NULL AND NEW.assessment_id IS NOT NULL
  AND (OLD.status!='approved' OR NOT EXISTS(
    SELECT 1 FROM posture_assessments WHERE id=NEW.assessment_id AND user_id=NEW.user_id
      AND assessment_kind='regular'
  ))
BEGIN
  SELECT RAISE(ABORT,'makeup_assessment_not_eligible');
END;

CREATE TRIGGER award_makeup_assessment
AFTER UPDATE OF assessment_id ON makeup_requests
WHEN OLD.assessment_id IS NULL AND NEW.assessment_id IS NOT NULL
BEGIN
  INSERT OR IGNORE INTO user_points(user_id) VALUES(NEW.user_id);
  UPDATE user_points SET balance=balance+10,total_earned=total_earned+10,
    updated_at=strftime('%Y-%m-%dT%H:%M:%fZ','now') WHERE user_id=NEW.user_id;
  INSERT INTO points_logs(user_id,change_type,change_amount,balance_after,reference_id,reference_type,description,reward_month)
  SELECT NEW.user_id,'makeup',10,balance,NEW.assessment_id,'posture_assessment',NEW.target_month||'月份补测奖励',NEW.target_month
    FROM user_points WHERE user_id=NEW.user_id;
END;

CREATE TRIGGER charge_redemption
AFTER INSERT ON redemption_orders
WHEN NEW.source='live'
BEGIN
  UPDATE user_points SET balance=balance-NEW.points_spent,total_spent=total_spent+NEW.points_spent,
    updated_at=strftime('%Y-%m-%dT%H:%M:%fZ','now')
    WHERE user_id=NEW.user_id AND balance>=NEW.points_spent;
  SELECT CASE WHEN changes()!=1 THEN RAISE(ABORT,'insufficient_points') END;
  UPDATE products SET stock=stock-NEW.quantity,updated_at=strftime('%Y-%m-%dT%H:%M:%fZ','now')
    WHERE id=NEW.product_id AND stock>=NEW.quantity AND is_active=1;
  SELECT CASE WHEN changes()!=1 THEN RAISE(ABORT,'insufficient_stock') END;
  INSERT INTO points_logs(user_id,change_type,change_amount,balance_after,reference_id,reference_type,description)
  SELECT NEW.user_id,'redeem',-NEW.points_spent,balance,NEW.id,'redemption_order','兑换商品：'||NEW.product_name||' ×'||NEW.quantity
    FROM user_points WHERE user_id=NEW.user_id;
END;
