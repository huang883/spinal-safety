import { Hono } from 'hono'
import { z } from 'zod'
import { getAssessmentReward } from './commerce'
import { requireUser, type AccountEnv } from './accounts'
import { generateAISuggestion, calculatePrediction } from '../legacy-insights'
import { scoreViews, legacyAssessmentFields, algorithmVersion } from '../photo/scoring'

export const assessments = new Hono<AccountEnv>()
const point = z.object({x:z.number(), y:z.number(), score:z.number().optional(), name:z.string().max(40).optional()})
const view = z.array(point).length(33).nullable()
const incoming = z.object({
  requestId:z.uuid(),
  deviceProfile:z.enum(['mobile','desktop']),
  landmarks:z.object({front:view,side:view,back:view})
})
const reportCols = 'id,overall_score,head_forward_angle,shoulder_level_diff,spine_curvature,pelvis_tilt,risk_level,keypoints_data,ai_suggestions,analysis_json,views_json,algorithm_version,device_profile,assessment_kind,created_at'
const fromDB = (db: D1Database, user: string, id: string) =>
  db.prepare(`SELECT ${reportCols} FROM posture_assessments WHERE user_id=? AND id=?`).bind(user,id).first()
const replay = (db: D1Database, user: string, request: string) =>
  db.prepare(`SELECT ${reportCols} FROM posture_assessments WHERE user_id=? AND request_id=?`).bind(user,request).first()
const limitNumber = (s: string | undefined, fallback: number, max: number) => s && /^\d+$/.test(s) ? Math.min(Number(s),max) : fallback

