import { Hono, type Context } from 'hono'
import { z } from 'zod'
import { requireUser, type AccountEnv } from './accounts'
import { calculateTrend, generateTrainingPlan, isRenderableTrainingPlan } from '../legacy-insights'

export const learning = new Hono<AccountEnv>()
const nowSql = "strftime('%Y-%m-%dT%H:%M:%fZ','now')"
const lessonSchema = z.object({ id: z.string(), title: z.string(), url: z.string() })
const patchTime = (raw?: string) => raw && /^\d+$/.test(raw) ? Number(raw) : undefined
const jsonInput = async <T>(c: Context<AccountEnv>, schema: z.ZodType<T>) => {
  const text = await c.req.text()
  if (text.length > 32768) return undefined
  try {
    const result = schema.safeParse(JSON.parse(text))
    return result.success ? result.data : undefined
  } catch { return undefined }
}
const id = z.string().trim().min(1).max(100)
const maybeText = (max: number) => z.string().trim().max(max).nullish()
const percent = z.number().min(0).max(100).nullish()
const duration_seconds = z.number().int().min(0).max(86_400).nullish()
const badInput = (c: Context<AccountEnv>) => c.json({ success:false, message:'数据格式不正确，请检查后重试' }, 400)
type Content = {
  id:string; title:string; description:string | null; content_type:string; category:string | null;
  content_body:string | null; target_risk_level:string; view_count:number;
}
type Assessment = {
  id:string; risk_level:string; head_forward_angle:number|null; shoulder_level_diff:number|null;
  spine_curvature:number|null; pelvis_tilt:number|null; created_at:string;
}
const reportFields = 'id,risk_level,head_forward_angle,shoulder_level_diff,spine_curvature,pelvis_tilt,created_at'
const assessmentQuery = (db: D1Database, user: string, reportId?: string, latest = false) =>
  reportId
    ? db.prepare(`SELECT ${reportFields} FROM posture_assessments WHERE user_id=? AND id=?`).bind(user,reportId).first<Assessment>()
    : latest
    ? db.prepare(`SELECT ${reportFields} FROM posture_assessments WHERE user_id=? ORDER BY created_at DESC,seq DESC LIMIT 1`).bind(user).first<Assessment>()
    : Promise.resolve(null)

export function reportProblems(a: Pick<Assessment, 'head_forward_angle'|'shoulder_level_diff'|'spine_curvature'|'pelvis_tilt'> | null): string[] {
  if (!a) return []
  const p = []
  if (a.head_forward_angle != null && Math.round(a.head_forward_angle) > 10) p.push('neck')
  if (a.shoulder_level_diff != null && Math.round(a.shoulder_level_diff*10)/10 > 2) p.push('shoulder')
  if (a.spine_curvature != null && Math.round(a.spine_curvature) > 10) p.push('spine')
  if (a.pelvis_tilt != null && Math.round(a.pelvis_tilt) > 8) p.push('pelvis')
  return p
}

const recommendationMap: Record<string, string[]> = {
  neck:['video-1','article-1'], shoulder:['video-2','article-2'],
  spine:['video-3','article-3'], pelvis:['video-3','article-2']
}
const recommendationIds = (problems: string[]) => {
  const picks = ['neck','shoulder','spine','pelvis'].filter(p=>problems.includes(p)).flatMap(p=>recommendationMap[p])
  return [...new Set(picks.length?picks:['article-1','article-3','video-1'])]
}

learning.get('/coach/recommendations', requireUser, async c => {
  const db=c.env.DB,user=c.get('user').id,reportId=c.req.query('reportId')
  const report=await assessmentQuery(db,user,reportId,c.req.query('latest')==='1')
  if (reportId&&!report) return c.json({success:false,message:'报告不存在或不属于你'},404)
  const problems=reportProblems(report), ids=recommendationIds(problems)
  const {results}=await db.prepare(`SELECT * FROM education_contents WHERE is_published=1 AND id IN (${ids.map(()=>'?').join(',')})`).bind(...ids).all<Content>()
  const byId=new Map(results.map(r=>[r.id,r]))
  return c.json({success:true,report,problems,data:ids.flatMap(r=>byId.get(r)??[])})
})

