import { useEffect, useRef, useState, type FormEvent } from 'react'
import type { TrainingExercise, TrainingPlan } from './legacy-insights/deepseek'
import { api,message } from './http'

type Content={id:string;title:string;description:string|null;content_type:string;category:string|null;content_body:string|null;duration_minutes:number|null}
type Lesson={id:string;title:string;url:string}
type Progress={content_id:string;content_title:string|null;content_type:string;progress:number;completed:number;duration_seconds:number}
type ProgressResult={data:Progress[];lessons:{content_id:string;lesson_id:string}[];stats:{total_started:number;total_completed:number;total_minutes:number}}
type PlanResult={id:string;reportId:string|null;createdAt:string;problems:string[];plan:TrainingPlan|null;renderable:boolean}
type Recommendations={data:Content[];report:{id:string;created_at:string}|null;problems:string[]}
type ExerciseRecord={id:string;exercise_type:string;exercise_name:string|null;duration_minutes:number;completion_rate:number;created_at:string}
type ExerciseStats={total_exercises:number;total_minutes:number;avg_completion:number;weekly_count:number;type_distribution:{exercise_type:string;count:number}[]}
type Dashboard={assessment:{stats:{total:number;avg_score:number|null;max_score:number|null;min_score:number|null};recent:{id:string;overall_score:number;risk_level:string;created_at:string}[]};exercise:{recent:ExerciseRecord[]};trend:{direction:string;change:number;message:string}}
const labels:Record<string,string>={neck:'颈部前倾',shoulder:'肩膀不平',spine:'脊柱弯曲',pelvis:'骨盆倾斜'}
const contentLabels:Record<string,string>={article:'图文',video:'视频',course:'课程'}
const localDate=(value:string)=>new Date(value).toLocaleString('zh-CN',{hour12:false})
const qp=()=>new URLSearchParams(location.search)
const loadProgress=()=>api<ProgressResult>('/education/my-progress')
const externalVideo=(value:string|null|undefined)=>value&&/^https:\/\/www\.bilibili\.com\/video\/BV[0-9A-Za-z]+\/?$/.test(value)?value:null
const getLessons=(value:string|null):Lesson[]=>{
  try{
    const parsed:unknown=JSON.parse(value??'[]')
    if(!Array.isArray(parsed))return []
    return parsed.filter((item):item is Lesson=>item&&typeof item.id==='string'&&typeof item.title==='string'&&typeof item.url==='string')
  }catch{return []}
}

