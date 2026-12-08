import { Hono, type Context } from 'hono'
import { createMiddleware } from 'hono/factory'
import { z } from 'zod'
import { hashPassword, login, logout, requireUser, type AccountEnv } from './accounts'

export const admin = new Hono<AccountEnv>()
const allowedStaff = createMiddleware<AccountEnv>(async (c,next)=>{
  if(c.get('user').role!=='admin')return c.json({success:false,message:'仅管理员可操作'},403)
  await next()
})
const allowedLocal = createMiddleware<AccountEnv>(async (c,next)=>{
  const hostname=new URL(c.req.url).hostname
  if(c.env.ADMIN_ALLOW_LOCAL_MUTATIONS!=='1'||!['localhost','127.0.0.1','[::1]'].includes(hostname))
    return c.json({success:false,message:'仅显式启用的本地测试库允许删除或重置'},403)
  await next()
})
const statusFrom = async (db:D1Database) =>
  (await db.prepare("SELECT value FROM site_settings WHERE key='site_status'").first<{value:string}>())?.value==='closed'?'closed':'open'
export const maintenanceGate = createMiddleware<AccountEnv>(async (c,next)=>{
  const path=new URL(c.req.url).pathname
  if(path==='/api/health'||path==='/api/admin'||path.startsWith('/api/admin/')){await next();return}
  // Preserve the old public check's fail-open behavior for an unavailable settings store.
  let closed=false
  try{closed=(await statusFrom(c.env.DB))==='closed'}catch{}
  if(closed){
    c.header('Retry-After','300')
    return c.json({success:false,message:'站点正在维护，请稍后访问',isOpen:false},503)
  }
  await next()
})

admin.post('/admin/login',c=>login(c,true))
admin.post('/admin/logout',requireUser,allowedStaff,logout)
admin.get('/admin/me',requireUser,allowedStaff,c=>c.json({success:true,user:c.get('user')}))
admin.get('/admin/check-site',async c=>{
  try{return c.json({success:true,isOpen:(await statusFrom(c.env.DB))==='open'})}
  catch{return c.json({success:true,isOpen:true})}
})

const safeUserFields=`u.id,u.phone,u.email,u.username AS name,u.role,u.created_at,
 COALESCE(json_extract(p.payload,'$.ageGroup'),json_extract(p.payload,'$.age_group')) AS age_group,
 json_extract(p.payload,'$.gender') AS gender,
 json_extract(p.payload,'$.age') AS age,
 json_extract(p.payload,'$.height') AS height,
 json_extract(p.payload,'$.weight') AS weight`
const userSelect=`SELECT ${safeUserFields} FROM users u LEFT JOIN health_profiles p ON u.id=p.user_id`
const count=async (r:D1PreparedStatement)=>Number((await r.first<{count:number}>())?.count??0)
const parseIndex=(value:string|undefined,fallback:number,max:number)=>value&&/^\d+$/.test(value)?Math.min(Number(value),max):fallback
admin.get('/admin/users',requireUser,allowedStaff,async c=>{
  const db=c.env.DB, bound=(c.req.query('q')??'').trim().slice(0,100)
  const search=bound?' WHERE instr(lower(u.username),lower(?))>0 OR instr(COALESCE(u.phone,\'\'),?)>0 OR instr(lower(COALESCE(u.email,\'\')),lower(?))>0 OR u.id=?':''
  const params=bound?[bound,bound,bound,bound]:[]
  const limit=Math.max(1,parseIndex(c.req.query('limit'),100,200)),offset=parseIndex(c.req.query('offset'),0,100_000)
  const [list,total]=await db.batch<Record<string,unknown>>([
    db.prepare(`${userSelect}${search} ORDER BY u.created_at DESC,u.id DESC LIMIT ? OFFSET ?`).bind(...params,limit,offset),
    db.prepare(`SELECT COUNT(*) count FROM users u${search}`).bind(...params)
  ])
  return c.json({success:true,users:list.results,total:Number(total.results[0]?.count??0)})
})
admin.get('/admin/users/:id',requireUser,allowedStaff,async c=>{
  const db=c.env.DB,id=c.req.param('id')
  const user=await db.prepare(`${userSelect} WHERE u.id=?`).bind(id).first()
  if(!user)return c.json({success:false,message:'用户不存在'},404)
  const assessmentCount=await count(db.prepare('SELECT COUNT(*) count FROM posture_assessments WHERE user_id=?').bind(id))
  return c.json({success:true,user,stats:{assessmentCount}})
})

