import { after, before, test } from 'node:test'
import assert from 'node:assert/strict'
import { readFile } from 'node:fs/promises'
import { fileURLToPath } from 'node:url'
import { build } from 'esbuild'
import { Miniflare } from 'miniflare'

let runtime: Miniflare
let db: Awaited<ReturnType<Miniflare['getD1Database']>>
let owner: { id: string, token: string }
let stranger: { id: string, token: string }
const reportId = 'test-report-A'
const inaccessibleReportId = 'test-report-B'
const requestInput = () => ({
  requestId: crypto.randomUUID(), exercise: 'balance', side: 'left', joint: 'knee',
  before: { value: 90, timeMs: 615.5 }, after: { value: 102.5, timeMs: 4637.9 },
  sampleCount: 50, observedMs: 4022, totalMs: 4500, reportId,
  balance: { maxDisplacement: 0.025, pathLength: 0.42, samples: 60 },
  balanceCondition: { support: 'right', vision: 'open' },
  repetitions: [{ min: 85, max: 98, samples: 12 }, { min: 86, max: 102, samples: 14 }],
})
async function call(method: string, path: string, input?: unknown, token?: string) {
  const res = await runtime.dispatchFetch(`https://spine.test/api${path}`, {
    method, headers: {
      ...(input === undefined ? {} : { 'content-type': 'application/json' }),
      ...(token ? { authorization: `Bearer ${token}` } : {}),
    }, ...(input === undefined ? {} : { body: JSON.stringify(input) }),
  })
  return { status: res.status, body: await res.json() as any }
}

before(async () => {
  const artifact = await build({
    stdin: {
      contents: "import { Hono } from 'hono'; import { accounts } from './src/server/accounts'; import { live } from './src/server/live'; const app=new Hono(); app.route('/api',accounts).route('/api',live); export default app;",
      resolveDir: fileURLToPath(new URL('..', import.meta.url)), loader: 'ts',
    }, bundle: true, write: false, format: 'esm',
  })
  runtime = new Miniflare({
    enableDevRegistry: false,
    workers: [{ config: {
      name: 'spine-live-api-test', compatibilityDate: '2026-03-01',
      manifest: { mainModule: 'index.js', modules: { 'index.js': { type: 'esm', contents: artifact.outputFiles[0].text } } },
      env: { DB: { type: 'd1', id: 'spine-live-api-test-db' } },
    } }],
  })
  db = await runtime.getD1Database('DB')
  for (const migration of ['0001_accounts', '0002_assessments', '0003_learning', '0004_live']) {
    const sql = await readFile(new URL(`../migrations/${migration}.sql`, import.meta.url), 'utf-8')
    await db.batch(sql.split(';').map(x => x.trim()).filter(Boolean).map(x => db.prepare(x)))
  }
  const account = async (phone: string) => {
    const credentials = { phone, password: 'only-local-integration-tests' }
    assert.equal((await call('POST', '/auth/register', credentials)).status, 200)
    const login = await call('POST', '/auth/login', credentials)
    assert.equal(login.status, 200)
    return { id: login.body.user.id, token: login.body.token }
  }
  owner = await account('13800000005')
  stranger = await account('13800000006')
  for (const [id, userId] of [[reportId, owner.id], [inaccessibleReportId, stranger.id]]) {
    await db.prepare(`INSERT INTO posture_assessments(id,user_id,request_id,overall_score,risk_level) VALUES(?,?,?,?,?)`)
      .bind(id, userId, crypto.randomUUID(), 86, 'low').run()
  }
})
after(async () => { await runtime?.dispose() })

