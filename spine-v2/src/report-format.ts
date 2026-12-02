// Only the display projection is preserved here; stored values are not rewritten.
type OldMetrics={head_forward_angle:number|null;shoulder_level_diff:number|null;spine_curvature:number|null;pelvis_tilt:number|null}
const metrics=[
  {key:'head_forward_angle',label:'头部前倾',unit:'°',limit:10,digits:0},
  {key:'shoulder_level_diff',label:'肩膀高低差',unit:'cm',limit:2,digits:1},
  {key:'spine_curvature',label:'脊柱弯曲',unit:'°',limit:10,digits:0},
  {key:'pelvis_tilt',label:'骨盆倾斜',unit:'°',limit:8,digits:0}
] as const
export const roundMetric=(x:number,i:number)=>i===1?Math.round(x*10)/10:Math.round(x)
export function reportMetrics(record:OldMetrics){
  return metrics.flatMap(({key,label,unit,limit},i)=>{
    if(record[key]==null)return []
    const value=roundMetric(record[key],i)
    return [{key,label,unit,value,status:value<=limit?'good':value<=limit*1.5?'warning':'danger',normal:'< '+limit+unit}]
  })
}
export function reportChanges(record:OldMetrics,history:OldMetrics[]) {
  if(history.length<2)return []
  const oldest=history.at(-1)!
  return metrics.slice(0,2).flatMap(({key,label,unit},i)=>{
    const before=oldest[key],after=record[key]
    return before&&after?[{label,unit,before:roundMetric(before,i),after:roundMetric(after,i)}]:[]
  })
}
export function suggestionLines(raw:string|null) {
  const lines:string[]=[]
  for(const s of raw?.split('\n').filter(v=>v.trim())??[]){
    if(s.includes('。 -')||s.includes('。-')){
      const parts=s.split(/。\s*-/).filter(v=>v.trim())
      parts.forEach((p,i)=>lines.push(i===0?p+'。':'-'+p+(p.endsWith('。')?'':'。')))
    }else if(s.includes('**')&&s.split('**').length>3){
      lines.push(...s.split(/(?=\*\*[^*]+\*\*:)/).filter(v=>v.trim()))
    }else lines.push(s)
  }
  const cleaned=lines.slice(0,8).map(s=>s.trim()).filter(Boolean)
  return cleaned.length?cleaned:['完成首次AI体态检测后，这里会显示个性化建议','建议定期进行体态检测，跟踪健康变化','保持良好的坐姿和站姿习惯','每天进行适量的伸展运动']
}
