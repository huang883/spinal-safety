import { checkBrand, checkBrandBytes } from './brand'
import { test,expect,type Page } from '@playwright/test'
import { randomInt } from 'node:crypto'
import { Buffer } from 'node:buffer'
import { mkdir } from 'node:fs/promises'
import { execFileSync } from 'node:child_process'
import { join } from 'node:path'
async function evidence(page:Page,name:string){const dir=process.env.SPINE_CAPTURE_DIR;if(!dir)return;await mkdir(dir,{recursive:true});await page.screenshot({path:join(dir,name+'.png'),fullPage:true,animations:'disabled'})}
const sample=Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+jKigAAAAASUVORK5CYII=','base64')
const phone=()=> '139'+String(randomInt(10000000,99999999))
async function signUp(page:Page,p:string){
 await page.goto('/register')
 await page.getByLabel('手机号').fill(p)
 await page.getByLabel('密码').fill('V2BrowserTest!29')
 await page.getByRole('button',{name:'注册',exact:true}).click()
 await expect(page.getByRole('status')).toContainText('账号已创建')
 await signIn(page,p)
}
async function signIn(page:Page,p:string){
 await page.getByLabel('手机号').fill(p)
 await page.getByLabel('密码').fill('V2BrowserTest!29')
 await page.getByRole('button',{name:'登录',exact:true}).click()
}
async function profile(page:Page){
 await expect(page.getByRole('heading',{name:'填写健康档案'})).toBeVisible()
 await page.getByLabel('性别').selectOption('男')
 await page.getByLabel('年龄（岁）').fill('22')
 await page.getByLabel('身高（cm）').fill('175')
 await page.getByLabel('体重（kg）').fill('67')
 await page.getByRole('button',{name:'下一步'}).click()
 for(const label of ['职业或学业阶段','是否经常锻炼？','每周中高强度运动频次','每日久坐时长','每日使用电子屏幕的时间','是否参与过相关教育或培训？']){
   await page.getByLabel(label,{exact:true}).selectOption({index:1})
 }
 for(const name of ['不良体态习惯','脊柱或体态问题','长期不适或疼痛','进行过的体态调整']){
   await page.getByRole('group',{name,exact:true}).getByRole('checkbox').first().check()
 }
 await page.getByLabel('我同意保存上述健康档案信息用于本平台的体态管理。').check()
 await page.getByRole('button',{name:'保存档案'}).click()
 await expect(page).toHaveURL('/dashboard')
 await expect(page.getByText('档案已保存 · BMI 21.9')).toBeVisible()
}
function poses(slant:boolean){
 const m=Array.from({length:33},()=>({x:.45,y:.5,visibility:1}))
 for(const [i,x,y] of [[0,.48,.22],[7,.43,.22],[8,.54,.22],[11,.35,.33],[12,.64,slant?.51:.33],[23,.42,.65],[24,.58,.65],[25,.42,.8],[26,.59,.80],[27,.42,.95],[28,.59,.95]])m[i]={x,y,visibility:1}
 return m
}
async function assess(page:Page,tilt:boolean){
 await page.route('**/vendor/mediapipe-pose/pose.js',route=>route.fulfill({
   contentType:'text/javascript',headers:{'Access-Control-Allow-Origin':'*'},
   body:`window.Pose=class {setOptions(){} onResults(fn){this.fn=fn} initialize(){return Promise.resolve()} async send(){this.fn({poseLandmarks:${JSON.stringify(poses(tilt))}})}}`
 }))
 await page.goto('/assessments/new')
 for(const label of ['正面照片','侧面照片','背面照片'])
   await page.getByLabel(label,{exact:true}).setInputFiles({name:'fixed-test-only.png',mimeType:'image/png',buffer:sample})
 await expect(page.locator('.upload img')).toHaveCount(3)
 await page.getByRole('checkbox').check()
 await page.getByRole('button',{name:'开始识别并保存'}).click()
 await expect(page.getByRole('heading',{name:'体态报告'})).toBeVisible({timeout:20000})
 await page.unrouteAll()
 return {url:page.url(),score:await page.locator('.score strong').textContent()}
}
test('真实注册、档案、两次检测记录和按 ID 回读；固定姿态替身不等同真人模型测试',async({page,browser})=>{
 const firstPhone=phone()
 await signUp(page,firstPhone);await profile(page)
 const A=await assess(page,false), B=await assess(page,true)
 expect(A.url).not.toBe(B.url);expect(A.score).not.toBe(B.score)
 await page.goto(A.url)
 await expect(page.locator('.score strong')).toHaveText(A.score!)
 await page.reload()
 await expect(page.locator('.score strong')).toHaveText(A.score!)
 await page.getByRole('button',{name:'查看四周预测'}).click()
 await expect(page.getByRole('heading',{name:'未来四周'})).toBeVisible()
 await expect(page.getByText('第 4 周：')).toBeVisible()
 await checkBrand(page)
 await evidence(page,'01-report')
 await page.evaluate(()=>Object.defineProperty(navigator,'share',{value:undefined,configurable:true}))
 await page.getByRole('button',{name:'分享报告摘要'}).click()
 const share=await page.getByLabel('可复制的摘要').inputValue()
 expect(share).toContain('我的体态评分')
 expect(share).not.toContain(A.url.split('/').at(-1))
 await page.goto('/account');await page.getByRole('button',{name:'退出登录'}).click()
 await expect(page).toHaveURL('/login')
 await signIn(page,firstPhone);await expect(page).toHaveURL('/dashboard')
 await page.goto('/reports');await page.getByRole('link',{name:new RegExp(A.url.split('/').at(-1)!)}).click()
 await expect(page.locator('.score strong')).toHaveText(A.score!)
 const other=await browser.newPage()
 await signUp(other,phone());await profile(other)
 await other.goto(A.url)
 await expect(other.getByRole('alert')).toContainText('不存在或不属于你')
 await other.close()
})

