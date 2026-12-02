import { after, before, test } from 'node:test'
import assert from 'node:assert/strict'
import { readFile } from 'node:fs/promises'
import { fileURLToPath } from 'node:url'
import { build } from 'esbuild'
import { Miniflare } from 'miniflare'
import { makeupCalendar } from '../src/server/commerce'

let runtime: Miniflare
let db: Awaited<ReturnType<Miniflare['getD1Database']>>
type Account={id:string,token:string}
let owner:Account, other:Account, admin:Account, uncovered:Account, wallet:Account
async function call(method:string,path:string,account?:Account,input?:unknown) {
  const response=await runtime.dispatchFetch(`https://spine.test/api${path}`,{
    method,headers:{
      ...(account?{authorization:`Bearer ${account.token}`}:{}),
      ...(input===undefined?{}:{'content-type':'application/json'}),
    },...(input===undefined?{}:{body:JSON.stringify(input)}),
  })
  const raw=await response.text()
  let body:any
  try { body=JSON.parse(raw) } catch { body={raw} }
  return {status:response.status,body}
}
function splitMigration(sql:string) {
  const statements:string[]=[]
  let statement='', trigger=false
  for (const line of sql.split('\n')) {
    if (/^CREATE TRIGGER/.test(line)) trigger=true
    statement += line+'\n'
    if ((trigger ? line.trim()==='END;' : /;\s*$/.test(line))) {
      statements.push(statement.trim().slice(0,-1)); statement=''; trigger=false
    }
  }
  assert.equal(statement.trim(),'')
  return statements
}
async function assess(who:Account, stamp:string, kind='regular',requestId=crypto.randomUUID()) {
  const id=crypto.randomUUID()
  await db.prepare(`INSERT INTO posture_assessments(id,user_id,request_id,overall_score,risk_level,created_at,assessment_kind)
    VALUES(?,?,?,80,'low',?,?) ON CONFLICT(user_id,request_id) DO NOTHING`).bind(id,who.id,requestId,stamp,kind).run()
  return id
}
const summary=async (who:Account) => (await call('GET','/points/summary',who)).body.summary
const product=async (p:Record<string,unknown>) => {
  const r=await call('POST','/admin/products',admin,{name:'自有本地测试商品',pointsRequired:20,stock:1,minConsecutiveMonths:3,...p})
  assert.equal(r.status,201,JSON.stringify(r.body));return r.body.product
}
const shippingInfo={name:'仅测试',phone:'13800000008',address:'测试地址，不发货'}

before(async()=>{
  const artifact=await build({
    stdin:{contents:`import { Hono } from 'hono'; import { accounts } from './src/server/accounts'; import { makeCommerceRouter } from './src/server/commerce';
      const app=new Hono(); app.route('/api',accounts).route('/api',makeCommerceRouter(()=>new Date('2027-01-05T23:59:59Z')));
      app.onError((_error,c)=>c.json({success:false},500)); export default app;`,
      resolveDir:fileURLToPath(new URL('..',import.meta.url)),loader:'ts'},
    bundle:true,write:false,format:'esm',
  })
  runtime=new Miniflare({enableDevRegistry:false,workers:[{config:{
    name:'spine-commerce-test',compatibilityDate:'2026-03-01',
    manifest:{mainModule:'index.js',modules:{'index.js':{type:'esm',contents:artifact.outputFiles[0].text}}},
    env:{DB:{type:'d1',id:'spine-commerce-test-db'}},
  }}]})
  db=await runtime.getD1Database('DB')
  for(const name of ['0001_accounts','0002_assessments','0003_learning','0004_live','0005_commerce']) {
    const sql=await readFile(new URL(`../migrations/${name}.sql`,import.meta.url),'utf8')
    await db.batch(splitMigration(sql).map(q=>db.prepare(q)))
  }
  const newUser=async(phone:string,promote=false):Promise<Account>=>{
    const data={phone,password:'commerce-test-local-only'}
    assert.equal((await call('POST','/auth/register',undefined,data)).status,200)
    if(promote) await db.prepare("UPDATE users SET role='admin' WHERE phone=?").bind(phone).run()
    const login=await call('POST','/auth/login',undefined,data)
    assert.equal(login.status,200,JSON.stringify(login.body))
    return {id:login.body.user.id,token:login.body.token}
  }
  owner=await newUser('13800000011');other=await newUser('13800000012');admin=await newUser('13800000013',true)
  uncovered=await newUser('13800000014');wallet=await newUser('13800000015')
})
after(async()=>{await runtime?.dispose()})

