import copy
import importlib.util
import json
import sqlite3
import tempfile
import unittest
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
spec = importlib.util.spec_from_file_location('legacy_import', ROOT/'scripts/legacy-import.py')
module = importlib.util.module_from_spec(spec)
spec.loader.exec_module(module)
T='2025-03-12 09:15:00'
U='2025-03-13T11:00:00+08:00'

def fixture():
    return {'source_key':'workers-test','kind':'synthetic','tables':{
        'users':[{'id':1,'phone':'SYNTHETIC-NOT-IMPORTED','password':'CANARY-NOT-IMPORTED','created_at':T},{'id':2,'created_at':T}],
        'profiles':[{'id':10,'user_id':1,'age_group':'youth','gender':'male','height':'175','weight':'67','age':22,'consent_agreed':1,'sitting_hours_youth':'4-6小时','created_at':T,'updated_at':U}],
        'posture_assessments':[
            {'id':12,'user_id':1,'created_at':T,'overall_score':91,'head_forward_angle':None,'shoulder_level_diff':0,'spine_curvature':3.25,'pelvis_tilt':0,'risk_level':'low','keypoints_data':'[]','ai_suggestions':None},
            {'id':13,'user_id':1,'created_at':T,'overall_score':71,'head_forward_angle':4.8,'shoulder_level_diff':None,'risk_level':'medium','keypoints_data':'[{"name":"高低肩","value":7}]','ai_suggestions':'构造数据'},
            {'id':14,'user_id':999,'created_at':T,'overall_score':75,'risk_level':'medium'},
            {'id':15,'user_id':2,'created_at':None,'overall_score':None,'risk_level':None},
        ],
        'exercise_records':[{'id':20,'user_id':1,'exercise_type':'stretch','exercise_name':'测试','duration_minutes':0,'completion_rate':0,'created_at':T}],
        'education_records':[{'id':24,'user_id':1,'content_id':'article-1','content_type':'article','progress':0,'completed':0,'duration_seconds':0,'created_at':T,'updated_at':U}],
        'ai_predictions':[{'id':40,'user_id':1,'prediction_type':'comprehensive','prediction_data':'{"futureForcast":[]}', 'confidence_score':0, 'created_at':T,'data_end_date':'2025-03-12'}],
        'user_points':[{'id':21,'user_id':1,'balance':9,'total_earned':20,'total_spent':10,'consecutive_months':2,'created_at':T,'updated_at':U}],
        'products':[{'id':29,'name':'样品','points_required':10,'min_consecutive_months':0,'stock':1,'is_active':1,'sort_order':0,'created_at':T,'updated_at':U}],
        'redemption_orders':[{'id':30,'user_id':1,'product_id':29,'product_name':'样品','points_spent':10,'quantity':1,'shipping_info':'DO-NOT-IMPORT','status':'completed','created_at':T,'updated_at':U}],
        'points_logs':[{'id':51,'user_id':1,'change_type':'redeem','change_amount':-10,'balance_after':10,'reference_id':30,'reference_type':'redemption_order','created_at':T}],
        'makeup_requests':[{'id':33,'user_id':1,'assessment_id':13,'target_month':'2025-02','status':'approved','created_at':T}],
        'health_goals':[{'id':37,'user_id':1,'goal_type':'stretch','target_value':None,'created_at':T}],
    }}

def create_target(path):
    db=sqlite3.connect(path)
    try:
        for sql in sorted((ROOT/'migrations').glob('*.sql')):db.executescript(sql.read_text(encoding='utf-8'))
    except BaseException:
        db.close()
        raise
    return db

