// Actual pinned MediaPipe inference in Chromium on test-video replay. Does not open a camera.
// Run: CHROMIUM=/path/to/chromium node tests/live-metrics-model-browser.mjs /path/to/authorized-photo.jpg
import { chromium } from '@playwright/test'
import { createServer } from 'node:http'
import { stripTypeScriptTypes } from 'node:module'
import { readFileSync } from 'node:fs'
import { resolve, basename } from 'node:path'
import { fileURLToPath } from 'node:url'
import { createHash } from 'node:crypto'
import assert from 'node:assert/strict'
if(process.argv.length!==3)throw Error('Pass an authorized JPEG fixture')
const image=readFileSync(process.argv[2])
if(image.readUInt16BE()!==0xffd8)throw Error('Use a JPEG fixture')
const hash=createHash('sha256').update(image).digest('hex')
const code=file=>stripTypeScriptTypes(readFileSync(new URL('../src/live/'+file,import.meta.url),'utf8')).replace('./metrics.ts','./metrics.js')
const packagePath=fileURLToPath(new URL('../node_modules/@mediapipe/pose',import.meta.url))
const body={
  '/':['text/html','<video style="width:640px;height:480px" muted playsinline></video><canvas id="overlay"></canvas>'],
  '/camera.js':['text/javascript',code('camera.ts')],
  '/metrics.js':['text/javascript',code('metrics.ts')],
}
const server=createServer((req,res)=>{
  if(Object.hasOwn(body,req.url)){
    const [mime,data]=body[req.url]
    res.setHeader('content-type',mime);return res.end(data)
  }
  if(req.url?.startsWith('/vendor/mediapipe-pose/')){
    const f=basename(new URL(req.url,'http://localhost').pathname)
    if(/^pose[_\.][a-z_.]+$/.test(f)&&f!=='pose_landmark_heavy.tflite'){
      try {
        const data=readFileSync(resolve(packagePath,f))
        res.setHeader('content-type',f.endsWith('.js')?'text/javascript':f.endsWith('.wasm')?'application/wasm':'application/octet-stream')
        return res.end(data)
      }catch{}
    }
  }
  res.writeHead(404).end()
})
await new Promise(resolve=>server.listen(0,'127.0.0.1',resolve))
let browser
try {
  browser=await chromium.launch({executablePath:process.env.CHROMIUM||undefined,args:['--use-gl=angle','--use-angle=swiftshader','--enable-unsafe-swiftshader']})
  const page=await browser.newPage()
  await page.goto('http://127.0.0.1:'+server.address().port)
  const res=await page.evaluate(async uri=>{
    const {openCamera}=await import('/camera.js')
    const {analyzeFrame}=await import('/metrics.js')
    const img=new Image();img.src=uri;await img.decode()
    const source=document.createElement('canvas')
    source.width=640;source.height=480
    const ctx=source.getContext('2d')
    const w=620,h=w*img.height/img.width
    let timer=0
    const captured=source.captureStream(16)
    Object.defineProperty(navigator.mediaDevices,'getUserMedia',{value:async()=>captured})
    const pump=setInterval(()=>{
      ctx.fillStyle='#fff';ctx.fillRect(0,0,640,480)
      ctx.drawImage(img,10+5*Math.sin(timer++/4),(480-h)/2,w,h)
    },55)
    const diagnostics=[]
    const actual=[]
    let tracking
    try {
      const signal=new Promise((resolve,reject)=>{
        setTimeout(()=>reject(new Error('no usable knee landmarks after 18s; '+diagnostics.join(', '))),18000)
        tracking=openCamera(document.querySelector('video'),document.querySelector('#overlay'),{
          onFrame(frame){
            const result=analyzeFrame(frame)
            const left=result.angles.leftKnee,right=result.angles.rightKnee
            if(left===null&&right===null)return
            actual.push({timeMs:frame.timeMs,counts:frame.landmarks?.length??0,left,right})
            if(actual.length===3)resolve()
          },
          onStatus(s,m){diagnostics.push([s,m]);if(s==='error')reject(new Error(m))}
        })
      })
      await signal
    } finally {tracking?.stop();clearInterval(pump)}
    return {comparisonSamples:actual,stopped:captured.getVideoTracks()[0].readyState==='ended',diagnostics}
  },'data:image/jpeg;base64,'+image.toString('base64'))
  assert.equal(res.comparisonSamples.length,3)
  assert.ok(res.stopped&&res.comparisonSamples.every((f,i,a)=>f.counts===33&&(i===0||f.timeMs>a[i-1].timeMs)))
  console.log(JSON.stringify({inputSha256:hash,mode:'actual pose model; prerecorded image-to-video canvas replay; no physical camera',browser:browser.version(),...res},null,2))
} finally {
  await browser?.close()
  server.close()
}
