import { Hono } from 'hono'
import { bodyLimit } from 'hono/body-limit'
import { z } from 'zod'
import { requireUser, type AccountEnv } from './accounts'

export const liveMetricVersion = 'pose-2d-v1' as const
const exerciseEnum = z.enum(['squat', 'balance', 'general'])
const sideEnum = z.enum(['left', 'right'])
const jointEnum = z.enum(['knee', 'hip', 'elbow'])
const sampleCount = z.int().min(2).max(1_000_000)
const angle = z.number().min(0).max(180)
const elapsed = z.number().min(0).max(43_200_000)
const capture = z.strictObject({ value: angle, timeMs: z.number().min(0).max(Number.MAX_SAFE_INTEGER) })

const trainingRequest = z.strictObject({
  requestId: z.uuid(),
  exercise: exerciseEnum,
  side: sideEnum,
  joint: jointEnum,
  reportId: z.string().trim().min(1).max(128).optional(),
  before: capture,
  after: capture,
  sampleCount,
  observedMs: elapsed,
  totalMs: elapsed.gt(0),
  balance: z.strictObject({
    maxDisplacement: z.number().min(0).max(100),
    pathLength: z.number().min(0).max(100 * 18_000),
    samples: z.int().min(2).max(18_000),
  }).optional(),
  repetitions: z.array(z.strictObject({ min: angle, max: angle, samples: sampleCount })).min(1).max(100).optional(),
  balanceCondition: z.strictObject({ support: sideEnum, vision: z.enum(['open', 'closed']) }).optional(),
}).superRefine((p, ctx) => {
  const bad = (path: string, message: string) => ctx.addIssue({ code: 'custom', message, path: [path] })
  if (p.after.timeMs <= p.before.timeMs) bad('after', '后测必须晚于前测')
  if (p.observedMs > p.totalMs) bad('observedMs', '有效采样时长不能大于总时长')
  if (p.repetitions && (p.repetitions.some(r => r.min > r.max) ||
      p.repetitions.reduce((sum, r) => sum + r.samples, 0) > p.sampleCount)) {
    bad('repetitions', '重复段角度或样本数量不正确')
  }
})

export type LiveTrainingRequest = z.infer<typeof trainingRequest>
export type LiveTraining = Omit<LiveTrainingRequest, 'requestId' | 'reportId'> & {
  id: string
  reportId: string | null
  createdAt: string
  delta: number
  unit: 'deg'
  balanceUnit?: 'frame-height-fraction'
  metricVersion: string
}
type TrainingRow = {
  id: string
  report_id: string | null
  created_at: string
  metric_version: string
  request_summary: string
}
const columns = 'id,report_id,created_at,metric_version,request_summary'
function trainingData(row: TrainingRow): LiveTraining {
  const summary = JSON.parse(row.request_summary) as Omit<LiveTrainingRequest, 'requestId'>
  return {
    ...summary, id: row.id, createdAt: row.created_at, reportId: row.report_id,
    metricVersion: row.metric_version, unit: 'deg',
    ...(summary.balance ? { balanceUnit: 'frame-height-fraction' as const } : {}),
    delta: summary.after.value - summary.before.value,
  }
}

const selectByRequest = (db: D1Database, userId: string, requestId: string) => db.prepare(
  `SELECT ${columns} FROM live_trainings WHERE user_id=? AND request_id=?`
).bind(userId, requestId).first<TrainingRow>()

const comparisonQuery = z.strictObject({
  exercise: exerciseEnum.optional(), side: sideEnum.optional(), joint: jointEnum.optional(),
  metricVersion: z.string().regex(/^[a-z0-9.-]{1,40}$/).optional(),
  limit: z.string().regex(/^\d{1,3}$/).transform(Number).pipe(z.int().min(1).max(100)).optional(),
  offset: z.string().regex(/^\d{1,6}$/).transform(Number).pipe(z.int().min(0).max(100_000)).optional(),
})

export const live = new Hono<AccountEnv>()

live.post('/live/trainings', requireUser, bodyLimit({
  maxSize: 16_384,
  onError: c => c.json({ success: false, message: '训练摘要过大' }, 413),
}), async c => {
  const parsed = trainingRequest.safeParse(await c.req.json().catch(() => null))
  if (!parsed.success) {
    return c.json({
      success: false, message: '请提供同侧同关节的有效前后姿态和真实训练摘要',
      errors: parsed.error.issues.map(issue => ({ field: issue.path.join('.'), message: issue.message })),
    }, 400)
  }
  const { requestId, ...summary } = parsed.data
  const canonical = JSON.stringify(summary)
  const userId = c.get('user').id
  const reportId = summary.reportId ?? null
  const db = c.env.DB
  const id = crypto.randomUUID()
  // One statement gates report ownership and records a retry atomically.
  await db.prepare(`
    INSERT INTO live_trainings(id,user_id,report_id,request_id,exercise,side,joint,metric_version,request_summary)
    SELECT ?,?,?,?,?,?,?,?,?
    WHERE ? IS NULL OR EXISTS (SELECT 1 FROM posture_assessments WHERE id=? AND user_id=?)
    ON CONFLICT(user_id,request_id) DO NOTHING
  `).bind(
    id, userId, reportId, requestId, summary.exercise, summary.side, summary.joint, liveMetricVersion, canonical,
    reportId, reportId, userId
  ).run()
  const row = await selectByRequest(db, userId, requestId)
  if (!row) return c.json({ success: false, message: '未找到本人来源报告' }, 404)
  if (row.request_summary !== canonical || row.metric_version !== liveMetricVersion) {
    return c.json({ success: false, message: '此保存编号已使用，请勿把不同训练作为同一次提交' }, 409)
  }
  return c.json({ success: true, id: row.id, data: trainingData(row) }, row.id === id ? 201 : 200)
})

live.get('/live/trainings', requireUser, async c => {
  const parsed = comparisonQuery.safeParse(c.req.query())
  if (!parsed.success) return c.json({ success: false, message: '训练历史查询条件不正确' }, 400)
  const filters = parsed.data
  const predicates = ['user_id=?']
  const params: (string | number)[] = [c.get('user').id]
  for (const [column, parameter] of [
    ['exercise', filters.exercise], ['side', filters.side], ['joint', filters.joint], ['metric_version', filters.metricVersion],
  ] as const) {
    if (parameter !== undefined) { predicates.push(`${column}=?`); params.push(parameter) }
  }
  params.push(filters.limit ?? 30, filters.offset ?? 0)
  const result = await c.env.DB.prepare(
    `SELECT ${columns} FROM live_trainings WHERE ${predicates.join(' AND ')}
     ORDER BY created_at DESC, seq DESC LIMIT ? OFFSET ?`
  ).bind(...params).all<TrainingRow>()
  return c.json({ success: true, data: result.results.map(trainingData) })
})

live.get('/live/trainings/:id', requireUser, async c => {
  const row = await c.env.DB.prepare(
    `SELECT ${columns} FROM live_trainings WHERE user_id=? AND id=?`
  ).bind(c.get('user').id, c.req.param('id')).first<TrainingRow>()
  if (!row) return c.json({ success: false, message: '未找到本人训练记录' }, 404)
  return c.json({ success: true, data: trainingData(row) })
})
