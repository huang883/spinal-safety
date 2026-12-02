import { test } from 'node:test'
import assert from 'node:assert/strict'
import { analyzeFrame, angleAt, summarizeBalance, summarizeRepetitions, usableLandmark } from '../src/live/metrics.ts'

const mark=(x,y,visibility=1)=>({x,y,visibility})
const limbs=(changes={})=>{
  const l=Array.from({length:33},()=>mark(0,0,0))
  for(const [i,p] of Object.entries({11:mark(.35,.2),12:mark(.65,.23),13:mark(.25,.3),14:mark(.72,.33),15:mark(.26,.42),16:mark(.72,.44),23:mark(.4,.45),24:mark(.6,.47),25:mark(.4,.65),26:mark(.6,.67),27:mark(.4,.85),28:mark(.6,.87),...changes}))l[i]=p
  return l
}
const frame=(t,changes={},size=[640,480])=>({timeMs:t,width:size[0],height:size[1],landmarks:limbs(changes)})
const approx=(x,y,tol=1e-8)=>assert.ok(Math.abs(x-y)<tol,`${x} ≠ ${y}`)
test('Interior angles account for source frame aspect ratio and are invariant under mirror',()=>{
  const a=mark(.3,.3),b=mark(.5,.5),c=mark(.7,.3)
  approx(angleAt(a,b,c,100,100),90)
  approx(angleAt(a,b,c,200,100),126.86989764584402)
  approx(angleAt(a,b,c,100,200),53.13010235415599)
  const mirrored=[a,b,c].map(p=>({...p,x:1-p.x}))
  approx(angleAt(...mirrored,200,100),angleAt(a,b,c,200,100))
  assert.equal(angleAt(a,a,c,640,480),null)
  assert.equal(angleAt(a,b,c,0,480),null)
})
test('Visibility, side identity and missing frame semantics, normalized height differences',()=>{
  const initial=analyzeFrame(frame(0))
  approx(initial.angles.leftKnee,180,1e-5)
  approx(initial.angles.rightKnee,180,1e-5)
  approx(initial.shoulderHeightDiff,-.03)
  approx(initial.hipHeightDiff,-.02)
  approx(initial.hipCenter.x,.5)
  approx(initial.hipCenter.y,.46)
  const lost=analyzeFrame(frame(1,{25:mark(.4,.65,.49)}))
  assert.equal(lost.angles.leftKnee,null)
  approx(lost.angles.rightKnee,180,1e-5)
  assert.equal(lost.joints.leftKnee,null)
  const occluded=analyzeFrame({...frame(1),landmarks:null})
  assert.ok(Object.values(occluded.angles).every(a=>a===null))
  assert.equal(occluded.hipCenter,null)
  assert.equal(usableLandmark(mark(-.1,.2)),false)
  assert.equal(usableLandmark(mark(.2,.2,.5)),true)
})
test('Balance summarizes only observable contiguous intervals, no gap interpolation or duplicate clocks',()=>{
  const both=(x,y)=>({23:mark(x-.1,y),24:mark(x+.1,y)})
  const a=frame(0,both(.5,.5)), b=frame(100,both(.53,.54)), c=frame(600,both(.56,.58)),
        d=frame(700,both(.59,.62)), e=frame(800,both(.62,.66))
  const result=summarizeBalance([a,b,b,c,d,{...d,timeMs:750,landmarks:null},e])
  assert.equal(result.samples,5)
  assert.equal(result.observedMs,200)
  assert.equal(result.trajectory.filter(p=>p===null).length,2)
  approx(result.pathLength,2*Math.hypot(.03*640/480,.04))
  approx(result.maxDisplacement,Math.hypot(.12*640/480,.16))
  const resize=summarizeBalance([a,frame(100,both(.5,.5),[480,640])])
  assert.equal(resize.observedMs,0)
  approx(resize.maxDisplacement,0)
})
test('Repeated ranges only count genuine, usable unique samples for selected joint',()=>{
  const f=frame(0),bend=frame(100,{27:mark(.6,.65)}),miss=frame(200,{25:mark(.4,.65,0)})
  const reps=summarizeRepetitions([[f,bend,bend,miss],[miss]],'leftKnee')
  approx(reps[0].min,90);approx(reps[0].max,180,1e-5)
  assert.equal(reps[0].samples,2)
  assert.deepEqual(reps[1],{min:null,max:null,samples:0})
})