class MigrationTest(unittest.TestCase):
    def setUp(self):
        self.directory=tempfile.TemporaryDirectory()
        self.target=Path(self.directory.name)/'target.sqlite'
        self.db=create_target(self.target)
    def tearDown(self):
        self.db.close()
        self.directory.cleanup()
    def get(self,sql,*args):return self.db.execute(sql,args).fetchone()
    def test_rehearsal_applies_and_preserves_history_without_rewards(self):
        src=fixture()
        r=module.import_snapshot(self.db,src,apply=False)
        self.assertEqual(r['mode'],'dry-run-rollback')
        self.assertEqual(self.get('SELECT COUNT(*) FROM legacy_import_rows'),(0,))
        self.assertEqual(self.get('SELECT COUNT(*) FROM posture_assessments'),(0,))
        r=module.import_snapshot(self.db,src,apply=True)
        self.assertEqual(r['tables']['posture_assessments'],dict(scanned=4,mapped=2,archive_only=2,existing=0))
        users=self.db.execute('SELECT id,email,password_hash FROM users ORDER BY id').fetchall()
        self.assertEqual(users[0],('legacy-workers-test-1','legacy-workers-test-1@example.invalid','migration-login-disabled-v1'))
        original=self.get('SELECT overall_score,head_forward_angle,shoulder_level_diff,pelvis_tilt,created_at,views_json,analysis_json,assessment_kind FROM posture_assessments WHERE id=? AND user_id=?','legacy-workers-test-12','legacy-workers-test-1')
        self.assertEqual(original,(91,None,0,0,T,None,None,'import'))
        self.assertIsNone(self.get('SELECT id FROM posture_assessments WHERE id=? AND user_id=?','legacy-workers-test-12','legacy-workers-test-2'))
        newer=self.get('SELECT id FROM posture_assessments WHERE user_id=? ORDER BY julianday(created_at) DESC,seq DESC','legacy-workers-test-1')
        self.assertEqual(newer,('legacy-workers-test-13',))
        self.assertEqual(self.get('SELECT prediction_data,confidence_score FROM ai_predictions'),('{"futureForcast":[]}',0))
        raw=self.get("SELECT raw_json FROM legacy_import_rows WHERE entity='posture_assessments' AND legacy_id='12'")[0]
        self.assertEqual(json.loads(raw)['_compatibility']['original_keypoints'],'not-recoverable')
        self.assertEqual(json.loads(raw)['_compatibility']['display_units']['shoulder_level_diff'],'cm')
        self.assertEqual(json.loads(raw)['head_forward_angle'],None)
        self.assertEqual(json.loads(raw)['shoulder_level_diff'],0)
        self.assertEqual(self.get('SELECT balance,total_earned,total_spent FROM user_points'),(9,20,10))
        self.assertEqual(self.get('SELECT stock FROM products'),(1,))
        self.assertEqual(self.get('SELECT source,shipping_info FROM redemption_orders'),('import','{}'))
        self.assertEqual(self.get('SELECT COUNT(*) FROM points_logs'),(1,))
        self.assertEqual(self.get('SELECT assessment_id FROM makeup_requests'),('legacy-workers-test-13',))
        self.assertEqual(r['ledger_warnings'][0]['resolution'],'preserved-without-adjustment')
        all_raw=' '.join(a[0] for a in self.db.execute('SELECT raw_json FROM legacy_import_rows'))
        for secret in ('CANARY','SYNTHETIC-NOT-IMPORTED','DO-NOT-IMPORT'):
            self.assertNotIn(secret,all_raw)
        self.assertIsNone(self.get('PRAGMA foreign_key_check'))
    def test_duplicate_and_transactional_rollback(self):
        src=fixture()
        with self.assertRaisesRegex(module.ImportConflict,'injected failure'):
            module.import_snapshot(self.db,src,apply=True,fail_after=9)
        self.assertEqual(self.get('SELECT COUNT(*) FROM users'),(0,))
        self.assertEqual(self.get('SELECT COUNT(*) FROM legacy_import_rows'),(0,))
        module.import_snapshot(self.db,src,apply=True)
        r=module.import_snapshot(self.db,copy.deepcopy(src),apply=True)
        self.assertEqual(r['tables']['posture_assessments']['existing'],4)
        self.assertEqual(self.get('SELECT COUNT(*) FROM points_logs'),(1,))
        bad=copy.deepcopy(src)
        bad['tables']['users'].append({'id':3,'created_at':T})
        bad['tables']['posture_assessments'][0]['overall_score']=90
        with self.assertRaisesRegex(module.ImportConflict,'conflicting repeat'):
            module.import_snapshot(self.db,bad,apply=True)
        self.assertIsNone(self.get('SELECT id FROM users WHERE id=?','legacy-workers-test-3'))
        self.assertEqual(self.get('SELECT overall_score FROM posture_assessments WHERE id=?','legacy-workers-test-12'),(91,))
    def test_explicit_binding_only(self):
        self.db.execute("INSERT INTO users(id,email,username,password_hash,role) VALUES ('local-1','local1@example.invalid','fixture','disabled-synthetic','user'),('local-a','locala@example.invalid','fixture','disabled-synthetic','admin')")
        self.db.commit()
        denied=fixture()
        denied['user_map']={'1':'local-a'}
        with self.assertRaisesRegex(module.ImportConflict,'administrator'):
            module.import_snapshot(self.db,denied,apply=True)
        valid=fixture()
        valid['user_map']={'1':'local-1'}
        module.import_snapshot(self.db,valid,apply=True)
        self.assertEqual(self.get("SELECT id FROM posture_assessments WHERE user_id='local-1' ORDER BY seq"),('legacy-workers-test-12',))
        self.assertEqual(self.get("SELECT password_hash FROM users WHERE id='local-1'"),('disabled-synthetic',))
    def test_sqlite_source_is_read_only_and_credential_columns_are_not_selected(self):
        source=Path(self.directory.name)/'source.sqlite'
        with sqlite3.connect(source) as legacy:
            legacy.execute('CREATE TABLE users(id INTEGER PRIMARY KEY, phone TEXT, password TEXT, created_at TEXT)')
            legacy.execute("INSERT INTO users VALUES (1,'redacted','canary',?)",(T,))
        bytes_before=source.read_bytes()
        data=module.read_snapshot(source,'workers-d1','synthetic')
        self.assertEqual(data['tables']['users'],[{'id':1,'created_at':T}])
        module.import_snapshot(self.db,data,apply=True)
        self.assertEqual(source.read_bytes(),bytes_before)
        self.assertEqual(self.get('SELECT id FROM users'),('legacy-workers-d1-1',))

if __name__=='__main__':unittest.main()