const planSchema=z.object({reportId:id.optional(), regenerate:z.boolean().optional(), useLatest:z.boolean().optional()})
const planRecordSchema=z.object({id,reportId:id.nullable(),createdAt:z.string(),problems:z.array(z.string()),plan:z.unknown()})
function planResponse(row:{id:string;source_assessment_id:string|null;generated_at:string;problems_json:string;plan_json:string}) {
  const parsed=planRecordSchema.parse({id:row.id,reportId:row.source_assessment_id,createdAt:row.generated_at,problems:JSON.parse(row.problems_json),plan:JSON.parse(row.plan_json)})
  return { ...parsed, renderable:isRenderableTrainingPlan(parsed.plan) }
}
type StoredPlan = Parameters<typeof planResponse>[0]
learning.post('/coach/plans', requireUser, async c => {
  const body=await jsonInput(c,planSchema)
  if(!body) return badInput(c)
  const user=c.get('user').id,db=c.env.DB
  const report=await assessmentQuery(db,user,body.reportId,body.useLatest)
  if (body.reportId&&!report) return c.json({success:false,message:'报告不存在或不属于你'},404)
  const problems=reportProblems(report).sort()
  const key=JSON.stringify([report?.id??null,problems])
  const existing=await db.prepare('SELECT * FROM training_plans WHERE user_id=? AND cache_key=?').bind(user,key).first<StoredPlan>()
  if (!body.regenerate&&existing&&Date.now()-Date.parse(existing.generated_at)<7*86400000)
    return c.json({success:true,data:planResponse(existing),cached:true})
  const result=await generateTrainingPlan(problems,{apiKey:c.env.DEEPSEEK_API_KEY})
  const row=await db.prepare(`INSERT INTO training_plans(id,user_id,cache_key,source_assessment_id,problems_json,plan_json,generated_at)
    VALUES(?,?,?,?,?,?,${nowSql}) ON CONFLICT(user_id,cache_key) DO UPDATE SET plan_json=excluded.plan_json,generated_at=excluded.generated_at
    RETURNING id,source_assessment_id,problems_json,plan_json,generated_at`).bind(
      crypto.randomUUID(),user,key,report?.id??null,JSON.stringify(problems),JSON.stringify(result)).first<StoredPlan>()
  if(!row) throw new Error('Missing generated plan')
  return c.json({success:true,data:planResponse(row),cached:false},existing?200:201)
})
learning.get('/coach/plans/current', requireUser, async c => {
  const db=c.env.DB,user=c.get('user').id,reportId=c.req.query('reportId')
  const report=await assessmentQuery(db,user,reportId,c.req.query('latest')==='1')
  if (reportId&&!report) return c.json({success:false,message:'报告不存在或不属于你'},404)
  const key=JSON.stringify([report?.id??null,reportProblems(report).sort()])
  const row=await db.prepare('SELECT * FROM training_plans WHERE user_id=? AND cache_key=?').bind(user,key).first<StoredPlan>()
  const fresh=row&&Date.now()-Date.parse(row.generated_at)<7*86400000
  return c.json({success:true,data:fresh?planResponse(row):null})
})
learning.get('/coach/plans/:id', requireUser, async c => {
  const row=await c.env.DB.prepare('SELECT * FROM training_plans WHERE user_id=? AND id=?').bind(c.get('user').id,c.req.param('id')).first<StoredPlan>()
  return row?c.json({success:true,data:planResponse(row)}):c.json({success:false,message:'未找到属于你的训练计划'},404)
})

learning.get('/education/contents', async c => {
  const clauses=['is_published=1'],params:string[]=[]
  for (const [key,column] of [['category','category'],['type','content_type']] as const) {
    const value=c.req.query(key)
    if(value){clauses.push(column+'=?');params.push(value)}
  }
  const {results}=await c.env.DB.prepare(`SELECT * FROM education_contents WHERE ${clauses.join(' AND ')} ORDER BY created_at DESC,id ASC`).bind(...params).all<Content>()
  return c.json({success:true,data:results})
})
learning.get('/education/contents/:id', async c => {
  const db=c.env.DB, content=c.req.param('id')
  const [data]=await db.batch<Content>([
    db.prepare('SELECT * FROM education_contents WHERE id=? AND is_published=1').bind(content),
    db.prepare('UPDATE education_contents SET view_count=view_count+1 WHERE id=? AND is_published=1').bind(content)
  ])
  return data.results[0]?c.json({success:true,data:data.results[0]}):c.json({success:false,message:'内容不存在'},404)
})
learning.get('/education/recommendations', requireUser, async c => {
  const db=c.env.DB,a=await assessmentQuery(db,c.get('user').id,undefined,true)
  const stmt=a?.risk_level
    ? db.prepare("SELECT * FROM education_contents WHERE is_published=1 AND target_risk_level IN (?,'all') ORDER BY view_count DESC,id LIMIT 5").bind(a.risk_level)
    : db.prepare('SELECT * FROM education_contents WHERE is_published=1 ORDER BY view_count DESC,id LIMIT 5')
  const {results}=await stmt.all<Content>()
  return c.json({success:true,data:results,based_on:a?{risk_level:a.risk_level,head_forward_angle:a.head_forward_angle,shoulder_level_diff:a.shoulder_level_diff}:null})
})
const progressSchema=z.object({content_id:id,content_type:id,content_title:maybeText(200),progress:percent,duration_seconds})
const loadProgress = (db:D1Database,user:string,content:string) => db.prepare(
  'SELECT * FROM education_records WHERE user_id=? AND content_id=?').bind(user,content).first()
