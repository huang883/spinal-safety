// Re-record from an independent, unmodified personal copy of the user's audit ZIP.
// Usage: node tests/insights-record-baseline.mjs '/absolute/path/to/9087(2).zip'
import { execFileSync } from 'node:child_process'
import { stripTypeScriptTypes } from 'node:module'
import { createHash } from 'node:crypto'
import { writeFileSync } from 'node:fs'
import { runInNewContext } from 'node:vm'
import { aiCases, predictionCases, fixedFetcher } from './insights-cases.mjs'

if (!process.argv[2]) throw new Error('Provide the original baseline ZIP path.')
const zip = process.argv[2]
const extract = name => execFileSync('python3', ['-c',
  'from zipfile import ZipFile; import sys; sys.stdout.buffer.write(ZipFile(sys.argv[1]).read(sys.argv[2]))',
  zip, name], { encoding: 'utf8' })

const aiPath = '9087/frontend/src/api/aiSuggestion.ts'
const predictionPath = '9087/workers/src/routes/predictions.ts'
const predictionText = extract(predictionPath)
const fnStart = predictionText.indexOf('function calculatePrediction(')
const fnEnd = predictionText.indexOf('// 计算趋势', fnStart)
if (fnStart < 0 || fnEnd < 0) throw new Error('Unexpected legacy prediction source.')
const predictionSource = predictionText.slice(fnStart, fnEnd)
// Remove the original key before the old module enters the sandbox. All calls below
// are made to our fixed fetch function, with no network or filesystem in the sandbox.
const aiSource = extract(aiPath).replace(/^const API_KEY\s*=.*$/m, 'const API_KEY = "offline-golden-fixture"')
if (!aiSource.includes('const API_KEY = "offline-golden-fixture"')) throw new Error('Unexpected legacy key declaration.')
const legacyAi = stripTypeScriptTypes(aiSource.replace(/^import .*\r?\n/m, '').replace(/^export /gm, ''),
  { mode: 'strip' })
const legacyPrediction = stripTypeScriptTypes(predictionSource, { mode: 'strip' })
const fixedConsole = { log() {}, error() {} }
const ai = {}
for (const [key, item] of Object.entries(aiCases)) {
  const calls = []
  const fn = item.type === 'suggestion' ? 'generateAISuggestion' : 'generateTrainingPlan'
  const execute = runInNewContext(legacyAi + '\n' + fn, { fetch: fixedFetcher(item, calls), console: fixedConsole })
  const output = await execute(item.input, item.legacyContext)
  ai[key] = { calls, output }
}
const predict = runInNewContext(legacyPrediction + '\ncalculatePrediction', {})
const predictions = Object.fromEntries(Object.entries(predictionCases).map(([key, args]) => [key, predict(...args)]))
const hash = text => createHash('sha256').update(text).digest('hex')
writeFileSync(new URL('./insights-legacy-goldens.json', import.meta.url), JSON.stringify({
  source: {
    archive: '9087(2).zip',
    advice: { path: aiPath, sanitizedSha256: hash(aiSource) },
    prediction: { path: predictionPath, functionSha256: hash(predictionSource) },
  },
  ai, predictions,
}, null, 2) + '\n')