test('重新提交不会重复创建报告；没有正侧有效姿态不入库',async({page})=>{
 await signUp(page,phone());await profile(page)
 const requestId=crypto.randomUUID()
 const landmark=poses(false).map(({x,y,visibility})=>({x,y,score:visibility}))
 const body={requestId,deviceProfile:'desktop',landmarks:{front:landmark,side:landmark,back:landmark}}
 const [a,b]=await Promise.all([page.request.post('/api/assessments',{data:body}),page.request.post('/api/assessments',{data:body})])
 expect([a.status(),b.status()].sort()).toEqual([200,201])
 const saved=await a.json() as {id:string}
 expect((await b.json()).id).toBe(saved.id)
 const missing=await page.request.post('/api/assessments',{data:{...body,requestId:crypto.randomUUID(),landmarks:{front:null,side:null,back:landmark}}})
 expect(missing.status()).toBe(422)
 const history=await (await page.request.get('/api/assessments/history')).json()
 expect(history.total).toBe(1)
 expect(history.data[0].id).toBe(saved.id)
})

test('报告推荐生成计划、普通训练打卡、数字课程手动确认',async({page})=>{
 await signUp(page,phone());await profile(page)
 await assess(page,true)
 await page.getByRole('link',{name:'开始训练'}).click()
 await expect(page.getByRole('heading',{name:'数字教练'})).toBeVisible()
 const button=page.getByRole('button',{name:'生成训练计划',exact:true})
 if(await button.isVisible()) await button.click()
 const plan=page.getByRole('heading',{name:'体态训练计划'}).locator('..')
 const movements=plan.locator('li button')
 await expect(movements.first()).toBeVisible({timeout:12000})
 await evidence(page,'02-coach')
 const name=(await movements.first().textContent())!.trim()
 await movements.first().click()
 await page.getByLabel('实际训练时长（分钟）').fill('12')
 await page.getByRole('button',{name:'我已完成，保存打卡'}).click()
 await page.getByRole('link',{name:'查看打卡'}).click()
 await expect(page.getByText(name,{exact:false}).last()).toBeVisible()
 await page.goto('/coach')
 await page.getByRole('link',{name:'数字课程',exact:true}).click()
 await page.getByRole('link',{name:/体态健康课程/}).first().click()
 await expect(page.getByText('课程进度：0%。',{exact:false})).toBeVisible()
 await page.getByRole('button',{name:'确认学完本课'}).first().click()
 await expect(page.getByRole('button',{name:'已确认学完'})).toBeVisible()
 await page.reload()
 await expect(page.getByRole('button',{name:'已确认学完'})).toBeVisible()
})

