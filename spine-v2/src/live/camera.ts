import { usableLandmark, type Landmark, type PoseFrame } from './metrics.ts'
export type CameraStatus = 'opening'|'loading-model'|'waiting-pose'|'active'|'stopped'|'error'
type Callbacks = { onFrame(frame:PoseFrame):void; onStatus?(status:CameraStatus,message?:string):void }
type Point = {x:number;y:number;visibility?:number}
type Pose = {
  setOptions(options:Record<string,number|boolean>):void
  onResults(cb:(res:{poseLandmarks?:Point[]})=>void):void
  initialize():Promise<void>
  send(input:{image:HTMLVideoElement},timestamp?:number):Promise<void>
  close():Promise<void>
}
type Constructor = new (config:{locateFile:(file:string)=>string}) => Pose
const assets='/vendor/mediapipe-pose/'
const connections=[
  [11,12],[11,13],[13,15],[12,14],[14,16],[11,23],[12,24],[23,24],
  [23,25],[25,27],[27,29],[27,31],[24,26],[26,28],[28,30],[28,32],
] as const
const constructor=()=> (window as Window & {Pose?:Constructor}).Pose
let loading:Promise<Constructor>|undefined
function loadLibrary():Promise<Constructor> {
  const current=constructor()
  if(current)return Promise.resolve(current)
  loading??=new Promise<Constructor>((resolve,reject)=>{
    const script=document.createElement('script')
    const settle=(result:Constructor|undefined)=>{
      window.clearTimeout(timeout)
      if(result)resolve(result)
      else{script.remove();reject(new Error('姿态分析资源加载失败，请重试。'))}
    }
    const timeout=window.setTimeout(()=>settle(undefined),15000)
    script.onload=()=>settle(constructor())
    script.onerror=()=>settle(undefined)
    script.src=assets+'pose.js'
    document.head.appendChild(script)
  }).catch(err=>{loading=undefined;throw err})
  return loading
}
function draw(canvas:HTMLCanvasElement|null, frame:PoseFrame) {
  if(!canvas)return
  if(canvas.width!==frame.width)canvas.width=frame.width
  if(canvas.height!==frame.height)canvas.height=frame.height
  const ctx=canvas.getContext('2d')
  if(!ctx)return
  ctx.clearRect(0,0,frame.width,frame.height)
  if(!frame.landmarks)return
  const px=(p:Landmark)=>p.x*frame.width,py=(p:Landmark)=>p.y*frame.height
  ctx.lineWidth=Math.max(2,frame.height/180)
  ctx.lineCap='round'
  ctx.strokeStyle='#75f8d6'
  for(const [i,j] of connections){
    const a=frame.landmarks[i],b=frame.landmarks[j]
    if(!usableLandmark(a)||!usableLandmark(b))continue
    ctx.beginPath();ctx.moveTo(px(a),py(a));ctx.lineTo(px(b),py(b));ctx.stroke()
  }
  ctx.font=`bold ${Math.max(12,frame.height/25)}px sans-serif`
  for(const [i,label] of [[11,'L'],[12,'R']] as const){
    const p=frame.landmarks[i]
    if(!usableLandmark(p))continue
    ctx.fillStyle=i===11?'#9affea':'#bef887';ctx.strokeStyle='#101827'
    ctx.strokeText(label,px(p)+4,py(p)-5);ctx.fillText(label,px(p)+4,py(p)-5)
  }
}
function message(err:unknown) {
  if(err instanceof DOMException) {
    if(err.name==='NotAllowedError'||err.name==='SecurityError')return '摄像头权限未开启。允许此网站使用摄像头后重试。'
    if(err.name==='NotFoundError'||err.name==='OverconstrainedError')return '未找到可用的摄像头。请连接后重试。'
    if(err.name==='NotReadableError'||err.name==='AbortError')return '摄像头无法读取，可能正被其他应用使用。'
  }
  return err instanceof Error?err.message:'摄像头启动失败，请检查权限或重试。'
}

