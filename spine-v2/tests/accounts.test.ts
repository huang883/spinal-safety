import { fileURLToPath } from 'node:url'
import { after, before, test } from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { build } from 'esbuild';
import { Miniflare } from 'miniflare';

let runtime: Miniflare;
before(async () => {
  const worker = await build({
    stdin: {
      contents: "import { Hono } from 'hono'; import { accounts } from './src/server/accounts'; const app=new Hono(); app.route('/api',accounts); export default app;",
      resolveDir: fileURLToPath(new URL('..', import.meta.url)), loader: 'ts',
    },
    bundle: true, write: false, format: 'esm',
  });
  runtime = new Miniflare({
    enableDevRegistry: false,
    workers: [{ config: {
      name: 'spine-accounts-test', compatibilityDate: '2026-03-01',
      manifest: { mainModule: 'index.js', modules: { 'index.js': { type: 'esm', contents: worker.outputFiles[0].text } } },
      env: { DB: { type: 'd1', id: 'spine-accounts-test-db' } },
    } }],
  });
  const db = await runtime.getD1Database('DB');
  const sql = await readFile(new URL('../migrations/0001_accounts.sql', import.meta.url), 'utf8');
  await db.batch(sql.split(';').map(q => q.trim()).filter(Boolean).map(q => db.prepare(q)));
});
after(async () => { await runtime?.dispose(); });

const profile = {
  ageGroup: 'youth', gender: '男', age: 21, height: '180', weight: '71.5', consentAgreed: true,
  occupation: '学生', exerciseHabit: '有', exerciseWeekly: '3次', sittingHoursYouth: '4–6小时',
  screenTimeYouth: '3–4小时', badPostureHabits: ['低头', '久坐'], spinePostureIssues: ['无'],
  spineIssues: ['无'], chronicPain: ['无'], postureCorrection: ['无'], postureEducation: '了解',
};

async function request(method: string, path: string, data?: unknown, auth?: string, extra?: Record<string, string>) {
  const response = await runtime.dispatchFetch(`https://spine.test/api${path}`, {
    method,
    headers: {
      ...(data === undefined ? {} : { 'Content-Type': 'application/json' }),
      ...(auth ? auth.startsWith('spine_session=') ? { Cookie: auth } : { Authorization: `Bearer ${auth}` } : {}),
      ...extra,
    },
    ...(data === undefined ? {} : { body: JSON.stringify(data) }),
  });
  return { status: response.status, headers: response.headers, body: await response.json() as any };
}

test('legacy phone registration, cookie/Bearer login, isolated profiles, revocation and re-login', async () => {
  const first = { phone: '13800000001', password: 'local-only-password1' };
  const second = { phone: '13800000002', password: 'local-only-password2', name: '本地测试用户 B' };
  assert.equal((await request('POST', '/auth/register', first)).status, 200);
  assert.equal((await request('POST', '/auth/register', first)).status, 400);
  assert.equal((await request('POST', '/auth/register', { ...second, phone: '123' })).status, 400);
  assert.equal((await request('POST', '/auth/register', second)).status, 200);
  assert.equal((await request('POST', '/auth/login', { ...first, password: 'invalid' })).status, 401);
  const a = await request('POST', '/auth/login', first);
  const b = await request('POST', '/auth/login', second);
  assert.equal(a.status, 200);
  assert.equal(b.status, 200);
  assert.equal(a.body.user.name, 'U000001');
  assert.equal(b.body.user.name, second.name);
  assert.notEqual(a.body.user.id, b.body.user.id);
  assert.equal(a.body.user.role, 'user');
  assert.equal(a.body.user.password_hash, undefined);
  assert.match(a.headers.get('set-cookie') ?? '', /HttpOnly/);
  assert.match(a.headers.get('set-cookie') ?? '', /Secure/);
  assert.match(a.headers.get('set-cookie') ?? '', /SameSite=Strict/);
  const aCookie = a.headers.get('set-cookie')!.split(';')[0];
  assert.equal((await request('GET', '/auth/me', undefined, aCookie)).body.user.id, a.body.user.id);
  assert.equal((await request('GET', '/profile')).status, 401);
  assert.equal((await request('GET', '/profile', undefined, aCookie)).body.profile, null);

  const saved = await request('POST', '/profile', { ...profile, userId: b.body.user.id }, aCookie);
  assert.equal(saved.status, 200);
  assert.equal(saved.body.profile.userId, a.body.user.id);
  assert.equal(saved.body.profile.badPostureHabits, '低头,久坐');
  assert.equal(saved.body.profile.weight, 71.5);
  assert.deepEqual(saved.body.data, saved.body.profile);
  assert.equal((await request('PUT', '/profile', { height: 129 }, b.body.token)).status, 404);
  assert.equal((await request('GET', '/profile', undefined, b.body.token)).body.profile, null);

  const changed = await request('PUT', '/profile', { weight: 72.5 }, aCookie);
  assert.equal(changed.status, 200);
  assert.equal(changed.body.profile.id, saved.body.profile.id);
  assert.equal(changed.body.profile.height, 180);
  assert.equal(changed.body.profile.weight, 72.5);

  assert.equal((await request('POST', '/auth/logout', undefined, aCookie, { 'Sec-Fetch-Site': 'cross-site' })).status, 403);
  assert.equal((await request('POST', '/auth/logout', undefined, aCookie)).status, 200);
  assert.equal((await request('GET', '/profile', undefined, a.body.token)).status, 401);
  const renewed = await request('POST', '/auth/login', { ...first, cookieOnly: true });
  assert.equal(renewed.body.token, undefined);
  assert.equal((await request('GET', '/profile', undefined, renewed.headers.get('set-cookie')!.split(';')[0])).body.profile.weight, 72.5);
  const db = await runtime.getD1Database('DB');
  const found = await db.prepare('SELECT token_hash FROM sessions WHERE user_id=?').bind(b.body.user.id).first<{ token_hash: string }>();
  assert.notEqual(found?.token_hash, b.body.token);
});

