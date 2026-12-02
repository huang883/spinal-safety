import { Hono, type Context } from 'hono'
import { createMiddleware } from 'hono/factory'
import { z } from 'zod'
import { requireUser, type AccountEnv } from './accounts'

const nowSql = "strftime('%Y-%m-%dT%H:%M:%fZ','now')"
const staff = createMiddleware<AccountEnv>(async (c, next) => {
  if (c.get('user').role !== 'admin') return c.json({ success: false, message: '需要管理员权限' }, 403)
  await next()
})
const cleanText = (max: number) => z.string().trim().min(1).max(max)
const optionalText = (max: number) => z.string().trim().max(max).nullable().optional()
const shippingSchema = z.strictObject({
  name: cleanText(80), phone: z.string().trim().regex(/^[+0-9() -]{5,30}$/), address: cleanText(300),
  postalCode: optionalText(24), notes: optionalText(300),
})
const redeemSchema = z.strictObject({
  requestId: z.uuid(), productId: cleanText(128), quantity: z.int().min(1).max(100).default(1), shippingInfo: shippingSchema,
})
const productSchema = z.strictObject({
  name: cleanText(100),
  description: optionalText(1000),
  imageUrl: optionalText(512).refine(x => !x || /^(https?:\/\/[^\s]+|\/(?![/\\])[^\s]*)$/i.test(x), '不支持此图片地址'),
  pointsRequired: z.int().min(1).max(1000000),
  minConsecutiveMonths: z.int().min(0).max(1200).optional(),
  stock: z.int().min(0).max(1000000).optional(),
  category: optionalText(80),
  isActive: z.boolean().optional(),
  sortOrder: z.int().min(-100000).max(100000).optional(),
})
const orderStatus = z.enum(['pending', 'processing', 'shipped', 'completed', 'cancelled'])
const makeupStatus = z.enum(['pending', 'approved', 'rejected'])
const statusSchema = z.strictObject({ status: orderStatus, adminNotes: optionalText(500) })
const reviewSchema = z.strictObject({ approved: z.boolean(), rejectReason: optionalText(500) })

type PointsRow = {
  balance: number, total_earned: number, total_spent: number, consecutive_months: number,
  last_detection_month: string | null, streak_start_month: string | null,
}
type OrderRow = {
  id: string, user_id: string, product_id: string, product_name: string, points_spent: number,
  quantity: number, status: z.infer<typeof orderStatus>, shipping_info: string, admin_notes: string | null,
  created_at: string, updated_at: string, user_phone?: string | null, user_name?: string,
}
type ProductRow = {
  id: string, name: string, description: string | null, image_url: string | null, points_required: number,
  min_consecutive_months: number, stock: number, category: string | null, is_active: number, sort_order: number,
  created_at: string, updated_at: string,
}
type MakeupRow = {
  id: string, user_id: string, target_month: string, status: z.infer<typeof makeupStatus>,
  assessment_id: string | null, reviewed_by: string | null, reviewed_at: string | null,
  reject_reason: string | null, created_at: string, completed_at: string | null, user_phone?: string | null, user_name?: string,
}
type LedgerRow = {
  id: number, user_id: string, change_type: string, change_amount: number, balance_after: number,
  reference_id: string | null, reference_type: string | null, description: string | null,
  operator_id: string | null, created_at: string, reward_month: string | null,
}

const productData = (x: ProductRow) => ({
  id:x.id, name:x.name, description:x.description, imageUrl:x.image_url, pointsRequired:x.points_required,
  minConsecutiveMonths:x.min_consecutive_months, stock:x.stock, category:x.category, isActive:x.is_active === 1,
  sortOrder:x.sort_order, createdAt:x.created_at, updatedAt:x.updated_at,
})
const orderData = (x: OrderRow) => ({
  id:x.id, userId:x.user_id, productId:x.product_id, productName:x.product_name, pointsSpent:x.points_spent,
  quantity:x.quantity, status:x.status, shippingInfo:JSON.parse(x.shipping_info) as z.infer<typeof shippingSchema>,
  adminNotes:x.admin_notes, createdAt:x.created_at, updatedAt:x.updated_at,
  ...(x.user_name === undefined ? {} : { userName:x.user_name, userPhone:x.user_phone }),
})
const makeupData = (x: MakeupRow) => ({
  id:x.id, userId:x.user_id, targetMonth:x.target_month, status:x.status, assessmentId:x.assessment_id,
  reviewedBy:x.reviewed_by, reviewedAt:x.reviewed_at, rejectReason:x.reject_reason, createdAt:x.created_at,
  completedAt:x.completed_at, ...(x.user_name === undefined ? {} : { userName:x.user_name, userPhone:x.user_phone }),
})
const logData = (x: LedgerRow) => ({
  id:x.id, userId:x.user_id, changeType:x.change_type, changeAmount:x.change_amount, balanceAfter:x.balance_after,
  referenceId:x.reference_id, referenceType:x.reference_type, description:x.description, operatorId:x.operator_id,
  createdAt:x.created_at, rewardMonth:x.reward_month,
})

