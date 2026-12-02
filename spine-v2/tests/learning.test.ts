import { after, before, test } from 'node:test'
import assert from 'node:assert/strict'
import { readFile } from 'node:fs/promises'
import { fileURLToPath } from 'node:url'
import { build } from 'esbuild'
import { Miniflare } from 'miniflare'
import { reportProblems } from '../src/server/learning'

type User={id:string;token:string}
let runtime:Miniflare
let a:User,b:User
async function req(method:string,path:string,data?:unknown, token?:string) {
  const r=await runtime.dispatchFetch('https://spine.test/api'+path,{
    method,headers:{
      ...(token?{Authorization:'Bearer '+token}:{}),
      ...(data===undefined?{}:{'Content-Type':'application/json'})
    },
    ...(data===undefined?{}:{body:JSON.stringify(data)})
  })
  return {status:r.status,body:await r.json() as any}
}
async function localUser(phone:string):Promise<User> {
  const body={phone,password:'test-fixture-local-only'}
  assert.equal((await req('POST','/auth/register',body)).status,200)
  const login=await req('POST','/auth/login',body)
  assert.equal(login.status,200)
  return {id:login.body.user.id,token:login.body.token}
}
before(async()=>{
  const worker=await build({
    stdin:{
      contents:`import { Hono } from 'hono'; import { accounts } from './src/server/accounts'; import { learning } from './src/server/learning'; import { assessments } from './src/server/assessments'; const app = new Hono(); app.route('/api',accounts); app.route('/api',assessments); app.route('/api',learning); export default app;`,
      resolveDir:fileURLToPath(new URL('..',import.meta.url)),loader:'ts',
    },
    bundle:true,write:false,format:'esm'
  })
  runtime=new Miniflare({enableDevRegistry:false,workers:[{config:{
    name:'spine-learning-test',compatibilityDate:'2026-03-01',
    manifest:{mainModule:'index.js',modules:{'index.js':{type:'esm',contents:worker.outputFiles[0].text}}},
    env:{DB:{type:'d1',id:'spine-learning-test-db'}}
  }}]})
  const db=await runtime.getD1Database('DB')
  for(const path of ['0001_accounts','0002_assessments','0003_learning','0005_commerce']) {
    const sql=await readFile(new URL('../migrations/'+path+'.sql',import.meta.url),'utf8')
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
    await db.batch(statements.map(q=>db.prepare(q)))
  }
  a=await localUser('13900000011'); b=await localUser('13900000012')
  await db.batch([
    db.prepare("INSERT INTO posture_assessments (id,user_id,request_id,overall_score,risk_level,head_forward_angle,shoulder_level_diff,spine_curvature,pelvis_tilt,created_at) VALUES ('report-a1',?,'fixed-a1',75,'medium',10.51,2.04,10.00,8.49,'2026-01-01T12:00:00.000Z')").bind(a.id),
    db.prepare("INSERT INTO posture_assessments (id,user_id,request_id,overall_score,risk_level,head_forward_angle,shoulder_level_diff,spine_curvature,pelvis_tilt,created_at) VALUES ('report-a2',?,'fixed-a2',50,'high',0,2.06,11,9,'2026-01-02T12:00:00.000Z')").bind(a.id),
    db.prepare("INSERT INTO posture_assessments (id,user_id,request_id,overall_score,risk_level,head_forward_angle,shoulder_level_diff,spine_curvature,pelvis_tilt,created_at) VALUES ('report-b',?,'fixed-b',95,'low',0,0,0,0,'2026-01-05T12:00:00.000Z')").bind(b.id),
    db.prepare("INSERT INTO education_contents(id,title,content_type,category,target_risk_level,view_count,is_published) VALUES ('draft','draft','article','posture','all',900,0),('for-high','high recommendation','article','posture','high',850,1),('for-low','low recommendation','article','posture','low',840,1)")
  ])
})
after(async()=>{await runtime?.dispose()})

