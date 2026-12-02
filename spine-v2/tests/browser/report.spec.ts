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
 await page.getByLabel('性别').selectOption('male')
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
