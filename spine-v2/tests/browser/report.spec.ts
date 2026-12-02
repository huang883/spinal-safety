import { test,expect,type Page } from '@playwright/test'
import { randomInt } from 'node:crypto'
import { Buffer } from 'node:buffer'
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
