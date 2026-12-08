import { useEffect, useRef, useState, type FormEvent } from 'react'
import { CloudUpload, ImagePlus, LockKeyhole, ScanLine } from 'lucide-react'
import { api, message } from './http'
import { reportChanges, reportMetrics, suggestionLines } from './report-format'
import type { View, PostureAnalysis } from './photo/scoring'
import type { analyzePhotos } from './photo'

type Report={id:string;overall_score:number;assessment_kind?:'regular'|'import';keypoints_data:string|null;risk_level:'low'|'medium'|'high';created_at:string;analysis_json:string|null;views_json:string|null;algorithm_version:string|null;device_profile:string|null;ai_suggestions:string|null;head_forward_angle:number|null;shoulder_level_diff:number|null;spine_curvature:number|null;pelvis_tilt:number|null}
const viewLabels={front:'正面',side:'侧面',back:'背面'}
const risk={low:'低风险',medium:'中风险',high:'高风险'}
const date=(s:string)=>new Date(s).toLocaleString('zh-CN',{hour12:false})
const parse=<T,>(s:string|null):T|null=>{try{return s?JSON.parse(s):null}catch{return null}}

function PhotoSlot({label,file,disabled,onSelect}:{
  label:string; file?:File; disabled:boolean; onSelect:(file?:File)=>void
}) {
  const [preview,setPreview]=useState('')
  useEffect(()=>{
    if(!file) { setPreview(''); return }
    const url=URL.createObjectURL(file)
    setPreview(url)
    return ()=>URL.revokeObjectURL(url)
  },[file])
  return <label className="upload">
    {preview&&file?<img src={preview} alt="" onError={()=>setPreview('')}/>:<ImagePlus aria-hidden="true"/>}
    <strong>{label}</strong>
    <span><CloudUpload aria-hidden="true"/>{file?'更换照片':'选择照片'}</span>
    {file&&<small title={file.name}>{file.name}</small>}
    <input type="file" aria-label={label} accept="image/*" required disabled={disabled}
      onChange={e=>onSelect(e.target.files?.[0])}/>
  </label>
}

