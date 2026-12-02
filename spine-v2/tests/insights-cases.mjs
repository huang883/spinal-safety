const analysis = {
  score: 70,
  status: 'warning',
  items: [
    { name: '高低肩', status: 'warning', description: '固定肩部样本' },
    { name: '头部前倾', status: 'warning', description: '固定头部样本' },
    { name: '其他示例', status: 'abnormal', description: '固定异常样本' },
    { name: '正常示例', status: 'normal', description: '固定正常样本' },
  ],
  rawData: { shoulderTilt: 1.25, hipTilt: 0 },
}
const message = content => ({ choices: [{ message: { content } }] })
const plan = {
  title: '固定响应标题', summary: '用于解析回归', exercises: [],
  dailyRoutine: '固定训练说明', precautions: ['固定注意事项'],
}
const problemList = ['pelvis', 'shoulder', 'neck', 'spine', '未知项目']
const fail = { status: 429, data: { error: { message: 'offline fixture' } } }

export const aiCases = {
  'suggestion/success': { type: 'suggestion', input: analysis, data: message('固定文字\n第二行') },
  'suggestion/empty': { type: 'suggestion', input: analysis, data: { choices: [] } },
  'suggestion/missing': { type: 'suggestion', input: analysis, data: {} },
  'suggestion/http-score85': { type: 'suggestion', input: { ...analysis, score: 85, status: 'good' }, ...fail },
  'suggestion/http-score70': { type: 'suggestion', input: analysis, ...fail },
  'suggestion/http-score69': { type: 'suggestion', input: { ...analysis, score: 69, status: 'danger' }, ...fail },
  'suggestion/json-error': { type: 'suggestion', input: analysis, raw: 'not JSON' },
  'suggestion/network': { type: 'suggestion', input: analysis, network: true },
  'suggestion/opt-in-context': { type: 'suggestion', input: { ...analysis, rawData: undefined }, legacyContext: { age: 12, gender: 'female' }, data: message('固定文字') },
  'plan/success': { type: 'plan', input: problemList, data: message(JSON.stringify(plan)) },
  'plan/fenced': { type: 'plan', input: ['neck'], data: message('```json\n' + JSON.stringify(plan) + '\n```') },
  'plan/bad-json': { type: 'plan', input: problemList, data: message('not JSON') },
  'plan/empty': { type: 'plan', input: [], data: { choices: [] } },
  'plan/missing': { type: 'plan', input: ['spine'], data: {} },
  'plan/incomplete': { type: 'plan', input: ['shoulder'], data: message('{}') },
  'plan/null': { type: 'plan', input: [], data: message('null') },
  'plan/http': { type: 'plan', input: ['pelvis'], ...fail },
  'plan/network': { type: 'plan', input: ['未知项目'], network: true },
  'plan/opt-in-context': { type: 'plan', input: ['neck'], legacyContext: analysis, data: message(JSON.stringify(plan)) },
}

const assessments = (...values) => values.map((overall_score, i) => ({
  overall_score,
  risk_level: i % 2 === 0 ? 'high' : 'low',
}))
const executions = (...values) => values.map(completion_rate => ({ completion_rate }))
const education = (...values) => values.map(completed => ({ completed }))
export const predictionCases = {
  historyless: [[], [], []],
  'stored-zero-defaults-to-70': [[{ overall_score: 0, risk_level: '' }], [], []],
  'single-unrounded-risk': [assessments(79), [], []],
  'single-low-risk-boundary': [assessments(59), [], []],
  'three-overlapping-windows': [assessments(90, 80, 60), executions(81), education(0, 1, null)],
  'exactly-80-completion': [assessments(80, 79, 70, 40), executions(80), education(0)],
  'just-above-80-completion': [assessments(80, 79, 70, 40), executions(80.01), education('false')],
  'decline-floor': [assessments(0.5, 30, 20, 60, 70), executions(0, null), education(false)],
  'improvement-and-confidence-ceiling': [assessments(99, 98, 96, 93, 92, 91, 89, 80, 70, 65), executions(...Array(20).fill(99)), education(1, 1, 0)],
  'exact-trend-boundary': [assessments(73, 72, 71, 70, 69, 68), executions(80, 81, null, 90, 95), education(1)],
}

export function fixedFetcher(testCase, calls) {
  return async (url, init) => {
    // Only log protocol fields needed for comparison; never include Authorization.
    calls.push({ url, method: init.method, contentType: init.headers['Content-Type'], body: JSON.parse(init.body) })
    if (testCase.network) throw new Error('simulated network failure')
    return new Response(testCase.raw ?? JSON.stringify(testCase.data), { status: testCase.status ?? 200 })
  }
}