test('month boundaries, cross-year streak, duplicate retry, reset and excluded import',async()=>{
  assert.deepEqual(makeupCalendar(new Date('2027-01-01T00:00:00Z')),{inWindow:true,targetMonth:'2026-12'})
  assert.deepEqual(makeupCalendar(new Date('2027-01-05T23:59:59Z')),{inWindow:true,targetMonth:'2026-12'})
  assert.deepEqual(makeupCalendar(new Date('2027-01-06T00:00:00Z')),{inWindow:false,targetMonth:'2026-12'})
  assert.equal((await call('GET','/points/summary')).status,401)
  assert.equal((await summary(other)).balance,0)
  const requestId=crypto.randomUUID()
  const first=await assess(owner,'2026-11-30T23:00:00.000Z','regular',requestId)
  await assess(owner,'2026-11-30T23:00:00.000Z','regular',requestId)
  await Promise.all([assess(owner,'2026-12-01T00:00:00.000Z'),assess(owner,'2026-12-24T00:00:00.000Z')])
  await assess(owner,'2027-01-01T00:00:00.000Z')
  let points=await summary(owner)
  assert.deepEqual([points.balance,points.consecutiveMonths,points.streakStartMonth,points.lastDetectionMonth,points.nextReward],
    [60,3,'2026-11','2027-01',40])
  const {logs,total}=(await call('GET','/points/history',owner)).body
  assert.equal(total,3);assert.deepEqual(logs.map((x:any)=>x.changeAmount),[30,20,10])
  assert.equal(logs[2].referenceId,first)
  assert.equal((await call('GET','/points/history?limit=1&offset=1',owner)).body.logs[0].changeAmount,20)
  await assess(other,'2026-10-01T00:00:00.000Z')
  await assess(other,'2026-11-01T00:00:00.000Z')
  await assess(other,'2026-12-01T00:00:00.000Z','import')
  await assess(other,'2027-01-01T00:00:00.000Z')
  points=await summary(other);assert.equal(points.balance,40);assert.equal(points.consecutiveMonths,1)
  assert.equal((await call('GET','/points/makeup/check',owner)).body.canApply,false)
})

test('product lifecycle, concurrent redemption, failure rollback, ledger, snapshots and cancellation semantics',async()=>{
  assert.equal((await call('GET','/admin/products',owner)).status,403)
  const saved=await product({})
  const checkout={requestId:crypto.randomUUID(),productId:saved.id,quantity:1,shippingInfo}
  assert.equal((await call('POST','/points/redeem',owner,{...checkout,quantity:-1})).status,400)
  assert.equal((await call('POST','/points/redeem',other,checkout)).status,409)
  await db.prepare(`CREATE TRIGGER force_redeem_failure BEFORE INSERT ON points_logs WHEN NEW.change_type='redeem'
    BEGIN SELECT RAISE(ABORT,'simulated_log_write_failure'); END`).run()
  assert.equal((await call('POST','/points/redeem',owner,checkout)).status,500)
  assert.equal((await summary(owner)).balance,60)
  assert.equal((await call('GET','/points/products',owner)).body.products[0].stock,1)
  assert.deepEqual((await call('GET','/points/orders',owner)).body.orders,[])
  await db.prepare('DROP TRIGGER force_redeem_failure').run()
  const concurrent=await Promise.all([
    call('POST','/points/redeem',owner,checkout),
    call('POST','/points/redeem',owner,checkout),
  ])
  assert.deepEqual(concurrent.map(x=>x.status).sort(),[200,201])
  assert.equal(concurrent[0].body.orderId,concurrent[1].body.orderId)
  assert.equal((await call('POST','/points/redeem',owner,{...checkout,requestId:crypto.randomUUID()})).status,409)
  assert.equal((await call('POST','/points/redeem',owner,{...checkout,shippingInfo:{...shippingInfo,notes:'changed'}})).status,409)
  const redeemed=concurrent.find(x=>x.status===201)!.body
  assert.equal(redeemed.newBalance,40);assert.equal(redeemed.pointsSpent,20)
  assert.equal((await summary(owner)).balance,40)
  assert.equal((await call('GET','/points/products',owner)).body.products[0].stock,0)
  assert.equal((await call('GET','/points/history',owner)).body.logs[0].referenceId,redeemed.orderId)
  assert.equal((await call('GET','/points/history',owner)).body.logs[0].changeAmount,-20)
  assert.deepEqual((await call('GET','/points/orders',other)).body.orders,[])
  assert.equal((await call('GET','/admin/orders',admin)).body.orders[0].id,redeemed.orderId)
  assert.equal((await call('PUT','/admin/products/'+saved.id,admin,{name:'已重命名',isActive:false})).status,200)
  assert.deepEqual((await call('GET','/points/products',owner)).body.products,[])
  assert.equal((await call('DELETE','/admin/products/'+saved.id,admin)).status,200)
  for (const status of ['processing','shipped','completed','cancelled']) {
    const updated=await call('PUT',`/admin/orders/${redeemed.orderId}/status`,admin,{status,adminNotes:'本地验证'})
    assert.equal(updated.status,200)
    const fromUser=(await call('GET','/points/orders',owner)).body.orders[0]
    assert.equal(fromUser.status,status);assert.equal(fromUser.productName,saved.name)
    assert.equal(fromUser.adminNotes,'本地验证')
  }
  assert.equal((await summary(owner)).balance,40)
  const stats=(await call('GET','/admin/points-stats',admin)).body.stats
  assert.equal(stats.totalPointsRedeemed,0)
  assert.equal(stats.cancelledPointsUnrefunded,20)
  assert.equal(stats.totalPointsSpent,20)
})

