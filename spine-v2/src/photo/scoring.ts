// Compatibility behavior independently implemented from the 9087(2).zip audit.
export type DeviceProfile = 'mobile' | 'desktop'
export type View = 'front' | 'side' | 'back'
export type Keypoint = {x:number; y:number; score?:number; name?:string}
export type ViewPoints = Record<View, Keypoint[] | null>
export type Item = {name:string;status:'normal'|'warning'|'danger';value:number;description:string;angle?:number}
export type PostureAnalysis = {score:number;status:'good'|'warning'|'danger';items:Item[];suggestions:string[];rawData?:Raw}
type Raw = Record<'shoulderTilt'|'hipTilt'|'headTilt'|'headForward'|'shoulderRound'|'spineAngle',number>
export const algorithmVersion = 'legacy-9087(2)-photo-v1'
const raw = ():Raw => ({shoulderTilt:0,hipTilt:0,headTilt:0,headForward:0,shoulderRound:0,spineAngle:0})
const status = (score:number) => score >= 85 ? 'good' : score >= 70 ? 'warning' : 'danger'
type Band = [limit:number, penalty:number, description:string, advice?:string]
function collector(data:Raw, initial:number) {
  let score=initial
  const items:Item[]=[], suggestions:string[]=[]
  return { add(key:keyof Raw, name:string, v:number, scale:number, normal:string, low:Band, high?:Band) {
    data[key]=Math.abs(v)
    const danger=high && v>high[0] ? high : undefined
    const band=danger ?? (v>low[0] ? low : undefined)
    if (band) {
      score-=band[1]
      if (band[3]) suggestions.push(band[3])
    }
    items.push({name,status:danger?'danger':band?'warning':'normal',value:Math.min(Math.abs(v)*scale,100),description:band?.[2]??normal})
  }, result(front:boolean):PostureAnalysis {
    const s=front?Math.max(score,0):score===0?-0:score
    return {score:s,status:status(s),items,suggestions:front&&!suggestions.length?['体态状况良好，继续保持']:suggestions,rawData:data}
  }}
}
const predicate = (device:DeviceProfile) => (p:Keypoint|undefined):p is Keypoint => !!p?.score && p.score > (device==='mobile'?.2:.3)
export function scoreFront(l:Keypoint[],device:DeviceProfile):PostureAnalysis {
  const w=predicate(device), x=collector(raw(),100), nose=l[0], e=l[7], er=l[8], s=l[11], sr=l[12], h=l[23], hr=l[24]
  if(w(s)&&w(sr)) {
    const d=Math.abs(s.y-sr.y)*100
    x.add('shoulderTilt','高低肩',d,15,'双肩水平对称',[2,8,`轻微高低肩 (差异${d.toFixed(1)}%)`,'存在轻微高低肩，建议每天进行肩部拉伸'],[4,18,`高低肩明显 (差异${d.toFixed(1)}%)`,'存在明显高低肩，建议进行肩部矫正训练'])
  }
  if(w(h)&&w(hr)) {
    const d=Math.abs(h.y-hr.y)*100
    x.add('hipTilt','骨盆倾斜',d,20,'骨盆水平正常',[1.5,7,`轻微骨盆倾斜 (差异${d.toFixed(1)}%)`],[3,15,`骨盆倾斜明显 (差异${d.toFixed(1)}%)`,'骨盆倾斜明显，建议进行骨盆矫正训练'])
  }
  if(w(e)&&w(er)) x.add('headTilt','头部倾斜',Math.abs(e.y-er.y)*100,20,'头部位置正常',[1.5,5,'轻微头部倾斜'],[3,10,'头部倾斜明显','头部倾斜明显，注意保持头部正直'])
  if(w(nose)&&w(s)&&w(sr)) x.add('spineAngle','身体对称',Math.abs(nose.x-(s.x+sr.x)/2)*100,10,'身体中线正常',[5,8,'身体中线偏移'])
  return x.result(true)
}
export function scoreSide(l:Keypoint[],device:DeviceProfile):Omit<PostureAnalysis,'status'> {
  const w=predicate(device), x=collector(raw(),0)
  const e=w(l[7])?l[7]:l[8], s=w(l[11])?l[11]:l[12], h=w(l[23])?l[23]:l[24]
  if(w(e)&&w(s)) x.add('headForward','头部前倾',(e.x-s.x)*100,6,'头部位置正常',[4,8,'轻微头部前倾','存在轻微头部前倾，注意使用电子设备时的姿势'],[8,15,'头部前倾明显','头部前倾明显，建议进行颈部拉伸训练'])
  if(w(s)&&w(h)) x.add('shoulderRound','驼背/圆肩',(s.x-h.x)*100,5,'背部曲度正常',[5,8,'轻微驼背倾向','有轻微驼背倾向，注意保持挺胸抬头'],[10,15,'驼背/圆肩明显','存在驼背或圆肩，建议进行背部强化训练'])
  const {status: _, ...result}=x.result(false)
  return result
}
export function scoreViews({front,side,back}:ViewPoints,device:DeviceProfile):PostureAnalysis {
  if(front&&side) {
    const f=scoreFront(front,device), s=scoreSide(side,device), b=back?scoreFront(back,device):undefined
    const score=Math.max(f.score+(s.score||0),0), items=[...f.items,...s.items]
    let suggestions=[...new Set([...f.suggestions,...s.suggestions])].slice(0,6)
    if(b?.items.length) {
      items.push(...b.items.filter(i=>/高低肩|脊柱|骨盆/.test(i.name)))
      suggestions=[...new Set([...suggestions,...b.suggestions])].slice(0,6)
    }
    return {score,status:status(score),items,suggestions,rawData:{...f.rawData!,...s.rawData!}}
  }
  if(front) return scoreFront(front,device)
  if(side) {
    const s=scoreSide(side,device)
    return {score:80+(s.score||0),status:'warning',items:s.items,suggestions:s.suggestions}
  }
  return {score:75,status:'warning',items:[{name:'姿态检测',status:'warning',value:50,description:'未能准确识别人体姿态'}],suggestions:['请确保全身在画面中清晰可见','建议在光线充足的环境下重新拍摄','穿着贴身衣物可提高检测准确度','保持与相机约2-3米的距离']}
}
export const failedAnalysis = ():PostureAnalysis => ({score:70,status:'warning',items:[{name:'检测状态',status:'warning',value:50,description:'检测过程中出现问题'}],suggestions:['请确保图片清晰完整','建议重新拍摄后再次检测','如问题持续，请联系客服']})
export const hasValidItems = (r:PostureAnalysis) => r.items.some(i=>/肩|头|骨盆|脊|驼/.test(i.name))
export function legacyAssessmentFields(r:PostureAnalysis) {
  const metric=(pattern:RegExp,multiplier:number)=>{
    const item=r.items.find(i=>pattern.test(i.name))
    return (item && item.value*multiplier)||null
  }
  return {overall_score:r.score,head_forward_angle:metric(/头|颈/,.3),shoulder_level_diff:metric(/肩/,.1),spine_curvature:metric(/脊|背|驼/,.15),pelvis_tilt:metric(/骨盆|髋/,.1),risk_level:r.score>=80?'low':r.score>=60?'medium':'high',keypoints_data:r.items}
}