test('old report metric round/threshold rules, recommendations and account scope',async()=>{
  assert.deepEqual(reportProblems({head_forward_angle:10.49,shoulder_level_diff:2.06,spine_curvature:null,pelvis_tilt:8.51}),['shoulder','pelvis'])
  const first=await req('GET','/coach/recommendations?reportId=report-a1',undefined,a.token)
  assert.equal(first.status,200)
  assert.equal(first.body.report.id,'report-a1')
  assert.deepEqual(first.body.problems,['neck'])
  assert.deepEqual(first.body.data.map((x:{id:string})=>x.id),['video-1','article-1'])
  const latest=await req('GET','/coach/recommendations?latest=1',undefined,a.token)
  assert.equal(latest.body.report.id,'report-a2')
  assert.deepEqual(latest.body.problems,['shoulder','spine','pelvis'])
  assert.deepEqual(latest.body.data.map((x:{id:string})=>x.id),['video-2','article-2','video-3','article-3'])
  assert.equal((await req('GET','/coach/recommendations?reportId=report-a1',undefined,b.token)).status,404)
  assert.equal((await req('GET','/coach/recommendations')).status,401)
})
test('plan creates fallback with selected report, caches by owner, and can be regenerated or reopened',async()=>{
  assert.equal((await req('POST','/coach/plans',{reportId:'report-b'},a.token)).status,404)
  assert.equal((await req('GET','/coach/plans/current?reportId=report-a1',undefined,a.token)).body.data,null)
  const p=await req('POST','/coach/plans',{reportId:'report-a1'},a.token)
  assert.equal(p.status,201)
  assert.equal(p.body.data.renderable,true)
  assert.equal(p.body.data.plan.exercises[0].name,'颈部后缩训练')
  assert.deepEqual((await req('GET','/coach/plans/current?reportId=report-a1',undefined,a.token)).body.data,p.body.data)
  assert.equal((await req('GET','/coach/plans/current?reportId=report-a1',undefined,b.token)).status,404)
  const path='/coach/plans/'+p.body.data.id
  assert.equal((await req('GET',path,undefined,b.token)).status,404)
  assert.deepEqual((await req('GET',path,undefined,a.token)).body.data,p.body.data)
  const cached=await req('POST','/coach/plans',{reportId:'report-a1'},a.token)
  assert.equal(cached.body.cached,true)
  assert.deepEqual(cached.body.data,p.body.data)
  const regenerate=await req('POST','/coach/plans',{reportId:'report-a1',regenerate:true},a.token)
  assert.equal(regenerate.body.cached,false)
  assert.equal(regenerate.body.data.id,p.body.data.id)
  const generalA=await req('POST','/coach/plans',{},a.token),generalB=await req('POST','/coach/plans',{},b.token)
  assert.notEqual(generalA.body.data.id,generalB.body.data.id)
  assert.equal(generalA.body.data.plan.exercises[0].name,'靠墙站立')
})
test('public education lists and detail, view counter, private progress and risk targeting',async()=>{
  const contents=await req('GET','/education/contents?category=posture&type=article')
  assert.equal(contents.status,200)
  assert.deepEqual(contents.body.data.map((x:{id:string})=>x.id).sort(),['article-1','article-2','article-4','for-high','for-low'])
  assert.equal((await req('GET','/education/contents/draft')).status,404)
  const first=await req('GET','/education/contents/article-1'),second=await req('GET','/education/contents/article-1')
  assert.equal(first.body.data.view_count,0)
  assert.equal(second.body.data.view_count,1)
  const high=await req('GET','/education/recommendations',undefined,a.token)
  assert.equal(high.body.data[0].id,'for-high')
  assert.ok(!high.body.data.some((x:{id:string})=>x.id==='for-low'))
  assert.equal((await req('GET','/education/recommendations',undefined,b.token)).body.data[0].id,'for-low')
  assert.equal((await req('GET','/education/my-progress')).status,401)
  assert.equal((await req('GET','/education/my-progress',undefined,a.token)).body.stats.total_started,0)
  const content={content_id:'article-1',content_type:'article',content_title:'测试内容',duration_seconds:30}
  assert.equal((await req('POST','/education/progress',{...content,progress:45},a.token)).body.data.progress,45)
  assert.equal((await req('POST','/education/progress',{...content,progress:25},a.token)).body.data.progress,45)
  assert.equal((await req('POST','/education/progress',{...content,progress:100},a.token)).body.data.completed,1)
  const progress=await req('GET','/education/my-progress',undefined,a.token)
  assert.equal(progress.body.data[0].duration_seconds,90)
  assert.deepEqual(progress.body.stats,{total_started:1,total_completed:1,total_minutes:2})
  assert.equal((await req('GET','/education/my-progress',undefined,b.token)).body.stats.total_started,0)
})
test('course external links do not write learning record, explicit confirmations aggregate once',async()=>{
  const course=await req('GET','/education/contents/course-1')
  const lessons=JSON.parse(course.body.data.content_body)
  assert.equal(lessons.length,4)
  assert.match(lessons[0].url,/^https:\/\/www\.bilibili\.com\/video\//)
  assert.equal((await req('GET','/education/my-progress',undefined,b.token)).body.stats.total_started,0)
  const complete=(lessonId:string)=>req('POST','/education/courses/course-1/lessons/'+lessonId+'/complete',{},b.token)
  assert.equal((await complete('not-a-lesson')).status,404)
  assert.equal((await complete(lessons[0].id)).body.data.progress,25)
  assert.equal((await complete(lessons[0].id)).body.data.progress,25)
  for(const lesson of lessons.slice(1))assert.equal((await complete(lesson.id)).status,200)
  const result=await req('GET','/education/my-progress',undefined,b.token)
  assert.equal(result.body.lessons.length,4)
  assert.equal(result.body.data[0].progress,100)
  assert.equal(result.body.data[0].completed,1)
  assert.equal(result.body.stats.total_completed,1)
})
test('ordinary exercise API idempotency, legacy zero behavior, 7-day boundary, pagination, dashboard and prediction',async()=>{
  const hash='f9792c95-b893-40df-9975-58e4afa42780'
  const record={requestId:hash,exercise_type:'posture_correction',exercise_name:'测试训练',duration_minutes:4,completion_rate:0,notes:'固定测试备注',user_rating:4}
  const db=await runtime.getD1Database('DB')
  assert.equal((await req('POST','/exercises',record)).status,401)
  assert.equal((await req('POST','/exercises',{...record,duration_minutes:-1},a.token)).status,400)
  const saved=await req('POST','/exercises',record,a.token)
  assert.equal(saved.status,200)
  const replay=await req('POST','/exercises',record,a.token)
  assert.equal(replay.body.id,saved.body.id)
  await db.prepare("INSERT INTO exercise_records(id,user_id,exercise_type,exercise_name,duration_minutes,completion_rate,created_at) VALUES ('eight-days',?,'walk','older',2,50,strftime('%Y-%m-%dT%H:%M:%fZ','now','-8 days'))").bind(a.id).run()
  const recent=await req('GET','/exercises/history?limit=1',undefined,a.token)
  assert.equal(recent.body.total,2)
  assert.equal(recent.body.data[0].id,saved.body.id)
  assert.equal(recent.body.data[0].completion_rate,100)
  assert.equal(recent.body.data[0].user_rating,4)
  assert.equal(recent.body.data[0].notes,'固定测试备注')
  assert.equal((await req('GET','/exercises/history?limit=1&offset=1',undefined,a.token)).body.data[0].id,'eight-days')
  const stats=await req('GET','/exercises/stats',undefined,a.token)
  assert.equal(stats.body.data.total_minutes,6)
  assert.equal(stats.body.data.avg_completion,75)
  assert.equal(stats.body.data.weekly_count,1)
  assert.equal((await req('GET','/exercises/history',undefined,b.token)).body.total,0)
  const dash=await req('GET','/predictions/dashboard',undefined,a.token)
  assert.equal(dash.body.data.exercise.stats.total,2)
  assert.equal(dash.body.data.assessment.recent[0].id,'report-a2')
  assert.equal(dash.body.data.trend.change,-25)
  const prediction=await req('GET','/predictions/analyze?reportId=report-a1',undefined,a.token)
  assert.equal(prediction.body.data.currentScore,50)
  assert.equal(prediction.body.data.behaviorImpact[0].score,75)
  assert.equal(prediction.body.data.behaviorImpact[1].score,100)
  assert.equal(prediction.body.inputs.exercises.count,2)
})
