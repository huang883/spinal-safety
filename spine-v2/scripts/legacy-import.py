#!/usr/bin/env python3
"""Local-only, transactional rehearsal of deidentified Spine V1 snapshots."""
import argparse
import hashlib
import json
import math
import re
import sqlite3
import sys
from pathlib import Path

SOURCE_TABLES = (
    'users', 'profiles', 'posture_assessments', 'exercise_records', 'education_records',
    'education_contents', 'health_goals', 'ai_predictions', 'user_points', 'products',
    'redemption_orders', 'points_logs', 'makeup_requests', 'site_settings',
)
PROFILE = '''age_group gender birth_year age height weight is_rapid_growth screen_time_child exercise_freq_child
daily_posture school_stage height_growth sitting_hours exercise_freq_teen posture_symptoms occupation exercise_habit
exercise_weekly sitting_hours_youth screen_time_youth bad_posture_habits spine_posture_issues chronic_pain
posture_correction posture_education spine_issues consent_agreed exercise_frequency grade sleep_hours screen_time
has_spine_issue'''.split()
METRICS = ('head_forward_angle','shoulder_level_diff','spine_curvature','pelvis_tilt')
LEGACY_DISPLAY_UNITS = dict(zip(METRICS,('°','cm','°','°')))
FIELDS = {
    'users': ('id','created_at'),
    'profiles': ('id','user_id','created_at','updated_at',*PROFILE),
    'posture_assessments': ('id','user_id','created_at','overall_score','risk_level','keypoints_data','ai_suggestions',*METRICS),
    'exercise_records': 'id user_id exercise_type exercise_name duration_minutes completion_rate calories_burned difficulty_level user_rating notes created_at'.split(),
    'education_records': 'id user_id content_id content_type content_title progress completed duration_seconds created_at updated_at'.split(),
    'education_contents': 'id title description content_type category content_body thumbnail_url duration_minutes target_age_group target_risk_level view_count like_count is_published created_at updated_at'.split(),
    'health_goals': 'id user_id goal_type target_value current_value start_date end_date status created_at updated_at'.split(),
    'ai_predictions': 'id user_id prediction_type prediction_data confidence_score data_start_date data_end_date created_at'.split(),
    'user_points': 'id user_id balance total_earned total_spent consecutive_months last_detection_month streak_start_month created_at updated_at'.split(),
    'products': 'id name description image_url points_required min_consecutive_months stock category is_active sort_order created_at updated_at'.split(),
    # Shipment data is never carried; only deidentified order ledger fields are allowed.
    'redemption_orders': 'id user_id product_id product_name points_spent quantity status admin_notes created_at updated_at'.split(),
    'points_logs': 'id user_id change_type change_amount balance_after reference_id reference_type description operator_id created_at'.split(),
    'makeup_requests': 'id user_id target_month status assessment_id reviewed_by reviewed_at reject_reason created_at completed_at'.split(),
    'site_settings': 'id key value setting_key setting_value updated_at created_at'.split(),
}
MAX_INPUT_SIZE = 60_000_000
MAX_ROWS = 20000
SQLITE_MARKER = '.spine-v2-disposable'
TIMESTAMP = re.compile(r'^\d{4}-\d{2}-\d{2}[T ]\d{2}:\d{2}:\d{2}(?:\.\d+)?(?:Z|[-+]\d{2}:\d{2})?$')
SECRET_DENYLIST = {'password','password_hash','token','token_hash','access_token','refresh_token',
    'authorization','secret','api_key','phone','email','shipping_info','address','contact','name'}
KEY = re.compile(r'^[a-z0-9-]{1,32}$')
ROW_ID = re.compile(r'^[A-Za-z0-9_-]{1,64}$')
SNAPSHOT_KINDS = {'synthetic','deidentified'}

class ImportConflict(Exception): pass
class ArchiveOnly(Exception): pass

def as_json(value):
    return json.dumps(value, ensure_ascii=False, sort_keys=True, separators=(',',':'), allow_nan=False)

def row_id(value):
    if type(value) not in (str,int) or not ROW_ID.fullmatch(str(value)):
        raise ImportConflict('invalid/missing identifier')
    return str(value)

def timestamp(value):
    if not isinstance(value,str) or not TIMESTAMP.fullmatch(value):
        raise ArchiveOnly('invalid-or-missing-timestamp')
    return value

def number(value):
    return type(value) in (int,float) and math.isfinite(value)

def req_num(row,fields):
    if not all(number(row.get(k)) for k in fields):
        raise ArchiveOnly('missing-or-invalid-legacy-value')

