import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { test } from 'node:test'
import { generateAISuggestion, generateTrainingPlan, isRenderableTrainingPlan } from '../src/legacy-insights/deepseek.ts'
import { calculatePrediction } from '../src/legacy-insights/prediction.ts'
import { aiCases, predictionCases, fixedFetcher } from './insights-cases.mjs'

const goldens = JSON.parse(readFileSync(new URL('./insights-legacy-goldens.json', import.meta.url), 'utf8'))
for (const [name, item] of Object.entries(aiCases)) {
  test('legacy DeepSeek protocol and result: ' + name, async () => {
    const calls = []
    const fetcher = fixedFetcher(item, calls)
    const options = { apiKey: 'offline-golden-fixture', fetcher }
    const output = item.type === 'suggestion'
      ? await generateAISuggestion(item.input, { ...options, userInfo: item.legacyContext })
      : await generateTrainingPlan(item.input, { ...options, analysisData: item.legacyContext })
    assert.deepEqual({ calls, output }, goldens.ai[name])
  })
}
for (const [name, args] of Object.entries(predictionCases)) {
  test('legacy four-week prediction: ' + name, () => {
    assert.deepEqual(calculatePrediction(...args), goldens.predictions[name])
  })
}
test('no service secret: local fallback makes no external call', async () => {
  const fetcher = async () => assert.fail('Unexpected external request')
  assert.equal(
    await generateAISuggestion(aiCases['suggestion/http-score70'].input, { fetcher }),
    goldens.ai['suggestion/http-score70'].output,
  )
  assert.deepEqual(await generateTrainingPlan([], { fetcher }), goldens.ai['plan/empty'].output)
})

test('presentation guard detects unrenderable accepted JSON without modifying the original payload', () => {
  assert.equal(isRenderableTrainingPlan(goldens.ai['plan/success'].output), true)
  assert.equal(isRenderableTrainingPlan(goldens.ai['plan/empty'].output), true)
  assert.equal(isRenderableTrainingPlan(goldens.ai['plan/null'].output), false)
  assert.equal(isRenderableTrainingPlan(goldens.ai['plan/incomplete'].output), false)
  assert.equal(isRenderableTrainingPlan({ ...goldens.ai['plan/success'].output, exercises: [null] }), false)
})