assessments.post('/assessments', requireUser, async c => {
  if (Number(c.req.header('Content-Length')) > 64_000) return c.json({ success:false, message:'检测数据过大' }, 413)
  const p = incoming.safeParse(await c.req.json().catch(() => null))
  if (!p.success) return c.json({ success:false, message:'检测数据格式不正确' }, 400)
  const { requestId, deviceProfile, landmarks } = p.data
  const user = c.get('user').id
  const db = c.env.DB
  const prior = await replay(db,user,requestId)
  if (prior) return c.json({ success:true, id:prior.id, data:prior,points:await getAssessmentReward(db,user,String(prior.id)) })
  const analysis = scoreViews(landmarks, deviceProfile)
  const valid = analysis.items.some(item => /肩|头|骨盆|脊|驼/.test(item.name))
  if (!valid || (!landmarks.front && !landmarks.side)) return c.json({success:false,message:'未获得有效检测，未保存。请重拍正面或侧面照片。'},422)
  const fields = legacyAssessmentFields(analysis)
  const advice = await generateAISuggestion(analysis,{apiKey:c.env.DEEPSEEK_API_KEY})
  const id = crypto.randomUUID()
  await db.prepare(`INSERT INTO posture_assessments(id,user_id,request_id,overall_score,head_forward_angle,shoulder_level_diff,
    spine_curvature,pelvis_tilt,risk_level,keypoints_data,ai_suggestions,analysis_json,views_json,algorithm_version,device_profile)
    VALUES(?,?,?,?,?,?,?,?,?,?,?,?,?,?,?) ON CONFLICT(user_id,request_id) DO NOTHING`).bind(
    id,user,requestId,fields.overall_score,fields.head_forward_angle??null,fields.shoulder_level_diff??null,
    fields.spine_curvature??null,fields.pelvis_tilt??null,fields.risk_level,JSON.stringify(analysis.items),advice,
    JSON.stringify(analysis),JSON.stringify({front:!!landmarks.front,side:!!landmarks.side,back:!!landmarks.back}),
    algorithmVersion,deviceProfile
  ).run()
  const row = await replay(db,user,requestId)
  if (!row) throw new Error('Missing saved assessment')
  return c.json({success:true,id:row.id,data:row,points:await getAssessmentReward(db,user,String(row.id))},row.id===id?201:200)
})
assessments.get('/assessments/history', requireUser, async c => {
  const db=c.env.DB, user=c.get('user').id
  const limit=limitNumber(c.req.query('limit'),20,100), offset=limitNumber(c.req.query('offset'),0,100000)
  const [data,count] = await db.batch([
    db.prepare(`SELECT ${reportCols} FROM posture_assessments WHERE user_id=? ORDER BY julianday(created_at) DESC,seq DESC LIMIT ? OFFSET ?`).bind(user,limit,offset),
    db.prepare('SELECT COUNT(*) AS total FROM posture_assessments WHERE user_id=?').bind(user)
  ])
  return c.json({success:true,data:data.results,total:(count.results[0] as {total?:number}|undefined)?.total??0})
})
assessments.get('/assessments/latest', requireUser, async c => {
  const row=await c.env.DB.prepare(`SELECT ${reportCols} FROM posture_assessments WHERE user_id=? ORDER BY julianday(created_at) DESC,seq DESC LIMIT 1`).bind(c.get('user').id).first()
  return c.json({success:true,data:row})
})
assessments.get('/assessments/stats', requireUser, async c => {
  const db=c.env.DB,user=c.get('user').id
  const [stats,recent] = await db.batch([
    db.prepare('SELECT COUNT(*) total_assessments, COALESCE(ROUND(AVG(overall_score)),0) avg_score, COALESCE(MIN(overall_score),0) min_score, COALESCE(MAX(overall_score),0) max_score FROM posture_assessments WHERE user_id=?').bind(user),
    db.prepare('SELECT overall_score,created_at FROM posture_assessments WHERE user_id=? ORDER BY julianday(created_at) DESC,seq DESC LIMIT 5').bind(user)
  ])
  return c.json({success:true,data:{...(stats.results[0] as Record<string,unknown>),recent_scores:recent.results}})
})
assessments.get('/assessments/:id', requireUser, async c => {
  const row=await fromDB(c.env.DB,c.get('user').id,c.req.param('id'))
  return row ? c.json({success:true,data:row}) : c.json({success:false,message:'报告不存在或不属于你'},404)
})
assessments.get('/predictions/analyze', requireUser, async c => {
  const user=c.get('user').id, db=c.env.DB, reportId=c.req.query('reportId')
  if (reportId && !await fromDB(db,user,reportId)) return c.json({success:false,message:'报告不存在或不属于你'},404)
  const [a,e,l] = await db.batch([
    db.prepare('SELECT overall_score,risk_level,head_forward_angle,shoulder_level_diff,spine_curvature,pelvis_tilt,created_at FROM posture_assessments WHERE user_id=? ORDER BY julianday(created_at) DESC,seq DESC LIMIT 10').bind(user),
    db.prepare('SELECT exercise_type,duration_minutes,completion_rate,created_at FROM exercise_records WHERE user_id=? ORDER BY julianday(created_at) DESC LIMIT 20').bind(user),
    db.prepare('SELECT content_type,progress,completed,duration_seconds,created_at FROM education_records WHERE user_id=?').bind(user)
  ])
  const data=calculatePrediction(a.results as Parameters<typeof calculatePrediction>[0],e.results as Parameters<typeof calculatePrediction>[1],l.results as Parameters<typeof calculatePrediction>[2])
  await db.prepare('INSERT INTO ai_predictions(id,user_id,prediction_type,prediction_data,confidence_score) VALUES (?,?,?,?,?)').bind(crypto.randomUUID(),user,'comprehensive',JSON.stringify(data),data.confidence).run()
  const times=(records:unknown[])=>records.map(x=>String((x as {created_at:string}).created_at)).sort()
  const range=(records:typeof a.results)=>{const t=times(records);return {count:t.length,from:t[0]??null,to:t.at(-1)??null}}
  return c.json({success:true,data,inputs:{assessments:range(a.results),exercises:range(e.results),education:range(l.results),asOf:new Date().toISOString()}})
})