def req_text(row,fields):
    if not all(isinstance(row.get(k),str) and row[k] for k in fields):
        raise ArchiveOnly('missing-or-invalid-legacy-value')

def compatibility(row, table):
    raw = {key: row[key] for key in FIELDS[table] if key in row}
    # Keep extra scalar/list/object fields after credentials/identity metadata are excluded.
    # SQLite inputs project only explicit columns; JSON extras are allowed only under legacy_extra.
    extra = row.get('legacy_extra')
    if isinstance(extra,dict):
        def cleanse(value):
            if isinstance(value,dict): return {k:cleanse(v) for k,v in value.items() if k.lower() not in SECRET_DENYLIST}
            if isinstance(value,list): return [cleanse(v) for v in value]
            return value
        raw['legacy_extra']=cleanse(extra)
    if table=='posture_assessments':
        raw.setdefault('_compatibility',{}).update({'display_units':LEGACY_DISPLAY_UNITS,'original_keypoints':'not-recoverable'})
    return raw

def read_snapshot(path:Path,source_key=None,kind=None,user_map_path=None):
    if not path.is_file() or path.stat().st_size>MAX_INPUT_SIZE: raise ImportConflict('missing or oversized snapshot')
    if path.suffix=='.json':
        data=json.loads(path.read_text(encoding='utf-8'))
        if not isinstance(data,dict) or not isinstance(data.get('tables'),dict):raise ImportConflict('invalid snapshot format')
        if source_key and source_key!=data.get('source_key') or kind and kind!=data.get('kind'):
            raise ImportConflict('snapshot metadata does not match the request')
        return data
    if path.suffix not in ('.sqlite','.sqlite3','.db'):raise ImportConflict('only structured JSON or a checkpointed SQLite copy is accepted')
    wal=Path(str(path)+'-wal')
    if wal.exists() and wal.stat().st_size: raise ImportConflict('source has uncheckpointed WAL: request a detached snapshot')
    if not source_key or not kind: raise ImportConflict('SQLite inputs require explicit --source-key and --kind')
    db=sqlite3.connect(path.resolve().as_uri()+'?mode=ro&immutable=1',uri=True)
    db.row_factory=sqlite3.Row
    try:
        db.execute('PRAGMA trusted_schema=OFF')
        db.execute('PRAGMA query_only=ON')
        available={r[1] for r in db.execute('PRAGMA table_list') if r[0]=='main' and r[2]=='table'}
        data={'source_key':source_key,'kind':kind,'tables':{}}
        if user_map_path:data['user_map']=json.loads(user_map_path.read_text(encoding='utf-8'))
        for table in SOURCE_TABLES:
            if table not in available:continue
            cols={r[1] for r in db.execute(f'PRAGMA table_info("{table}")')}
            allow=', '.join(f'"{col}"' for col in FIELDS[table] if col in cols)
            if allow:data['tables'][table]=[dict(row) for row in db.execute(f'SELECT {allow} FROM "{table}" LIMIT {MAX_ROWS+1}')]
        return data
    finally:db.close()

def ident(source,old):return f'legacy-{source}-{old}'
def oldid(table,row):
    return row_id(row.get('id', row.get('user_id') if table=='user_points' else row.get('key',row.get('setting_key')) if table=='site_settings' else None))

def snapshot_validate(data):
    source=data.get('source_key')
    if not isinstance(source,str) or not KEY.fullmatch(source):raise ImportConflict('source_key must be a stable [a-z0-9-] namespace')
    if not (data.get('kind') in SNAPSHOT_KINDS):raise ImportConflict('a synthetic or deidentified snapshot is required')
    tables,links=data.get('tables'),data.get('user_map',{})
    if not isinstance(tables,dict) or not isinstance(links,dict):raise ImportConflict('invalid tables or user_map')
    if set(tables)-set(SOURCE_TABLES):raise ImportConflict('unsupported source tables; do not include sessions or raw SQL')
    for table,rows in tables.items():
        if not isinstance(rows,list) or len(rows)>MAX_ROWS or any(not isinstance(r,dict) for r in rows):
            raise ImportConflict(f'invalid rows for {table}')
        ids=[oldid(table,r) for r in rows]
        if len(set(ids))!=len(ids):raise ImportConflict(f'duplicate legacy IDs in {table}')
    if len(set(links.values()))!=len(links):raise ImportConflict('two old users may not be merged into one V2 account')
    for a,b in links.items():row_id(a);row_id(b)
    return source,tables,links