const pointRow = (db: D1Database, user: string) =>
  db.prepare('SELECT * FROM user_points WHERE user_id=?').bind(user).first<PointsRow>()
const json = (c: Context<AccountEnv>) => c.req.json().catch(() => null)
function pagination(c: Context<AccountEnv>) {
  const read = (value: string | undefined, defaultValue: number, max: number) =>
    value && /^\d{1,8}$/.test(value) ? Math.min(Number(value), max) : defaultValue
  return [Math.max(1, read(c.req.query('limit'), 50, 200)), read(c.req.query('offset'), 0, 100000)] as const
}
const bad = (c: Context<AccountEnv>, message: string, status: 400 | 404 | 409 = 400) =>
  c.json({ success: false, message }, status)
const monthString = (at: Date) => at.toISOString().slice(0, 7)
export function makeupCalendar(at: Date) {
  // Legacy Worker calendar uses UTC; use the same calendar for rating and applications.
  const prev = new Date(Date.UTC(at.getUTCFullYear(), at.getUTCMonth() - 1, 1))
  return { inWindow: at.getUTCDate() <= 5, targetMonth: monthString(prev) }
}

export async function getAssessmentReward(db: D1Database, user: string, assessmentId: string) {
  const row = await db.prepare(`SELECT change_amount FROM points_logs
    WHERE user_id=? AND change_type='detection' AND reference_id=?`).bind(user, assessmentId).first<{change_amount:number}>()
  return { pointsEarned: row?.change_amount ?? 0, alreadyDetectedThisMonth: !row }
}

async function eligibility(db: D1Database, user: string, date: Date) {
  const { inWindow, targetMonth } = makeupCalendar(date)
  if (!inWindow) return { canApply:false, targetMonth, reason:'补测申请仅限每月1–5日（UTC）' }
  const row = await db.prepare(`SELECT
    EXISTS(SELECT 1 FROM points_logs WHERE user_id=? AND change_type='detection' AND reward_month=?) AS detected,
    EXISTS(SELECT 1 FROM makeup_requests WHERE user_id=? AND target_month=?) AS used`)
    .bind(user,targetMonth,user,targetMonth).first<{detected:number,used:number}>()
  if (row?.detected) return { canApply:false, targetMonth, reason:'上月已完成检测，无需补测' }
  if (row?.used) return { canApply:false, targetMonth, reason:'已提交过该月补测申请' }
  return { canApply:true, targetMonth, reason:null }
}

