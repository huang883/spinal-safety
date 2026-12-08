import { useEffect, useState, type FormEvent } from 'react'
import { createRoot } from 'react-dom/client'
import { api, message } from './http'
import { ProfileForm, type Profile } from './profile'
import { LiveCameraPage, LiveRecordsPage } from './live/page'
import { AdminPage } from './admin'
import { PointsPage } from './points'
import { CoachPage, TrackingPage } from './coach'
import { NewReport, ReportHistory, ReportDetails } from './reports'
import {
  Activity, ArrowRight, ArrowUpRight, ChartNoAxesCombined, ChevronRight, ClipboardList,
  Cog, Coins, Sprout, Eye, EyeOff, House, LockKeyhole, ScanLine, ShieldCheck, Smartphone, UserRound, Video,
} from 'lucide-react'
import { AnatomyBackdrop } from './AnatomyBackdrop'
import logo from './assets/logo.webp'
import './style.css'
import './auth-visual.css'

type User={id:string;name:string;role:'user'|'admin'}
const path=location.pathname.replace(/\/$/,'')||'/'
function Auth({register}:{register:boolean}) {
  const [error,setError]=useState(''),[busy,setBusy]=useState(false)
  const [showPassword,setShowPassword]=useState(false)
  async function submit(e:FormEvent<HTMLFormElement>){
    e.preventDefault();setError('');setBusy(true)
    const data=Object.fromEntries(new FormData(e.currentTarget))
    try{
      if(register){await api('/auth/register',data);location.assign('/login?registered=1')}
      else {await api('/auth/login',{...data,cookieOnly:true});location.assign('/dashboard')}
    }catch(e){setError(message(e));setBusy(false)}
  }
  return <div className="auth-stage">
    <AnatomyBackdrop/>
    <div className="auth-light" aria-hidden="true"><span/></div>
    <section className="auth-card" aria-labelledby="auth-title">
      <h1 id="auth-title">{register?'创建账号':'欢迎回来'}</h1>
      <p className="auth-subtitle">{register?'用手机号建立个人体态档案':'登录后查看检测报告和训练记录'}</p>
      {!register&&new URLSearchParams(location.search).has('registered')&&<p role="status">账号已创建，请登录。</p>}
      <form onSubmit={submit}>
        <label htmlFor="phone">手机号</label>
        <div className="auth-field">
          <Smartphone aria-hidden="true"/>
          <input id="phone" name="phone" type="tel" inputMode="tel" autoComplete="username" required pattern="1[3-9][0-9]{9}" placeholder="请输入手机号"/>
        </div>
        <label htmlFor="password">密码</label>
        <div className="auth-field">
          <LockKeyhole aria-hidden="true"/>
          <input id="password" name="password" type={showPassword?'text':'password'} autoComplete={register?'new-password':'current-password'} minLength={6} maxLength={128} required placeholder={register?'至少 6 个字符':'请输入密码'}/>
          <button type="button" className="reveal" aria-controls="password" aria-label={showPassword?'隐藏输入内容':'显示输入内容'} onClick={()=>setShowPassword(!showPassword)}>
            {showPassword?<EyeOff aria-hidden="true"/>:<Eye aria-hidden="true"/>}
          </button>
        </div>
        {error&&<p role="alert">{error}</p>}
        <button className="auth-submit" disabled={busy}>{busy?'请稍候…':register?'注册':'登录'}<ArrowRight aria-hidden="true"/></button>
      </form>
      <div className="auth-switch"><p>{register?'已有账号？直接登录即可。':'首次使用？先创建一个账号。'}</p><a className="button secondary" href={register?'/login':'/register'}>{register?'去登录':'去注册'}<ChevronRight aria-hidden="true"/></a></div>
    </section>
    <aside className="auth-story" aria-label="平台介绍">
      <p className="auth-headline">体态变化<br/><span>有迹可循</span></p>
      <ul className="auth-tasks">
        <li><ScanLine aria-hidden="true"/>三视角检测</li>
        <li><ClipboardList aria-hidden="true"/>体态报告</li>
        <li><Activity aria-hidden="true"/>数字教练</li>
      </ul>
    </aside>
  </div>
}

const navigation = [
  {href:'/dashboard', label:'首页', icon:House, active:['/dashboard','/home']},
  {href:'/assessments/new', label:'检测', icon:ScanLine, active:['/assessments','/ai-detect']},
  {href:'/reports', label:'报告', icon:ClipboardList, active:['/reports','/report','/health-report']},
  {href:'/coach', label:'教练', icon:Activity, active:['/coach','/education']},
  {href:'/tracking', label:'追踪', icon:ChartNoAxesCombined, active:['/tracking','/data-tracking']},
  {href:'/points', label:'积分', icon:Coins, active:['/points']},
  {href:'/account', label:'我的', icon:UserRound, active:['/account','/profile','/onboarding']},
]