export function openCamera(video:HTMLVideoElement,canvas:HTMLCanvasElement|null,callbacks:Callbacks,shoulders:SVGSVGElement|null=null) {
  // Render estimated shoulder centers on a separate SVG layer, aligned to the contained video.
  const markers = (['left','right'] as const).map((side,i)=>({
    element: shoulders?.querySelector<SVGGElement>(`[data-shoulder="${side}"]`), index: 11+i,
  }))
  function updateShoulders(frame?:PoseFrame) {
    if(!shoulders)return
    if(frame) {
      const bounds=`0 0 ${frame.width} ${frame.height}`
      if(shoulders.getAttribute('viewBox')!==bounds)shoulders.setAttribute('viewBox',bounds)
    }
    for(const {element,index} of markers){
      if(!element)continue
      const point=frame?.landmarks?.[index]
      if(frame&&usableLandmark(point)){
        element.setAttribute('transform',`translate(${point.x*frame.width} ${point.y*frame.height})`)
        element.removeAttribute('visibility')
      } else element.setAttribute('visibility','hidden')
    }
  }
  let stopped=false,stream:MediaStream|undefined,model:Pose|undefined
  let request:number|undefined, animation:number|undefined, inferenceTimeout:number|undefined
  let previousTime=-1,pending:Promise<void>|undefined, initPending:Promise<void>|undefined
  let lastStatus:CameraStatus|undefined
  let callbackForFrame:((p:Point[]|undefined)=>void)|undefined
  const publishStatus=(status:CameraStatus,text?:string)=>{
    if(lastStatus===status)return
    lastStatus=status
    callbacks.onStatus?.(status,text)
  }
  const clear=()=>{ if(canvas)canvas.getContext('2d')?.clearRect(0,0,canvas.width,canvas.height) }
  const ended=()=>fail('摄像头已断开。检查设备后重试。')
  function cleanup() {
    if(stopped)return
    stopped=true
    if(request!==undefined)video.cancelVideoFrameCallback?.(request)
    if(animation!==undefined)window.cancelAnimationFrame(animation)
    if(inferenceTimeout!==undefined)window.clearTimeout(inferenceTimeout)
    request=undefined;animation=undefined;callbackForFrame=undefined;inferenceTimeout=undefined
    const currentStream=stream
    stream=undefined
    for(const track of currentStream?.getTracks()??[]){
      track.removeEventListener('ended',ended)
      track.stop()
    }
    if(currentStream&&video.srcObject===currentStream){video.pause();video.srcObject=null}
    const current=model
    model=undefined
    if(current) {
      // Stop streams immediately, and give any old inference a short grace period before releasing its graph.
      let limit:number|undefined
      const grace=new Promise<void>(resolve=>{limit=window.setTimeout(resolve,2000)})
      void Promise.race([Promise.allSettled([pending,initPending]),grace]).then(()=>{
        if(limit!==undefined)window.clearTimeout(limit)
        return current.close()
      }).catch(()=>{})
    }
    clear()
    updateShoulders()
  }
  function fail(text:string) {
    if(stopped)return
    cleanup()
    publishStatus('error',text)
  }
  function displayFrame(frame:PoseFrame) {
    if(stopped)return
    draw(canvas,frame)
    updateShoulders(frame)
    publishStatus(frame.landmarks?'active':'waiting-pose',frame.landmarks?undefined:'暂未检测到有效姿态。请让全身进入画面。')
    callbacks.onFrame(frame)
  }
  function queue() {
    if(stopped)return
    if(typeof video.requestVideoFrameCallback==='function')request=video.requestVideoFrameCallback((_now, metadata)=>{
      request=undefined
      tick(metadata.mediaTime)
    })
    else animation=window.requestAnimationFrame(()=>{
      animation=undefined
      tick(video.currentTime)
    })
  }
  function tick(mediaSeconds:number) {
    if(stopped)return
    const detector=model, width=video.videoWidth,height=video.videoHeight
    if(!pending&&detector&&video.readyState>=2&&width>0&&height>0&&Number.isFinite(mediaSeconds)&&mediaSeconds>previousTime) {
      previousTime=mediaSeconds
      const timeMs=mediaSeconds*1000
      let delivered=false
      callbackForFrame=points=>{
        if(delivered||stopped)return
        delivered=true
        const landmarks=points && points.length>=33 ?
          points.map(p=>({x:p.x,y:p.y,visibility:p.visibility??0})) : null
        displayFrame({timeMs,width,height,landmarks:landmarks?.some(usableLandmark)?landmarks:null})
      }
      // A per-instance strictly increasing video timestamp associates exactly one result with this frame.
      inferenceTimeout=window.setTimeout(()=>fail('分析画面超时。请重新打开摄像头。'),12000)
      pending=Promise.resolve().then(()=>{if(!stopped)return detector.send({image:video},timeMs)}).then(()=>{
        if(!delivered)displayFrame({timeMs,width,height,landmarks:null})
      }).catch(()=>fail('处理摄像头画面失败，请停止后重试。')).finally(()=>{
        if(inferenceTimeout!==undefined)window.clearTimeout(inferenceTimeout)
        callbackForFrame=undefined;inferenceTimeout=undefined;pending=undefined
      })
    }
    queue()
  }

  publishStatus('opening')
  const ready=(async()=>{
    try {
      if(!navigator.mediaDevices?.getUserMedia)throw new Error('当前页面不能打开摄像头，请使用本地地址或 HTTPS。')
      const acquired=await navigator.mediaDevices.getUserMedia({audio:false,video:{facingMode:{ideal:'user'},width:{ideal:640},height:{ideal:480}}})
      if(stopped){for(const t of acquired.getTracks())t.stop();return}
      stream=acquired
      for(const track of acquired.getVideoTracks())track.addEventListener('ended',ended)
      video.muted=true;video.playsInline=true;video.srcObject=acquired
      await video.play()
      if(stopped)return
      publishStatus('loading-model')
      const Factory=await loadLibrary()
      if(stopped)return
      const detector=new Factory({locateFile:file=>assets+file})
      model=detector // a fresh instance, never the shared photo detector
      detector.setOptions({modelComplexity:1,smoothLandmarks:true,enableSegmentation:false,minDetectionConfidence:.5,minTrackingConfidence:.5})
      detector.onResults(result=>{if(!stopped)callbackForFrame?.(result.poseLandmarks)})
      initPending=detector.initialize()
      let timeout:number|undefined
      try{
        await Promise.race([initPending,new Promise<never>((_,reject)=>{timeout=window.setTimeout(()=>reject(new Error('姿态模型启动超时，请重试。')),20000)})])
      } finally { if(timeout!==undefined)window.clearTimeout(timeout) }
      initPending=undefined
      if(stopped)return
      publishStatus('waiting-pose','等待有效姿态。请让全身进入画面。')
      queue()
    } catch(err) {
      if(!stopped){fail(message(err));throw err}
    }
  })()
  // Callers may choose status-only rendering; prevent an unhandled rejection.
  void ready.catch(()=>{})
  return {ready,stop(){if(stopped)return;cleanup();publishStatus('stopped')}}
}