test('concurrent competing redemption cannot overspend a single points balance',async()=>{
  await assess(wallet,'2027-01-01T00:00:00.000Z')
  const p=await product({pointsRequired:10,stock:2,minConsecutiveMonths:0})
  const r=await Promise.all([1,2].map(()=>call('POST','/points/redeem',wallet,{
    requestId:crypto.randomUUID(),productId:p.id,shippingInfo,
  })))
  assert.deepEqual(r.map(x=>x.status).sort(),[201,409])
  assert.equal((await summary(wallet)).balance,0)
  assert.equal((await call('GET','/points/products',wallet)).body.products.find((x:any)=>x.id===p.id).stock,1)
})

test('concurrent eligible buyers cannot oversell the last item',async()=>{
  const p=await product({pointsRequired:1,stock:1,minConsecutiveMonths:0})
  const before=await Promise.all([summary(owner),summary(other)])
  const r=await Promise.all([owner,other].map(who=>call('POST','/points/redeem',who,{
    requestId:crypto.randomUUID(),productId:p.id,shippingInfo,
  })))
  assert.deepEqual(r.map(x=>x.status).sort(),[201,409])
  const after=await Promise.all([summary(owner),summary(other)])
  assert.deepEqual(after.map((x,i)=>x.balance-before[i].balance),r.map(x=>x.status===201?-1:0))
  assert.equal((await call('GET','/points/products',wallet)).body.products.find((x:any)=>x.id===p.id).stock,0)
})

test('apply and approve makeup, complete once with own report without increasing streak',async()=>{
  const previousPoints=await summary(other)
  const eligibility=await call('GET','/points/makeup/check',other)
  assert.equal(eligibility.body.canApply,true);assert.equal(eligibility.body.targetMonth,'2026-12')
  const pair=await Promise.all([1,2].map(()=>call('POST','/points/makeup/apply',other,{})))
  assert.deepEqual(pair.map(x=>x.status).sort(),[201,409])
  const requestId=pair.find(x=>x.status===201)!.body.request.id
  assert.equal((await call('GET','/points/makeup/requests',owner)).body.requests.length,0)
  assert.equal((await call('PUT',`/admin/makeup-requests/${requestId}/review`,owner,{approved:true})).status,403)
  const adminApproval=await call('PUT',`/admin/makeup-requests/${requestId}/review`,admin,{approved:true})
  assert.equal(adminApproval.status,200);assert.equal(adminApproval.body.request.reviewedBy,admin.id)
  assert.equal((await call('PUT',`/admin/makeup-requests/${requestId}/review`,admin,{approved:true})).status,200)
  assert.equal((await call('PUT',`/admin/makeup-requests/${requestId}/review`,admin,{approved:false})).status,409)
  const foreign=(await call('GET','/points/history',owner)).body.logs.find((x:any)=>x.changeType==='detection').referenceId
  assert.equal((await call('POST','/points/makeup/complete',other,{assessmentId:foreign,requestId})).status,404)
  const own=(await call('GET','/points/history',other)).body.logs.find((x:any)=>x.changeType==='detection').referenceId
  const complete=await Promise.all([1,2].map(()=>call('POST','/points/makeup/complete',other,{assessmentId:own,requestId})))
  assert.deepEqual(complete.map(x=>x.status),[200,200])
  assert.equal(complete[0].body.pointsEarned,10);assert.equal(complete[1].body.pointsEarned,10)
  assert.equal(complete[0].body.request.assessmentId,own);assert.ok(complete[0].body.request.completedAt)
  assert.deepEqual([(await summary(other)).balance,(await summary(other)).consecutiveMonths],[previousPoints.balance+10,previousPoints.consecutiveMonths])
  assert.equal((await call('GET','/points/history',other)).body.logs.filter((x:any)=>x.changeType==='makeup').length,1)
  const denied=await call('POST','/points/makeup/apply',uncovered,{})
  assert.equal(denied.status,201)
  assert.equal((await call('PUT',`/admin/makeup-requests/${denied.body.request.id}/review`,admin,
    {approved:false,rejectReason:'测试拒绝'})).status,200)
  assert.equal((await call('GET','/points/makeup/check',uncovered)).body.canApply,false)
  assert.equal((await call('POST','/points/makeup/apply',uncovered,{})).status,409)
})