export function CoachPage({realTimeHref}:{realTimeHref?:string}={}) {
  const q=qp(),reportId=q.get('reportId'),latest=q.get('fromReport')==='1',contentId=q.get('contentId')
  const wanted=q.get('tab')==='learn'?'article':q.get('tab')??'recommend'
  const tab=contentId?'content':['article','video','course','my-progress'].includes(wanted)?wanted:'recommend'
  const [data,setData]=useState<Content[]>([]),[recommended,setRecommended]=useState<Recommendations>()
  const [progress,setProgress]=useState<ProgressResult>(),[plan,setPlan]=useState<PlanResult>()
  const [content,setContent]=useState<Content>(),[selected,setSelected]=useState<TrainingExercise>()
  const [error,setError]=useState(''),[requestError,setRequestError]=useState(''),[loading,setLoading]=useState(true)
  const [busy,setBusy]=useState(''),[status,setStatus]=useState('')
  const exerciseRequest=useRef<string|null>(null)
  const reportQuery=reportId?'?reportId='+encodeURIComponent(reportId):latest?'?latest=1':''
  const context=reportId?{reportId}:latest?{useLatest:true}:{}
  const coachHref=(next:Record<string,string>={})=>{
    const params=new URLSearchParams(next)
    if(reportId)params.set('reportId',reportId)
    if(latest)params.set('fromReport','1')
    return '/coach'+(params.size?'?'+params.toString():'')
  }
  useEffect(()=>{
    let active=true
    async function hydrate(){
      void loadProgress().then(p=>{ if(active)setProgress(p) }).catch(e=>{if(active)setRequestError(message(e))})
      try{
        if(contentId){
          const result=await api<{data:Content}>('/education/contents/'+encodeURIComponent(contentId))
          if(active)setContent(result.data)
        } else if (tab==='recommend') {
          const recommendation=await api<Recommendations>('/coach/recommendations'+reportQuery)
          if(active)setRecommended(recommendation)
          if(active) {
            setBusy('plan')
            void (async()=>{
              try {
                const saved=await api<{data:PlanResult|null}>('/coach/plans/current'+reportQuery)
                if (!active)return
                if(saved.data){setPlan(saved.data);return}
                if(recommendation.report&&recommendation.problems.length){
                  const fresh=await api<{data:PlanResult}>('/coach/plans',context)
                  if(active)setPlan(fresh.data)
                }
              }catch(e){if(active)setRequestError(message(e))}
              finally{if(active)setBusy('')}
            })()
          }
        } else if(tab!=='my-progress') {
          const result=await api<{data:Content[]}>('/education/contents?type='+encodeURIComponent(tab))
          if(active)setData(result.data)
        }
      }catch(e){if(active)setError(message(e))}
      finally{if(active)setLoading(false)}
    }
    void hydrate()
    return()=>{active=false}
  },[contentId,tab,reportQuery])

  async function createPlan(regenerate:boolean) {
    if (busy) return
    setBusy('plan');setRequestError('');setStatus('')
    try {
      const result=await api<{data:PlanResult;cached:boolean}>('/coach/plans',{...context,regenerate})
      setPlan(result.data)
      if(result.data.renderable)setStatus(result.cached?'已打开原训练计划':'训练计划已生成')
    } catch(e) {setRequestError(message(e))}
    finally {setBusy('')}
  }
  function selectExercise(item:TrainingExercise) {
    setSelected(item);exerciseRequest.current=crypto.randomUUID();setStatus('');setRequestError('')
  }
  async function completeExercise(event:FormEvent<HTMLFormElement>) {
    event.preventDefault()
    if(!selected||!exerciseRequest.current||busy)return
    const minutes=Number(new FormData(event.currentTarget).get('minutes'))
    setBusy('exercise');setRequestError('')
    try {
      await api('/exercises',{
        requestId:exerciseRequest.current,
        exercise_type:'posture_correction',exercise_name:selected.name,duration_minutes:minutes,
        completion_rate:100,difficulty_level:'medium',notes:'目标部位: '+selected.targetArea
      })
      setSelected(undefined);exerciseRequest.current=null;setStatus('训练打卡已保存。')
    } catch(e) {setRequestError(message(e))}
    finally {setBusy('')}
  }
  async function completeContent(lesson?:Lesson) {
    if(!content||busy)return
    setBusy(lesson?.id??'content');setRequestError('');setStatus('')
    try {
      if(lesson){
        await api('/education/courses/'+encodeURIComponent(content.id)+'/lessons/'+encodeURIComponent(lesson.id)+'/complete',{})
      }else{
        await api('/education/progress',{content_id:content.id,content_type:content.content_type,content_title:content.title,progress:100,duration_seconds:0})
      }
      setProgress(await loadProgress());setStatus(lesson?'已记录你确认完成的课时。':'已记录你确认完成的内容。')
    }catch(e){setRequestError(message(e))}
    finally{setBusy('')}
  }
  const renderCards=(items:Content[])=>items.length
    ? items.map(item=><article key={item.id} className="panel compact"><p className="eyebrow">{contentLabels[item.content_type]??'学习'}</p>
      <h3>{item.title}</h3><p>{item.description??''}</p><div className="actions"><a href={coachHref({contentId:item.id})} aria-label={`查看${item.title}`}>查看内容</a></div></article>)
    : <p>暂无内容。</p>
  const currentProgress=progress?.data.find(p=>p.content_id===content?.id)
  const planValue=plan?.renderable?plan.plan:null
  const video=externalVideo(content?.content_body)
  const sourceReport=reportId??recommended?.report?.id
  const liveLink=realTimeHref&&sourceReport?realTimeHref+(realTimeHref.includes('?')?'&':'?')+'reportId='+encodeURIComponent(sourceReport):realTimeHref
  return <>
    <section className="hero compact"><p className="eyebrow">报告之外的下一步</p><h1>数字教练</h1>
      <p>按体态记录查看推荐、打开动作说明和记录自己的训练。记录属于你的账户。</p>
      <div className="actions"><a href="/tracking">查看训练追踪</a>{liveLink&&<a className="button" href={liveLink}>实时动作分析</a>}</div></section>
    <section className="panel"><nav className="actions" aria-label="教练分类">
      <a aria-current={tab==='recommend'?'page':undefined} href={coachHref()}>推荐与训练</a>
      <a aria-current={tab==='article'?'page':undefined} href={coachHref({tab:'article'})}>图文教程</a>
      <a aria-current={tab==='video'?'page':undefined} href={coachHref({tab:'video'})}>视频</a>
      <a aria-current={tab==='course'?'page':undefined} href={coachHref({tab:'course'})}>数字课程</a>
      <a aria-current={tab==='my-progress'?'page':undefined} href={coachHref({tab:'my-progress'})}>学习记录</a>
    </nav></section>
    {error&&<section className="panel" role="alert"><p>{error}</p><a href="/coach">回数字教练</a></section>}
    {requestError&&<p className="panel" role="alert">{requestError}</p>}
    {status&&<div className="panel"><p role="status">{status}</p>{status.includes('打卡')&&<div className="actions"><a href="/tracking?tab=exercise">查看打卡</a></div>}</div>}
    {loading&&<p className="panel" role="status">正在读取…</p>}
    {!loading&&!error&&tab==='recommend'&&<>
      <section className="panel">
        <p className="eyebrow">{recommended?.report?'按所选报告':'无指定报告'}</p>
        <h2>体态训练计划</h2>
        {recommended?.report?<><p>训练建议根据 {localDate(recommended.report.created_at)} 的体态报告生成。{recommended.problems.length?'建议关注：'+recommended.problems.map(p=>labels[p]??p).join('、')+'。':'报告未发现需要针对性训练的项目。'}</p><div className="actions"><a href={'/reports/'+encodeURIComponent(recommended.report.id)}>查看来源报告</a></div></>:<><p>当前提供通用训练建议。选择一份自己的体态报告，可以查看针对性建议。</p><div className="actions"><a href="/reports">选择体态报告</a></div></>}
        <div className="actions"><button disabled={!!busy} onClick={()=>void createPlan(!!plan)}>{busy==='plan'?'正在生成…':plan?'重新生成训练计划':'生成训练计划'}</button>
        {plan&&<small>计划编号 {plan.id} · {localDate(plan.createdAt)}</small>}</div>
        {plan&&!plan.renderable&&<p role="alert">训练计划响应不完整，暂不能显示动作。可尝试重新生成。</p>}
        {planValue&&<><h3>{planValue.title}</h3><p>{planValue.summary}</p><p>{planValue.dailyRoutine}</p>
          {planValue.exercises.length?<ul>{planValue.exercises.map((x,i)=><li key={i}><button className="secondary" onClick={()=>selectExercise(x)}>{x.name}</button> <small>{x.duration}</small></li>)}</ul>:<p>计划没有列出具体动作。</p>}
          <details><summary>训练注意事项</summary><ul>{planValue.precautions.map((x,i)=><li key={i}>{x}</li>)}</ul></details></>}
      </section>
      {selected&&<section className="panel" aria-label="动作说明">
        <h2>{selected.name}</h2><p>{selected.description}。目标部位：{selected.targetArea}。</p><p>建议用量：{selected.duration}</p>
        <ol>{selected.steps.map((x,i)=><li key={i}>{x}</li>)}</ol><p><strong>动作要点：</strong>{selected.tips}</p>
        <form onSubmit={completeExercise}>
          <label>实际训练时长（分钟）<input key={selected.name} name="minutes" type="number" min="0" max="1440" step="1" required defaultValue={/\d+/.exec(selected.duration)?.[0]??'5'}/></label>
          <p>预填数字不代表实际分钟数。请填写实际训练时长再打卡；本记录不使用摄像头核验。</p>
          <div className="actions"><button disabled={!!busy}>{busy==='exercise'?'保存中…':'我已完成，保存打卡'}</button><button type="button" className="secondary" disabled={!!busy} onClick={()=>setSelected(undefined)}>关闭动作说明</button></div>
        </form>
      </section>}
      <section className="panel"><h2>为你推荐</h2>{renderCards(recommended?.data??[])}</section>
    </>}
    {!loading&&!error&&!['recommend','content','my-progress'].includes(tab)&&<section className="panel"><h2>{contentLabels[tab]}内容</h2>{renderCards(data)}</section>}
    {!loading&&!error&&tab==='content'&&content&&<section className="panel">
      <a href={coachHref({tab:content.content_type})}>返回{contentLabels[content.content_type]??'学习'}</a>
      <h2>{content.title}</h2><p>{content.description}</p>
      {content.content_type==='article'&&content.content_body?.split(/\n+/).map((p,i)=><p key={i}>{p}</p>)}
      {content.content_type==='video'&&<><p>{video?'视频由第三方平台提供。观看结束后，请在这里确认完成。':'此视频暂不可播放。'}</p>{video&&<div className="actions"><a href={video} target="_blank" rel="noreferrer noopener">在哔哩哔哩观看 ↗</a></div>}</>}
      {content.content_type==='course'?<>
        <p>课程进度：{currentProgress?.progress??0}%。打开链接不计作完成，请在看完后手动确认。</p>
        <ol>{getLessons(content.content_body).map(l=>{
          const url=externalVideo(l.url),done=progress?.lessons.some(p=>p.content_id===content.id&&p.lesson_id===l.id)
          return <li key={l.id}><p>{l.title}{!url&&'（暂不可播放）'}</p><div className="actions">{url&&<a href={url} target="_blank" rel="noreferrer noopener">观看课时 ↗</a>}
            <button className="secondary" disabled={!!busy||done} onClick={()=>void completeContent(l)}>{done?'已确认学完':busy===l.id?'保存中…':'确认学完本课'}</button></div></li>
        })}</ol></>:<button disabled={!!busy||currentProgress?.completed===1} onClick={()=>void completeContent()}>{currentProgress?.completed===1?'已确认学完':busy==='content'?'保存中…':'我已学完，记录进度'}</button>}
    </section>}
    {!loading&&!error&&tab==='my-progress'&&<section className="panel">
      <h2>我的学习记录</h2>{progress?<><p>已记录 {progress.stats.total_started} 项，完成 {progress.stats.total_completed} 项；累计记录时长 {progress.stats.total_minutes} 分钟。</p>
        {progress.data.length?<ul>{progress.data.map(p=><li key={p.content_id}>{p.content_title||p.content_id} · {p.progress}%{p.completed?' · 已完成':''}</li>)}</ul>:<p>还没有学习记录。阅读或观看后可自行确认。</p>}</>:<p>正在读取学习记录…</p>}
    </section>}
  </>
}

