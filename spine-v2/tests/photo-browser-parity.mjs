// Local-only parity tool; do not commit sample files.
// Run: LEGACY_ZIP=/abs/9087\(2\).zip node tests/photo-browser-parity.mjs front.jpg side.jpg back.jpg
// Or run with --blank for a generated, no-person fixture.
import { chromium } from '@playwright/test'
import { execFileSync } from 'node:child_process'
import { createHash } from 'node:crypto'
import { existsSync, readFileSync } from 'node:fs'
import { createServer } from 'node:http'
import { stripTypeScriptTypes } from 'node:module'
import { basename, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'

const zip=process.env.LEGACY_ZIP || fileURLToPath(new URL('../../spine-input/9087(2).zip',import.meta.url))
const args=process.argv.slice(2)
if (args.length!==3 && !(args.length===1&&args[0]==='--blank')) throw Error('Provide three locally authorized photos or --blank')
const old=execFileSync('unzip',['-p',resolve(zip),'9087/frontend/src/utils/poseDetection.ts'],{encoding:'utf8'})
const html='<html><body>Local photo parity test</body></html>'
const code=source=>stripTypeScriptTypes(source)
const files={
  '/old.js':code(old),
  '/new.js':code(readFileSync(new URL('../src/photo/index.ts',import.meta.url),'utf8')).replaceAll('./scoring.ts','./scoring.js'),
  '/scoring.js':code(readFileSync(new URL('../src/photo/scoring.ts',import.meta.url),'utf8')),
}
const packageAssets=fileURLToPath(new URL('../node_modules/@mediapipe/pose/',import.meta.url))
const assetMime=asset=>asset.endsWith('.js')?'application/javascript':asset.endsWith('.wasm')?'application/wasm':'application/octet-stream'
const server=createServer((req,res)=>{
  if(req.url==='/'){res.setHeader('content-type','text/html');return res.end(html)}
  if(Object.hasOwn(files,req.url)){res.setHeader('content-type','text/javascript');return res.end(files[req.url])}
  if(req.url?.startsWith('/vendor/mediapipe-pose/')){
    const asset=basename(new URL(req.url,'http://localhost').pathname)
    if(/^pose[_\.][a-z_.]+$/.test(asset)){
      const path=resolve(packageAssets,asset)
      if(existsSync(path)&&asset!=='pose_landmark_heavy.tflite'){
        res.setHeader('Content-Type',assetMime(asset));return res.end(readFileSync(path))
      }
    }
  }
  res.writeHead(404).end()
})
await new Promise(resolve=>server.listen(0,'127.0.0.1',resolve))
let browser
try {
  const url='http://127.0.0.1:'+server.address().port
  const binary=process.env.CHROMIUM || (existsSync('/usr/bin/chromium')?'/usr/bin/chromium':undefined)
  browser=await chromium.launch({executablePath:binary,args:(process.env.CHROMIUM_EXTRA_ARGS??'').split(' ').filter(Boolean)})
  const samples=args[0]==='--blank'?null:args.map(p=>{
    const bytes=readFileSync(p)
    const header=bytes.subarray(0,12).toString('hex')
    const mime=header.startsWith('89504e470d0a1a0a')?'png':header.startsWith('ffd8')?'jpeg':header.startsWith('52494646')&&header.endsWith('57454250')?'webp':null
    if(!mime)throw Error('Use PNG, JPEG or WebP photographs')
    return {uri:'data:image/'+mime+';base64,'+bytes.toString('base64'),bytes}
  })
  const hash=bytes=>createHash('sha256').update(bytes).digest('hex')
  const viewLabels=['front','side','back']
  async function run(branch,p){
    const ctx=await browser.newContext({userAgent:p==='mobile'?'Mozilla/5.0 (Linux; Android 13) AppleWebKit/537.36 Chrome/131.0 Safari/537.36':'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 Chrome/131.0 Safari/537.36'})
    try {
      const page=await ctx.newPage()
      // Diagnostic only: both legacy and new libraries see identical model packet timestamps.
      // In ordinary mode MediaPipe uses performance.now(), making later images state-dependent.
      if(process.env.PHOTO_FIXED_CLOCK==='1')await page.addInitScript(()=>{
        let ctor, time=1000
        Object.defineProperty(window,'Pose',{
          configurable:true,get(){return ctor},set(next){
            if(next?.prototype?.send){
              const realSend=next.prototype.send
              next.prototype.send=function(input){time+=125;return realSend.call(this,input,time)}
            }
            ctor=next
          }
        })
      })
      // Optional verified CDN byte replay for browsers with no direct access to jsDelivr.
      const assetPath=process.env.PHOTO_ASSET_REPLAY_DIR
      if(assetPath)await page.route('https://cdn.jsdelivr.net/npm/@mediapipe/pose@0.5.1675469404/**',async route=>{
        const asset=basename(new URL(route.request().url()).pathname)
        const path=resolve(assetPath,asset)
        if(!existsSync(path)){await route.abort();return}
        await route.fulfill({path,headers:{'Access-Control-Allow-Origin':'*','Content-Type':assetMime(asset)}})
      })
      const resources=new Map(), jobs=[], errors=[]
      page.on('pageerror',e=>errors.push(e.message))
      page.on('requestfailed',r=>errors.push(r.failure()?.errorText+': '+r.url()))
      page.on('console',msg=>{if(msg.type()==='error')errors.push(msg.text())})
      page.on('response',r=>{
        if(r.url().includes('cdn.jsdelivr.net/npm/@mediapipe/pose@')||r.url().includes('/vendor/mediapipe-pose/')){
          jobs.push(r.body().then(bytes=>resources.set(r.url().split('/').at(-1),hash(bytes))).catch(()=>{}))
        }
      })
      await page.goto(url)
      const {frames,network}=await page.evaluate(async({branch,p,samples})=>{
        const lib=await import('/'+branch+'.js')
        const makeBlank=()=>{
          const c=document.createElement('canvas')
          c.width=701;c.height=303
          const ctx=c.getContext('2d')
          ctx.fillStyle='#f0f0f0';ctx.fillRect(0,0,701,303)
          return c.toDataURL()
        }
        const frames=[]
        for(let n=0;n<3;n++){
          const img=new Image()
          img.src=samples?samples[n]:makeBlank()
          await img.decode()
          frames.push(branch==='old'?(await lib.detectPoseFromImage(img))?.landmarks??null:await lib.detectPhotoPoints(img,p))
        }
        return {frames,network:performance.getEntriesByType('resource').map(e=>e.name).filter(n=>n.includes('cdn.jsdelivr.net/npm/@mediapipe/pose@')||n.includes('/vendor/mediapipe-pose/'))}
      },{branch,p,samples:samples?.map(s=>s.uri)??null})
      await Promise.all(jobs)
      return {frames,network,errors,resources:Object.fromEntries(resources)}
    } finally {await ctx.close()}
  }
  function differences(a,b){
    return a.map((row,i)=>{
      const other=b[i]
      if(!row||!other||row.length!==other.length) return {view:viewLabels[i],comparable:false,oldCount:row?.length??0,newCount:other?.length??0,matchingPresence:!row===!other}
      const names=row.every((point,j)=>point.name===other[j].name)
      const fields=Object.fromEntries(['x','y','score'].map(k=>[k,Math.max(...row.map((point,j)=>Math.abs((point[k]??0)-(other[j][k]??0))))]))
      return {view:viewLabels[i],comparable:true,names,...fields}
    })
  }
  for(const profile of ['desktop','mobile']){
    const a=await run('old',profile), b=await run('old',profile), c=await run('new',profile)
    const baseline=differences(a.frames,b.frames), parity=differences(a.frames,c.frames)
    const names=new Set([...Object.keys(a.resources),...Object.keys(b.resources),...Object.keys(c.resources)])
    const matchingReleases=names.has('pose.js')&&names.has('pose_web.binarypb')&&[...names].some(n=>n.endsWith('.wasm'))&&[...names].every(name=>!!a.resources[name]&&a.resources[name]===b.resources[name]&&a.resources[name]===c.resources[name])
    const valid=matchingReleases && ![...a.errors,...b.errors,...c.errors].length && parity.every((row,i)=>{
      const ref=baseline[i]
      if(!row.comparable) return !samples&&(!row.oldCount&&!row.newCount)
      return !!samples&&ref.comparable&&row.names&&ref.names&&['x','y','score'].every(k=>row[k]<=Math.max(ref[k],Number.EPSILON))
    })
    console.log(JSON.stringify({profile,packetClock:process.env.PHOTO_FIXED_CLOCK==='1'?'fixed-diagnostic':'browser-performance-now',assetDelivery:process.env.PHOTO_ASSET_REPLAY_DIR?'verified-byte-replay':'direct-cdn',sampleKind:samples?'authorized-local-file':'generated-empty-canvas',sampleHashes:samples?.map(s=>hash(s.bytes)),browser:browser.version(),valid,oldRepeatDelta:baseline,oldToNewDelta:parity,oldResources:a.resources,newResources:c.resources,network:c.network,errors:[...a.errors,...b.errors,...c.errors]},null,2))
    if(!valid)process.exitCode=1
  }
} finally {
  await browser?.close()
  server.close()
}
