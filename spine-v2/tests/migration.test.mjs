import { test } from 'node:test'
import { execFileSync } from 'node:child_process'
import { fileURLToPath } from 'node:url'
test('legacy migration local fixture: source read-only, archival mapping, rollback, duplicate, ownership', ()=>{
  execFileSync(process.env.PYTHON||'python3',[fileURLToPath(new URL('./migration_test.py',import.meta.url))],{stdio:'inherit',env:{...process.env,PYTHONDONTWRITEBYTECODE:'1'}})
})
