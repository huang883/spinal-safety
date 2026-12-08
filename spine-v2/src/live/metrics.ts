export type Landmark = {x:number;y:number;visibility:number}
export type PoseFrame = {timeMs:number;width:number;height:number;landmarks:Landmark[]|null}
export type XY = {x:number;y:number}
export const MODEL_VISIBILITY_MIN = .5
export const MAX_OBSERVATION_GAP_MS = 250
export const LIVE_METRICS_VERSION = 'pose-2d-v2'
export const jointIndices = {
  leftShoulder:11,rightShoulder:12,leftElbow:13,rightElbow:14,leftWrist:15,rightWrist:16,
  leftHip:23,rightHip:24,leftKnee:25,rightKnee:26,leftAnkle:27,rightAnkle:28,
} as const
export type Joint = keyof typeof jointIndices
export const angleIndices = {
  leftKnee:[23,25,27],rightKnee:[24,26,28],
  leftHip:[11,23,25],rightHip:[12,24,26],
  leftElbow:[11,13,15],rightElbow:[12,14,16],
} as const
export type Angle = keyof typeof angleIndices
const entries = <T extends object>(obj:T) => Object.entries(obj) as {[K in keyof T]:[K,T[K]]}[keyof T][]
const record = <K extends string,V>(pairs:[K,V][])=>Object.fromEntries(pairs) as Record<K,V>
export const usableLandmark = (point:Landmark|undefined):point is Landmark => !!point && Number.isFinite(point.x) && Number.isFinite(point.y) &&
  point.x >= 0 && point.x <= 1 && point.y >= 0 && point.y <= 1 && Number.isFinite(point.visibility) && point.visibility >= MODEL_VISIBILITY_MIN

/** Interior 2D angle, not a clinical or calibrated 3D quantity. */
export function angleAt(a:XY,b:XY,c:XY,width:number,height:number):number|null {
  if(!Number.isFinite(width)||!Number.isFinite(height)||width<=0||height<=0)return null
  const ax=(a.x-b.x)*width,ay=(a.y-b.y)*height,cx=(c.x-b.x)*width,cy=(c.y-b.y)*height
  const denom=Math.hypot(ax,ay)*Math.hypot(cx,cy)
  if(!Number.isFinite(denom)||denom<=Number.EPSILON)return null
  const cos=(ax*cx+ay*cy)/denom
  return Math.acos(Math.max(-1,Math.min(1,cos)))*180/Math.PI
}
const verticalDiff=(left:XY|null,right:XY|null)=>left&&right?left.y-right.y:null
export function analyzeFrame(frame:PoseFrame) {
  const {width,height,landmarks}=frame
  const find=(i:number):Landmark|null => {
    const candidate=landmarks?.[i]
    return usableLandmark(candidate)?candidate:null
  }
  const joints=record(entries(jointIndices).map(([name,i])=>[name,find(i)]))
  const angles=record(entries(angleIndices).map(([name,[a,b,c]])=>{
    const p=find(a), q=find(b), r=find(c)
    return [name,p&&q&&r?angleAt(p,q,r,width,height):null]
  }))
  const {leftHip,rightHip,leftShoulder,rightShoulder}=joints
  return {
    angles,joints,
    shoulderHeightDiff:verticalDiff(leftShoulder,rightShoulder),
    hipHeightDiff:verticalDiff(leftHip,rightHip),
    hipCenter:leftHip&&rightHip?{x:(leftHip.x+rightHip.x)/2,y:(leftHip.y+rightHip.y)/2}:null,
  }
}
const dimensionsEqual=(a:PoseFrame,b:PoseFrame)=>a.width===b.width&&a.height===b.height
const distance=(a:XY,b:XY,frame:PoseFrame)=>Math.hypot((a.x-b.x)*frame.width/frame.height,a.y-b.y)
function position(frame:PoseFrame) {
  if(!Number.isFinite(frame.width)||!Number.isFinite(frame.height)||frame.width<=0||frame.height<=0)return null
  return analyzeFrame(frame).hipCenter
}

/** Distances use frame-height fractions; no reference to feet or real-world centimetres. */
export function summarizeBalance(frames:PoseFrame[]) {
  let observations=0, observedMs=0, pathLength=0, maxDisplacement=0
  let origin:{point:XY;frame:PoseFrame}|null=null, prev:{point:XY;frame:PoseFrame}|null=null, lastTime=-Infinity
  const trajectory:(XY|null)[]=[]
  const split=()=>{if(trajectory.length&&trajectory.at(-1)!==null)trajectory.push(null)}
  for(const frame of frames) {
    if(!Number.isFinite(frame.timeMs)||frame.timeMs<=lastTime)continue
    lastTime=frame.timeMs
    const point=position(frame)
    if(!point){prev=null;split();continue}
    if(origin&&!dimensionsEqual(origin.frame,frame)){origin=null;prev=null;split()}
    origin??={point,frame}
    const dt=prev?frame.timeMs-prev.frame.timeMs:Infinity
    if(prev&&dt<=MAX_OBSERVATION_GAP_MS){
      observedMs+=dt
      pathLength+=distance(point,prev.point,frame)
    }else split()
    trajectory.push(point)
    observations++
    maxDisplacement=Math.max(maxDisplacement,distance(point,origin.point,frame))
    prev={point,frame}
  }
  return {maxDisplacement,pathLength,samples:observations,observedMs,trajectory}
}

export function summarizeRepetitions(segments:PoseFrame[][],angle:Angle) {
  return segments.map(frames=>{
    let min=Infinity,max=-Infinity,samples=0,lastTime=-Infinity
    for(const frame of frames){
      if(!Number.isFinite(frame.timeMs)||frame.timeMs<=lastTime)continue
      lastTime=frame.timeMs
      const value=analyzeFrame(frame).angles[angle]
      if(value===null)continue
      min=Math.min(min,value);max=Math.max(max,value);samples++
    }
    return {min:samples?min:null,max:samples?max:null,samples}
  })
}