export function NewReport() {
  const [files,setFiles]=useState<Partial<Record<View,File>>>({})
  const [allowed,setAllowed]=useState(false),[wait,setWait]=useState(''),[error,setError]=useState('')
  const [result,setResult]=useState<Awaited<ReturnType<typeof analyzePhotos>>>()
  const request=useRef('')
  function setFile(view:View,file:File|undefined){setFiles(p=>({...p,[view]:file}));setResult(undefined);setError('');request.current=''}
  async function save(e:FormEvent){
    e.preventDefault()
    if(!allowed||!files.front||!files.side||!files.back||wait)return
    setError('')
    try{
      let r=result
      if(!r){
        setWait('正在识别照片…')
        const {analyzePhotos}=await import('./photo')
        r=await analyzePhotos(files as Record<View,File>)
        setResult(r)
      }
      if(!r.saveable){setError(r.error??'未获得有效检测，未保存。请核对人物是否清晰入镜并重新选择照片。');return}
      request.current ||= crypto.randomUUID()
      setWait('正在生成建议并保存报告…')
      const saved=await api<{id:string}>('/assessments',{requestId:request.current,deviceProfile:r.deviceProfile,landmarks:r.landmarks})
      location.assign('/reports/'+encodeURIComponent(saved.id))
    }catch(e){setError(message(e)+'。若是网络中断，可直接重试，不会重复创建报告。')}finally{setWait('')}
  }
  return <section className="panel photo-panel">
    <h1>三视角照片检测</h1>
    <p>请选择同一人的正面、侧面和背面照片，确保光线充足、全身清晰入镜。</p>
    <form onSubmit={save}>
      <div className="grid three">{(Object.keys(viewLabels) as View[]).map(view=>
        <PhotoSlot key={view} label={viewLabels[view]+'照片'} file={files[view]} disabled={!!wait} onSelect={file=>setFile(view,file)}/>
      )}</div>
      <p className="privacy-note"><LockKeyhole aria-hidden="true"/>照片只在浏览器内识别。保存时发送关键点和设备配置，报告不保存原始关键点。启用 DeepSeek 后，生成建议仅发送派生指标，不发送身份、原图或坐标。</p>
      <label className="check"><input type="checkbox" required disabled={!!wait} checked={allowed} onChange={e=>setAllowed(e.target.checked)}/>我同意处理关键点并保存本人检测报告。</label>
      {result&&<p className="muted">{(Object.keys(viewLabels) as View[]).map(v=>viewLabels[v]+'：'+(result.viewStatus[v]?'识别成功':'未识别到有效姿态')).join(' · ')}</p>}
      {wait&&<p role="status">{wait}</p>}{error&&<p role="alert">{error}</p>}
      <button disabled={!!wait}><ScanLine aria-hidden="true"/>{result?.saveable?'重试保存':'开始识别并保存'}</button>
    </form>
  </section>
}
export function ReportHistory() {
  const [result,setResult]=useState<{data:Report[],total:number}>(),[error,setError]=useState(''),[page,setPage]=useState(0)
  useEffect(()=>{let active=true;setError('');setResult(undefined);api<{data:Report[],total:number}>('/assessments/history?offset='+20*page).then(v=>{if(active)setResult(v)},e=>{if(active)setError(message(e))});return()=>{active=false}},[page])
  return <section className="panel"><p className="eyebrow">检测档案</p><h1>历史报告</h1>
    {error&&<p role="alert">{error}</p>}{!result&&!error&&<p role="status">加载报告…</p>}
    {result?.total===0&&<div><p>目前还没有报告。完成一次体态检测后，报告会显示在这里。</p><div className="actions"><a href="/assessments/new">开始第一次检测</a></div></div>}
    {result&&<ul className="record-list">{result.data.map(r=><li key={r.id}><a href={'/reports/'+r.id}><strong>{r.overall_score} 分</strong> · {risk[r.risk_level]} · {date(r.created_at)}<small>记录 ID：{r.id}</small></a></li>)}</ul>}
    {result&&result.total>20&&<div className="actions"><button disabled={page===0} onClick={()=>setPage(p=>p-1)}>上一页</button><button disabled={(page+1)*20>=result.total} onClick={()=>setPage(p=>p+1)}>下一页</button></div>}
  </section>
}
type Scope={count:number;from:string|null;to:string|null}
type Prediction={data:{futureForcast:Array<{week:number;score:number;risk:string}>,confidence:number;currentScore:number;currentRisk:string},inputs:{assessments:Scope;exercises:Scope;education:Scope;asOf:string}}
export function ReportDetails({id}:{id:string}) {
  const [history,setHistory]=useState<Report[]>([])
  const [report,setReport]=useState<Report>(),[error,setError]=useState(''),[prediction,setPrediction]=useState<Prediction>(),[predictionError,setPredictionError]=useState(''),[predicting,setPredicting]=useState(false),[share,setShare]=useState(''),[shareStatus,setShareStatus]=useState('')
  useEffect(()=>{let active=true;api<{data:Report}>('/assessments/'+encodeURIComponent(id)).then(x=>{if(active){setReport(x.data);void api<{data:Report[]}>('/assessments/history?limit=10').then(h=>{if(active)setHistory(h.data)},()=>{})}},e=>{if(active)setError(message(e))});return()=>{active=false}},[id])
  if(error)return <section className="panel"><h1>无法打开报告</h1><p role="alert">{error}</p><a href="/reports">返回历史报告</a></section>
  if(!report)return <p role="status">正在打开报告…</p>
  const analysis=parse<PostureAnalysis>(report.analysis_json), views=parse<Record<View,boolean>>(report.views_json)
  const entries=analysis?.items??parse<PostureAnalysis['items']>(report.keypoints_data)
  const items=Array.isArray(entries)?entries.filter(item=>item&&typeof item.name==='string'&&typeof item.value==='number'):[]
  const current=report
  const comparison=reportChanges(report,history)
  const fields=reportMetrics(report)
  async function forecast(){
    setPredicting(true);setPredictionError('')
    try{setPrediction(await api<Prediction>('/predictions/analyze?reportId='+encodeURIComponent(id)))}catch(e){setPredictionError(message(e))}finally{setPredicting(false)}
  }
  async function offerShare(){
    const text='我的体态评分：'+current.overall_score+' 分，'+risk[current.risk_level]+'。'
    const url=location.origin+'/'
    if(navigator.share)try{await navigator.share({title:'脊安守护',text,url});return}catch(e){if(e instanceof DOMException&&e.name==='AbortError')return}
    setShare(text+' '+url);setShareStatus('')
  }
  return <article className="panel">
    <p className="eyebrow">检测结果 · {date(report.created_at)}</p><h1>体态报告</h1>
    <div className="score" data-risk={report.risk_level}><strong>{report.overall_score}</strong> 分 <span>{risk[report.risk_level]}</span></div>
    <p className="muted report-id">记录 ID：<code>{report.id}</code></p>
    {views&&<p>{(Object.keys(viewLabels) as View[]).map(v=>viewLabels[v]+(views[v]?' 已识别':' 未识别')).join(' · ')}</p>}
    {report.assessment_kind==='import'&&<p className="muted">这次报告来自旧库。原记录时间：<code>{report.created_at}</code>。旧库未保存可复原的逐点坐标，无法从报告恢复。</p>}
    {items.length?<><h2>这次检测的结果</h2><ul className="record-list">{items.map((item,i)=><li key={i}><strong>{item.name}</strong> · {typeof item.description==='string'?item.description:''}<small>旧算法项目值：{new Intl.NumberFormat('zh-CN',{maximumFractionDigits:2}).format(item.value)}{typeof item.angle!=='number'?'':' · 角度 '+item.angle+'°'}</small></li>)}</ul></>:null}
    <h2>历史报告指标</h2>
    <p className="muted">以下指标是算法估算值，不等同于标定后的测量结果。</p>
    {fields.length?<dl>{fields.map(x=><div key={x.key} data-level={x.status}><dt>{x.label}</dt><dd>{x.value} {x.unit}</dd><small>{({good:'正常',warning:'需关注',danger:'异常'})[x.status]} · 参考范围 {x.normal}</small></div>)}</dl>:<p>没有可用的历史指标。</p>}
    {comparison.length>0&&<><h2>与近期最早记录对比</h2><ul className="record-list">{comparison.map(x=><li key={x.label}>{x.label}：{x.before} → {x.after} {x.unit}</li>)}</ul></>}
    <h2>体态建议</h2><ul className="suggestions">{suggestionLines(report.ai_suggestions).map((line,i)=><li key={i}>{line}</li>)}</ul>
    <div className="actions"><button type="button" onClick={forecast} disabled={predicting}>{predicting?'正在计算…':'查看四周预测'}</button><button type="button" className="secondary" onClick={offerShare}>分享报告摘要</button><a className="button secondary" href={'/coach?reportId='+encodeURIComponent(id)}>开始训练</a><a href="/reports">返回报告列表</a></div>
    {predictionError&&<p role="alert">{predictionError}</p>}
    {prediction&&<section><h2>未来四周</h2><p>按当前账号在 {date(prediction.inputs.asOf)} 的历史数据计算，并非按这份旧报告的日期重算。</p>
      <ul className="forecast">{prediction.data.futureForcast.map((w,i)=><li key={i}>第 {w.week} 周：<strong>{w.score} 分</strong></li>)}</ul>
      <p className="muted">{(['assessments','exercises','education'] as const).map((k,i)=>{const x=prediction.inputs[k];return ['检测','普通训练','学习'][i]+' '+x.count+' 条'+(x.from&&x.to?'（'+date(x.from)+' 至 '+date(x.to)+'）':'')}).join('；')}</p></section>}
    {share&&<section><h2>分享预览</h2><p>只分享分数、风险摘要和站点首页，不分享报告链接或个人档案。</p><label>可复制的摘要<textarea readOnly value={share}/></label><button type="button" className="secondary" onClick={async()=>{try{await navigator.clipboard.writeText(share);setShareStatus('已复制')}catch{setShareStatus('请手动复制文本')}}}>复制摘要</button><p role="status">{shareStatus}</p></section>}
  </article>
}