def values(db,table,columns,params):
    db.execute(f'INSERT INTO "{table}" ({",".join(columns)}) VALUES ({",".join(["?"]*len(columns))})', params)

def import_snapshot(db:sqlite3.Connection,data:dict,*,apply=False,fail_after=None):
    source,tables,links=snapshot_validate(data)
    report=dict(source_key=source,kind=data['kind'],mode='apply' if apply else 'dry-run-rollback',tables={},ledger_warnings=[])
    users,assessments,products,orders={}, {}, {}, {}
    db.execute('PRAGMA foreign_keys=ON')
    if not db.execute('PRAGMA foreign_keys').fetchone()[0]:raise ImportConflict('foreign key enforcement unavailable')
    db.execute('BEGIN IMMEDIATE')
    counter=0

    def from_user(r):
        owner=users.get(str(r.get('user_id')))
        if not owner:raise ArchiveOnly('orphan-user')
        return owner
    def time(r,k='created_at'):return timestamp(r.get(k))
    def insert(table, d):
        values(db,table,list(d),tuple(d.values()))
        return table,str(d.get('id',d.get('user_id')))
    def choice(r,key,allowed):
        if r.get(key) not in allowed:raise ArchiveOnly('unsupported-legacy-value')
        return r[key]
    def active(table,legacy,row):
        key=ident(source,legacy)
        if table=='users':
            if legacy in links:
                mapped=links[legacy]
                if not db.execute("SELECT 1 FROM users WHERE id=? AND role='user'",(mapped,)).fetchone():
                    raise ImportConflict('explicit user_map points to a missing account or an administrator')
                return 'users',mapped
            return insert('users',dict(id=key,email=f'{key.lower()}@example.invalid',username='迁移演练用户 '+legacy,
                password_hash='migration-login-disabled-v1',role='user',created_at=time(row)))
        if table=='profiles':
            age_group=choice(row,'age_group',('child','teen','youth'))
            req_text(row,('gender',))
            payload={''.join([k.split('_')[0], *(x.capitalize() for x in k.split('_')[1:])]):row[k] for k in PROFILE if k in row}
            payload.update(ageGroup=age_group,consentAgreed=row.get('consent_agreed') in (1,True))
            return insert('health_profiles',dict(id=key,user_id=from_user(row),payload=as_json(payload),created_at=time(row),updated_at=time(row,'updated_at')))
        if table=='posture_assessments':
            req_num(row,('overall_score',))
            for metric in METRICS:
                if row.get(metric) is not None and not number(row.get(metric)):raise ArchiveOnly('unexpected-legacy-metric')
            item_raw=row.get('keypoints_data')
            if item_raw is not None:
                try:
                    item_array=json.loads(item_raw) if isinstance(item_raw,str) else item_raw
                    if not isinstance(item_array,list):raise ValueError()
                    item_raw=item_raw if isinstance(item_raw,str) else as_json(item_raw)
                except (ValueError,TypeError):raise ArchiveOnly('unparseable-legacy-items')
            return insert('posture_assessments',dict(id=key,user_id=from_user(row),request_id=f'import:{source}:{legacy}',
                overall_score=row['overall_score'],risk_level=choice(row,'risk_level',('low','medium','high')),
                **{k:row.get(k) for k in METRICS},keypoints_data=item_raw,ai_suggestions=row.get('ai_suggestions'),
                analysis_json=None,views_json=None,algorithm_version='legacy-import/no-raw-keypoints',device_profile=None,
                assessment_kind='import',created_at=time(row)))
        if table=='exercise_records':
            req_text(row,('exercise_type','exercise_name'));req_num(row,('duration_minutes','completion_rate'))
            cols='exercise_type exercise_name duration_minutes completion_rate calories_burned difficulty_level user_rating notes'.split()
            return insert(table,dict(id=key,user_id=from_user(row),**{k:row.get(k) for k in cols},created_at=time(row)))
        if table=='education_records':
            req_text(row,('content_type','content_id'));req_num(row,('progress','completed','duration_seconds'))
            if not db.execute('SELECT 1 FROM education_contents WHERE id=?',(row['content_id'],)).fetchone():
                raise ArchiveOnly('unmapped-legacy-content-id')
            cols='content_id content_type content_title progress completed duration_seconds updated_at'.split()
            return insert(table,dict(id=key,user_id=from_user(row),**{k:row.get(k) for k in cols},created_at=time(row)))
        if table=='ai_predictions':
            req_text(row,('prediction_type',));req_num(row,('confidence_score',))
            raw=row.get('prediction_data')
            try:
                output=json.loads(raw) if isinstance(raw,str) else raw
                if not isinstance(output,(dict,list)):raise ValueError()
                raw=raw if isinstance(raw,str) else as_json(raw)
            except (ValueError,TypeError):raise ArchiveOnly('unparseable-legacy-prediction')
            return insert(table,dict(id=key,user_id=from_user(row),prediction_type=row['prediction_type'],
                prediction_data=raw,confidence_score=row['confidence_score'],created_at=time(row)))
        if table=='user_points':
            cols='balance total_earned total_spent consecutive_months'.split()
            req_num(row,cols)
            return insert(table,dict(user_id=from_user(row),**{k:row[k] for k in cols},
                last_detection_month=row.get('last_detection_month'),streak_start_month=row.get('streak_start_month'),updated_at=time(row,'updated_at')))
        if table=='products':
            req_text(row,('name',))
            req_num(row,('points_required','stock','is_active','min_consecutive_months','sort_order'))
            cols='name description image_url points_required min_consecutive_months stock is_active category sort_order'.split()
            return insert(table,dict(id=key,**{k:row.get(k) for k in cols},created_at=time(row),updated_at=time(row,'updated_at')))
        if table=='redemption_orders':
            req_text(row,('product_name',));req_num(row,('points_spent','quantity'))
            pid=products.get(str(row.get('product_id')))
            if not pid:raise ArchiveOnly('unmapped-product')
            return insert(table,dict(id=key,user_id=from_user(row),request_id=f'import:{source}:{legacy}',product_id=pid,
                product_name=row['product_name'],points_spent=row['points_spent'],quantity=row['quantity'],shipping_info='{}',
                status=choice(row,'status',('pending','processing','shipped','completed','cancelled')),admin_notes=row.get('admin_notes'),
                source='import',created_at=time(row),updated_at=time(row,'updated_at')))
        if table=='points_logs':
            req_num(row,('change_amount','balance_after'))
            typ=choice(row,'change_type',('detection','redeem','makeup','admin_adjust'))
            ref_type=row.get('reference_type')
            ref_lookup=assessments if ref_type=='posture_assessment' else orders if ref_type=='redemption_order' else {}
            reference=ref_lookup.get(str(row.get('reference_id')))
            owner=from_user(row)
            if reference:
                target_table='posture_assessments' if ref_type=='posture_assessment' else 'redemption_orders'
                if not db.execute(f'SELECT 1 FROM {target_table} WHERE user_id=? AND id=?',(owner,reference)).fetchone():
                    raise ArchiveOnly('cross-account-ledger-reference')
            at=time(row)
            cols='user_id change_type change_amount balance_after reference_id reference_type description operator_id reward_month created_at'.split()
            cursor=db.execute(f'INSERT INTO points_logs({",".join(cols)}) VALUES (?,?,?,?,?,?,?,?,?,?)',
                (owner,typ,row['change_amount'],row['balance_after'],reference,ref_type,
                 row.get('description'),None,None,at))
            return table,str(cursor.lastrowid)
        if table=='makeup_requests':
            if not re.fullmatch(r'\d{4}-(?:0[1-9]|1[0-2])',str(row.get('target_month'))):raise ArchiveOnly('invalid-month')
            owner=from_user(row)
            aid=assessments.get(str(row.get('assessment_id')))
            if row.get('assessment_id') is not None and not aid:raise ArchiveOnly('unmapped-assessment')
            if aid and not db.execute('SELECT 1 FROM posture_assessments WHERE user_id=? AND id=?',(owner,aid)).fetchone():
                raise ArchiveOnly('cross-account-assessment')
            return insert(table,dict(id=key,user_id=owner,target_month=row['target_month'],status=choice(row,'status',('pending','approved','rejected')),
                assessment_id=aid,reviewed_by=None,reviewed_at=row.get('reviewed_at'),reject_reason=row.get('reject_reason'),
                completed_at=row.get('completed_at'),created_at=time(row)))
        raise ArchiveOnly('compatibility-only-no-active-mapping')

    try:
        if not set(links).issubset({str(r['id']) for r in tables.get('users',[])}):
            raise ImportConflict('user_map contains an unknown legacy account')
        for table in SOURCE_TABLES:
            totals={'scanned':0,'mapped':0,'archive_only':0,'existing':0}
            rows=tables.get(table,[])
            # Old integer IDs establish tie order when timestamps match; never use JSON arrival order.
            def natural(r):
                x=oldid(table,r)
                return (0,int(x),x) if x.isdecimal() else (1,x,x)
            for row in sorted(rows,key=natural):
                totals['scanned']+=1
                legacy=oldid(table,row)
                clean=compatibility(row,table)
                if table=='users' and legacy in links:clean['_explicit_v2_link']=links[legacy]
                raw=as_json(clean)
                digest=hashlib.sha256(raw.encode()).hexdigest()
                prior=db.execute('SELECT raw_sha256,active_table,active_id,disposition FROM legacy_import_rows WHERE source_key=? AND entity=? AND legacy_id=?',
                    (source,table,legacy)).fetchone()
                if prior:
                    if prior[0]!=digest:raise ImportConflict(f'conflicting repeat for {table}; no overwrite')
                    _,mapped,active_id,status=prior
                    totals['existing']+=1
                else:
                    db.execute('SAVEPOINT one_legacy_row')
                    try:
                        mapped,active_id=active(table,legacy,row)
                        status='mapped'
                        db.execute('RELEASE one_legacy_row')
                    except (ArchiveOnly,sqlite3.IntegrityError) as exc:
                        db.execute('ROLLBACK TO one_legacy_row');db.execute('RELEASE one_legacy_row')
                        mapped=active_id=None
                        status=str(exc) if isinstance(exc,ArchiveOnly) else 'target-constraint-rejected'
                    values(db,'legacy_import_rows',('source_key','entity','legacy_id','raw_json','raw_sha256','active_table','active_id','disposition'),
                        (source,table,legacy,raw,digest,mapped,active_id,status))
                totals['mapped' if mapped else 'archive_only']+=1
                if mapped and table in ('users','posture_assessments','products','redemption_orders'):
                    {'users':users,'posture_assessments':assessments,'products':products,'redemption_orders':orders}[table][legacy]=active_id
                counter+=1
                if fail_after is not None and counter>=fail_after:raise ImportConflict('injected failure for rollback test')
            if rows:report['tables'][table]=totals
        if db.execute('PRAGMA foreign_key_check').fetchone():raise ImportConflict('foreign key validation failed')
        raw_points=tables.get('user_points',[])
        ledger=tables.get('points_logs',[])
        for row in raw_points:
            uid=str(row.get('user_id'))
            rows=[x for x in ledger if str(x.get('user_id'))==uid]
            balance,earned,spent=row.get('balance'),row.get('total_earned'),row.get('total_spent')
            if all(number(v) for v in (balance,earned,spent)) and balance!=earned-spent:
                report['ledger_warnings'].append({'legacy_user_id':uid,'check':'earned-minus-spent-vs-balance','resolution':'preserved-without-adjustment'})
            if not rows:continue
            newest=sorted(rows,key=lambda x:(str(x.get('created_at')),int(str(x['id'])) if str(x['id']).isdecimal() else -1))[-1]
            if row.get('balance') != newest.get('balance_after'):
                report['ledger_warnings'].append({'legacy_user_id':uid,'check':'snapshot-balance-vs-last-ledger','resolution':'preserved-without-adjustment'})
        if apply:db.commit()
        else:db.rollback()
        return report
    except BaseException:
        db.rollback()
        raise

