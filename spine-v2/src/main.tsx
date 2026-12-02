import { useEffect, useState, type FormEvent } from 'react'
import { createRoot } from 'react-dom/client'
import { api, message } from './http'
import { ProfileForm, type Profile } from './profile'
import { LiveCameraPage, LiveRecordsPage } from './live/page'
import { AdminPage } from './admin'
import { PointsPage } from './points'
import { CoachPage, TrackingPage } from './coach'
import { NewReport, ReportHistory, ReportDetails } from './reports'
import './style.css'
import './auth-visual.css'

type User={id:string;name:string;role:'user'|'admin'}
const path=location.pathname.replace(/\/$/,'')||'/'
function Auth({register}:{register:boolean}) {
  const [error,setError]=useState(''),[busy,setBusy]=useState(false)
  async function submit(e:FormEvent<HTMLFormElement>){
    e.preventDefault();setError('');setBusy(true)
    const data=Object.fromEntries(new FormData(e.currentTarget))
    try{
      if(register){await api('/auth/register',data);location.assign('/login?registered=1')}
      else {await api('/auth/login',{...data,cookieOnly:true});location.assign('/dashboard')}
    }catch(e){setError(message(e));setBusy(false)}
  }
  return <div className="auth-stage">
    <div className="auth-light" aria-hidden="true">
      <span className="auth-light__mint"/><span className="auth-light__sky"/><span className="auth-light__warm"/>
    </div>
    <section className="auth-card" aria-labelledby="auth-title">
      <p className="eyebrow">个人体态管理</p><h1 id="auth-title">{register?'创建账号':'欢迎回来'}</h1>
      <p className="auth-subtitle">{register?'用手机号建立个人体态档案。':'登录后查看检测报告和训练记录。'}</p>
      {!register&&new URLSearchParams(location.search).has('registered')&&<p role="status">账号已创建，请登录。</p>}
      <form onSubmit={submit}>
        <label>手机号<input name="phone" type="tel" inputMode="tel" autoComplete="username" required pattern="1[3-9][0-9]{9}" placeholder="11 位手机号"/></label>
        <label>密码<input name="password" type="password" autoComplete={register?'new-password':'current-password'} minLength={6} maxLength={128} required placeholder="至少 6 个字符"/></label>
        {error&&<p role="alert">{error}</p>}
        <button disabled={busy}>{busy?'请稍候…':register?'注册':'登录'}</button>
      </form><p className="auth-switch">{register?'已有账号？':'还没有账号？'}<a href={register?'/login':'/register'}>{register?'去登录':'去注册'}</a></p>
    </section>
    <aside className="auth-story" aria-label="平台介绍">
      <p className="auth-kicker"><span/> SPINAL SAFETY / V2</p>
      <p className="auth-headline">体态变化，<br/>从此有迹可循。</p>
      <p className="auth-intro">从三视角检测到日常训练，用同一份档案记录自己的变化。</p>
      <ul className="auth-tasks">
        <li><span aria-hidden="true">01</span> 三视角检测</li>
        <li><span aria-hidden="true">02</span> 体态报告</li>
        <li><span aria-hidden="true">03</span> 数字教练</li>
      </ul>
    </aside>
  </div>
}
function App() {
  const [session,setSession]=useState<{user:User|null,profile:Profile|null}>()
  const [error,setError]=useState('')
  useEffect(()=>{
    let active=true
    api<{user:User}>('/auth/me').then(async ({user})=>{
      const {profile}=await api<{profile:Profile|null}>('/profile')
      if(active)setSession({user,profile})
    }).catch(e=>{if(!active)return;if(e.status===401)setSession({user:null,profile:null});else setError(message(e))})
    return()=>{active=false}
  },[])
  useEffect(()=>{
    if(!session)return
    if(!session.user&&!['/','/login','/register'].includes(path)){location.replace('/login');return}
    if(session.user&&['/','/login','/register','/home'].includes(path)){location.replace('/dashboard');return}
    if(session.user&&!session.profile&&!['/onboarding','/account'].includes(path))location.replace('/onboarding')
  },[session])
  const user=session?.user,profile=session?.profile
  async function logout(){try{await api('/auth/logout',undefined,'POST');location.assign('/login')}catch(e){setError(message(e))}}
  let page
  if(path==='/login'||path==='/register')page=<Auth register={path==='/register'}/>
  else if(path==='/'&&!user)page=<section className="hero"><p className="eyebrow">脊安守护 V2</p><h1>看见体态变化，<br/>留下每一次记录。</h1><p>建立档案、做一次三视角照片检测，再回来查看自己的历史报告。</p><div className="actions"><a className="button" href="/register">开始使用</a><a href="/login">已有账号，登录</a></div></section>
  else if(!session)page=<p role="status">正在加载…</p>
  else if(user&&(['/onboarding','/account/profile','/profile/edit'].includes(path)))page=<ProfileForm initial={profile??null}/>
  else if(user&&['/account','/profile'].includes(path))page=<section className="panel"><h1>我的账户</h1><p>{user.name}</p><div className="actions"><a href="/account/profile">编辑健康档案</a><button className="secondary" onClick={logout}>退出登录</button></div></section>
  else if(user&&profile&&(path==='/dashboard'||path==='/home')) {
    const h=Number(profile.height),w=Number(profile.weight)
    page=<><section className="hero compact"><p className="eyebrow">我的健康档案</p><h1>{user.name}，你好</h1><p>{h>0&&w>0?'档案已保存 · BMI '+(w/(h/100)**2).toFixed(1):'档案已保存'}</p><p className="muted">分组：{({child:'儿童',teen:'青少年',youth:'青年'} as Record<string,string>)[String(profile.ageGroup)]??'未设置'}{h>0&&w>0?' · '+h+' cm · '+w+' kg':''}</p><div className="actions"><a className="button" href="/assessments/new">开始三视角检测</a><a href="/account/profile">查看档案</a></div></section><section className="panel"><h2>历史报告</h2><p>每次检测都有独立记录。新检测不会覆盖旧报告。</p><a href="/reports">打开历史报告</a></section></>
  }
  else if(user&&profile&&(path==='/assessments/new'||path==='/ai-detect'))page=<NewReport/>
  else if(user&&profile&&path==='/points')page=<PointsPage/>
  else if(user&&profile&&path==='/reports')page=<ReportHistory/>
  else if(user&&profile&&/^\/reports\/[a-zA-Z0-9_-]+$/.test(path))page=<ReportDetails id={path.split('/')[2]}/>
  else if(user&&profile&&['/coach','/education'].includes(path))page=<CoachPage realTimeHref="/coach/realtime"/>
  else if(user&&profile&&path==='/coach/realtime')page=<LiveCameraPage/>
  else if(user&&profile&&path==='/coach/realtime/records')page=<LiveRecordsPage/>
  else if(user&&profile&&/^\/coach\/realtime\/records\/[a-zA-Z0-9_-]+$/.test(path))page=<LiveRecordsPage id={path.split('/')[4]}/>
  else if(user&&profile&&['/tracking','/data-tracking'].includes(path))page=<TrackingPage/>
  else if(user&&profile&&['/health-report','/report'].includes(path))page=<ReportHistory/>
  else if(user&&profile)page=<section className="panel"><h1>找不到页面</h1><a href="/dashboard">返回首页</a></section>
  else page=<p>正在转到下一步…</p>
  return <><header className="top"><a className="brand" href={user?'/dashboard':'/'}><span>脊</span>脊安守护 <small>V2</small></a>
    {user?<nav aria-label="主导航"><a href="/dashboard">首页</a><a href="/assessments/new">检测</a><a href="/reports">报告</a><a href="/coach">教练</a><a href="/tracking">追踪</a><a href="/points">积分</a><a href="/account">我的</a></nav>:<nav aria-label="账户导航"><a href="/login">登录</a><a href="/register">注册</a></nav>}</header>
    <main className={!error&&['/login','/register'].includes(path)?'auth-main':undefined}>{error?<section className="panel"><p role="alert">{error}</p><button onClick={()=>location.reload()}>重新加载</button></section>:page}</main>
    <footer>脊安守护 · 个人体态记录 · 不作为医疗诊断</footer></>
}
function SiteAccess(){
  const [open,setOpen]=useState<boolean>()
  useEffect(()=>{let active=true;api<{isOpen:boolean}>('/admin/check-site').then(v=>{if(active)setOpen(v.isOpen!==false)},()=>{if(active)setOpen(true)});return()=>{active=false}},[])
  if(open===undefined)return <main><p role="status">正在检查站点…</p></main>
  if(!open)return <main><section className="panel"><p className="eyebrow">脊安守护 V2</p><h1>站点维护中</h1><p>暂时无法使用用户端。稍后请刷新重试。</p><div className="actions"><button onClick={()=>location.reload()}>刷新</button><a href="/admin">管理员登录</a></div></section></main>
  return <App/>
}
createRoot(document.getElementById('root')!).render(
  ['/admin','/admin/login','/admin/dashboard'].includes(path)?<main><AdminPage/></main>:<SiteAccess/>
)
