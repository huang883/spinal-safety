import {after,before,test} from 'node:test'
import assert from 'node:assert/strict'
import {readFile} from 'node:fs/promises'
import {fileURLToPath} from 'node:url'
import {build} from 'esbuild'
import {Miniflare} from 'miniflare'

let runtime:Miniflare, disabled:Miniflare
let db:Awaited<ReturnType<Miniflare['getD1Database']>>
type User={id:string;token:string;phone:string}
let admin:User,a:User,b:User,locked:User
const samplePassword=crypto.randomUUID()
function splitMigration(sql:string) {
  const statements:string[]=[]
  let statement='',trigger=false
  for(const line of sql.split('\n')){
    if(/^CREATE TRIGGER/.test(line))trigger=true
    statement+=line+'\n'
    if(trigger?line.trim()==='END;':/;\s*$/.test(line)){
      statements.push(statement.trim().slice(0,-1));statement='';trigger=false
    }
  }
  assert.equal(statement.trim(),'')
  return statements
}
async function request(method:string,path:string,input?:unknown,user?:User,host='http://127.0.0.1',instance=runtime) {
  const r=await instance.dispatchFetch(host+'/api'+path,{method,headers:{
    ...(user?{authorization:'Bearer '+user.token}:{}),
    ...(input!==undefined?{'content-type':'application/json'}:{})
  },...(input!==undefined?{body:JSON.stringify(input)}:{})})
  return {status:r.status,body:await r.json() as any,headers:r.headers}
}
async function user(phone:string,staff=false,instance=runtime) {
  const data={phone,password:samplePassword},settings=await instance.getD1Database('DB')
  const register=await request('POST','/auth/register',data,undefined,undefined,instance)
  assert.equal(register.status,200,JSON.stringify(register.body))
  if(staff)await settings.prepare("UPDATE users SET role='admin' WHERE phone=?").bind(phone).run()
  const login=await request('POST',staff?'/admin/login':'/auth/login',data,undefined,undefined,instance)
  assert.equal(login.status,200,JSON.stringify(login.body))
  return {id:login.body.user.id,token:login.body.token,phone}
}
async function assessment(id:string,owner:User,score:number,metrics:(number|string|null)[],kind='regular'){
  await db.prepare(`INSERT INTO posture_assessments(id,request_id,user_id,overall_score,risk_level,head_forward_angle,shoulder_level_diff,spine_curvature,pelvis_tilt,assessment_kind)
    VALUES(?,?,?,?,'low',?,?,?,?,?)`).bind(id,id,owner.id,score,...metrics,kind).run()
}
before(async()=>{
  const artifact=await build({stdin:{
    contents:`import { Hono } from 'hono'; import { admin,maintenanceGate } from './src/server/admin'; import { accounts } from './src/server/accounts'; import { assessments } from './src/server/assessments';
      const app=new Hono(); app.use('/api/*',maintenanceGate);app.get('/api/health',c=>c.json({success:true}));
      app.route('/api',accounts);app.route('/api',admin);app.route('/api',assessments);app.onError((_error,c)=>c.json({success:false},500));export default app;`,
    resolveDir:fileURLToPath(new URL('..',import.meta.url)),loader:'ts'
  },bundle:true,write:false,format:'esm'})
  const boot=async(enabled:boolean)=>{
    const m=new Miniflare({enableDevRegistry:false,workers:[{config:{
      name:'spine-admin-test-'+Number(enabled),compatibilityDate:'2026-03-01',
      manifest:{mainModule:'index.js',modules:{'index.js':{type:'esm',contents:artifact.outputFiles[0].text}}},
      env:{DB:{type:'d1',id:'spine-admin-test-db-'+Number(enabled)},...(enabled?{ADMIN_ALLOW_LOCAL_MUTATIONS:{type:'text',value:'1'}}:{})}
    }}]})
    const d=await m.getD1Database('DB')
    for(const n of ['0001_accounts','0002_assessments','0003_learning','0004_live','0005_commerce','0006_admin']) {
      const sql=await readFile(new URL('../migrations/'+n+'.sql',import.meta.url),'utf8')
      await d.batch(splitMigration(sql).map(q=>d.prepare(q)))
    }
    return m
  }
  runtime=await boot(true)
  disabled=await boot(false)
  db=await runtime.getD1Database('DB')
  admin=await user('13700000001',true)
  a=await user('13700000002')
  b=await user('13700000003')
  locked=await user('13700000004')
  await db.prepare('INSERT INTO health_profiles(id,user_id,payload) VALUES(?,?,?)').bind('profile-a',a.id,JSON.stringify({ageGroup:'youth',age:20,gender:'男',height:172,weight:68})).run()
})
after(async()=>{await runtime?.dispose();await disabled?.dispose()})