learning.post('/education/progress', requireUser, async c => {
  const p=await jsonInput(c,progressSchema)
  if(!p)return badInput(c)
  const user=c.get('user').id,db=c.env.DB,value=p.progress??0
  await db.prepare(`INSERT INTO education_records(id,user_id,content_id,content_type,content_title,progress,completed,duration_seconds,updated_at)
    VALUES(?,?,?,?,?,?,?,?,${nowSql}) ON CONFLICT(user_id,content_id) DO UPDATE SET
    progress=MAX(education_records.progress,excluded.progress),
    completed=CASE WHEN MAX(education_records.progress,excluded.progress)>=100 THEN 1 ELSE 0 END,
    duration_seconds=education_records.duration_seconds+excluded.duration_seconds,updated_at=excluded.updated_at`).bind(
      crypto.randomUUID(),user,p.content_id,p.content_type,p.content_title||'',value,value>=100?1:0,p.duration_seconds??0).run()
  return c.json({success:true,message:'学习进度已保存',data:await loadProgress(db,user,p.content_id)})
})
learning.get('/education/my-progress', requireUser, async c => {
  const user=c.get('user').id,db=c.env.DB
  const [r,s,l]=await db.batch<Record<string, unknown>>([
    db.prepare('SELECT * FROM education_records WHERE user_id=? ORDER BY COALESCE(updated_at,created_at) DESC,id DESC').bind(user),
    db.prepare('SELECT COUNT(*) total_started,COALESCE(SUM(CASE WHEN completed=1 THEN 1 ELSE 0 END),0) total_completed,COALESCE(SUM(duration_seconds),0) total_seconds FROM education_records WHERE user_id=?').bind(user),
    db.prepare('SELECT content_id,lesson_id,completed_at FROM education_lessons_completed WHERE user_id=? ORDER BY completed_at DESC').bind(user)
  ])
  return c.json({success:true,data:r.results,lessons:l.results,stats:{
    total_started:s.results[0]?.total_started??0,total_completed:s.results[0]?.total_completed??0,
    total_minutes:Math.round(Number(s.results[0]?.total_seconds??0)/60)
  }})
})
learning.post('/education/courses/:id/lessons/:lessonId/complete',requireUser,async c=>{
  const user=c.get('user').id,db=c.env.DB,content=c.req.param('id'),lesson=c.req.param('lessonId')
  const course=await db.prepare("SELECT * FROM education_contents WHERE id=? AND content_type='course' AND is_published=1").bind(content).first<Content>()
  if (!course) return c.json({success:false,message:'未找到课程'},404)
  let lessons:z.infer<typeof lessonSchema>[]
  try{lessons=z.array(lessonSchema).parse(JSON.parse(course.content_body??'[]'))}catch{ return c.json({success:false,message:'课程内容暂不可用'},422) }
  if(!lessons.some(v=>v.id===lesson))return c.json({success:false,message:'未找到课时'},404)
  await db.batch<Record<string, unknown>>([
    db.prepare('INSERT INTO education_lessons_completed(user_id,content_id,lesson_id) VALUES(?,?,?) ON CONFLICT DO NOTHING').bind(user,content,lesson),
    db.prepare(`INSERT INTO education_records(id,user_id,content_id,content_type,content_title,progress,completed,duration_seconds,updated_at)
      SELECT ?,?,?,'course',?,MIN(100,(COUNT(*)*100.0)/?),CASE WHEN COUNT(*)>=? THEN 1 ELSE 0 END,0,${nowSql}
      FROM education_lessons_completed WHERE user_id=? AND content_id=?
      ON CONFLICT(user_id,content_id) DO UPDATE SET progress=MAX(education_records.progress,excluded.progress),
      completed=MAX(education_records.completed,excluded.completed),updated_at=excluded.updated_at`).bind(
      crypto.randomUUID(),user,content,course.title,lessons.length,lessons.length,user,content)
  ])
  return c.json({success:true,data:await loadProgress(db,user,content)})
})