export function TrackingPage(){
  const q=qp(),tab=q.get('tab')??'overview'
  const [dashboard,setDashboard]=useState<Dashboard>(),[stats,setStats]=useState<ExerciseStats>(),[progress,setProgress]=useState<ProgressResult>()
  const [records,setRecords]=useState<ExerciseRecord[]>([]),[total,setTotal]=useState(0),[offset,setOffset]=useState(0)
  const [error,setError]=useState(''),[loading,setLoading]=useState(true)
  useEffect(()=>{
    let active=true
    Promise.all([
      api<{data:Dashboard}>('/predictions/dashboard'),
      api<{data:ExerciseStats}>('/exercises/stats'),
      loadProgress(),
      api<{data:ExerciseRecord[];total:number}>('/exercises/history?limit=10&offset='+offset)
    ]).then(([d,s,p,h])=>{
      if(active){setDashboard(d.data);setStats(s.data);setProgress(p);setRecords(h.data);setTotal(h.total);setError('')}
    }).catch(e=>{if(active)setError(message(e))}).finally(()=>{if(active)setLoading(false)})
    return()=>{active=false}
  },[offset])
  const renderExerciseRows=(rows:ExerciseRecord[])=>rows.length?<ul>{rows.map(r=><li key={r.id}>{r.exercise_name||r.exercise_type} · {r.duration_minutes} 分钟 · 自报完成度 {r.completion_rate}% · {localDate(r.created_at)}</li>)}</ul>:<p>还没有普通训练记录。</p>
  return <>
    <section className="hero compact"><p className="eyebrow">训练与学习档案</p><h1>历史追踪</h1><p>照片报告、普通训练与学习进度分别记录。实时训练不参与此处普通训练统计。</p><a href="/coach">回数字教练</a></section>
    <section className="panel"><nav className="actions" aria-label="历史分类">
      <a aria-current={tab==='overview'?'page':undefined} href="/tracking">总览</a>
      <a aria-current={tab==='posture'?'page':undefined} href="/tracking?tab=posture">体态检测</a>
      <a aria-current={tab==='exercise'?'page':undefined} href="/tracking?tab=exercise">普通训练</a>
    </nav></section>
    {error&&<section className="panel" role="alert"><p>{error}</p><button onClick={()=>location.reload()}>重试</button></section>}
    {loading&&<p role="status">正在读取历史…</p>}
    {dashboard&&tab==='overview'&&<section className="panel"><h2>本人的记录</h2>
      <p>{dashboard.assessment.stats.total} 次检测 · {stats?.total_exercises??0} 次训练 · {progress?.stats.total_completed??0} 项学习完成</p>
      <h3>近期打卡</h3>{renderExerciseRows(dashboard.exercise.recent)}<a href="/tracking?tab=exercise">查看全部打卡</a></section>}
    {dashboard&&tab==='posture'&&<section className="panel"><h2>检测追踪</h2>
      <p>全部 {dashboard.assessment.stats.total} 次已保存检测。{dashboard.trend.message}</p>
      {dashboard.assessment.stats.avg_score!==null&&<p>平均分 {dashboard.assessment.stats.avg_score.toFixed(1)}，最低 {dashboard.assessment.stats.min_score}，最高 {dashboard.assessment.stats.max_score}。</p>}
      {dashboard.assessment.recent.length?<ul>{dashboard.assessment.recent.map(r=><li key={r.id}><p>{localDate(r.created_at)} 的体态报告，得分 {r.overall_score} 分。</p><div className="actions"><a href={'/reports/'+encodeURIComponent(r.id)}>查看报告</a></div></li>)}</ul>:<p>暂无检测报告。</p>}<a href="/reports">打开完整报告历史</a></section>}
    {stats&&tab==='exercise'&&<section className="panel"><h2>普通训练记录</h2>
      <p>训练 {stats.total_exercises} 次，累计 {stats.total_minutes} 分钟，平均自报完成度 {stats.avg_completion}%，近七天 {stats.weekly_count} 次。</p>
      {stats.type_distribution.length>0&&<p>分类：{stats.type_distribution.map(x=>(x.exercise_type==='posture_correction'?'体态训练':x.exercise_type)+' '+x.count+' 次').join('、')}</p>}
      {renderExerciseRows(records)}
      {total>10&&<div className="actions"><button className="secondary" disabled={loading||offset===0} onClick={()=>setOffset(x=>Math.max(0,x-10))}>上一页</button><span>{offset+1}–{offset+records.length} / {total}</span><button className="secondary" disabled={loading||offset+10>=total} onClick={()=>setOffset(x=>x+10)}>下一页</button></div>}
    </section>}
  </>
}