test('实时训练从摄像头流替身抓取前后测，按记录重开；不写入四周预测',async({page})=>{
 await signUp(page,phone());await profile(page)
 await page.addInitScript(()=>{
  const active=document.createElement('canvas');active.width=640;active.height=480
  const context=active.getContext('2d')!
  let n=0
  Object.defineProperty(navigator.mediaDevices,'getUserMedia',{value:async()=>{
   const stream=active.captureStream(15)
   window.setInterval(()=>{context.fillStyle=n++%2?'white':'black';context.fillRect(0,0,640,480)},60)
   Reflect.set(window,'spineTestTrack',stream.getVideoTracks()[0])
   return stream
  }})
 })
 const pose=poses(false)
 await page.route('**/vendor/mediapipe-pose/pose.js',route=>route.fulfill({
   contentType:'text/javascript',
   body:`window.Pose=class { n=0; setOptions(){} onResults(fn){this.fn=fn} initialize(){return Promise.resolve()} async send(){const points=${JSON.stringify(pose)};points[27]={x:(.42+(this.n++%7)*.02),y:.96,visibility:1};this.fn({poseLandmarks:points})} async close(){} }`
 }))
 const baseline=(await (await page.request.get('/api/predictions/analyze')).json()).data
 await page.goto('/coach');await page.getByRole('link',{name:'实时动作分析'}).click()
 await expect(page.getByRole('heading',{name:'实时动作分析'})).toBeVisible()
 expect(await page.evaluate(()=>Reflect.get(window,'spineTestTrack')===undefined)).toBe(true)
 await page.getByRole('button',{name:'开启摄像头'}).click()
 const knee=page.getByText('左侧膝角',{exact:true}).locator('..')
 await expect(knee).toContainText('°',{timeout:15000})
 await page.getByRole('button',{name:'抓取前测'}).click()
 await expect(page.getByText(/前测 .*° · 后测 未抓取/)).toBeVisible()
 await page.waitForTimeout(400)
 await page.getByRole('button',{name:'抓取后测'}).click()
 await expect(page.getByText(/后测减前测/)).toBeVisible()
 await page.getByRole('button',{name:'停止摄像头'}).click()
 expect(await page.evaluate(()=>Reflect.get(window,'spineTestTrack')?.readyState)).toBe('ended')
 await page.getByRole('button',{name:'保存实时训练'}).click()
 await expect(page.getByRole('heading',{name:'实时训练记录'})).toBeVisible()
 await expect(page.getByText(/左侧膝角：前测/)).toBeVisible()
 await page.reload()
 await expect(page.getByText(/左侧膝角：前测/)).toBeVisible()
 await expect(page.getByText(/当前指标的首次记录/)).toBeVisible()
 await checkBrand(page)
 await evidence(page,'03-live')
 const savedUrl=page.url()
 const compared=await page.request.post('/api/live/trainings',{data:{
  requestId:crypto.randomUUID(),exercise:'squat',side:'left',joint:'knee',
  before:{value:97,timeMs:10},after:{value:115,timeMs:510},sampleCount:4,totalMs:520,observedMs:500
 }})
 expect(compared.status()).toBe(201)
 const comparableId=(await compared.json()).id as string
 await page.reload()
 await page.getByLabel('选择本人记录作为参照').selectOption(comparableId)
 await expect(page.getByText('这是本人历史对比，不判断动作是否达标。',{exact:false})).toBeVisible()
 await expect(page.getByRole('img',{name:'本人历次后测角度'})).toBeVisible()
 await page.getByRole('link',{name:'参照记录',exact:true}).click()
 await expect(page).toHaveURL(new RegExp(comparableId+'$'))
 await page.goto(savedUrl)
 await expect(page.getByRole('heading',{name:'实时训练记录'})).toBeVisible()
 const after=(await (await page.request.get('/api/predictions/analyze')).json()).data
 expect(after).toEqual(baseline)
})

test('拒绝摄像头权限时不制造可保存的前后测',async({page})=>{
 await signUp(page,phone());await profile(page)
 await page.addInitScript(()=>Object.defineProperty(navigator.mediaDevices,'getUserMedia',{value:async()=>{
  throw new DOMException('Test denied','NotAllowedError')
 }}))
 await page.goto('/coach/realtime')
 await page.getByRole('button',{name:'开启摄像头'}).click()
 await expect(page.getByRole('alert')).toContainText(/权限|拒绝/)
 await expect(page.getByRole('button',{name:'保存实时训练'})).toBeDisabled()
})

test('同月检测奖励只记一次，积分余额和流水一致',async({page})=>{
 await signUp(page,phone());await profile(page)
 const A=await assess(page,false)
 await assess(page,true)
 await page.goto('/points')
 await expect(page.getByRole('heading',{name:'我的积分'})).toBeVisible()
 await expect(page.getByText(/10 分 · 连续检测 1 个月/)).toBeVisible()
 const ledger=page.locator('#points-history')
 await expect(ledger.locator('li')).toHaveCount(1)
 await expect(ledger.locator('li')).toContainText('+10 分')
 await evidence(page,'04-points')
 const history=await (await page.request.get('/api/points/history')).json()
 expect(history.logs[0].referenceId).toBe(A.url.split('/').at(-1))
})