const exerciseSchema=z.object({
  exercise_type:id,exercise_name:maybeText(200),duration_minutes:z.number().int().min(0).max(1440).nullish(),
  completion_rate:percent,calories_burned:z.number().int().min(0).max(50000).nullish(),
  difficulty_level:maybeText(30),user_rating:z.number().int().min(0).max(5).nullish(),
  notes:maybeText(2000),requestId:z.uuid().optional()
})
learning.post('/exercises',requireUser,async c=>{
  const p=await jsonInput(c,exerciseSchema)
  if(!p)return badInput(c)
  const db=c.env.DB,user=c.get('user').id,recordId=crypto.randomUUID()
  await db.prepare(`INSERT INTO exercise_records
    (id,user_id,exercise_type,exercise_name,duration_minutes,completion_rate,calories_burned,difficulty_level,user_rating,notes,request_id)
    VALUES(?,?,?,?,?,?,?,?,?,?,?) ON CONFLICT(user_id,request_id) WHERE request_id IS NOT NULL DO NOTHING`).bind(
      recordId,user,p.exercise_type,p.exercise_name||'',p.duration_minutes||0,p.completion_rate||100,
      p.calories_burned||null,p.difficulty_level||'medium',p.user_rating||null,p.notes||null,p.requestId??null).run()
  const row=p.requestId
    ? await db.prepare('SELECT id FROM exercise_records WHERE user_id=? AND request_id=?').bind(user,p.requestId).first<{id:string}>()
    : {id:recordId}
  if(!row)throw new Error('Missing saved exercise')
  return c.json({success:true,message:'运动记录已保存',id:row.id})
})
const exerciseColumns="id,user_id,exercise_type,NULLIF(exercise_name,'') AS exercise_name,duration_minutes,completion_rate,calories_burned,difficulty_level,user_rating,notes,created_at"
learning.get('/exercises/history',requireUser,async c=>{
  const db=c.env.DB,user=c.get('user').id
  const limit=Math.max(1,Math.min(100,patchTime(c.req.query('limit'))??20))
  const offset=Math.min(1_000_000,patchTime(c.req.query('offset'))??0)
  const [r,s]=await db.batch<Record<string, unknown>>([
    db.prepare(`SELECT ${exerciseColumns} FROM exercise_records WHERE user_id=? ORDER BY created_at DESC,rowid DESC LIMIT ? OFFSET ?`).bind(user,limit,offset),
    db.prepare('SELECT COUNT(*) total FROM exercise_records WHERE user_id=?').bind(user)
  ])
  return c.json({success:true,data:r.results,total:s.results[0]?.total??0})
})
learning.get('/exercises/stats',requireUser,async c=>{
  const db=c.env.DB,user=c.get('user').id
  const [s,d]=await db.batch<Record<string, unknown>>([
    db.prepare("SELECT COUNT(*) AS total_exercises,COALESCE(SUM(duration_minutes),0) total_minutes,COALESCE(ROUND(AVG(completion_rate)),0) avg_completion,COALESCE(SUM(CASE WHEN julianday(created_at)>=julianday('now','-7 days') THEN 1 ELSE 0 END),0) weekly_count FROM exercise_records WHERE user_id=?").bind(user),
    db.prepare('SELECT exercise_type,COUNT(*) count FROM exercise_records WHERE user_id=? GROUP BY exercise_type ORDER BY exercise_type').bind(user)
  ])
  return c.json({success:true,data:{...s.results[0],type_distribution:d.results}})
})
learning.get('/predictions/dashboard',requireUser,async c=>{
  const db=c.env.DB,user=c.get('user').id
  const [s,a,x,e]=await db.batch<Record<string, unknown>>([
    db.prepare('SELECT COUNT(*) total,AVG(overall_score) avg_score,MAX(overall_score) max_score,MIN(overall_score) min_score FROM posture_assessments WHERE user_id=?').bind(user),
    db.prepare(`SELECT id,overall_score,${reportFields.slice(3)} FROM posture_assessments WHERE user_id=? ORDER BY created_at DESC,seq DESC LIMIT 5`).bind(user),
    db.prepare('SELECT COUNT(*) total,SUM(duration_minutes) total_minutes,AVG(completion_rate) avg_completion FROM exercise_records WHERE user_id=?').bind(user),
    db.prepare("SELECT id,exercise_type,NULLIF(exercise_name,'') exercise_name,duration_minutes,completion_rate,created_at FROM exercise_records WHERE user_id=? ORDER BY created_at DESC,rowid DESC LIMIT 5").bind(user)
  ])
  const trend=calculateTrend(a.results as Parameters<typeof calculateTrend>[0])
  return c.json({success:true,data:{assessment:{stats:s.results[0],recent:a.results},exercise:{stats:x.results[0],recent:e.results},trend}})
})
