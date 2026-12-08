// Synthetic test-video replay in a real browser; does not open a physical camera.
// Run: CHROMIUM=/path/to/chromium node tests/live-metrics-browser.mjs
import { chromium } from '@playwright/test'
import { readFileSync } from 'node:fs'
import { createServer } from 'node:http'
import { stripTypeScriptTypes } from 'node:module'
import assert from 'node:assert/strict'
const code=file=>stripTypeScriptTypes(readFileSync(new URL('../src/live/'+file,import.meta.url),'utf8')).replace('./metrics.ts','./metrics.js')
const pages={
  '/':['text/html','<video style="width:320px;height:240px" muted playsinline></video><canvas id="overlay"></canvas><svg id="shoulders" viewBox="0 0 1 1"><g data-shoulder="left" visibility="hidden"></g><g data-shoulder="right" visibility="hidden"></g></svg>'],
  '/camera.js':['text/javascript',code('camera.ts')],
  '/metrics.js':['text/javascript',code('metrics.ts')],
}
const server=createServer((req,res)=>{
  if(!Object.hasOwn(pages,req.url))return res.writeHead(404).end()
  const [type,body]=pages[req.url]
  res.setHeader('content-type',type);res.end(body)
})
await new Promise(resolve=>server.listen(0,'127.0.0.1',resolve))
let browser
try {
  browser=await chromium.launch({executablePath:process.env.CHROMIUM||undefined})
  const page=await browser.newPage()
  await page.goto('http://127.0.0.1:'+server.address().port)
  const outcome=await page.evaluate(async()=>{
    const {openCamera}=await import('/camera.js')
    const {analyzeFrame}=await import('/metrics.js')
    const source=document.createElement('canvas')
    source.width=160;source.height=120
    const colors=source.getContext('2d')
    let n=0
    const pump=setInterval(()=>{
      colors.fillStyle=(n++%2)?'#ef4':'#48d'
      colors.fillRect(0,0,160,120)
    },30)
    const tracker=[]
    class MockPose {
      constructor(conf){this.count=0;tracker.push({instance:this,asset:conf.locateFile('pose.js')})}
      setOptions(options){this.options=options}
      onResults(cb){this.callback=cb}
      initialize(){return Promise.resolve()}
      async send({image},t){
        if(image.videoWidth!==160)throw Error('wrong video track')
        const p=Array.from({length:33},()=>({x:.5,y:.5,visibility:0}))
        for(const [i,x,y] of [[11,.35,.2],[12,.65,.2],[23,.4,.4],[24,.6,.4],[25,.4,.6],[26,.6,.6],[27,.4,.8],[28,.6,.8]])p[i]={x,y,visibility:1}
        this.count++
        if(this.count>=4)await new Promise(resolve=>setTimeout(resolve,90))
        this.callback({poseLandmarks:this.count===2?undefined:p})
        this.callback({poseLandmarks:p}) // must not duplicate a source frame
      }
      async close(){this.closed=true}
    }
    window.Pose=MockPose
    let stream, grant, requests=0, mode='live'
    Object.defineProperty(navigator.mediaDevices,'getUserMedia',{value:async constraints=>{
      requests++
      if(constraints.audio!==false)throw Error('audio requested')
      if(mode==='deny')throw new DOMException('testing denial','NotAllowedError')
      if(mode==='delay')await new Promise(resolve=>{grant=resolve})
      return stream=source.captureStream(24)
    }})
    const video=document.querySelector('video'), canvas=document.querySelector('#overlay')
    const status=[],frames=[],markerFrames=[]
    const layer=document.querySelector('#shoulders')
    const readMarkers=()=>[...layer.children].map(m=>m.getAttribute('visibility')==='hidden'?null:m.getAttribute('transform'))
    const start=()=>openCamera(video,canvas,{onFrame:f=>{frames.push(f);markerFrames.push(readMarkers())},onStatus:(s,m)=>status.push([s,m])},layer)
    const pause=ms=>new Promise(r=>setTimeout(r,ms))
    const wait=async condition=>{const deadline=Date.now()+5000;while(!condition()){if(Date.now()>deadline)throw Error('synthetic video playback timed out');await pause(20)}}
    try{
      const requestsBeforeOptIn=requests
      const live=start()
      await live.ready
      await wait(()=>frames.length>=3&&tracker[0].instance.count>=4)
      const sizes=frames.map(f=>[f.width,f.height])
      const times=frames.map(f=>f.timeMs)
      const values=frames.map(f=>analyzeFrame(f).angles.leftKnee)
      const delivered=frames.length, firstTrack=stream.getVideoTracks()[0]
      live.stop()
      await wait(()=>tracker[0].instance.closed)
      const stopsTrack=firstTrack.readyState==='ended'&&video.srcObject===null
      const markersCleared=readMarkers().every(m=>m===null)
      const noLateFrame=frames.length===delivered
      const restart=start()
      await restart.ready
      await wait(()=>frames.length>delivered)
      restart.stop()
      await wait(()=>tracker.length===2&&tracker[1].instance.closed)
      mode='deny'
      const denied=start()
      await denied.ready.catch(()=>{})
      const denial=status.at(-1)
      mode='delay'
      const late=start()
      await wait(()=>grant)
      late.stop()
      grant()
      await late.ready
      const latePermissionStopped=stream.getVideoTracks()[0].readyState==='ended'&&video.srcObject===null&&tracker.length===2
      return {requestsBeforeOptIn,sizes,times,values,stopsTrack,noLateFrame,latePermissionStopped,denial,
        markerFrames,markersCleared,markerViewBox:layer.getAttribute('viewBox'),asset:tracker[0].asset,statuses:status.map(([s])=>s),separateModels:tracker[0].instance!==tracker[1].instance}
    } finally {clearInterval(pump)}
  })
  assert.equal(outcome.requestsBeforeOptIn,0)
  assert.ok(outcome.sizes.every(([w,h])=>w===160&&h===120))
  assert.ok(outcome.times.every((t,i)=>i===0||t>outcome.times[i-1]))
  assert.ok(outcome.values[0]>179.99)
  assert.equal(outcome.values[1],null)
  assert.ok(outcome.values[2]>179.99)
  assert.equal(outcome.markerViewBox,'0 0 160 120')
  assert.deepEqual(outcome.markerFrames.slice(0,3),[['translate(56 24)','translate(104 24)'],[null,null],['translate(56 24)','translate(104 24)']])
  assert.ok(outcome.markersCleared)
  assert.ok(outcome.stopsTrack&&outcome.noLateFrame&&outcome.latePermissionStopped&&outcome.separateModels)
  assert.deepEqual(outcome.denial,['error','摄像头权限未开启。允许此网站使用摄像头后重试。'])
  assert.equal(outcome.asset,'/vendor/mediapipe-pose/pose.js')
  assert.ok(outcome.statuses.includes('active')&&outcome.statuses.includes('waiting-pose'))
  console.log(JSON.stringify({input:'synthetic video + mocked landmarks; no physical camera',browser:browser.version(),...outcome},null,2))
} finally {
  await browser?.close()
  server.close()
}