test('管理员与会员端对账：新增商品、兑换、更新订单备注和开关站点',async({page,browser})=>{
 test.setTimeout(65000)
 const staff=await browser.newPage()
 const staffPhone=phone()
 const password='V2BrowserTest!29'
 const product='端到端验收商品 '+randomInt(100_000,999_999)
 try{
  await signUp(page,phone());await profile(page)
  await assess(page,false)
  await page.goto('/admin')
  await expect(page.getByRole('heading',{name:'管理员登录'})).toBeVisible()
  expect((await page.request.get('/api/admin/users')).status()).toBe(403)

  const reg=await staff.request.post('/api/auth/register',{data:{phone:staffPhone,password}})
  expect(reg.ok()).toBe(true)
  execFileSync(process.execPath,['node_modules/wrangler/bin/wrangler.js','d1','execute','spine-v2','--local','--command',
    `UPDATE users SET role='admin' WHERE phone='${staffPhone}';`],{cwd:process.cwd(),timeout:15000})
  await staff.goto('/admin')
  await staff.getByLabel('管理员手机号或邮箱').fill(staffPhone)
  await staff.getByLabel('管理员密码').fill(password)
  await staff.getByRole('button',{name:'进入管理后台'}).click()
  await expect(staff.getByRole('heading',{name:'管理后台'})).toBeVisible()
  for (const tab of ['overview','users','reports','products','orders','makeup','site']) {
    await staff.goto('/admin/dashboard?tab='+tab)
    await expect(staff.getByRole('heading',{name:'管理后台'})).toBeVisible()
    await checkBrand(staff,tab==='overview'?'admin':undefined)
  }
  await staff.getByRole('link',{name:'商品',exact:true}).click()
  await staff.getByRole('button',{name:'新建商品'}).click()
  await staff.getByLabel('商品名称').fill(product)
  await staff.getByLabel('所需积分').fill('5')
  await staff.getByLabel('要求连续月数').fill('1')
  await staff.getByLabel('库存').fill('1')
  await staff.getByRole('button',{name:'保存商品'}).click()
  await expect(staff.getByRole('status')).toContainText('商品已保存')

  await page.goto('/points')
  await page.getByRole('button',{name:'兑换 '+product,exact:true}).click()
  await page.getByLabel('收货人').fill('本地验收人')
  await page.getByLabel('收货电话').fill('13900000000')
  await page.getByLabel('收货地址').fill('本地验收地址，不寄送')
  await page.getByRole('button',{name:'确认兑换'}).click()
  await expect(page.getByRole('status')).toContainText('消耗 5 积分')
  await expect(page.locator('#orders')).toContainText(product)
  await staff.reload()
  await expect(staff.getByText(product,{exact:true}).locator('..')).toContainText('库存 0')

  await staff.getByRole('link',{name:'订单',exact:true}).click()
  const order=staff.getByRole('heading',{name:new RegExp(product)}).locator('..')
  await order.getByLabel('订单状态').selectOption('processing')
  await order.getByLabel('运营备注').fill('本地验收，无发货')
  await order.getByRole('button',{name:'保存订单'}).click()
  await expect(staff.getByRole('status')).toContainText('订单已保存')
  await page.reload()
  await expect(page.locator('#orders')).toContainText('本地验收，无发货')
  await evidence(staff,'05-admin-order')

  await staff.getByRole('link',{name:'站点',exact:true}).click()
  staff.on('dialog',dialog=>void dialog.accept())
  await staff.getByRole('button',{name:'进入维护模式'}).click()
  await expect(staff.getByText('站点状态：维护关闭')).toBeVisible()
  await page.reload()
  await expect(page.getByRole('heading',{name:'站点维护中'})).toBeVisible()
  await checkBrand(page)
  await staff.getByRole('button',{name:'恢复开放'}).click()
  await expect(staff.getByText('站点状态：开放')).toBeVisible()
  await page.reload()
  await expect(page.getByRole('heading',{name:'我的积分'})).toBeVisible()
 }finally{
  const state=await staff.request.get('/api/admin/check-site').then(x=>x.json()).catch(()=>null)
  if(state?.isOpen===false)await staff.request.post('/api/admin/site-status',{data:{status:'open'}})
  await staff.close()
 }
})

test('原图与标签图标一致，访客、建档和会员页面在桌面和手机宽度下保持比例',async({page})=>{
 test.setTimeout(90000)
 for(const route of ['/','/login','/register','/admin/login']){
   await page.goto(route)
   await expect(page.locator('main h1').first()).toBeVisible()
   await checkBrand(page,route==='/admin/login'?'admin-login':undefined)
 }
 await checkBrandBytes(page)
 await signUp(page,phone())
 await expect(page).toHaveURL('/onboarding')
 await checkBrand(page)
 await profile(page)
 for(const route of ['/dashboard','/assessments/new','/reports','/coach','/coach/realtime',
   '/coach/realtime/records','/tracking','/points','/account','/account/profile']){
   await page.goto(route)
   await expect(page.locator('main h1').first()).toBeVisible()
   await expect(page).toHaveURL(route)
   await checkBrand(page, route==='/dashboard'?'dashboard':undefined)
 }
})
