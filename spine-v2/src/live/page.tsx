import { Video } from 'lucide-react'
import { useEffect, useRef, useState } from 'react'
import { openCamera } from './camera'
import { analyzeFrame, summarizeBalance, summarizeRepetitions, MAX_OBSERVATION_GAP_MS, type PoseFrame } from './metrics'
import { api, message } from '../http'

type Side='left'|'right'
type Joint='knee'|'hip'|'elbow'
type Exercise='squat'|'balance'|'general'
type Capture={value:number;timeMs:number}
type Summary={maxDisplacement:number;pathLength:number;samples:number}
type Repeat={min:number;max:number;samples:number}
const validRepeats=(segments:PoseFrame[][],selected:Parameters<typeof summarizeRepetitions>[1])=>summarizeRepetitions(segments,selected).filter((r,i):r is Repeat=>r.min!==null&&r.max!==null&&r.samples>=3&&r.samples>=segments[i].length/2)
type Training={
 id:string;createdAt:string;exercise:Exercise;reportId:string|null;side:Side;joint:Joint;before:Capture;after:Capture;
 delta:number;unit:'deg';metricVersion:string;sampleCount:number;observedMs:number;totalMs:number;
 balance?:Summary;repetitions?:Repeat[];balanceCondition?:{support:Side;vision:'open'|'closed'}
}
const exerciseLabels={squat:'深蹲练习',balance:'单腿站立',general:'通用关节练习'}
const sideLabel={left:'左侧',right:'右侧'}
const jointLabel={knee:'膝',hip:'髋',elbow:'肘'}
const format=(x:number)=>new Intl.NumberFormat('zh-CN',{maximumFractionDigits:1}).format(x)
const signed=(x:number)=>(x>0?'+':'')+format(x)
const localDate=(s:string)=>new Date(s).toLocaleString('zh-CN',{hour12:false})
const metricTitle=(side:Side,joint:Joint)=>sideLabel[side]+jointLabel[joint]+'角'
const maxFrames=18_000
const maxFrameGapMs=MAX_OBSERVATION_GAP_MS
const profile=(side:Side,joint:Joint)=>(side+({knee:'Knee',hip:'Hip',elbow:'Elbow'}[joint])) as 'leftKnee'|'rightKnee'|'leftHip'|'rightHip'|'leftElbow'|'rightElbow'

function Spark({values,label,min=0,max=180}:{values:(number|null)[];label:string;min?:number;max?:number}){
 let link=false
 let path=''
 for(let i=0;i<values.length;i++){
  const v=values[i]
  if(v===null){link=false;continue}
  const x=(i/Math.max(1,values.length-1))*300,y=78-(v-min)/Math.max(.01,max-min)*72
  path+=(link?' L':' M')+x.toFixed(2)+' '+y.toFixed(2)
  link=true
 }
 return path?<svg className="live-chart" role="img" aria-label={label} viewBox="0 0 300 84" preserveAspectRatio="none"><path d="M0 78H300 M0 6H300" stroke="var(--chart-grid)" fill="none"/><path d={path} fill="none" stroke="var(--blue)" strokeWidth="2" vectorEffect="non-scaling-stroke"/></svg>:<p className="muted">当前没有可绘制的有效数据。</p>
}

