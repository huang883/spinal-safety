import { useEffect, useRef, useState, type FormEvent } from 'react'
import { api, message } from './http'
export type Product={id:string;name:string;description?:string|null;pointsRequired:number;minConsecutiveMonths:number;stock:number;category?:string|null;isActive:boolean;sortOrder?:number;imageUrl?:string|null}
export type Order={id:string;userId:string;productName:string;pointsSpent:number;quantity:number;status:string;createdAt:string;adminNotes?:string;shippingInfo?:{name:string;phone:string;address:string;postalCode?:string;notes?:string}|null}
export type Makeup={id:string;userId:string;targetMonth:string;status:string;assessmentId:string|null;rejectReason?:string|null;createdAt:string}
type Summary={balance:number;consecutiveMonths:number;nextReward:number;totalEarned:number;totalSpent:number}
type Entry={id:string;changeType:string;changeAmount:number;balanceAfter:number;description:string|null;createdAt:string}
type Check={canApply:boolean;targetMonth?:string;reason?:string}
export const orderLabels:Record<string,string>={pending:'待处理',processing:'处理中',shipped:'已发货',completed:'已完成',cancelled:'已取消'}
export const makeupLabels:Record<string,string>={pending:'待审批',approved:'已批准',rejected:'已拒绝',completed:'已完成'}
const local=(s:string)=>new Date(s).toLocaleString('zh-CN',{hour12:false})
export function PointsPage(){
 const [summary,setSummary]=useState<Summary>(),[products,setProducts]=useState<Product[]>([]),[logs,setLogs]=useState<Entry[]>([]),[totalLogs,setTotalLogs]=useState(0),[logPage,setLogPage]=useState(0)
 const [orders,setOrders]=useState<Order[]>([]),[requests,setRequests]=useState<Makeup[]>([]),[check,setCheck]=useState<Check>(),[reports,setReports]=useState<{id:string;overall_score:number;created_at:string}[]>([])
 const [product,setProduct]=useState<Product>(),[quantity,setQuantity]=useState(1),[report,setReport]=useState(''),[error,setError]=useState(''),[status,setStatus]=useState(''),[busy,setBusy]=useState('')
 const token=useRef<{input:string;id:string}|undefined>(undefined)
 async function load(){
  const [s,p,h,o,m,c,d]=await Promise.all([
   api<{summary:Summary}>('/points/summary'),api<{products:Product[]}>('/points/products'),
   api<{logs:Entry[];total:number}>('/points/history?limit=20&offset='+20*logPage),api<{orders:Order[]}>('/points/orders'),
   api<{requests:Makeup[]}>('/points/makeup/requests'),api<Check>('/points/makeup/check'),
   api<{data:{id:string;overall_score:number;created_at:string}[]}>('/assessments/history?limit=20')
  ])
  setSummary(s.summary);setProducts(p.products);setLogs(h.logs);setTotalLogs(h.total);setOrders(o.orders);setRequests(m.requests);setCheck(c);setReports(d.data)
 }
 useEffect(()=>{void load().catch(e=>setError(message(e)))},[logPage])
 async function redeem(event:FormEvent<HTMLFormElement>){
  event.preventDefault()
  if(!product||busy)return
  const values=Object.fromEntries(new FormData(event.currentTarget))
  const data={productId:product.id,quantity,shippingInfo:{name:values.name,phone:values.phone,address:values.address,postalCode:values.postalCode||undefined,notes:values.notes||undefined}}
  const text=JSON.stringify(data)
  if(token.current?.input!==text)token.current={input:text,id:crypto.randomUUID()}
  setBusy('redeem');setError('');setStatus('')
  try{
   const x=await api<{orderId:string;pointsSpent:number}>('/points/redeem',{...data,requestId:token.current.id})
   setStatus('兑换已保存：'+x.orderId+'，消耗 '+x.pointsSpent+' 积分。');setProduct(undefined);token.current=undefined
   await load()
  }catch(e){setError(message(e))}finally{setBusy('')}
 }
 async function makeup(action:'apply'|'complete'){
  if(busy)return
  setBusy(action);setError('');setStatus('')
  try{
   await api('/points/makeup/'+action,action==='apply'?{}:{assessmentId:report,requestId:approved?.id})
   setStatus(action==='apply'?'补测申请已提交。':'补测已完成。');await load()
  }catch(e){setError(message(e))}finally{setBusy('')}
 }
 const approved=requests.find(r=>r.status==='approved'&&!r.assessmentId)
 return <><section className="hero compact"><p className="eyebrow">兑换与连续检测</p><h1>我的积分</h1>
   {summary?<p><strong>{summary.balance} 分</strong> · 连续检测 {summary.consecutiveMonths} 个月 · 累计获得 {summary.totalEarned} 分，使用 {summary.totalSpent} 分</p>:!error&&<p role="status">正在读取积分…</p>}
   {summary&&<p className="muted">持续在下一自然月检测时，连续奖励预计 {summary.nextReward} 分；同月重复报告不重复获得奖励。</p>}
   <nav className="actions" aria-label="积分分类"><a href="#shop">商城</a><a href="#orders">订单</a><a href="#points-history">流水</a><a href="#makeup">补测</a></nav>
   {error&&<p role="alert">{error}</p>}{status&&<p role="status">{status}</p>}
 </section>
 <section className="panel" id="shop"><h2>积分商城</h2>
  {!products.length&&<p>暂无上架商品。</p>}
  <ul className="record-list">{products.map(p=><li key={p.id}><strong>{p.name}</strong> · {p.pointsRequired} 分 · 库存 {p.stock}<small>续测要求：{p.minConsecutiveMonths} 个月{p.description&&' · '+p.description}</small>
    <button className="secondary" disabled={!summary||p.stock<1||summary.balance<p.pointsRequired||summary.consecutiveMonths<p.minConsecutiveMonths||!!busy} onClick={()=>{setProduct(p);setQuantity(1);token.current=undefined}}>兑换 {p.name}</button></li>)}</ul>
  {product&&<form aria-label="兑换表单" onSubmit={redeem}><h3>兑换：{product.name}</h3><p>预计使用 <strong>{quantity*product.pointsRequired} 积分</strong>，不涉及线上支付。</p>
   <label>兑换数量<input type="number" min="1" max={Math.min(product.stock,100)} value={quantity} onChange={e=>setQuantity(Number(e.target.value))} required/></label>
   <label>收货人<input name="name" maxLength={60} required autoComplete="shipping name"/></label>
   <label>收货电话<input name="phone" maxLength={30} inputMode="tel" required autoComplete="shipping tel"/></label>
   <label>收货地址<input name="address" maxLength={300} required autoComplete="shipping street-address"/></label>
   <label>邮编（选填）<input name="postalCode" maxLength={20}/></label>
   <label>留言（选填）<input name="notes" maxLength={300}/></label>
   <div className="actions"><button disabled={!!busy}>{busy?'正在提交…':'确认兑换'}</button><button type="button" disabled={!!busy} className="secondary" onClick={()=>{setProduct(undefined);token.current=undefined}}>取消</button></div>
  </form>}
 </section>
 <section className="panel" id="orders"><h2>我的订单</h2>{!orders.length?<p>暂无订单。</p>:<ul className="record-list">{orders.map(o=><li key={o.id}><strong>{o.productName}</strong> × {o.quantity} · {o.pointsSpent} 分 · {orderLabels[o.status]??o.status}<small>{local(o.createdAt)} · {o.id}</small>{o.adminNotes&&<small>订单备注：{o.adminNotes}</small>}</li>)}</ul>}</section>
 <section className="panel" id="points-history"><h2>积分流水</h2>{!logs.length?<p>暂无流水。</p>:<ul className="record-list">{logs.map(l=><li key={l.id}>{l.description??l.changeType} · {l.changeAmount>0?'+':''}{l.changeAmount} 分 · 余额 {l.balanceAfter}<small>{local(l.createdAt)}</small></li>)}</ul>}
  {totalLogs>20&&<div className="actions"><button disabled={!logPage} onClick={()=>setLogPage(p=>p-1)}>上一页</button><button disabled={20*(logPage+1)>=totalLogs} onClick={()=>setLogPage(p=>p+1)}>下一页</button></div>}</section>
 <section className="panel" id="makeup"><h2>补测</h2><p>可申请补测时，先提交申请，批准后选择本人的有效检测报告完成补测。</p>
  {check?.canApply?<button disabled={!!busy} onClick={()=>void makeup('apply')}>申请 {check.targetMonth} 补测</button>:check&&<p>{check.reason??'当前不可申请'}</p>}
  {approved&&<><label>关联自己的检测报告<select value={report} onChange={e=>setReport(e.target.value)}><option value="">选择报告</option>{reports.map(r=><option key={r.id} value={r.id}>{local(r.created_at)} · {r.overall_score} 分 · {r.id.slice(0,8)}</option>)}</select></label>
    <button disabled={!!busy||!report} onClick={()=>void makeup('complete')}>确认完成补测</button></>}
  {requests.length>0&&<ul className="record-list">{requests.map(r=><li key={r.id}><p>{r.targetMonth} · {r.assessmentId?'已完成':makeupLabels[r.status]??r.status}{r.rejectReason&&' · '+r.rejectReason}</p>{r.assessmentId&&<div className="actions"><a href={'/reports/'+r.assessmentId}>查看报告</a></div>}</li>)}</ul>}
 </section></>
}