test('capture deltas, linked report ownership, concurrent retry and isolated history', async () => {
  const input = requestInput()
  assert.equal((await call('POST', '/live/trainings', input)).status, 401)
  assert.equal((await call('POST', '/live/trainings', { ...input, reportId: inaccessibleReportId }, owner.token)).status, 404)
  assert.equal((await call('POST', '/live/trainings', input, stranger.token)).status, 404)
  const pair = await Promise.all([
    call('POST', '/live/trainings', input, owner.token),
    call('POST', '/live/trainings', input, owner.token),
  ])
  assert.deepEqual(pair.map(r => r.status).sort(), [200, 201])
  const [first] = pair
  assert.equal(first.body.id, pair[1].body.id)
  assert.equal(first.body.data.delta, 12.5)
  assert.equal(first.body.data.unit, 'deg')
  assert.equal(first.body.data.balanceUnit, 'frame-height-fraction')
  assert.equal(first.body.data.metricVersion, 'pose-2d-v2')
  assert.equal(first.body.data.reportId, reportId)
  assert.equal(first.body.data.requestId, undefined)
  assert.deepEqual(first.body.data.repetitions, input.repetitions)
  assert.deepEqual(first.body.data.before, input.before)
  const id = first.body.id
  assert.equal((await call('POST', '/live/trainings', { ...input, joint: 'hip' }, owner.token)).status, 409)
  assert.equal((await call('GET', '/live/trainings/' + id, undefined, stranger.token)).status, 404)
  assert.deepEqual((await call('GET', '/live/trainings', undefined, stranger.token)).body.data, [])

  const second = await call('POST', '/live/trainings', {
    ...input, requestId: crypto.randomUUID(), after: { ...input.after, value: 89 },
  }, owner.token)
  const mismatched = await call('POST', '/live/trainings', {
    ...input, requestId: crypto.randomUUID(), side: 'right', reportId: undefined,
  }, owner.token)
  assert.equal(second.body.data.delta, -1)
  assert.equal(mismatched.body.data.reportId, null)
  const comparison = await call('GET',
    '/live/trainings?exercise=balance&side=left&joint=knee&metricVersion=pose-2d-v2', undefined, owner.token)
  assert.deepEqual(comparison.body.data.map((r: { id: string }) => r.id), [second.body.id, id])
  assert.deepEqual((await call('GET', '/live/trainings/' + id, undefined, owner.token)).body.data, first.body.data)
  // Simulate a preserved measurement from before the camera configuration changed.
  await db.prepare('UPDATE live_trainings SET metric_version=? WHERE id=?').bind('pose-2d-v1', id).run()
  const legacy = await call('GET', '/live/trainings?metricVersion=pose-2d-v1', undefined, owner.token)
  assert.deepEqual(legacy.body.data.map((r: { id: string }) => r.id), [id])
  const retryLegacy = await call('POST', '/live/trainings', input, owner.token)
  assert.equal(retryLegacy.status, 200)
  assert.equal(retryLegacy.body.data.metricVersion, 'pose-2d-v1')
  const newOnly = await call('GET', '/live/trainings?exercise=balance&side=left&joint=knee&metricVersion=pose-2d-v2', undefined, owner.token)
  assert.deepEqual(newOnly.body.data.map((r: { id: string }) => r.id), [second.body.id])
  assert.equal((await call('GET', '/live/trainings?side=center', undefined, owner.token)).status, 400)
  const strangerSave = await call('POST', '/live/trainings', { ...input, reportId: inaccessibleReportId }, stranger.token)
  assert.equal(strangerSave.status, 201)
  assert.notEqual(strangerSave.body.id, id)
  assert.equal((await call('GET', '/live/trainings', undefined, stranger.token)).body.data.length, 1)
})

test('reject invalid/extra measurements and never write to old data tables', async () => {
  async function snapshot() {
    const result = await db.batch([
      db.prepare('SELECT * FROM posture_assessments ORDER BY seq'),
      db.prepare('SELECT * FROM exercise_records'),
      db.prepare('SELECT * FROM education_records'),
      db.prepare('SELECT * FROM ai_predictions'),
    ])
    return result.map(r => r.results)
  }
  const before = await snapshot()
  const input = requestInput()
  for (const invalid of [
    { ...input, before: undefined },
    { ...input, before: { value: -0.1, timeMs: 3 } },
    { ...input, after: { ...input.after, timeMs: input.before.timeMs } },
    { ...input, observedMs: input.totalMs + 1 },
    { ...input, sampleCount: 1 },
    { ...input, balance: { ...input.balance, samples: 18_001 } },
    { ...input, repetitions: [{ min: 80, max: 70, samples: 3 }] },
    { ...input, repetitions: [{ min: 70, max: 80, samples: input.sampleCount + 1 }] },
    { ...input, points: [] },
    { ...input, before: { ...input.before, photo: 'data:' } },
    { ...input, userId: stranger.id },
  ]) {
    assert.equal((await call('POST', '/live/trainings', invalid, owner.token)).status, 400)
  }
  const saved = await call('POST', '/live/trainings', input, owner.token)
  assert.equal(saved.status, 201)
  assert.deepEqual(await snapshot(), before)
  const row = await db.prepare('SELECT request_summary FROM live_trainings WHERE id=?').bind(saved.body.id)
    .first<{ request_summary: string }>()
  assert.deepEqual(Object.keys(JSON.parse(row!.request_summary)).sort(),
    Object.keys(input).filter(k => k !== 'requestId').sort())
})