const notFound=(c:Context<AccountEnv>,text='记录不存在')=>c.json({success:false,message:text},404)
const confirmDelete=(c:Context<AccountEnv>)=>c.req.query('confirm')==='DELETE'
const deniedConfirm=(c:Context<AccountEnv>)=>c.json({success:false,message:'请明确确认本地删除操作'},400)
const audit=(db:D1Database,actor:string,action:string,targetId:string|null,detail:object|null=null)=>
  db.prepare('INSERT INTO admin_audit_log(actor_id,action,target_id,detail) VALUES(?,?,?,?)')
    .bind(actor,action,targetId,detail===null?null:JSON.stringify(detail))
const eligibleUser=(db:D1Database,id:string)=>db.prepare('SELECT id,role FROM users WHERE id=?').bind(id).first<{id:string;role:string}>()

admin.post('/admin/users/:id/reset-password',requireUser,allowedStaff,allowedLocal,async c=>{
  const db=c.env.DB,id=c.req.param('id')
  const result=z.object({newPassword:z.string().min(6).max(128)}).safeParse(await c.req.json().catch(()=>null))
  if(!result.success)return c.json({success:false,message:'新密码长度须为 6–128 个字符'},400)
  const target=await eligibleUser(db,id)
  if(!target)return notFound(c,'用户不存在')
  if(target.role==='admin')return c.json({success:false,message:'不允许从普通用户管理重置管理员账户'},403)
  const hashed=await hashPassword(result.data.newPassword)
  await db.batch([
    db.prepare("UPDATE users SET password_hash=? WHERE id=? AND role='user'").bind(hashed,id),
    db.prepare("DELETE FROM sessions WHERE user_id=? AND EXISTS(SELECT 1 FROM users WHERE id=? AND role='user')").bind(id,id),
    audit(db,c.get('user').id,'reset_password',id)
  ])
  return c.json({success:true,message:'密码重置成功，旧会话已退出'})
})
admin.delete('/admin/users/:id',requireUser,allowedStaff,allowedLocal,async c=>{
  if(!confirmDelete(c))return deniedConfirm(c)
  const db=c.env.DB,id=c.req.param('id')
  const target=await eligibleUser(db,id)
  if(!target)return notFound(c,'用户不存在')
  if(target.role==='admin')return c.json({success:false,message:'不允许从普通用户管理删除管理员账户'},403)
  // Other user-owned tables have ON DELETE CASCADE. Keep inventory and other
  // users' records unchanged; an operator reference may become null.
  const depTables=['ai_predictions','education_records','exercise_records','posture_assessments'] as const
  await db.batch([
    ...depTables.map(table=>db.prepare(`DELETE FROM ${table} WHERE user_id=? AND EXISTS(SELECT 1 FROM users WHERE id=? AND role='user')`).bind(id,id)),
    db.prepare("DELETE FROM users WHERE id=? AND role='user'").bind(id),
    audit(db,c.get('user').id,'delete_user',id)
  ])
  return c.json({success:true,message:'本地用户及其关联记录已删除'})
})
admin.get('/admin/stats',requireUser,allowedStaff,async c=>{
  const row=await c.env.DB.prepare(`SELECT
    (SELECT COUNT(*) FROM users) AS totalUsers,
    (SELECT COUNT(*) FROM posture_assessments) AS totalAssessments,
    (SELECT COUNT(*) FROM users WHERE date(created_at)=date('now')) AS todayNewUsers`).first()
  return c.json({success:true,stats:row})
})