test('admin endpoints require a real role, login rejects ordinary passwords, login/logout uses revocable sessions',async()=>{
  assert.equal((await request('GET','/admin/users')).status,401)
  assert.equal((await request('GET','/admin/users',undefined,a)).status,403)
  const ordinary=await request('POST','/admin/login',{phone:a.phone,password:samplePassword})
  assert.equal(ordinary.status,401)
  assert.equal(ordinary.headers.get('set-cookie'),null)
  assert.equal(ordinary.body.token,undefined)
  const credentials={phone:admin.phone,password:samplePassword}
  const cookie=await request('POST','/admin/login',{...credentials,cookieOnly:true})
  assert.equal(cookie.status,200)
  assert.equal(cookie.body.user.role,'admin')
  assert.equal(cookie.body.user.password_hash,undefined)
  assert.equal(cookie.body.token,undefined)
  assert.match(cookie.headers.get('set-cookie')??'',/HttpOnly/)
  const plus=await request('POST','/admin/login',credentials)
  const preview={...admin,token:plus.body.token}
  assert.equal((await request('GET','/admin/me',undefined,preview)).body.user.id,admin.id)
  assert.equal((await request('POST','/admin/logout',undefined,preview)).status,200)
  assert.equal((await request('GET','/admin/me',undefined,preview)).status,401)
})
test('user listing/search and detail do not return passwords; platform stats are real',async()=>{
  const list=await request('GET','/admin/users?q='+a.phone,undefined,admin)
  assert.equal(list.status,200)
  assert.equal(list.body.total,1)
  assert.equal(list.body.users[0].id,a.id)
  assert.equal(list.body.users[0].age_group,'youth')
  assert.equal(list.body.users[0].password,undefined)
  assert.equal(list.body.users[0].password_hash,undefined)
  assert.equal((await request('GET','/admin/users/not-found',undefined,admin)).status,404)
  const detail=await request('GET','/admin/users/'+a.id,undefined,admin)
  assert.equal(detail.body.user.height,172)
  assert.equal(detail.body.stats.assessmentCount,0)
  const stats=await request('GET','/admin/stats',undefined,admin)
  assert.equal(stats.body.stats.totalUsers,4)
  assert.equal(stats.body.stats.totalAssessments,0)
  assert.equal(stats.body.stats.todayNewUsers,4)
})
test('maintenance blocks public pages/API but lets admin reopen the site',async()=>{
  assert.equal((await request('GET','/admin/check-site')).body.isOpen,true)
  assert.equal((await request('POST','/admin/site-status',{status:'closed'},a)).status,403)
  assert.equal((await request('POST','/admin/site-status',{status:'unknown'},admin)).status,400)
  assert.equal((await request('POST','/admin/site-status',{status:'closed'},admin)).body.status,'closed')
  assert.equal((await request('GET','/admin/check-site')).body.isOpen,false)
  assert.equal((await request('GET','/auth/me',undefined,a)).status,503)
  assert.equal((await request('GET','/health')).status,200)
  assert.equal((await request('GET','/admin/site-status',undefined,admin)).body.status,'closed')
  assert.equal((await request('POST','/admin/site-status',{status:'open'},admin)).status,200)
  assert.equal((await request('GET','/auth/me',undefined,a)).status,200)
})
test('local reset revokes old sessions, cannot reset staff, disabled or non-loopback denied',async()=>{
  const target='/admin/users/'+locked.id+'/reset-password'
  const newPassword='local-test-replacement'
  assert.equal((await request('POST',target,{newPassword},admin,'https://public.example.test')).status,403)
  assert.equal((await request('POST',target,{newPassword:'x'},admin)).status,400)
  assert.equal((await request('POST','/admin/users/'+admin.id+'/reset-password',{newPassword},admin)).status,403)
  const noFlagAdmin=await user('13700000011',true,disabled)
  assert.equal((await request('POST',target,{newPassword},noFlagAdmin,undefined,disabled)).status,403)
  assert.equal((await request('GET','/auth/me',undefined,locked)).status,200)
  assert.equal((await request('POST',target,{newPassword},admin)).status,200)
  assert.equal((await request('GET','/auth/me',undefined,locked)).status,401)
  assert.equal((await request('POST','/auth/login',{phone:locked.phone,password:samplePassword})).status,401)
  assert.equal((await request('POST','/auth/login',{phone:locked.phone,password:newPassword})).status,200)
  const log=await db.prepare("SELECT detail FROM admin_audit_log WHERE action='reset_password'").first()
  assert.equal(log?.detail,null)
})
test('legacy cleanup preview exact threshold/empty predicates, explicit subset, no points mutation',async()=>{
  await assessment('high-bad',a,95,[16,0,0,0])
  await assessment('normal-threshold',a,95,[15,3,15,10])
  await assessment('zero-review-manually',a,88,[0,0,0,0])
  await assessment('null-negative',b,85,[null,-0.3,0,''])
  const view=await request('GET','/admin/assessments/cleanup/preview',undefined,admin)
  assert.equal(view.status,200,JSON.stringify(view.body))
  assert.deepEqual(view.body.details,{badScoreCount:1,emptyDataCount:2})
  assert.deepEqual(view.body.records.map((r:any)=>[r.id,r.reason]),[['null-negative','empty_data'],['zero-review-manually','empty_data'],['high-bad','bad_score']])
  const report=await request('GET','/admin/assessments?userId='+a.id,undefined,admin)
  assert.equal(report.body.total,3)
  assert.ok(report.body.assessments.every((r:any)=>r.user_id===a.id&&r.ai_suggestions===undefined))
  const debug=await request('GET','/admin/assessments/debug',undefined,admin)
  assert.equal(debug.body.records[0].head_type,'null')
  const balance=await db.prepare('SELECT balance FROM user_points WHERE user_id=?').bind(a.id).first()
  assert.equal((await request('POST','/admin/assessments/cleanup',{ids:['high-bad']},admin)).status,400)
  const deleted=await request('POST','/admin/assessments/cleanup',{ids:['high-bad','normal-threshold','high-bad'],confirm:'DELETE'},admin)
  assert.equal(deleted.status,200,JSON.stringify(deleted.body))
  assert.deepEqual(deleted.body.deletedIds,['high-bad'])
  assert.deepEqual(deleted.body.details,{badScoreCount:1,emptyDataCount:0})
  assert.equal((await request('GET','/assessments/high-bad',undefined,a)).status,404)
  assert.equal((await request('GET','/assessments/zero-review-manually',undefined,a)).status,200)
  assert.deepEqual(await db.prepare('SELECT balance FROM user_points WHERE user_id=?').bind(a.id).first(),balance)
})
test('audit write failure rolls back deletion; single and user-scoped clear cannot affect another user',async()=>{
  await db.prepare(`CREATE TRIGGER simulate_admin_audit_failure BEFORE INSERT ON admin_audit_log
    WHEN NEW.action='delete_assessment' BEGIN SELECT RAISE(ABORT,'test-admin-rollback'); END`).run()
  const path='/admin/assessments/normal-threshold'
  assert.equal((await request('DELETE',path,undefined,admin)).status,400)
  assert.equal((await request('DELETE',path+'?confirm=DELETE',undefined,admin)).status,500)
  assert.equal((await request('GET','/assessments/normal-threshold',undefined,a)).status,200)
  await db.prepare('DROP TRIGGER simulate_admin_audit_failure').run()
  assert.equal((await request('DELETE',path+'?confirm=DELETE',undefined,admin)).status,200)
  assert.equal((await request('DELETE',path+'?confirm=DELETE',undefined,admin)).status,404)
  assert.equal((await request('DELETE','/admin/users/'+a.id+'/assessments?confirm=DELETE',undefined,admin)).body.deletedCount,1)
  assert.equal((await request('GET','/assessments/null-negative',undefined,b)).status,200)
})
test('local user delete atomically removes owned rows and preserves other account and inventory',async()=>{
  await db.batch([
    db.prepare("INSERT INTO exercise_records(id,user_id,exercise_type,exercise_name,duration_minutes,completion_rate) VALUES ('admin-fixture-exercise',?,'general','本地样例',1,100)").bind(b.id),
    db.prepare("INSERT INTO education_records(id,user_id,content_id,content_type,progress,completed,duration_seconds) VALUES ('admin-fixture-education',?,'article-1','article',100,1,0)").bind(b.id),
    db.prepare("INSERT INTO ai_predictions(id,user_id,prediction_type,prediction_data,confidence_score) VALUES ('admin-fixture-prediction',?,'comprehensive','{}',50)").bind(b.id),
    db.prepare("INSERT INTO live_trainings(id,user_id,report_id,request_id,exercise,side,joint,metric_version,request_summary) VALUES ('live-on-delete',?,'null-negative','live-on-delete','general','left','knee','1','{}')").bind(b.id),
    db.prepare("INSERT INTO products(id,name,points_required,stock) VALUES ('admin-fixture-product','本地样例',20,2)"),
    db.prepare("INSERT INTO redemption_orders(id,user_id,request_id,product_id,product_name,points_spent,quantity,shipping_info,source) VALUES ('admin-fixture-order',?,'admin-fixture-order','admin-fixture-product','本地样例',20,1,'{}','import')").bind(b.id),
    db.prepare("INSERT INTO makeup_requests(id,user_id,target_month) VALUES ('admin-fixture-makeup',?,'2026-05')").bind(b.id)
  ])
  const path='/admin/users/'+b.id+'?confirm=DELETE'
  assert.equal((await request('DELETE','/admin/users/'+admin.id+'?confirm=DELETE',undefined,admin)).status,403)
  await db.prepare(`CREATE TRIGGER simulate_admin_user_rollback BEFORE INSERT ON admin_audit_log
    WHEN NEW.action='delete_user' BEGIN SELECT RAISE(ABORT,'test-user-delete-rollback'); END`).run()
  assert.equal((await request('DELETE',path,undefined,admin)).status,500)
  assert.equal((await request('GET','/admin/users/'+b.id,undefined,admin)).status,200)
  assert.equal((await request('GET','/assessments/null-negative',undefined,b)).status,200)
  await db.prepare('DROP TRIGGER simulate_admin_user_rollback').run()
  assert.equal((await request('DELETE',path,undefined,admin)).status,200)
  assert.equal((await request('GET','/auth/me',undefined,b)).status,401)
  for(const table of ['sessions','health_profiles','exercise_records','education_records','ai_predictions','posture_assessments','live_trainings','user_points','points_logs','redemption_orders','makeup_requests']){
    assert.equal((await db.prepare(`SELECT COUNT(*) count FROM ${table} WHERE user_id=?`).bind(b.id).first())?.count,0,table)
  }
  assert.equal((await db.prepare("SELECT stock FROM products WHERE id='admin-fixture-product'").first())?.stock,2)
  assert.equal((await request('GET','/admin/users/'+a.id,undefined,admin)).body.user.id,a.id)
  assert.ok((await db.prepare("SELECT seq FROM admin_audit_log WHERE action='delete_user' AND target_id=?").bind(b.id).first())?.seq)
})
