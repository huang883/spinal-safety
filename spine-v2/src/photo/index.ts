import { algorithmVersion, failedAnalysis, hasValidItems, scoreViews } from './scoring.ts'
import type { DeviceProfile, Keypoint, View, ViewPoints } from './scoring.ts'
export * from './scoring.ts'
// Identical pinned npm bytes, served by Vite. See pose-resource-sha256.txt.
const src='/vendor/mediapipe-pose/'
const labels='nose left_eye_inner left_eye left_eye_outer right_eye_inner right_eye right_eye_outer left_ear right_ear mouth_left mouth_right left_shoulder right_shoulder left_elbow right_elbow left_wrist right_wrist left_pinky right_pinky left_index right_index left_thumb right_thumb left_hip right_hip left_knee right_knee left_ankle right_ankle left_heel right_heel left_foot_index right_foot_index'.split(' ')
type Mark={x:number;y:number;visibility?:number}
type Pose={
  setOptions(options:Record<string,number|boolean>):void
  onResults(handler:(result:{poseLandmarks?:Mark[]})=>void):void
  initialize():Promise<void>
  send(value:{image:HTMLCanvasElement}):Promise<void>
}
type PoseConstructor=new (config:{locateFile:(filename:string)=>string})=>Pose
const poseClass=()=>(window as Window & {Pose?:PoseConstructor}).Pose
export const deviceProfileFor=(ua:string):DeviceProfile=>/Android|webOS|iPhone|iPad|iPod|BlackBerry|IEMobile|Opera Mini/i.test(ua)?'mobile':'desktop'
export const photoOptions=(p:DeviceProfile)=>({modelComplexity:p==='mobile'?0:1,smoothLandmarks:false,enableSegmentation:false,minDetectionConfidence:p==='mobile'?.3:.5,minTrackingConfidence:p==='mobile'?.3:.5})
export function canvasSize(w:number,h:number,p:DeviceProfile) {
  const max=p==='mobile'?384:640
  const scale=Math.min(max/w,max/h,1)
  const even=(n:number)=>n+n%2
  return {width:even(Math.round(w*scale)),height:even(Math.round(h*scale))}
}
export function acceptedPoints(list:Mark[]|undefined,p:DeviceProfile):Keypoint[]|null {
  if(!list?.length)return null
  const points=list.map(({x,y,visibility},i)=>({x,y,score:visibility??.5,name:labels[i]||`point_${i}`}))
  const mobile=p==='mobile'
  return points.filter(m=>m.score>(mobile?.2:.5)).length >= (mobile?8:12)?points:null
}
let library:Promise<PoseConstructor>|undefined
let model:Promise<Pose>|undefined
let serial=Promise.resolve<unknown>(undefined)
const sleep=(ms:number)=>new Promise<void>(resolve=>setTimeout(resolve,ms))
function photoPose(p:DeviceProfile):Promise<Pose> {
  library??=new Promise<PoseConstructor>((resolve,reject)=>{
    const loaded=poseClass()
    if(loaded){resolve(loaded);return}
    const script=document.createElement('script')
    script.src=src+'pose.js'
    script.crossOrigin='anonymous'
    script.onload=()=>{void sleep(100).then(()=>{const factory=poseClass();if(factory)resolve(factory);else reject(new Error('MediaPipe Pose 未正确加载'))})}
    script.onerror=()=>{script.remove();reject(new Error('MediaPipe 脚本加载失败'))}
    document.head.appendChild(script)
  }).catch(err=>{library=undefined;throw err})
  model??=library.then(async Factory=>{
    const obj=new Factory({locateFile:file=>src+file})
    obj.setOptions(photoOptions(p))
    obj.onResults(()=>{})
    await obj.initialize()
    return obj
  }).catch(err=>{model=undefined;throw err})
  return model
}
export async function detectPhotoPoints(img:HTMLImageElement,p:DeviceProfile):Promise<Keypoint[]|null> {
  try {
    const detector=await photoPose(p)
    const canvas=document.createElement('canvas')
    const ctx=canvas.getContext('2d',{willReadFrequently:true,alpha:false})
    if(!ctx)return null
    const {width,height}=canvasSize(img.naturalWidth,img.naturalHeight,p)
    canvas.width=width; canvas.height=height
    ctx.fillStyle='#FFFFFF'
    ctx.fillRect(0,0,width,height)
    ctx.drawImage(img,0,0,width,height)
    const limit=p==='mobile'?3:1
    for(let attempt=0;attempt<limit;attempt++) {
      const points=await new Promise<Keypoint[]|null>(resolve=>{
        const finish=(result:Keypoint[]|null)=>{clearTimeout(timer);resolve(result)}
        const timer=setTimeout(()=>finish(null),p==='mobile'?15000:10000)
        detector.onResults(r=>finish(acceptedPoints(r.poseLandmarks,p)))
        void detector.send({image:canvas}).catch(()=>finish(null))
      })
      if(points)return points
      if(attempt+1<limit)await sleep(500)
    }
    return null
  } catch {return null}
}
function load(file:File) {
  return new Promise<HTMLImageElement>((resolve,reject)=>{
    const reader=new FileReader()
    reader.onerror=()=>reject(new Error('无法读取图片'))
    reader.onload=()=>{
      const img=new Image()
      img.crossOrigin='anonymous'
      img.onload=()=>resolve(img)
      img.onerror=()=>reject(new Error('图片加载失败'))
      img.src=String(reader.result)
    }
    reader.readAsDataURL(file)
  })
}
export function analyzePhotos(files:Record<View,File>) {
  const job=serial.then(async ()=>{
    const deviceProfile=deviceProfileFor(navigator.userAgent)
    const landmarks:ViewPoints={front:null,side:null,back:null}
    const result=(analysis:ReturnType<typeof scoreViews>,error?:string)=>({analysis,deviceProfile,algorithmVersion,landmarks,viewStatus:{front:!!landmarks.front,side:!!landmarks.side,back:!!landmarks.back},saveable:hasValidItems(analysis),error})
    try {
      const front=await load(files.front), side=await load(files.side), back=await load(files.back)
      landmarks.front=await detectPhotoPoints(front,deviceProfile)
      landmarks.side=await detectPhotoPoints(side,deviceProfile)
      landmarks.back=await detectPhotoPoints(back,deviceProfile)
      return result(scoreViews(landmarks,deviceProfile))
    } catch(err) {
      return result(failedAnalysis(),err instanceof Error?err.message:'检测过程中出现问题')
    }
  })
  serial=job.catch(()=>{})
  return job
}