export function makeCommerceRouter(now: () => Date = () => new Date()) {
  const app = new Hono<AccountEnv>()
  app.use('/points/*', requireUser)
  app.get('/points/summary', async c => {
    const p = await pointRow(c.env.DB, c.get('user').id)
    const consecutiveMonths = p?.consecutive_months ?? 0
    return c.json({ success:true, summary:{
      balance:p?.balance ?? 0, totalEarned:p?.total_earned ?? 0, totalSpent:p?.total_spent ?? 0,
      consecutiveMonths, nextReward:(consecutiveMonths+1)*10, canRedeem:consecutiveMonths >= 3,
      lastDetectionMonth:p?.last_detection_month ?? null, streakStartMonth:p?.streak_start_month ?? null,
    } })
  })
  app.get('/points/history', async c => {
    const db=c.env.DB, user=c.get('user').id, [limit,offset]=pagination(c)
    const [logs,total] = await db.batch([
      db.prepare('SELECT * FROM points_logs WHERE user_id=? ORDER BY id DESC LIMIT ? OFFSET ?').bind(user,limit,offset),
      db.prepare('SELECT COUNT(*) AS n FROM points_logs WHERE user_id=?').bind(user),
    ])
    return c.json({ success:true, logs:(logs.results as LedgerRow[]).map(logData),
      total:(total.results[0] as {n:number}).n })
  })
  app.get('/points/products', async c => {
    const db=c.env.DB, [limit,offset]=pagination(c)
    const category=c.req.query('category')
    const products = await db.prepare(`SELECT * FROM products WHERE is_active=1 AND (? IS NULL OR category=?)
      ORDER BY sort_order,points_required,id LIMIT ? OFFSET ?`)
      .bind(category??null,category??null,limit,offset).all<ProductRow>()
    return c.json({ success:true, products:products.results.map(productData) })
  })
  app.post('/points/redeem', async c => {
    const data=redeemSchema.safeParse(await json(c))
    if (!data.success) return bad(c,'请填写商品、正整数数量、收货信息及本次兑换编号')
    const db=c.env.DB, user=c.get('user').id
    const {productId,quantity,requestId,shippingInfo}=data.data
    const ship=JSON.stringify(shippingInfo)
    const id=crypto.randomUUID()
    await db.prepare(`INSERT INTO redemption_orders
      (id,user_id,request_id,product_id,product_name,points_spent,quantity,shipping_info)
      SELECT ?,u.user_id,?,p.id,p.name,p.points_required*?,?,?
      FROM products p JOIN user_points u ON u.user_id=?
      WHERE p.id=? AND p.is_active=1 AND p.stock>=? AND u.consecutive_months>=p.min_consecutive_months
        AND u.balance>=p.points_required*?
      ON CONFLICT(user_id,request_id) DO NOTHING`)
      .bind(id,requestId,quantity,quantity,ship,user,productId,quantity,quantity).run()
    const existing=await db.prepare('SELECT * FROM redemption_orders WHERE user_id=? AND request_id=?')
      .bind(user,requestId).first<OrderRow>()
    if (!existing) {
      const product=await db.prepare('SELECT * FROM products WHERE id=? AND is_active=1').bind(productId).first<ProductRow>()
      if (!product) return bad(c,'商品不存在或已下架',404)
      if (product.stock < quantity) return bad(c,'库存不足',409)
      const points=await pointRow(db,user)
      if ((points?.consecutive_months ?? 0) < product.min_consecutive_months) {
        return bad(c,`需连续检测${product.min_consecutive_months}个月才能兑换此商品`,409)
      }
      return bad(c,'积分不足或兑换条件刚发生变化，请刷新后再试',409)
    }
    if (existing.product_id !== productId || existing.quantity !== quantity || existing.shipping_info !== ship) {
      return bad(c,'此兑换编号已使用，请勿将不同内容作为同一笔订单提交',409)
    }
    const entry=await db.prepare(`SELECT balance_after FROM points_logs
      WHERE user_id=? AND change_type='redeem' AND reference_id=?`).bind(user,existing.id).first<{balance_after:number}>()
    return c.json({ success:true, message:'兑换成功', orderId:existing.id, pointsSpent:existing.points_spent,
      newBalance:entry?.balance_after ?? (await pointRow(db,user))?.balance ?? 0, order:orderData(existing) },
      existing.id === id ? 201 : 200)
  })
  app.get('/points/orders', async c => {
    const orders=await c.env.DB.prepare('SELECT * FROM redemption_orders WHERE user_id=? ORDER BY seq DESC LIMIT ? OFFSET ?')
      .bind(c.get('user').id,...pagination(c)).all<OrderRow>()
    return c.json({ success:true, orders:orders.results.map(orderData) })
  })
  app.get('/points/makeup/check', async c =>
    c.json({ success:true, ...await eligibility(c.env.DB,c.get('user').id,now()) }))
  app.post('/points/makeup/apply', async c => {
    const db=c.env.DB, user=c.get('user').id, e=await eligibility(db,user,now())
    if (!e.canApply) return bad(c,e.reason ?? '不可申请补测',409)
    const request=await db.prepare(`INSERT INTO makeup_requests(id,user_id,target_month)
      SELECT ?,?,? WHERE NOT EXISTS(
        SELECT 1 FROM points_logs WHERE user_id=? AND change_type='detection' AND reward_month=?
      ) ON CONFLICT(user_id,target_month) DO NOTHING RETURNING *`)
      .bind(crypto.randomUUID(),user,e.targetMonth,user,e.targetMonth).first<MakeupRow>()
    if (!request) return bad(c,'该月已申请补测或已完成检测',409)
    return c.json({ success:true, message:'补测申请已提交，请等待审核', request:makeupData(request) },201)
  })
  app.get('/points/makeup/requests', async c => {
    const requests=await c.env.DB.prepare('SELECT * FROM makeup_requests WHERE user_id=? ORDER BY seq DESC LIMIT ? OFFSET ?')
      .bind(c.get('user').id,...pagination(c)).all<MakeupRow>()
    return c.json({ success:true, requests:requests.results.map(makeupData) })
  })
  app.post('/points/makeup/complete', async c => {
    const parsed=z.strictObject({assessmentId:cleanText(128),requestId:cleanText(128).optional()}).safeParse(await json(c))
    if (!parsed.success) return bad(c,'请选择一条本人检测记录')
    const {assessmentId,requestId}=parsed.data
    const db=c.env.DB, user=c.get('user').id
    const linked=await db.prepare('SELECT * FROM makeup_requests WHERE user_id=? AND assessment_id=?')
      .bind(user,assessmentId).first<MakeupRow>()
    if (linked && requestId && requestId !== linked.id) return bad(c,'该检测记录已用于另一份补测',409)
    if (!linked && !await db.prepare(`SELECT 1 FROM posture_assessments
      WHERE user_id=? AND id=? AND assessment_kind='regular'`).bind(user,assessmentId).first()) {
      return bad(c,'未找到本人可用于补测的检测记录',404)
    }
    const updated=linked ?? await db.prepare(`UPDATE makeup_requests SET assessment_id=?, completed_at=${nowSql}
      WHERE user_id=? AND id=(
        SELECT id FROM makeup_requests WHERE user_id=? AND status='approved' AND assessment_id IS NULL
          AND (? IS NULL OR id=?) ORDER BY seq DESC LIMIT 1
      ) AND EXISTS(SELECT 1 FROM posture_assessments WHERE user_id=? AND id=? AND assessment_kind='regular')
        AND NOT EXISTS(SELECT 1 FROM makeup_requests WHERE assessment_id=?)
      RETURNING *`)
      .bind(assessmentId,user,user,requestId??null,requestId??null,user,assessmentId,assessmentId).first<MakeupRow>()
    const final=updated ?? await db.prepare('SELECT * FROM makeup_requests WHERE user_id=? AND assessment_id=?')
      .bind(user,assessmentId).first<MakeupRow>()
    if (!final) return bad(c,'未找到已批准且待完成的补测申请，或检测记录已被使用',409)
    if (requestId && requestId !== final.id) return bad(c,'该检测记录已用于另一份补测',409)
    const log=await db.prepare(`SELECT change_amount,balance_after FROM points_logs WHERE user_id=?
      AND change_type='makeup' AND reference_id=?`).bind(user,assessmentId)
      .first<{change_amount:number,balance_after:number}>()
    return c.json({ success:true, message:'补测已完成', request:makeupData(final),
      pointsEarned:log?.change_amount ?? 0, newBalance:log?.balance_after ?? (await pointRow(db,user))?.balance ?? 0 })
  })

  app.get('/admin/products', requireUser, staff, async c => {
    const products=await c.env.DB.prepare('SELECT * FROM products ORDER BY sort_order,id LIMIT ? OFFSET ?')
      .bind(...pagination(c)).all<ProductRow>()
    return c.json({ success:true, products:products.results.map(productData) })
  })
  app.post('/admin/products', requireUser, staff, async c => {
    const p=productSchema.safeParse(await json(c))
    if (!p.success) return bad(c,'请填写商品名称、正整数积分及有效库存')
    const x=p.data
    const product=await c.env.DB.prepare(`INSERT INTO products
      (id,name,description,image_url,points_required,min_consecutive_months,stock,category,is_active,sort_order)
      VALUES (?,?,?,?,?,?,?,?,?,?) RETURNING *`)
      .bind(crypto.randomUUID(),x.name,x.description||null,x.imageUrl||null,x.pointsRequired,
        x.minConsecutiveMonths??3,x.stock??0,x.category||null,x.isActive===false?0:1,x.sortOrder??0).first<ProductRow>()
    return c.json({ success:true, product:productData(product!) },201)
  })
  app.put('/admin/products/:id', requireUser, staff, async c => {
    const p=productSchema.partial().safeParse(await json(c))
    if (!p.success) return bad(c,'商品参数不正确')
    const fields = {
      name:'name', description:'description', imageUrl:'image_url', pointsRequired:'points_required',
      minConsecutiveMonths:'min_consecutive_months', stock:'stock', category:'category',
      isActive:'is_active', sortOrder:'sort_order',
    } as const
    const updates: string[]=[]
    const values: (string|number|null)[]=[]
    for (const k of Object.keys(fields) as (keyof typeof fields)[]) {
      const v=p.data[k]
      if (v===undefined) continue
      updates.push(`${fields[k]}=?`)
      values.push(typeof v==='boolean' ? Number(v) : v==='' ? null : v)
    }
    if (!updates.length) return bad(c,'请提供需要修改的字段')
    const product=await c.env.DB.prepare(`UPDATE products SET ${updates.join(',')},updated_at=${nowSql} WHERE id=? RETURNING *`)
      .bind(...values,c.req.param('id')).first<ProductRow>()
    return product ? c.json({ success:true, product:productData(product) }) : bad(c,'商品不存在',404)
  })
  app.delete('/admin/products/:id', requireUser, staff, async c => {
    // Existing redemption orders keep their product ID/name/cost snapshot after deletion.
    const result=await c.env.DB.prepare('DELETE FROM products WHERE id=?').bind(c.req.param('id')).run()
    return result.meta.changes ? c.json({ success:true, message:'商品已删除' }) : bad(c,'商品不存在',404)
  })
  app.get('/admin/orders', requireUser, staff, async c => {
    const status=c.req.query('status')
    if (status && !orderStatus.safeParse(status).success) return bad(c,'订单状态不正确')
    const orders=await c.env.DB.prepare(`SELECT o.*,u.phone AS user_phone,u.username AS user_name
      FROM redemption_orders o JOIN users u ON u.id=o.user_id WHERE (? IS NULL OR o.status=?)
      ORDER BY o.seq DESC LIMIT ? OFFSET ?`)
      .bind(status??null,status??null,...pagination(c)).all<OrderRow>()
    return c.json({ success:true, orders:orders.results.map(orderData) })
  })
  app.put('/admin/orders/:id/status', requireUser, staff, async c => {
    const d=statusSchema.safeParse(await json(c))
    if (!d.success) return bad(c,'无效的订单状态或备注')
    const notes=d.data.adminNotes
    // The legacy cancellation status does not refund points or restore inventory.
    const order=await c.env.DB.prepare(`UPDATE redemption_orders
      SET status=?, admin_notes=CASE WHEN ?=1 THEN ? ELSE admin_notes END,updated_at=${nowSql}
      WHERE id=? RETURNING *`)
      .bind(d.data.status,notes===undefined?0:1,notes||null,c.req.param('id')).first<OrderRow>()
    return order ? c.json({ success:true, order:orderData(order) }) : bad(c,'订单不存在',404)
  })
  app.get('/admin/makeup-requests', requireUser, staff, async c => {
    const status=c.req.query('status')
    if (status && !makeupStatus.safeParse(status).success) return bad(c,'补测状态不正确')
    const requests=await c.env.DB.prepare(`SELECT m.*,u.phone AS user_phone,u.username AS user_name
      FROM makeup_requests m JOIN users u ON u.id=m.user_id WHERE (? IS NULL OR m.status=?)
      ORDER BY m.seq DESC LIMIT ? OFFSET ?`)
      .bind(status??null,status??null,...pagination(c)).all<MakeupRow>()
    return c.json({ success:true, requests:requests.results.map(makeupData) })
  })
  app.put('/admin/makeup-requests/:id/review', requireUser, staff, async c => {
    const d=reviewSchema.safeParse(await json(c))
    if (!d.success) return bad(c,'审核参数不正确')
    const id=c.req.param('id'), db=c.env.DB
    const status=d.data.approved?'approved':'rejected'
    const reason=d.data.approved?null:d.data.rejectReason||null
    const updated=await db.prepare(`UPDATE makeup_requests SET status=?,reject_reason=?,reviewed_by=?,reviewed_at=${nowSql}
      WHERE id=? AND status='pending' RETURNING *`)
      .bind(status,reason,c.get('user').id,id).first<MakeupRow>()
    if (updated) return c.json({ success:true, request:makeupData(updated) })
    const prior=await db.prepare('SELECT * FROM makeup_requests WHERE id=?').bind(id).first<MakeupRow>()
    if (!prior) return bad(c,'补测申请不存在',404)
    if (prior.status===status && prior.reject_reason===reason) return c.json({ success:true, request:makeupData(prior) })
    return bad(c,'补测申请已审核',409)
  })
  app.get('/admin/points-stats', requireUser, staff, async c => {
    const stats=await c.env.DB.prepare(`SELECT
      (SELECT COALESCE(SUM(balance),0) FROM user_points) AS totalPointsInCirculation,
      (SELECT COALESCE(SUM(points_spent),0) FROM redemption_orders WHERE status!='cancelled') AS totalPointsRedeemed,
      (SELECT COALESCE(SUM(total_spent),0) FROM user_points) AS totalPointsSpent,
      (SELECT COALESCE(SUM(points_spent),0) FROM redemption_orders WHERE status='cancelled') AS cancelledPointsUnrefunded,
      (SELECT COUNT(*) FROM redemption_orders WHERE status='pending') AS pendingOrders,
      (SELECT COUNT(*) FROM makeup_requests WHERE status='pending') AS pendingMakeupRequests
    `).first<Record<string,number>>()
    return c.json({ success:true, stats })
  })
  return app
}

export const commerce = makeCommerceRouter()