function Header({signedIn=false, admin=false}:{signedIn?:boolean;admin?:boolean}) {
  return <header className="top">
    <a className="brand" aria-label="脊安守护首页" href={signedIn?'/dashboard':'/'}>
      <span className="brand-frame"><img src={logo} alt="" width="1726" height="2022"/></span>
      <span>脊安守护<small>SPINAL SAFETY</small></span>
    </a>
    {signedIn ? <nav className="app-nav" aria-label="主导航">
      {navigation.map(({href,label,icon:Icon,active})=>
        <a key={href} href={href} aria-current={active.includes('/'+path.split('/')[1])?'page':undefined}>
          <Icon aria-hidden="true"/>{label}
        </a>)}
    </nav> : <a className="portal-link" href={admin?'/':'/admin'}>
      {admin?<House aria-hidden="true"/>:<Cog aria-hidden="true"/>}
      {admin?'平台首页':'管理入口'}<ArrowUpRight aria-hidden="true"/>
    </a>}
  </header>
}

function Dashboard({user,profile}:{user:User;profile:Profile}) {
  const h=Number(profile.height), w=Number(profile.weight)
  const group=({child:'儿童',teen:'青少年',youth:'青年'} as Record<string,string>)[String(profile.ageGroup)]??'未设置'
  return <>
    <section className="hero dashboard-hero">
      <p className="eyebrow"><Sprout aria-hidden="true"/> 我的健康档案</p>
      <h1>{user.name}，你好</h1>
      <p>{h>0&&w>0?'档案已保存 · BMI '+(w/(h/100)**2).toFixed(1):'档案已保存'}</p>
      <p className="muted">{group}{h>0&&w>0?' · '+h+' cm · '+w+' kg':''}</p>
      <div className="actions">
        <a className="button" href="/assessments/new"><ScanLine aria-hidden="true"/>开始三视角检测</a>
        <a href="/account/profile">查看档案 <ChevronRight aria-hidden="true"/></a>
      </div>
    </section>
    <div className="dashboard-links">
      <a href="/reports"><ClipboardList aria-hidden="true"/><span><strong>历史报告</strong>查看历次评分与建议</span><ArrowUpRight aria-hidden="true"/></a>
      <a href="/coach"><Activity aria-hidden="true"/><span><strong>数字教练</strong>查看训练计划并打卡</span><ArrowUpRight aria-hidden="true"/></a>
      <a href="/coach/realtime"><Video aria-hidden="true"/><span><strong>实时动作分析</strong>比较练习前后的姿态</span><ArrowUpRight aria-hidden="true"/></a>
    </div>
  </>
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
  else if(path==='/'&&!user)page=<section className="hero landing"><p className="eyebrow"><Sprout aria-hidden="true"/> 个人体态管理</p><h1>看见体态变化，<br/>留下每一次记录。</h1><p>建立档案、做一次三视角照片检测，再回来查看自己的历史报告。</p><div className="actions"><a className="button" href="/register">开始使用</a><a href="/login">已有账号，登录</a></div></section>
  else if(!session)page=<p role="status">正在加载…</p>
  else if(user&&(['/onboarding','/account/profile','/profile/edit'].includes(path)))page=<ProfileForm initial={profile??null}/>
  else if(user&&['/account','/profile'].includes(path))page=<section className="hero compact"><h1>我的账户</h1><p>{user.name}</p><div className="actions"><a href="/account/profile">编辑健康档案</a><button className="secondary" onClick={logout}>退出登录</button></div></section>
  else if(user&&profile&&(path==='/dashboard'||path==='/home'))page=<Dashboard user={user} profile={profile}/>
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
  return <><Header signedIn={!!user}/>
    <main className={!error&&['/login','/register'].includes(path)?'auth-main':undefined}>{error?<section className="panel"><p role="alert">{error}</p><button onClick={()=>location.reload()}>重新加载</button></section>:page}</main>
    <footer><ShieldCheck aria-hidden="true"/>体态评分仅供参考，不作为医疗诊断</footer></>
}
function SiteAccess(){
  const [open,setOpen]=useState<boolean>()
  useEffect(()=>{let active=true;api<{isOpen:boolean}>('/admin/check-site').then(v=>{if(active)setOpen(v.isOpen!==false)},()=>{if(active)setOpen(true)});return()=>{active=false}},[])
  if(open===undefined)return <main><p role="status">正在检查站点…</p></main>
  if(!open)return <><Header/><main><section className="panel"><p className="eyebrow">脊安守护 V2</p><h1>站点维护中</h1><p>暂时无法使用用户端。稍后请刷新重试。</p><div className="actions"><button onClick={()=>location.reload()}>刷新</button><a href="/admin">管理员登录</a></div></section></main></>
  return <App/>
}
createRoot(document.getElementById('root')!).render(
  ['/admin','/admin/login','/admin/dashboard'].includes(path)?<><Header admin/><main className="admin-main"><AdminPage/></main></>:<SiteAccess/>
)
