import { Hono } from 'hono'
import { accounts, type AccountEnv } from './accounts'
import { assessments } from './assessments'
import { learning } from './learning'
import { live } from './live'
import { commerce } from './commerce'
import { admin, maintenanceGate } from './admin'

const app = new Hono<AccountEnv>()
app.use('/api/*', async (c, next) => {
  const origin = c.req.header('Origin')
  if (origin && c.req.method !== 'GET' && c.req.method !== 'HEAD' && origin !== new URL(c.req.url).origin) {
    return c.json({ success: false, message: '请在本应用页面内操作' }, 403)
  }
  await next()
  c.header('Cache-Control', 'no-store')
  c.header('X-Content-Type-Options', 'nosniff')
  c.header('Referrer-Policy', 'no-referrer')
})
app.use('/api/*',maintenanceGate)
app.get('/api/health', c => c.json({ success: true }))
app.route('/api', accounts)
app.route('/api', assessments)
app.route('/api', learning)
app.route('/api', live)
app.route('/api', commerce)
app.route('/api', admin)
app.notFound(c => c.json({ success: false, message: '未找到该入口' }, 404))
app.onError((error, c) => {
  console.error('API request failed:', error instanceof Error ? error.message : 'unknown error')
  return c.json({ success: false, message: '服务暂时不可用，请稍后重试' }, 500)
})
export default app