test('child and teen questionnaire fields, validation and explicit refusal', async () => {
  const account = { email: 'profile@example.test', password: 'local-only-password5' };
  assert.equal((await request('POST', '/auth/register', account)).status, 200);
  const auth = (await request('POST', '/auth/login', account)).body.token;
  assert.equal((await request('POST', '/profile', { ...profile, consentAgreed: false }, auth)).status, 400);
  assert.equal((await request('POST', '/profile', { ...profile, height: 0 }, auth)).status, 400);
  const child = await request('POST', '/profile', {
    ageGroup: 'child', gender: '女', birthYear: new Date().getFullYear() - 8, height: 131, weight: 29,
    isRapidGrowth: '是', screenTimeChild: '1小时以内', exerciseFreqChild: '每天', dailyPosture: ['端正'],
    spineIssues: '无', consentAgreed: true,
  }, auth);
  assert.equal(child.status, 200);
  assert.equal(child.body.profile.age, 8);
  assert.equal(child.body.profile.dailyPosture, '端正');
  const teen = await request('POST', '/profile', {
    ...profile, age: 15, ageGroup: 'teen', schoolStage: '初中', exerciseFreqTeen: '每天',
  }, auth);
  assert.equal(teen.status, 200);
  assert.equal(teen.body.profile.id, child.body.profile.id);
  assert.equal(teen.body.profile.exerciseFreqTeen, '每天');
  assert.equal(teen.body.profile.dailyPosture, null);
});

test('explicit Express migration route requires name and supports legacy partial profile PUT', async () => {
  const account = { phone: '13800000003', password: 'local-only-password6' };
  const base = '/legacy/express';
  assert.equal((await request('POST', base + '/auth/register', account)).status, 400);
  assert.equal((await request('POST', base + '/auth/register', { ...account, name: '旧接口测试' })).status, 200);
  const auth = (await request('POST', base + '/auth/login', account)).body.token;
  assert.equal((await request('PUT', base + '/profile', { exerciseFrequency: 'rarely' }, auth)).status, 404);
  const saved = await request('POST', base + '/profile', {
    ageGroup: 'teen', gender: 'male', age: '15', height: '170', weight: '60', hasSpineIssue: 'unknown',
    exerciseFrequency: 'rarely',
  }, auth);
  assert.equal(saved.status, 200);
  assert.equal(saved.body.data.hasSpineIssue, 'unknown');
  assert.equal(saved.body.data.consentAgreed, false);
  const updated = await request('PUT', base + '/profile', { exerciseFrequency: 'weekly' }, auth);
  assert.equal(updated.status, 200);
  assert.equal(updated.body.profile.exerciseFrequency, 'weekly');
  assert.equal((await request('GET', base + '/profile', undefined, auth)).body.data.height, 170);
});
