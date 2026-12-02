ALTER TABLE exercise_records ADD COLUMN calories_burned INTEGER;
ALTER TABLE exercise_records ADD COLUMN difficulty_level TEXT;
ALTER TABLE exercise_records ADD COLUMN user_rating INTEGER;
ALTER TABLE exercise_records ADD COLUMN notes TEXT;
ALTER TABLE exercise_records ADD COLUMN request_id TEXT;
CREATE UNIQUE INDEX exercise_owner_request ON exercise_records(user_id, request_id) WHERE request_id IS NOT NULL;

ALTER TABLE education_records ADD COLUMN content_title TEXT;
ALTER TABLE education_records ADD COLUMN updated_at TEXT;
CREATE INDEX education_owner_updated ON education_records(user_id, updated_at DESC);

CREATE TABLE education_contents (
  id TEXT PRIMARY KEY NOT NULL,
  title TEXT NOT NULL,
  description TEXT,
  content_type TEXT NOT NULL,
  category TEXT,
  content_body TEXT,
  thumbnail_url TEXT,
  duration_minutes INTEGER,
  target_age_group TEXT NOT NULL DEFAULT 'all',
  target_risk_level TEXT NOT NULL DEFAULT 'all',
  view_count INTEGER NOT NULL DEFAULT 0,
  like_count INTEGER NOT NULL DEFAULT 0,
  is_published INTEGER NOT NULL DEFAULT 1,
  created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now')),
  updated_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now'))
);

CREATE TABLE training_plans (
  id TEXT PRIMARY KEY NOT NULL,
  user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  cache_key TEXT NOT NULL,
  source_assessment_id TEXT REFERENCES posture_assessments(id) ON DELETE SET NULL,
  problems_json TEXT NOT NULL,
  plan_json TEXT NOT NULL,
  generated_at TEXT NOT NULL,
  UNIQUE(user_id, cache_key)
);

CREATE TABLE education_lessons_completed (
  user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  content_id TEXT NOT NULL REFERENCES education_contents(id),
  lesson_id TEXT NOT NULL,
  completed_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now')),
  PRIMARY KEY(user_id,content_id,lesson_id)
);

-- Same visible legacy content identifiers. Article text is newly authored;
-- external URLs are historical references, not downloaded or embedded assets.
INSERT INTO education_contents(id,title,description,content_type,category,content_body,duration_minutes) VALUES
('article-1','如何保持正确的坐姿','课堂与书桌的观察清单','article','posture','开始学习前，留意椅背能否提供支撑、双脚能否自然落地，以及书本或屏幕是否容易看清。把常用物品放在不需要持续扭身的位置。
长时间学习时，记下自己常常什么时候感到疲劳。可以换个舒适姿势，或趁课间走一走。不要把“标准动作”当作需要僵住不动的姿势。
如果持续疼痛或不适妨碍日常活动，告诉家长或老师，并向专业人员咨询；照片检测不是诊断。',5),
('article-2','站姿矫正指南','观察站姿与拍照条件','article','posture','拍照记录体态时，先确认地面平整、画面能看到全身。保持自然站立，不要为了让结果更好刻意挺胸、耸肩或压低头。
连续记录时尽量使用一致的光线、镜头高度与距离。比较的是在这些条件下观察到的变化，不是某种疾病是否改善。',5),
('article-3','预防脊柱侧弯的方法','读懂体态观察与筛查的区别','article','prevention','记下何时发现体态外观变化、是否同时伴有持续不适。照片或镜子中的不对称可以作为沟通线索，但单张照片、一次评分或衣服褶皱都不能确定原因。
日常保持适合自己的活动节奏。如果家长或老师发现持续明显的不对称，建议请专业人员评估，不要自行据照片制定治疗方案。',8),
('article-4','书包的正确背法','出门前快速检查书包','article','posture','先拿出当天用不到的物品，把常用轻物放在方便取用的位置，留意背带有没有拉扯肩膀。
试着使用两条背带并调到舒适位置。背起书包走几步，检查书包是不是大幅晃动、自己是否需要明显前倾；不舒服就调整装载或背带。',5),
('video-1','5分钟颈椎放松操','旧版哔哩哔哩外链','video','exercise','https://www.bilibili.com/video/BV1ps4y1w7i7/',5),
('video-2','脊柱矫正运动','旧版哔哩哔哩外链','video','exercise','https://www.bilibili.com/video/BV1X14y1i7a1/',8),
('video-3','儿童体态矫正亲子瑜伽','旧版哔哩哔哩外链','video','exercise','https://www.bilibili.com/video/BV1Vb1ZYuE9h/',15),
('course-1','体态健康课程','四节外链课时，进度由本人标记','course','course','[{"id":"course-1-lesson-1","title":"认识你的脊柱","url":"https://www.bilibili.com/video/BV1SzEgz3EaE/"},{"id":"course-1-lesson-2","title":"常见体态问题","url":"https://www.bilibili.com/video/BV1Yy4y1G7Bf/"},{"id":"course-1-lesson-3","title":"不良日常姿势的危害","url":"https://www.bilibili.com/video/BV1fr4y1i7n7/"},{"id":"course-1-lesson-4","title":"运动对体态的积极影响","url":"https://www.bilibili.com/video/BV1Jc411V7pp/"}]',60);