def main():
    parser=argparse.ArgumentParser(description=__doc__)
    parser.add_argument('--source',required=True,type=Path)
    parser.add_argument('--target',required=True,type=Path,help='a stopped disposable local D1 SQLite copy')
    parser.add_argument('--source-key')
    parser.add_argument('--kind',choices=sorted(SNAPSHOT_KINDS))
    parser.add_argument('--user-map',type=Path)
    parser.add_argument('--apply',action='store_true',help='default dry run rolls back all rows')
    args=parser.parse_args()
    try:
        source,target=args.source.resolve(),args.target.resolve()
        if source==target or not target.is_file():raise ImportConflict('target must be an existing separate database file')
        marker=target.parent/SQLITE_MARKER
        if not marker.is_file() or marker.read_text(encoding='utf-8').strip()!='local-spine-v2-disposable':
            raise ImportConflict('database folder must explicitly carry the disposable local marker')
        if target.name=='metadata.sqlite':raise ImportConflict('refusing runtime metadata database')
        data=read_snapshot(source,args.source_key,args.kind,args.user_map)
        with sqlite3.connect(target,timeout=1) as db:
            result=import_snapshot(db,data,apply=args.apply)
        print(json.dumps(result,ensure_ascii=False,indent=2))
    except (ImportConflict,sqlite3.Error,OSError,ValueError,TypeError) as exc:
        print(f'Import refused/rolled back: {exc}',file=sys.stderr)
        return 1
    return 0

if __name__=='__main__': sys.exit(main())