const safeReportFields=`a.id,a.user_id,a.overall_score,a.risk_level,
  a.head_forward_angle,a.shoulder_level_diff,a.spine_curvature,a.pelvis_tilt,
  a.created_at,u.phone,u.username AS name`
const reportJoin='FROM posture_assessments a LEFT JOIN users u ON a.user_id=u.id'
admin.get('/admin/assessments',requireUser,allowedStaff,async c=>{
  const db=c.env.DB,owner=c.req.query('userId')?.slice(0,100)
  const limit=Math.max(1,parseIndex(c.req.query('limit'),100,100))
  const offset=parseIndex(c.req.query('offset'),0,100_000)
  const list=db.prepare(`SELECT ${safeReportFields} ${reportJoin} ${owner?'WHERE a.user_id=?':''} ORDER BY a.created_at DESC,a.seq DESC LIMIT ? OFFSET ?`)
  const scoped=owner?list.bind(owner,limit,offset):list.bind(limit,offset)
  const total=db.prepare(`SELECT COUNT(*) count FROM posture_assessments ${owner?'WHERE user_id=?':''}`)
  const [rows,size]=await db.batch<Record<string,unknown>>([scoped,owner?total.bind(owner):total])
  return c.json({success:true,assessments:rows.results,total:Number(size.results[0]?.count??0)})
})
admin.get('/admin/assessments/debug',requireUser,allowedStaff,async c=>{
  const {results}=await c.env.DB.prepare(`SELECT a.id,a.overall_score,
    a.head_forward_angle,a.shoulder_level_diff,a.spine_curvature,a.pelvis_tilt,
    typeof(a.head_forward_angle) AS head_type,typeof(a.shoulder_level_diff) AS shoulder_type,
    typeof(a.spine_curvature) AS spine_type,typeof(a.pelvis_tilt) AS pelvis_type
    FROM posture_assessments a ORDER BY a.seq DESC LIMIT 20`).all()
  return c.json({success:true,message:'调试数据',records:results})
})

// The old maintenance rule is preserved for candidate analysis. It includes
// valid all-zero rows, so candidates can only be selected and deleted by an
// administrator on an explicitly enabled local scratch database.
const cleanupHigh=`(a.overall_score>=95 AND (a.head_forward_angle>15 OR a.shoulder_level_diff>3 OR a.spine_curvature>15 OR a.pelvis_tilt>10))`
const cleanupEmpty='('+['head_forward_angle','shoulder_level_diff','spine_curvature','pelvis_tilt'].map(key=>
  `(a.${key} IS NULL OR a.${key}=0 OR a.${key}='' OR CAST(a.${key} AS REAL)<=0)`).join(' AND ')+')'
