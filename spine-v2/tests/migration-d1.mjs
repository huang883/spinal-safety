// Exercises the importer against a disposable real local Wrangler D1 instance + HTTP routes.
import { execFileSync, spawn } from 'node:child_process'
import { mkdtempSync, readdirSync, rmSync, writeFileSync } from 'node:fs'
import { once } from 'node:events'
import { createServer } from 'node:net'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import assert from 'node:assert/strict'

const root=fileURLToPath(new URL('..',import.meta.url))
const temp=mkdtempSync(join(tmpdir(),'spine-d1-rehearsal-'))
const state=join(temp,'state')
const env={...process.env,XDG_CONFIG_HOME:join(temp,'config'),WRANGLER_SEND_METRICS:'false',PYTHONDONTWRITEBYTECODE:'1'}
const wrangler=join(root,'node_modules','wrangler','bin','wrangler.js')
const python=process.env.PYTHON||'python3'
const opts={cwd:root,env,encoding:'utf8'}
const run=(bin,args)=>execFileSync(bin,args,opts)
const nodeCall=args=>run(process.execPath,[wrangler,...args])
const sleeper=ms=>new Promise(r=>setTimeout(r,ms))
const listener=createServer().listen(0,'127.0.0.1')
await once(listener,'listening')
const port=listener.address().port
await new Promise(r=>listener.close(r))
const base='http://127.0.0.1:'+port+'/api'
let proc
async function on(){
  const p=spawn(process.execPath,[wrangler,'dev','--local','--port',String(port),'--inspector-port','0','--persist-to',state],{cwd:root,env,stdio:['ignore','pipe','pipe']})
  proc=p
  let logs=''
  for(const pipe of [p.stdout,p.stderr])pipe.on('data',d=>{logs=(logs+d).slice(-6000)})
  for(let i=0;i<100;i++){
    if(p.exitCode!==null)break
    try{if((await fetch(base+'/assessments/history',{signal:AbortSignal.timeout(1000)})).status===401)return}catch{}
    await sleeper(120)
  }
  throw Error('Wrangler failed to serve disposable D1: '+logs)
}
async function off(){
  if(!proc)return
  const p=proc;proc=undefined
  if(p.exitCode!==null)return
  const completed=once(p,'exit')
  p.kill('SIGINT')
  const timer=setTimeout(()=>p.kill('SIGKILL'),5000)
  try{await completed}finally{clearTimeout(timer)}
}
async function post(endpoint,body){
  return fetch(base+endpoint,{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify(body),signal:AbortSignal.timeout(6000)})
}
async function createUser(email){
  const password='D1SyntheticFixture#29'
  const registry=await post('/auth/register',{email,password})
  assert.ok(registry.ok,'fixture signup failed: '+registry.status)
  const login=await post('/auth/login',{email,password})
  assert.ok(login.ok,'fixture login failed')
  const cookie=login.headers.get('set-cookie').split(';')[0]
  const me=await fetch(base+'/auth/me',{headers:{Cookie:cookie}}).then(r=>r.json())
  return {cookie,id:me.user.id}
}
const cli=(fixture,target,apply=false)=>JSON.parse(run(python,['scripts/legacy-import.py','--source',fixture,'--target',target,...(apply?['--apply']:[])]))
try{
  nodeCall(['d1','migrations','apply','spine-v2','--local','--persist-to',state])
  await on()
  const owner=await createUser('migration-owner@example.invalid')
  const other=await createUser('migration-other@example.invalid')
  await off()
  const backend=join(state,'v3','d1','miniflare-D1DatabaseObject')
  const files=readdirSync(backend).filter(f=>/^[a-f0-9]+\.sqlite$/.test(f))
  assert.equal(files.length,1,'D1 local DB layout changed')
  const target=join(backend,files[0])
  writeFileSync(join(backend,'.spine-v2-disposable'),'local-spine-v2-disposable\n',{flag:'wx'})
  const snapshot=JSON.parse(run(python,['-c',"import sys,json;sys.path.insert(0,'tests');from migration_test import fixture;print(json.dumps(fixture()))"]))
  snapshot.user_map={'1':owner.id,'2':other.id}
  const file=join(temp,'synthetic-snapshot.json')
  writeFileSync(file,JSON.stringify(snapshot),{flag:'wx'})
  const preview=cli(file,target)
  assert.equal(preview.mode,'dry-run-rollback')
  assert.equal(preview.tables.posture_assessments.mapped,2)
  cli(file,target,true)
  const repeated=cli(file,target,true)
  assert.equal(repeated.tables.posture_assessments.existing,4)
  await on()
  async function get(url,cookie){
    const r=await fetch(base+url,{headers:{Cookie:cookie}})
    return [r.status,await r.json()]
  }
  const [a,A]=await get('/assessments/legacy-workers-test-12',owner.cookie)
  const [b,B]=await get('/assessments/legacy-workers-test-13',owner.cookie)
  const [no]=await get('/assessments/legacy-workers-test-12',other.cookie)
  const [h,H]=await get('/assessments/history',owner.cookie)
  assert.deepEqual([a,b,no,h],[200,200,404,200])
  assert.deepEqual([A.data.overall_score,B.data.overall_score,A.data.head_forward_angle,A.data.shoulder_level_diff],[91,71,null,0])
  assert.equal(A.data.views_json,null)
  assert.equal(A.data.created_at,'2025-03-12 09:15:00')
  assert.deepEqual(H.data.map(r=>r.id),['legacy-workers-test-13','legacy-workers-test-12'])
  const [after,openedAgain]=await get('/assessments/legacy-workers-test-12',owner.cookie)
  assert.equal(after,200)
  assert.deepEqual(openedAgain,A)
  console.log(JSON.stringify({input:'synthetic only',engine:'Wrangler local D1',dryRun:preview.mode,
    mappedReports:preview.tables.posture_assessments.mapped,archivedReports:preview.tables.posture_assessments.archive_only,
    alreadyImported:repeated.tables.posture_assessments.existing,reportA:{id:A.data.id,score:A.data.overall_score,head:A.data.head_forward_angle,shoulder:A.data.shoulder_level_diff},
    reportB:{id:B.data.id,score:B.data.overall_score},crossAccountStatus:no,reportAReopened:true},null,2))
} finally {
  await off()
  rmSync(temp,{recursive:true,force:true})
}
