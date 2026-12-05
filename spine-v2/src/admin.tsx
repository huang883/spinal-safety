import { useEffect, useState, type FormEvent } from 'react'
import { api, message } from './http'
import { orderLabels, makeupLabels, type Product, type Order, type Makeup } from './points'
type AdminUser={id:string;name:string;phone?:string|null;email?:string|null;role:string}
type Staff=AdminUser&{age_group?:string;created_at:string;gender?:string;age?:number;height?:number;weight?:number}
type AReport={id:string;user_id:string;overall_score:number;risk_level:string;created_at:string;head_forward_angle?:number|null;shoulder_level_diff?:number|null;spine_curvature?:number|null;pelvis_tilt?:number|null}
const tabs={overview:'总览',users:'用户',reports:'检测',products:'商品',orders:'订单',makeup:'补测',site:'站点'}
type Tab=keyof typeof tabs
const qp=new URLSearchParams(location.search)
const path=(s:string)=>'/admin'+s
const code=(s:string)=>encodeURIComponent(s)
const local=(s:string)=>new Date(s).toLocaleString('zh-CN',{hour12:false})
const safeTime=(s?:string)=>s?local(s):'未记录'

function AdminLogin(){
 const [busy,setBusy]=useState(false),[error,setError]=useState('')
 async function submit(e:FormEvent<HTMLFormElement>){
  e.preventDefault();setError('');setBusy(true)
  const data=new FormData(e.currentTarget), account=String(data.get('account')??'')
  try{await api(path('/login'),{[account.includes('@')?'email':'phone']:account,password:data.get('password'),cookieOnly:true});location.assign('/admin/dashboard')}
  catch(e){setError(message(e));setBusy(false)}
 }
 return <section className="panel narrow admin-login"><p className="eyebrow">运营端</p><h1>管理员登录</h1><p>使用明确授予管理员角色的账号。系统没有默认管理员密码。</p>
  <form onSubmit={submit}><label>管理员手机号或邮箱<input name="account" autoComplete="username" required/></label><label>管理员密码<input name="password" type="password" autoComplete="current-password" required/></label>{error&&<p role="alert">{error}</p>}<button disabled={busy}>进入管理后台</button></form>
 </section>
}
type Snapshot={
 stats?:Record<string,number>;pointStats?:Record<string,number>;users?:Staff[];total?:number;
 reports?:AReport[];products?:Product[];orders?:Order[];requests?:Makeup[];site?:'open'|'closed';
}
export function AdminPage(){
 const [me,setMe]=useState<AdminUser|null>(),[data,setData]=useState<Snapshot>({}),[loading,setLoading]=useState(true),[error,setError]=useState(''),[status,setStatus]=useState(''),[busy,setBusy]=useState(false)
 const tab=(qp.get('tab')??'overview') as Tab, valid=Object.hasOwn(tabs,tab)?tab:'overview'
 const [page,setPage]=useState(0),[detail,setDetail]=useState<{user:Staff;stats:{assessmentCount:number}}>(),[edit,setEdit]=useState<Product|'new'>()
 const [checked,setChecked]=useState<string[]>([]),[preview,setPreview]=useState<{records:AReport[];details:{badScoreCount:number;emptyDataCount:number}}>(),[debug,setDebug]=useState<unknown>()
 async function load(){
  const query='?limit=30&offset='+page*30
  if(valid==='overview'){
   const [a,b]=await Promise.all([api<{stats:Record<string,number>}>(path('/stats')),api<{stats:Record<string,number>}>(path('/points-stats'))])
   setData({stats:a.stats,pointStats:b.stats})
  }
  if(valid==='users'){const r=await api<{users:Staff[];total:number}>(path('/users')+query);setData({users:r.users,total:r.total})}
  if(valid==='reports'){const r=await api<{assessments:AReport[]}>(path('/assessments')+(qp.get('userId')?'?userId='+code(qp.get('userId')!):''));setData({reports:r.assessments})}
  if(valid==='products'){const r=await api<{products:Product[]}>(path('/products'));setData({products:r.products})}
  if(valid==='orders'){const r=await api<{orders:Order[]}>(path('/orders')+query);setData({orders:r.orders})}
  if(valid==='makeup'){const r=await api<{requests:Makeup[]}>(path('/makeup-requests')+query);setData({requests:r.requests})}
  if(valid==='site'){const r=await api<{status:'open'|'closed'}>(path('/site-status'));setData({site:r.status})}
 }
 useEffect(()=>{
  let active=true
  api<{user:AdminUser}>(path('/me')).then(async r=>{if(active){setMe(r.user);await load()}}).catch(e=>{if(active){if([401,403].includes(e.status))setMe(null);else setError(message(e))}}).finally(()=>{if(active)setLoading(false)})
  return()=>{active=false}
 },[page])
 async function make(call:()=>Promise<unknown>,success:string,refresh=true){
  if(busy)return
  setBusy(true);setError('');setStatus('')
  try{await call();setStatus(success);if(refresh)await load()}catch(e){setError(message(e))}finally{setBusy(false)}
 }
 async function remove(resource:string,description:string){
  if(!window.confirm('确认删除'+description+'？此操作无法撤回，只能用于明确授权的本地数据。'))return
  await make(()=>api(path(resource)+'?confirm=DELETE',undefined,'DELETE'),'已删除：'+description)
 }
 function productForm(e:FormEvent<HTMLFormElement>){
  e.preventDefault()
  const f=new FormData(e.currentTarget)
  const p={name:f.get('name'),description:f.get('description')||null,imageUrl:f.get('imageUrl')||null,category:f.get('category')||null,
   pointsRequired:Number(f.get('pointsRequired')),minConsecutiveMonths:Number(f.get('minConsecutiveMonths')),stock:Number(f.get('stock')),sortOrder:Number(f.get('sortOrder')),isActive:f.has('active')}
  void make(async()=>{await api(path(edit==='new'?'/products':'/products/'+code((edit as Product).id)),p,edit==='new'?'POST':'PUT');setEdit(undefined)},'商品已保存')
 }
 const draft=edit&&edit!=='new'?edit:null
 const canNext=(data.users?.length??data.orders?.length??data.requests?.length??0)>=30
 if(!loading&&me===null)return <AdminLogin/>
 if(!me&&loading)return <p role="status">正在检查管理员会话…</p>
 if(!me&&error)return <p role="alert">{error}</p>
 return <><section className="hero compact"><p className="eyebrow">运营端 · 权限隔离</p><h1>管理后台</h1><p>{me?.name} · 本地验收请仅使用测试账号与数据，不连接正式库。</p>
   <nav className="actions" aria-label="后台导航">{Object.entries(tabs).map(([k,v])=><a key={k} aria-current={k===valid?'page':undefined} href={'/admin/dashboard?tab='+k}>{v}</a>)}</nav>
   <div className="actions"><button className="secondary" onClick={()=>void make(async()=>{await api(path('/logout'),undefined,'POST');location.assign('/admin')},'已退出',false)}>退出后台</button><a href="/">回到用户端</a></div>
   {error&&<p role="alert">{error}</p>}{status&&<p role="status">{status}</p>}
 </section>
 {valid==='overview'&&<section className="panel"><h2>平台与积分统计</h2><dl>{([
  ['用户数',data.stats?.totalUsers],['检测数',data.stats?.totalAssessments],['今日新用户',data.stats?.todayNewUsers],
  ['流通余额',data.pointStats?.totalPointsInCirculation],['累计兑换支出',data.pointStats?.totalPointsSpent],
  ['未取消订单积分',data.pointStats?.totalPointsRedeemed],['取消订单未回补积分',data.pointStats?.cancelledPointsUnrefunded],
  ['待处理订单',data.pointStats?.pendingOrders],['待审补测',data.pointStats?.pendingMakeupRequests]
 ] as const).map(([k,v])=><div key={k}><dt>{k}</dt><dd>{v??'—'}</dd></div>)}</dl></section>}
 {valid==='users'&&<section className="panel"><h2>用户管理</h2>
  {data.total!==undefined&&<p>共 {data.total} 个用户</p>}<ul className="record-list">{data.users?.map(u=><li key={u.id}><strong>{u.name}</strong> · {u.role==='admin'?'管理员':'用户'} · {u.age_group??'无档案'}<small>{u.phone??u.email??'未提供联系字段'} · {u.id}</small>
   <div className="actions"><button className="secondary" disabled={busy} onClick={()=>void make(async()=>setDetail(await api(path('/users/'+code(u.id)))),'已打开用户详情',false)}>查看详情</button><a href={'/admin/dashboard?tab=reports&userId='+code(u.id)}>查看用户检测</a></div></li>)}</ul>
  {detail&&<article className="panel"><h3>{detail.user.name} 的资料</h3><p>年龄：{detail.user.age??'未填'} · 身高：{detail.user.height??'未填'} · 体重：{detail.user.weight??'未填'} · 检测 {detail.stats.assessmentCount} 条</p>
   {detail.user.role!=='admin'&&<form aria-label="重置密码" onSubmit={e=>{e.preventDefault();const newPassword=String(new FormData(e.currentTarget).get('password'));if(window.confirm('确认重置该用户密码并撤销旧登录会话？'))void make(()=>api(path('/users/'+code(detail.user.id)+'/reset-password'),{newPassword}),'已重置密码并撤销该用户会话');e.currentTarget.reset()}}>
     <label>该用户的新密码<input name="password" type="password" minLength={6} maxLength={128} autoComplete="new-password" required/></label><button className="secondary" disabled={busy}>重置密码（本地）</button></form>}
   <div className="actions">{detail.user.role!=='admin'&&<button className="secondary" disabled={busy} onClick={()=>void remove('/users/'+code(detail.user.id),'用户 '+detail.user.name).then(()=>setDetail(undefined))}>删除账号（本地）</button>}
    <button className="secondary" onClick={()=>setDetail(undefined)}>关闭用户详情</button></div>
  </article>}
 </section>}
 {valid==='reports'&&<section className="panel"><h2>检测管理</h2><p>调试和清理预览不改动数据。删除仅能在启用本地维护时执行。</p>
  <div className="actions"><button disabled={busy} className="secondary" onClick={()=>void make(async()=>setDebug((await api<{records:unknown}>(path('/assessments/debug'))).records),'已读取值类型，不写库',false)}>检查检测值</button>
   <button disabled={busy} className="secondary" onClick={()=>void make(async()=>{setPreview(await api(path('/assessments/cleanup/preview')));setChecked([])},'已生成候选预览',false)}>预览异常检测</button>
   {qp.get('userId')&&<button disabled={busy} className="secondary" onClick={()=>void remove('/users/'+code(qp.get('userId')!)+'/assessments','该用户全部检测')}>清空该用户检测（本地）</button>}</div>
  {debug!==undefined&&<details><summary>查看数据库字段和值类型</summary><pre className="scroll">{JSON.stringify(debug,null,2)}</pre></details>}
  {preview&&<article className="panel"><h3>候选记录，不会自动删除</h3><p>高分冲突 {preview.details.badScoreCount} 条、指标空值 {preview.details.emptyDataCount} 条。合法零值可能出现在候选中，请逐条核查。</p>
   {preview.records.map(r=><label className="check" key={r.id}><input type="checkbox" value={r.id} checked={checked.includes(r.id)} onChange={e=>setChecked(s=>e.target.checked?[...s,r.id]:s.filter(x=>x!==r.id))}/>{r.overall_score} 分 · {r.id}</label>)}
   <button disabled={busy||!checked.length} className="secondary" onClick={()=>{if(window.confirm('确认仅清理选中的 '+checked.length+' 条本地记录？'))void make(async()=>{await api(path('/assessments/cleanup'),{ids:checked,confirm:'DELETE'});setPreview(undefined);setChecked([])},'已清理选中记录')}}>清理所选（本地）</button></article>}
  <ul className="record-list">{data.reports?.map(r=><li key={r.id}><strong>{r.overall_score} 分</strong> · {r.risk_level} · {safeTime(r.created_at)}<small>检测 {r.id} · 用户 {r.user_id}</small><button disabled={busy} className="secondary" onClick={()=>void remove('/assessments/'+code(r.id),'检测 '+r.id)}>删除该检测（本地）</button></li>)}</ul>
 </section>}
 {valid==='products'&&<section className="panel"><h2>商品管理</h2><button disabled={busy} onClick={()=>setEdit('new')}>新建商品</button>
  {edit&&<form key={edit==='new'?'new':edit.id} aria-label="商品表单" onSubmit={productForm}><label>商品名称<input name="name" defaultValue={draft?.name} maxLength={100} required/></label><label>介绍<input name="description" defaultValue={draft?.description??''}/></label>
   <div className="grid"><label>所需积分<input name="pointsRequired" type="number" min="1" max="1000000" defaultValue={draft?.pointsRequired??10} required/></label><label>要求连续月数<input name="minConsecutiveMonths" type="number" min="0" max="120" defaultValue={draft?.minConsecutiveMonths??3} required/></label>
    <label>库存<input name="stock" type="number" min="0" max="1000000" defaultValue={draft?.stock??0} required/></label><label>排序<input name="sortOrder" type="number" defaultValue={draft?.sortOrder??0} required/></label></div>
   <label>分类<input name="category" defaultValue={draft?.category??''}/></label><label>图片链接（可选）<input name="imageUrl" type="url" defaultValue={draft?.imageUrl??''}/></label><label className="check"><input name="active" type="checkbox" defaultChecked={draft?.isActive??true}/>设为上架</label>
   <div className="actions"><button disabled={busy}>保存商品</button><button type="button" className="secondary" disabled={busy} onClick={()=>setEdit(undefined)}>取消编辑</button></div>
  </form>}
  <ul className="record-list">{data.products?.map(p=><li key={p.id}><strong>{p.name}</strong> · {p.pointsRequired} 分 · 库存 {p.stock} · {p.isActive?'已上架':'已下架'}<div className="actions">
   <button className="secondary" disabled={busy} onClick={()=>setEdit(p)}>编辑 {p.name}</button>
   <button className="secondary" disabled={busy} onClick={()=>void make(()=>api(path('/products/'+code(p.id)),{isActive:!p.isActive},'PUT'),'商品状态已更新')}>{p.isActive?'下架':'上架'}</button>
   <button className="secondary" disabled={busy} onClick={()=>{if(window.confirm('删除商品不改动历史订单。确认删除？'))void make(()=>api(path('/products/'+code(p.id)),undefined,'DELETE'),'商品已删除')}}>删除商品</button>
  </div></li>)}</ul>
 </section>}
 {valid==='orders'&&<section className="panel"><h2>订单管理</h2><p>取消沿用旧规则，不自动返还积分或库存。</p>
  {data.orders?.map(o=><article className="panel" key={o.id}><h3>{o.productName} × {o.quantity}</h3><p>{orderLabels[o.status]??o.status} · {o.pointsSpent} 分 · {safeTime(o.createdAt)}</p><small>订单 {o.id} · 用户 {o.userId}</small>
   {o.shippingInfo&&<details><summary>展开收货信息</summary><p>{o.shippingInfo.name}，{o.shippingInfo.phone}，{o.shippingInfo.address}{o.shippingInfo.postalCode?'，'+o.shippingInfo.postalCode:''}</p><p>{o.shippingInfo.notes}</p></details>}
   <form onSubmit={e=>{e.preventDefault();const f=new FormData(e.currentTarget);void make(()=>api(path('/orders/'+code(o.id)+'/status'),{status:f.get('status'),adminNotes:f.get('notes')},'PUT'),'订单已保存')}}>
    <label>订单状态<select name="status" defaultValue={o.status}>{Object.entries(orderLabels).map(([v,label])=><option key={v} value={v}>{label}</option>)}</select></label>
    <label>运营备注<input name="notes" defaultValue={o.adminNotes??''} maxLength={500}/></label><button disabled={busy}>保存订单</button>
   </form>
  </article>)}
 </section>}
 {valid==='makeup'&&<section className="panel"><h2>补测审批</h2>
  {data.requests?.map(r=><article className="panel" key={r.id}><strong>{r.targetMonth} 补测</strong> · {r.assessmentId?'补测已完成':makeupLabels[r.status]??r.status}<small>{r.userId} · {r.id}</small>
   {r.rejectReason&&<p>拒绝说明：{r.rejectReason}</p>}
   {r.status==='pending'&&<form onSubmit={e=>{e.preventDefault();const f=new FormData(e.currentTarget);void make(()=>api(path('/makeup-requests/'+code(r.id)+'/review'),{approved:f.get('decision')==='approve',rejectReason:f.get('reason')||undefined},'PUT'),'审核已保存')}}>
    <label>处理结果<select name="decision"><option value="approve">批准</option><option value="reject">拒绝</option></select></label><label>拒绝原因（可选）<input name="reason" maxLength={250}/></label><button disabled={busy}>确认审批</button>
   </form>}</article>)}
 </section>}
 {valid==='site'&&<section className="panel"><h2>站点维护</h2><p>站点状态：{data.site==='open'?'开放':data.site==='closed'?'维护关闭':'未读取'}</p><p>关闭后用户端显示维护提示，后台仍可登录并重新开放。</p>
  <button disabled={busy||!data.site} onClick={()=>{const status=data.site==='open'?'closed':'open';if(window.confirm(status==='closed'?'确认关闭本地站点？':'确认开放站点？'))void make(()=>api(path('/site-status'),{status}),'站点状态已更新')}}>{data.site==='open'?'进入维护模式':'恢复开放'}</button>
 </section>}
 {['users','orders','makeup'].includes(valid)&&(page>0||canNext)&&<section className="panel actions"><button disabled={busy||page===0} onClick={()=>setPage(p=>p-1)}>上一页</button><span>第 {page+1} 页</span><button disabled={busy||!canNext} onClick={()=>setPage(p=>p+1)}>下一页</button></section>}
 </>
}