export function LiveCameraPage(){
 const query=new URLSearchParams(location.search)
 const reportId=query.get('reportId')||undefined
 const [exercise,setExercise]=useState<Exercise>('squat'),[side,setSide]=useState<Side>('left'),[joint,setJoint]=useState<Joint>('knee')
 const [support,setSupport]=useState<Side>('left'),[vision,setVision]=useState<'open'|'closed'>('open')
 const [running,setRunning]=useState(false),[cameraStatus,setCameraStatus]=useState('摄像头未开启'),[frame,setFrame]=useState<PoseFrame|null>(null)
 const [before,setBefore]=useState<Capture|null>(null),[after,setAfter]=useState<Capture|null>(null)
 const [marked,setMarked]=useState<number|null>(null),[segments,setSegments]=useState<PoseFrame[][]>([]),[busy,setBusy]=useState(false),[error,setError]=useState('')
 const feed=useRef<PoseFrame[]>([]),fresh=useRef(0),last=useRef<PoseFrame|null>(null),uiTick=useRef(0), request=useRef('')
 const video=useRef<HTMLVideoElement>(null),canvas=useRef<HTMLCanvasElement>(null)
 const shoulders=useRef<SVGSVGElement>(null)
 const session=useRef<ReturnType<typeof openCamera>|null>(null)
 function end(){
  const handle=session.current
  session.current=null
  handle?.stop()
  last.current=null;fresh.current=0;setRunning(false);setFrame(null);setCameraStatus('摄像头已停止')
 }
 useEffect(()=>{
  const onHidden=()=>{if(document.hidden)end()}
  window.addEventListener('pagehide',end)
  document.addEventListener('visibilitychange',onHidden)
  return()=>{window.removeEventListener('pagehide',end);document.removeEventListener('visibilitychange',onHidden);session.current?.stop();session.current=null}
 },[])
 useEffect(()=>{
  if(!running)return
  const timer=window.setInterval(()=>{if(performance.now()-fresh.current>700)setFrame(null)},250)
  return()=>window.clearInterval(timer)
 },[running])
 const derived=frame?analyzeFrame(frame):null,selected=profile(side,joint)
 const balance=exercise==='balance'?summarizeBalance(feed.current):null
 const repeats=validRepeats(segments,selected)
 const timing=()=>{
  const arr=feed.current
  let sampleCount=0,observedMs=0,previousTime:number|null=null
  for(const f of arr){
   const v=analyzeFrame(f).angles[selected]
   if(v===null){previousTime=null;continue}
   sampleCount++
   if(previousTime!==null&&f.timeMs-previousTime<=maxFrameGapMs)observedMs+=Math.max(0,f.timeMs-previousTime)
   previousTime=f.timeMs
  }
  const totalMs=Math.max(0,Math.round((arr.at(-1)?.timeMs??0)-(arr[0]?.timeMs??0)))
  return {sampleCount,observedMs:Math.min(totalMs,Math.round(observedMs)),totalMs}
 }
 function start(){
  if(!video.current||!canvas.current||session.current)return
  setError('');setCameraStatus('正在请求摄像头权限…');setRunning(true)
  feed.current=[];setSegments([]);setMarked(null);setBefore(null);setAfter(null);request.current='';last.current=null;fresh.current=0
  let handle:ReturnType<typeof openCamera>|undefined
  handle=openCamera(video.current,canvas.current,{
   onFrame(f){
    if(!handle||session.current!==handle)return
    last.current=f;fresh.current=performance.now()
    if(feed.current.length>=maxFrames){
     end();setError('本次采集已达到上限，请保存或开始新的练习。');return
    }
    feed.current.push(f)
    if(fresh.current-uiTick.current>=100){uiTick.current=fresh.current;setFrame(f)}
   },
   onStatus(status,detail){
    if(!handle||session.current!==handle)return
    if(status==='error'){end();setError(detail??'摄像头识别失败，请重试。');return}
    setCameraStatus(detail??({opening:'正在请求摄像头权限…','loading-model':'正在加载视频姿态模型…','waiting-pose':'等待有效姿态','active':'正在采集有效姿态','stopped':'摄像头已停止'})[status])
   }
  },shoulders.current)
  session.current=handle
  void handle.ready.catch(e=>{if(session.current===handle){end();setError(message(e))}})
 }
 function capture(which:'before'|'after'){
  setError('')
  const f=last.current
  if(!f||performance.now()-fresh.current>700){setError('没有及时收到有效姿态，请对准镜头后重试。');return}
  const v=analyzeFrame(f).angles[selected]
  if(v===null){setError(metricTitle(side,joint)+'暂不可测，请让相关关节清晰入镜。');return}
  if(which==='after'&&(!before||f.timeMs<=before.timeMs)){setError('请先抓取前测，再等待新的有效帧抓取后测。');return}
  if(which==='before'){setBefore({value:v,timeMs:f.timeMs});setAfter(null)}else setAfter({value:v,timeMs:f.timeMs})
  request.current=''
 }
 function markRange(){
  if(!running)return
  if(marked===null){setMarked(feed.current.length);return}
  const points=feed.current.slice(marked)
  setMarked(null)
  if(!validRepeats([points],selected).length){setError('本次标记的有效样本不足，没有计入稳定性比较。');return}
  setSegments(p=>[...p,points].slice(0,25));setError('')
 }
 async function save(){
  if(!before||!after||busy)return
  setBusy(true);setError('')
  request.current ||= crypto.randomUUID()
  const snapshot=timing()
  const summary=balance&&balance.samples>=2?{maxDisplacement:balance.maxDisplacement,pathLength:balance.pathLength,samples:balance.samples}:undefined
  end()
  try{
   const result=await api<{id:string}>('/live/trainings',{requestId:request.current,...snapshot,exercise,side,joint,reportId,before,after,balance:summary,repetitions:repeats.length?repeats:undefined,balanceCondition:exercise==='balance'?{support,vision}:undefined})
   location.assign('/coach/realtime/records/'+encodeURIComponent(result.id))
  }catch(e){setError(message(e)+'。可重试保存；不会重复创建记录。');setBusy(false)}
 }
 const liveSeries:(number|null)[]=[], xSeries:(number|null)[]=[], ySeries:(number|null)[]=[]
 const plotFrames=feed.current.slice(-110)
 for(let i=0;i<plotFrames.length;i++){
  if(i&&plotFrames[i].timeMs-plotFrames[i-1].timeMs>maxFrameGapMs){liveSeries.push(null);xSeries.push(null);ySeries.push(null)}
  const m=analyzeFrame(plotFrames[i]),p=m.joints[selected]
  liveSeries.push(m.angles[selected]);xSeries.push(p?.x??null);ySeries.push(p?.y??null)
 }
 const origin=balance?.trajectory.find(p=>p!==null)
 const progress=timing()
 const locked=running||!!before||!!after||busy
 return <>
  <section className="hero compact"><p className="eyebrow">数字教练 · 摄像头</p><h1>实时动作分析</h1>
   <p>手动选择练习，系统不识别动作名称。画面留在浏览器；只保存同侧前后角度及必要统计，不计入照片评分、普通打卡、积分或四周预测。</p>
   <div className="actions"><a href="/coach">回数字教练</a><a href="/coach/realtime/records">查看本人实时训练</a>{reportId&&<a href={'/reports/'+encodeURIComponent(reportId)}>查看关联报告</a>}</div>
  </section>
  <section className="panel">
   <div className="grid three"><label>本次练习<select disabled={locked} value={exercise} onChange={e=>setExercise(e.target.value as Exercise)}>{Object.entries(exerciseLabels).map(([k,v])=><option key={k} value={k}>{v}</option>)}</select></label>
    <label>测量侧<select disabled={locked} value={side} onChange={e=>setSide(e.target.value as Side)}><option value="left">左侧</option><option value="right">右侧</option></select></label>
    <label>对比关节<select disabled={locked} value={joint} onChange={e=>setJoint(e.target.value as Joint)}>{Object.entries(jointLabel).map(([k,v])=><option key={k} value={k}>{v}</option>)}</select></label></div>
   {exercise==='balance'&&<><div className="grid">
    <label>支撑侧（自行选择）<select disabled={locked} value={support} onChange={e=>setSupport(e.target.value as Side)}><option value="left">左脚</option><option value="right">右脚</option></select></label>
    <label>视觉条件（自行选择）<select disabled={locked} value={vision} onChange={e=>setVision(e.target.value as 'open'|'closed')}><option value="open">睁眼</option><option value="closed">闭眼</option></select></label></div><p className="muted">系统只测可见画面，不判定站稳。练习时请确保环境安全；无法安全站立时不要尝试。</p></>}
   <div className="capture-layout">
    <div className="camera-box">
      <video ref={video} playsInline autoPlay muted aria-label="实时摄像头预览"/>
      <canvas ref={canvas} aria-hidden="true"/>
      <svg ref={shoulders} className="shoulder-overlay" viewBox="0 0 1 1" preserveAspectRatio="xMidYMid meet" aria-hidden="true">
        {(['left','right'] as const).map(side=><g key={side} data-shoulder={side} visibility="hidden">
          <circle r="8" fill="#e62353" stroke="#271224" strokeWidth="1.5"/>
          <path d="M-4.5 0H4.5 M0 -4.5V4.5" stroke="white" strokeWidth="1.5" strokeLinecap="round"/>
        </g>)}
      </svg>
      {!running&&<div className="camera-idle" role="status"><Video aria-hidden="true"/>{cameraStatus}</div>}
    </div>
    <section className="capture-actions">
      <h2>前后测对比</h2>
      {running&&<><p role="status">{cameraStatus}</p><p className="muted">红色十字中心为模型估计的肩点；看不清的肩点不标记。</p></>}
      {error&&<p role="alert">{error}</p>}
      <div className="actions"><button disabled={running||busy} onClick={start}>{before||after?'重新采集并清空前后测':'开启摄像头'}</button><button disabled={!running} className="secondary" onClick={end}>停止摄像头</button></div>
      <p className="current-angle">{metricTitle(side,joint)} · {derived?.angles[selected]==null?'暂不可测':format(derived.angles[selected]!)+'°'}</p>
      <div className="actions"><button disabled={!running||busy} onClick={()=>capture('before')}>抓取前测</button><button disabled={!running||!before||busy} className="secondary" onClick={()=>capture('after')}>抓取后测</button></div>
      <p>{metricTitle(side,joint)}：前测 {before?format(before.value)+'°':'未抓取'} · 后测 {after?format(after.value)+'°':'未抓取'}{before&&after?' · 后测减前测 '+signed(after.value-before.value)+'°':''}</p>
      <p className="muted">角度变化只表示两次观测不同，不等于动作改善。</p>
      <div className="actions"><button disabled={!before||!after||busy} onClick={save}>{busy?'正在保存…':'保存实时训练'}</button></div>
    </section>
   </div>
   <h2>实时姿态控制和关节点轨迹</h2>
   <p className="muted">画面坐标的二维角度，不能代替临床三维测量。遮挡的关节单独显示不可测。</p>
   <div className="live-metrics">{(['left','right'] as Side[]).flatMap(s=>(['knee','hip','elbow'] as Joint[]).map(j=>{
     const v=derived?.angles[profile(s,j)]??null
     return <p key={s+j}><strong>{metricTitle(s,j)}</strong><small>{v===null?'暂不可测':format(v)+'°'}</small></p>
   }))}</div>
   <p>肩高度差：{derived?.shoulderHeightDiff==null?'暂不可测':format(derived.shoulderHeightDiff*100)+'% 画面高'} · 髋高度差：{derived?.hipHeightDiff==null?'暂不可测':format(derived.hipHeightDiff*100)+'% 画面高'}</p>
   <Spark values={liveSeries} label={metricTitle(side,joint)+'采样随时间变化'}/>
   <details><summary>查看所选关节点坐标</summary><p>横向 X 和纵向 Y 为画面比例（0–1，起点为左上角），最近 110 帧。</p><p>横向 X</p><Spark values={xSeries} label="所选关节点横坐标" max={1}/><p>纵向 Y</p><Spark values={ySeries} label="所选关节点纵坐标" max={1}/></details>
   <p className="muted">当前累计 {(progress.totalMs/1000).toFixed(1)} 秒 · 指定关节有效观测 {(progress.observedMs/1000).toFixed(1)} 秒</p>
   {balance&&<section><h3>双髋中点晃动轨迹</h3><p>起点为首个可见双髋中点，使用画面归一化单位，不是物理重心位移。有效观测 {format(balance.observedMs/1000)} 秒，不能解读为站稳时长。</p>
     <div className="balance-plot">{balance.samples>=2&&origin?<><svg viewBox="-1 -1 2 2" role="img" aria-label="双髋中点归一化轨迹"><path d="M-1 0H1 M0 -1V1" stroke="var(--chart-grid)" strokeWidth=".006"/><path fill="none" stroke="var(--blue)" strokeWidth=".012" d={balance.trajectory.map((p,i,a)=>p?(i&&a[i-1]?'L':'M')+(p.x-origin.x)+' '+(p.y-origin.y):'').join(' ')}/></svg><p>最远移动：{balance.maxDisplacement.toFixed(4)}；轨迹长度：{balance.pathLength.toFixed(4)}</p></>:<p>本次没有足够的双髋观测。</p>}</div></section>}
   <h2>重复动作稳定性</h2>
   <p>可手动标记每段动作。以每段的角度活动范围作比较，每段至少 3 个有效样本，且有效样本占一半以上。至少两段才比较。</p>
   <button disabled={!running||busy||segments.length>=25} className="secondary" onClick={markRange}>{marked===null?'标记开始一段':'结束本段动作'}</button>
   {repeats.length>0&&<ul>{repeats.map((r,i)=><li key={i}>第 {i+1} 段：活动范围 {format(r.max-r.min)}°（{r.samples} 个有效样本）</li>)}</ul>}
   {repeats.length>=2&&<p>各段活动范围最大差：{format(Math.max(...repeats.map(r=>r.max-r.min))-Math.min(...repeats.map(r=>r.max-r.min)))}°</p>}
  </section>
 </>
}