const cleanupEither=`(${cleanupHigh} OR ${cleanupEmpty})`
const reason=`CASE WHEN ${cleanupHigh} THEN 'bad_score' ELSE 'empty_data' END`
admin.get('/admin/assessments/cleanup/preview',requireUser,allowedStaff,async c=>{
  const db=c.env.DB
  const [list,totals]=await db.batch<Record<string,unknown>>([
    db.prepare(`SELECT a.id,a.user_id,a.overall_score,a.risk_level,a.created_at,${reason} AS reason,
      a.head_forward_angle,a.shoulder_level_diff,a.spine_curvature,a.pelvis_tilt
      FROM posture_assessments a WHERE ${cleanupEither} ORDER BY a.seq DESC LIMIT 100`),
    db.prepare(`SELECT
      COUNT(CASE WHEN ${cleanupHigh} THEN 1 END) AS badScoreCount,
      COUNT(CASE WHEN (CASE WHEN ${cleanupHigh} THEN 0 ELSE 1 END)=1 AND ${cleanupEmpty} THEN 1 END) AS emptyDataCount
      FROM posture_assessments a WHERE ${cleanupEither}`)
  ])
  return c.json({success:true,records:list.results,details:totals.results[0],limit:100,message:'此操作只预览筛选结果，不修改数据。统计为零也可能是有效结果，请逐条核对。'})
})
admin.post('/admin/assessments/cleanup',requireUser,allowedStaff,allowedLocal,async c=>{
  const payload=z.object({ids:z.array(z.string().min(1).max(100)).min(1).max(100),confirm:z.literal('DELETE')}).safeParse(await c.req.json().catch(()=>null))
  if(!payload.success)return deniedConfirm(c)
  const db=c.env.DB,actor=c.get('user').id,ids=[...new Set(payload.data.ids)]
  const selected=ids.map(()=>'?').join(',')
  const [matches,deleted]=await db.batch<Record<string,unknown>>([
    db.prepare(`SELECT a.id,${reason} AS reason FROM posture_assessments a WHERE ${cleanupEither} AND a.id IN (${selected})`).bind(...ids),
    db.prepare(`DELETE FROM posture_assessments WHERE id IN (
      SELECT a.id FROM posture_assessments a WHERE ${cleanupEither} AND a.id IN (${selected})
    ) RETURNING id`).bind(...ids),
    db.prepare(`INSERT INTO admin_audit_log(actor_id,action,target_id,detail)
      SELECT ?,'cleanup_assessments',NULL,json_object('requestedIds',json(?),'deletedCount',changes())`).bind(actor,JSON.stringify(ids))
  ])
  const badScoreCount=matches.results.filter(x=>x.reason==='bad_score').length
  const emptyDataCount=matches.results.length-badScoreCount
  return c.json({success:true,deletedCount:deleted.results.length,deletedIds:deleted.results.map(x=>x.id),details:{badScoreCount,emptyDataCount},
    message:`已删除所选本地记录 ${deleted.results.length} 条，未改写积分流水`})
})
admin.delete('/admin/assessments/:id',requireUser,allowedStaff,allowedLocal,async c=>{
  if(!confirmDelete(c))return deniedConfirm(c)
  const db=c.env.DB,id=c.req.param('id'),actor=c.get('user').id
  const [removed]=await db.batch([
    db.prepare('DELETE FROM posture_assessments WHERE id=? RETURNING id').bind(id),
    db.prepare(`INSERT INTO admin_audit_log(actor_id,action,target_id) SELECT ?,'delete_assessment',? WHERE changes()>0`).bind(actor,id)
  ])
  return removed.results.length?c.json({success:true,message:'本地检测记录已删除，未改写积分流水',deletedCount:removed.results.length}):notFound(c)
})
admin.delete('/admin/users/:id/assessments',requireUser,allowedStaff,allowedLocal,async c=>{
  if(!confirmDelete(c))return deniedConfirm(c)
  const db=c.env.DB,id=c.req.param('id'),actor=c.get('user').id
  if(!await eligibleUser(db,id))return notFound(c,'用户不存在')
  const [removed]=await db.batch([
    db.prepare('DELETE FROM posture_assessments WHERE user_id=?').bind(id),
    db.prepare(`INSERT INTO admin_audit_log(actor_id,action,target_id,detail) SELECT ?,'delete_user_assessments',?,json_object('deletedCount',changes())`).bind(actor,id)
  ])
  return c.json({success:true,message:'已清理该用户的本地检测记录，未改写积分流水',deletedCount:removed.meta.changes})
})

admin.get('/admin/site-status',requireUser,allowedStaff,async c=>c.json({success:true,status:await statusFrom(c.env.DB)}))
admin.post('/admin/site-status',requireUser,allowedStaff,async c=>{
  const body=z.object({status:z.enum(['open','closed'])}).safeParse(await c.req.json().catch(()=>null))
  if(!body.success)return c.json({success:false,message:'无效的状态'},400)
  const db=c.env.DB,{status}=body.data
  await db.batch([
    db.prepare(`INSERT INTO site_settings(key,value) VALUES ('site_status',?)
      ON CONFLICT(key) DO UPDATE SET value=excluded.value,updated_at=strftime('%Y-%m-%dT%H:%M:%fZ','now')`).bind(status),
    audit(db,c.get('user').id,'site_status','site_status',{status})
  ])
  return c.json({success:true,status,message:status==='open'?'站点已开启':'站点已关闭'})
})
