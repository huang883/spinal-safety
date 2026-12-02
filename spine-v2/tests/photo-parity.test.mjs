import { test } from 'node:test'
import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { existsSync } from 'node:fs'
import { stripTypeScriptTypes } from 'node:module'
import { resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { acceptedPoints, canvasSize, deviceProfileFor, photoOptions } from '../src/photo/index.ts'
import { failedAnalysis, hasValidItems, legacyAssessmentFields, scoreFront, scoreSide, scoreViews } from '../src/photo/scoring.ts'

const legacyZip = process.env.LEGACY_ZIP || fileURLToPath(new URL('../../spine-input/9087(2).zip',import.meta.url))
const legacyTest = {skip:!existsSync(legacyZip)&&'set LEGACY_ZIP to the original 9087(2).zip'}
function original(file) {
  return execFileSync('unzip',['-p',resolve(legacyZip),'9087/frontend/src/'+file],{encoding:'utf8'})
}
const importSource = code=>import('data:text/javascript;base64,'+Buffer.from(stripTypeScriptTypes(code)).toString('base64'))
const normal=()=>Array.from({length:33},()=>({x:0,y:0,score:.95}))
const severe=()=>{const a=normal();a[0].x=.125;a[7].x=.24;a[7].y=.07;a[11].x=.125;a[11].y=.06;a[12].x=.03;a[23].y=.04;return a}
const asResult=landmarks=>landmarks&&({landmarks})
const ASSET='https://cdn.jsdelivr.net/npm/@mediapipe/pose@0.5.1675469404/'

test('photo config rejects exact visibility boundary and retains original names and coordinates',()=>{
  assert.equal(deviceProfileFor('Mozilla iPhone'),'mobile')
  assert.equal(deviceProfileFor('Mozilla Windows'),'desktop')
  assert.deepEqual(photoOptions('desktop'),{modelComplexity:1,smoothLandmarks:false,enableSegmentation:false,minDetectionConfidence:.5,minTrackingConfidence:.5})
  assert.deepEqual(photoOptions('mobile'),{modelComplexity:0,smoothLandmarks:false,enableSegmentation:false,minDetectionConfidence:.3,minTrackingConfidence:.3})
  assert.deepEqual(canvasSize(701,303,'desktop'),{width:640,height:278})
  assert.deepEqual(canvasSize(701,303,'mobile'),{width:384,height:166})
  assert.deepEqual(canvasSize(33,15,'mobile'),{width:34,height:16})
  for(const [device,cutoff,min] of [['mobile',.2,8],['desktop',.5,12]]) {
    const marks=Array.from({length:33},(_,i)=>({x:1.01,y:-.02,visibility:i<min?cutoff+1e-9:cutoff}))
    const result=acceptedPoints(marks,device)
    assert.deepEqual(result[0],{x:1.01,y:-.02,score:cutoff+1e-9,name:'nose'})
    assert.equal(result[32].name,'right_foot_index')
    marks[min-1].visibility=cutoff
    assert.equal(acceptedPoints(marks,device),null)
  }
})
test('legacy score/persistence invariants run without the legacy archive',()=>{
  const front=normal(), side=severe(), back=severe()
  const dual=scoreViews({front,side,back:null},'desktop')
  const triple=scoreViews({front,side,back},'desktop')
  assert.equal(dual.score,70)
  assert.equal(triple.score,dual.score)
  assert.deepEqual(triple.items.slice(-2).map(x=>x.name),['高低肩','骨盆倾斜'])
  assert.equal(scoreViews({front:null,side,back},'desktop').score,50)
  assert.equal(hasValidItems(scoreViews({front:null,side:null,back},'desktop')),false)
  assert.equal(hasValidItems(failedAnalysis()),false)
  assert.deepEqual(legacyAssessmentFields(dual),{
    overall_score:70,head_forward_angle:null,shoulder_level_diff:null,spine_curvature:9.375,pelvis_tilt:null,
    risk_level:'medium',keypoints_data:dual.items,
  })
})
test('independent original source parity: all view outcome combinations, threshold bands, persistence',legacyTest,async()=>{
  const ui=original('pages/AIDetect.tsx')
  const choose=ui.slice(ui.indexOf('let finalResult: PostureAnalysis'),ui.indexOf('      setAnalysisResult(finalResult)'))
  const save=ui.slice(ui.indexOf('const headItem = result.items.find'),ui.indexOf("      console.log('[AIDetect] 检测结果已保存到数据库')")).replace('await assessmentAPI.save','return')
  const fail=ui.slice(ui.indexOf('const errorResult: PostureAnalysis'),ui.indexOf('      setAnalysisResult(errorResult)'))
  const old=await importSource(original('utils/poseDetection.ts')+`
    export function legacyViews(frontPose,sidePose,backPose) { ${choose} return finalResult }
    export function legacySave(result, aiSuggestion='fixture') { ${save} }
    export function legacyFailure() { ${fail} return errorResult }
  `)
  const savedConsole=globalThis.console
  try {
    globalThis.console={log(){},warn(){},error(){}}
    for(const device of ['mobile','desktop']) {
      Object.defineProperty(globalThis,'navigator',{configurable:true,value:{userAgent:device==='mobile'?'Android':'Windows'}})
      for(let n=0;n<8;n++) {
        const front=n&1?severe():null, side=n&2?severe():null, back=n&4?normal():null
        assert.deepEqual(scoreViews({front,side,back},device),old.legacyViews(...[front,side,back].map(asResult)))
      }
      const con=device==='mobile'?.2:.3
      for(const [metric,limits,set] of [
        ['shoulder',[2,4],(a,v)=>a[12].y=v],['hip',[1.5,3],(a,v)=>a[24].y=v],
        ['head',[1.5,3],(a,v)=>a[8].y=v],['midline',[5],(a,v)=>a[0].x=v],
        ['forward',[4,8],(a,v)=>a[7].x=v],['round',[5,10],(a,v)=>a[11].x=v],
      ]) for(const t of limits) for(const delta of [-1e-7,0,1e-7]) for(const confidence of [con-1e-7,con,con+1e-7,.95]) {
        const a=normal().map(m=>({...m,score:confidence}));set(a,(t+delta)/100)
        assert.deepEqual(scoreFront(a,device),old.analyzeFrontPose(asResult(a)),metric)
        assert.deepEqual(scoreSide(a,device),old.analyzeSidePose(asResult(a)),metric)
      }
      const a=severe(); a[7].x=-.89;a[11].score=0;a[23].score=undefined
      const b=normal().slice(0,7)
      for(const c of [b,a,normal(),severe()]) {
        assert.deepEqual(scoreFront(c,device),old.analyzeFrontPose(asResult(c)))
        assert.deepEqual(scoreSide(c,device),old.analyzeSidePose(asResult(c)))
        const result=scoreViews({front:c,side:c,back:c},device)
        const fields=old.legacySave(result)
        delete fields.ai_suggestions
        for(const k of ['head_forward_angle','shoulder_level_diff','spine_curvature','pelvis_tilt'])fields[k] ||= null
        assert.deepEqual(legacyAssessmentFields(result),fields)
      }
      assert.deepEqual(failedAnalysis(),old.legacyFailure())
    }
  } finally {globalThis.console=savedConsole}
})
test('independent legacy DOM and detector parity on deterministic model output',legacyTest,async()=>{
  const oldSource=original('utils/poseDetection.ts')
  const newSource=stripTypeScriptTypes(execFileSync('cat',[fileURLToPath(new URL('../src/photo/index.ts',import.meta.url))],{encoding:'utf8'})).replaceAll('./scoring.ts',new URL('../src/photo/scoring.ts',import.meta.url).href)
  const timer=globalThis.setTimeout
  const savedConsole=globalThis.console
  const originalGlobals=Object.fromEntries(['navigator','window','document'].map(k=>[k,Object.getOwnPropertyDescriptor(globalThis,k)]))
  try {
    globalThis.console={log(){},warn(){},error(){}}
    globalThis.setTimeout=(fn,ms,...rest)=>{
      const id=timer(fn,ms===500?0:ms,...rest)
      if(ms>=10000)id.unref()
      return id
    }
    for(const device of ['desktop','mobile']) {
      const min=device==='mobile'?8:12, cutoff=device==='mobile'?.2:.5
      const marks=Array.from({length:33},(_,i)=>({x:i/12,y:-i/10,visibility:i<min?cutoff+.01:i===31?undefined:cutoff}))
      async function run(branch) {
        const trace=[]
        let sending=0, latest
        class FakePose {
          constructor(config){trace.push(['asset',config.locateFile('pose_web.binarypb')])}
          setOptions(options){trace.push(['options',options])}
          initialize(){trace.push(['init']);return Promise.resolve()}
          onResults(handler){latest=handler}
          async send({image}){
            trace.push(['send',image.width,image.height])
            latest({poseLandmarks:device==='mobile'&&sending++===0?[]:marks})
          }
        }
        Object.defineProperty(globalThis,'navigator',{configurable:true,value:{userAgent:device==='mobile'?'iPhone':'Windows'}})
        Object.defineProperty(globalThis,'window',{configurable:true,value:{Pose:FakePose}})
        Object.defineProperty(globalThis,'document',{configurable:true,value:{createElement:type=>{
          assert.equal(type,'canvas')
          return {getContext:(...params)=>{
            trace.push(['context',...params])
            return {fillStyle:null,fillRect(...rect){trace.push(['fill',this.fillStyle,...rect])},drawImage(...draw){trace.push(['draw',...draw.slice(1)])}}
          }}
        }}})
        const img={naturalWidth:701,naturalHeight:303,complete:true}
        const suffix='\n// '+device+branch
        const lib=await (branch==='old'?importSource(oldSource+suffix):import('data:text/javascript;base64,'+Buffer.from(newSource+suffix).toString('base64')))
        const accepted=branch==='old'?(await lib.detectPoseFromImage(img))?.landmarks:await lib.detectPhotoPoints(img,device)
        assert.equal(accepted.length,33)
        assert.equal(trace[0][1],(branch==='old'?ASSET:'/vendor/mediapipe-pose/')+'pose_web.binarypb')
        trace[0][1]='pose_web.binarypb'
        return {trace,accepted}
      }
      assert.deepEqual(await run('new'),await run('old'))
    }
  } finally {
    globalThis.console=savedConsole
    globalThis.setTimeout=timer
    for(const [k,d] of Object.entries(originalGlobals)) if(d)Object.defineProperty(globalThis,k,d);else delete globalThis[k]
  }
})