export function LiveRecordsPage({id}:{id?:string}){
 const [record,setRecord]=useState<Training>(),[rows,setRows]=useState<Training[]>(),[error,setError]=useState(''),[reference,setReference]=useState('')
 useEffect(()=>{
  let active=true
  async function load(){
   try{
    if(id){
     const {data}=await api<{data:Training}>('/live/trainings/'+encodeURIComponent(id))
     if(active)setRecord(data)
     const params=new URLSearchParams({exercise:data.exercise,side:data.side,joint:data.joint,metricVersion:data.metricVersion,limit:'60'})
     const results=await api<{data:Training[]}>('/live/trainings?'+params)
     if(active)setRows(results.data.filter(x=>x.id!==id))
    }else{
     const {data}=await api<{data:Training[]}>('/live/trainings')
     if(active)setRows(data)
    }
   }catch(e){if(active)setError(message(e))}
  }
  void load()
  return()=>{active=false}
 },[id])
 const selected=rows?.find(x=>x.id===reference)
 const trend=record?[...(rows??[]),record].sort((a,b)=>a.createdAt.localeCompare(b.createdAt)):[]
 return <section className="panel"><p className="eyebrow">数字教练 · 本人记录</p><h1>{id?'实时训练记录':'实时训练历史'}</h1>
  <div className="actions"><a href="/coach/realtime">开始新的实时分析</a>{id&&<a href="/coach/realtime/records">全部本人记录</a>}</div>
  {error&&<p role="alert">{error}</p>}{!rows&&!error&&<p role="status">正在打开…</p>}
  {!id&&rows&&(!rows.length?<p>还没有记录。完成首次有效练习后，这里会显示真实结果。</p>:<ul className="record-list">{rows.map(r=><li key={r.id}><a href={'/coach/realtime/records/'+r.id}>{exerciseLabels[r.exercise]} · {metricTitle(r.side,r.joint)} · {localDate(r.createdAt)}<small>{r.id}</small></a></li>)}</ul>)}
  {record&&<>
   <p>记录 ID：<code>{record.id}</code></p><p>{exerciseLabels[record.exercise]} · {localDate(record.createdAt)} · 指标版本 {record.metricVersion}</p>
   <p>{metricTitle(record.side,record.joint)}：前测 {format(record.before.value)}°，后测 {format(record.after.value)}°，相差 {signed(record.delta)}°。</p>
   <p>{record.sampleCount} 个有效样本 · 采集跨度 {format(record.totalMs/1000)} 秒 · 有效观测 {format(record.observedMs/1000)} 秒</p>
   {record.reportId&&<div className="actions"><a href={'/reports/'+record.reportId}>查看来源报告</a></div>}
   {record.balance&&<p>双髋中点：最远 {record.balance.maxDisplacement.toFixed(4)}，轨迹长度 {record.balance.pathLength.toFixed(4)}（画面归一化，不是实际位移）。{record.balanceCondition&&'练习条件：'+sideLabel[record.balanceCondition.support]+'支撑、'+(record.balanceCondition.vision==='open'?'睁眼':'闭眼')+'，由本人选择。'}</p>}
   {record.repetitions?.length ? <ul>{record.repetitions.map((r,i)=><li key={i}>第 {i+1} 段（手动标记）：活动范围 {format(r.max-r.min)}°</li>)}</ul>:null}
   <h2>相对历史记录的反馈</h2>
   {rows&&rows.length===0&&<p>没有可比历史，这是当前指标的首次记录。</p>}
   {!!rows?.length&&<label>选择本人记录作为参照<select value={reference} onChange={e=>setReference(e.target.value)}><option value="">选择参照记录</option>{rows.map(r=><option key={r.id} value={r.id}>{localDate(r.createdAt)} · {format(r.after.value)}° · {r.id.slice(0,8)}</option>)}</select></label>}
   {selected&&<><p>{metricTitle(record.side,record.joint)}后测相比 {localDate(selected.createdAt)} 的参照记录变化 {signed(record.after.value-selected.after.value)}°。本对比仅展示个人历史变化，不判断动作是否达标。</p><div className="actions"><a href={'/coach/realtime/records/'+selected.id}>查看参照记录</a></div></>}
   <h2>再练习趋势</h2><p>只比较同一练习、侧别、关节和指标版本的本人后测角度。</p>
   {trend.length>1&&<Spark values={trend.map(r=>r.after.value)} label="本人历次后测角度"/>}
   <ol>{trend.map(r=><li key={r.id}><a href={'/coach/realtime/records/'+r.id}>{localDate(r.createdAt)}：{format(r.after.value)}°</a></li>)}</ol>
  </>}
 </section>
}
