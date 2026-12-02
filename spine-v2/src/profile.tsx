import { useState, type FormEvent } from 'react'
import { api, message } from './http'

const groups={child:'儿童（3–12 岁）',teen:'青少年（参考 13–18 岁）',youth:'青年（参考 19–25 岁）'} as const
type Group=keyof typeof groups
export type Profile=Record<string,string|number|boolean|null|undefined>
type Q={key:string,title:string,options:string[],multi?:boolean,other?:boolean}
const q=(key:string,title:string,options:string[],multi=false,other=false):Q=>({key,title,options,multi,other})
const young=[
  q('isRapidGrowth','是否正处于快速生长期？',['是','否','不确定']),
  q('spineIssues','医生是否曾提示脊柱或体态问题？',['无','脊柱侧弯','含胸驼背','高低肩','扁平足','其他'],true),
  q('screenTimeChild','每日使用电子屏幕的时间',['<1 小时','1-2 小时','≥2 小时']),
  q('exerciseFreqChild','每周中高强度体育活动',['<1 次','1-2 次','3-4 次','≥5 次']),
  q('dailyPosture','日常姿势或行为',['坐姿容易歪斜','写字/看书时低头明显','单肩背书包','经常趴着或躺着使用电子设备','无以上情况'],true)
]
const older=[
  q('occupation','职业或学业阶段',['本科生','研究生','职场人员','自由职业者','其他'],false,true),
  q('exerciseHabit','是否经常锻炼？',['是','否','偶尔']),
  q('exerciseWeekly','每周中高强度运动频次',['＜1 次','1–2 次','3–4 次','≥5 次']),
  q('sittingHoursYouth','每日久坐时长',['＜4 小时','4–6 小时','6–8 小时','≥8 小时']),
  q('screenTimeYouth','每日使用电子屏幕的时间',['＜2 小时','2–4 小时','4–6 小时','≥6 小时']),
  q('badPostureHabits','不良体态习惯',['长时间低头','低头看手机','长时间坐姿不正','长时间保持同一姿势工作（伏案或站立）','单肩背包','无以上情况'],true),
  q('spinePostureIssues','脊柱或体态问题',['无','脊柱侧弯','含胸/驼背','高低肩','腰部不适','颈部/肩部疼痛','其他'],true),
  q('chronicPain','长期不适或疼痛',['无','颈部疼痛','腰背痛','膝盖/关节痛','肩膀僵硬','下背部僵硬','其他'],true,true),
  q('postureCorrection','进行过的体态调整',['无','姿势训练','瑜伽/普拉提','按摩或理疗','健身训练','其他'],true,true),
  q('postureEducation','是否参与过相关教育或培训？',['是','否'])
]
const year=new Date().getFullYear()
const exclusive=(s:string)=>s==='无'||s==='无以上情况'
const selected=(v:Profile[string])=>String(v??'').split(/[,，]/).map(v=>v.trim()).filter(Boolean)
export function ProfileForm({initial}:{initial:Profile|null}) {
  const raw=initial?.ageGroup??initial?.age_group
  const start=raw==='child'||raw==='teen'||raw==='youth'?raw:'youth'
  const [group,setGroup]=useState<Group>(start)
  const [form,setForm]=useState<Profile>(initial??{})
  const [step,setStep]=useState(1),[busy,setBusy]=useState(false),[error,setError]=useState('')
  const set=(key:string,val:Profile[string])=>setForm(p=>({...p,[key]:val}))
  const questions=group==='child'?young:older
  const changing=group!==start
  const text=(key:string)=>String(form[key]??'')
  const gender=text('gender')==='male'?'男':text('gender')==='female'?'女':text('gender')
  const questionsBlock=(section:Q[])=>section.map(item=>{
    const raw=selected(form[item.key]), custom=item.other?raw.filter(v=>!item.options.includes(v)):[]
    const current=raw.map(v=>custom.includes(v)?'其他':v)
    const hasOther=!!item.other&&current.includes('其他')
    function update(value:string,checked:boolean) {
      const next=!item.multi ? [value] : !checked ? current.filter(v=>v!==value) : exclusive(value) ? [value] : [...current.filter(v=>!exclusive(v)),value]
      set(item.key,next.join(','))
    }
    return <fieldset key={item.key}><legend>{item.title}</legend>
      {item.multi?<div className="choices">{item.options.map(v=><label className="check" key={v}><input type="checkbox" checked={current.includes(v)} onChange={e=>update(v,e.target.checked)}/>{v}</label>)}</div>
        :<select aria-label={item.title} required value={current[0]??''} onChange={e=>update(e.target.value,true)}><option value="">请选择</option>{item.options.map(v=><option key={v}>{v}</option>)}</select>}
      {hasOther&&<label>其他说明：{item.title}<input required maxLength={90} value={text(item.key+'Other')||custom[0]||''} onChange={e=>set(item.key+'Other',e.target.value)}/></label>}
    </fieldset>
  })
  async function submit(e:FormEvent) {
    e.preventDefault();setError('')
    if(step===1){setStep(2);return}
    const missing=questions.find(q=>!selected(form[q.key]).length)
    if(missing){setError('请回答：'+missing.title);return}
    setBusy(true)
    const body:Record<string,unknown>={ageGroup:group,gender,height:Number(form.height),weight:Number(form.weight),consentAgreed:true}
    if(group==='child')body.birthYear=Number(form.birthYear??form.birth_year)
    else body.age=Number(form.age)
    for(const q of questions){
      const vals=selected(form[q.key]).map(v=>v==='其他'&&q.other ? String(form[q.key+'Other']??'').trim() : v).filter(Boolean)
      body[q.key]=q.multi?vals:vals[0]
    }
    if(group!=='child')body.spineIssues=body.spinePostureIssues
    try{await api('/profile',body,initial?'PUT':'POST');location.assign('/dashboard')}catch(e){setError(message(e));setBusy(false)}
  }
  return <section className="panel narrow">
    <p className="eyebrow">健康档案 · 第 {step} 步 / 共 2 步</p><h1>{initial?'编辑健康档案':'填写健康档案'}</h1>
    <p>按年龄填写相应问卷。档案只有本人登录后可以查看。</p>
    <form onSubmit={submit}>
      {error&&<p role="alert">{error}</p>}
      {step===1?<><label>年龄组<select value={group} onChange={e=>setGroup(e.target.value as Group)}>{Object.entries(groups).map(([value,label])=><option value={value} key={value}>{label}</option>)}</select></label>
      <div className="grid">
        <label>性别<select value={gender} required onChange={e=>set('gender',e.target.value)}><option value="">请选择</option><option value="男">男</option><option value="女">女</option></select></label>
        {group==='child'?<label>出生年份<select required value={text('birthYear')||text('birth_year')} onChange={e=>set('birthYear',e.target.value)}><option value="">请选择</option>{Array.from({length:10},(_,i)=>year-12+i).map(y=><option key={y}>{y}</option>)}</select></label>:<label>年龄（岁）<input type="number" required min={1} max={120} value={changing&&form.age===initial?.age?'':text('age')} onChange={e=>set('age',e.target.value)}/></label>}
        <label>身高（cm）<input required type="number" step=".1" min="30" max="260" value={text('height')} onChange={e=>set('height',e.target.value)}/></label>
        <label>体重（kg）<input required type="number" step=".1" min="2" max="500" value={text('weight')} onChange={e=>set('weight',e.target.value)}/></label>
      </div><button>下一步</button></>:<>
        {questionsBlock(questions)}
        <label className="check"><input type="checkbox" required defaultChecked={!!(initial?.consentAgreed??initial?.consent_agreed)}/>我同意保存上述健康档案信息用于本平台的体态管理。</label>
        <div className="actions"><button type="button" className="secondary" onClick={()=>{setStep(1);setError('')}}>返回上一步</button><button disabled={busy}>{busy?'正在保存…':'保存档案'}</button></div>
      </>}
    </form>
  </section>
}
