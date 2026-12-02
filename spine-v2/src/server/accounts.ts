import { Hono, type Context } from 'hono';
import { deleteCookie, getCookie, setCookie } from 'hono/cookie';
import { createMiddleware } from 'hono/factory';

export type AccountUser = {
  id: string;
  phone: string | null;
  email: string | null;
  username: string;
  name: string;
  role: 'user' | 'admin';
};
export type AccountEnv = {
  Bindings: { DB: D1Database; DEEPSEEK_API_KEY?: string; DEEPSEEK_BASE_URL?: string; ADMIN_ALLOW_LOCAL_MUTATIONS?: string };
  Variables: { user: AccountUser };
};

const SESSION_COOKIE = 'spine_session';
const MAX_AGE = 7 * 86400;
const PBKDF2_ROUNDS = 100_000; // Workers Web Crypto limit.
const textEncoder = new TextEncoder();
const userFields = 'u.id,u.phone,u.email,u.username,u.username AS name,u.role';

const hex = (bytes: Uint8Array) => Array.from(bytes, b => b.toString(16).padStart(2, '0')).join('');
const bytesFromHex = (value: string) => Uint8Array.from(value.match(/../g) ?? [], x => parseInt(x, 16));
const randomHex = (size: number) => hex(crypto.getRandomValues(new Uint8Array(size)));

async function sha256(value: string) {
  return hex(new Uint8Array(await crypto.subtle.digest('SHA-256', textEncoder.encode(value))));
}
async function passwordDigest(password: string, salt: string) {
  const key = await crypto.subtle.importKey('raw', textEncoder.encode(password), 'PBKDF2', false, ['deriveBits']);
  const bits = await crypto.subtle.deriveBits(
    { name: 'PBKDF2', hash: 'SHA-256', salt: bytesFromHex(salt), iterations: PBKDF2_ROUNDS }, key, 256
  );
  return hex(new Uint8Array(bits));
}
export async function hashPassword(password: string) {
  const salt = randomHex(16);
  return `pbkdf2-sha256$${salt}$${await passwordDigest(password, salt)}`;
}
async function verifyPassword(password: string, stored: string) {
  const [, salt, hash] = stored.split('$');
  if (!salt || !hash || !/^pbkdf2-sha256\$[0-9a-f]{32}\$[0-9a-f]{64}$/.test(stored)) return false;
  const candidate = await passwordDigest(password, salt);
  let different = 0;
  for (let i = 0; i < 64; ++i) different |= candidate.charCodeAt(i) ^ hash.charCodeAt(i);
  return different === 0;
}

function sessionToken(c: Context<AccountEnv>) {
  const authorization = c.req.header('Authorization');
  const raw = authorization ? /^Bearer ([0-9a-f]{64})$/i.exec(authorization)?.[1] : getCookie(c, SESSION_COOKIE);
  return raw && /^[0-9a-f]{64}$/.test(raw) ? raw : undefined;
}
const cookieOptions = (c: Context<AccountEnv>) => ({
  path: '/', secure: new URL(c.req.url).protocol === 'https:', httpOnly: true, sameSite: 'Strict' as const,
});

export const requireUser = createMiddleware<AccountEnv>(async (c, next) => {
  const token = sessionToken(c);
  const user = token && await c.env.DB.prepare(
    `SELECT ${userFields} FROM sessions s JOIN users u ON u.id=s.user_id WHERE s.token_hash=? AND s.expires_at>?`
  ).bind(await sha256(token), Math.floor(Date.now() / 1000)).first<AccountUser>();
  c.header('Cache-Control', 'private, no-store');
  if (!user) return c.json({ success: false, message: '请先登录' }, 401);
  c.set('user', user);
  await next();
});

async function jsonObject(c: Context<AccountEnv>): Promise<Record<string, unknown> | undefined> {
  if (!/^application\/json(?:\s*;|$)/i.test(c.req.header('Content-Type') ?? '')) return;
  const raw = await c.req.text();
  if (raw.length > 32768) return;
  try {
    const value: unknown = JSON.parse(raw);
    return typeof value === 'object' && value !== null && !Array.isArray(value)
      ? value as Record<string, unknown> : undefined;
  } catch { return; }
}

const trim = (value: unknown) => typeof value === 'string' ? value.trim() : '';
const cleanPhone = (value: unknown) => trim(value).replace(/^\+86\s*/, '');
const cleanEmail = (value: unknown) => trim(value).toLowerCase();
const phoneIsValid = (v: string) => /^1[3-9]\d{9}$/.test(v);
const emailIsValid = (v: string) => v.length <= 254 && /^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(v);

export const accounts = new Hono<AccountEnv>();
const restrictAuthOrigin = createMiddleware<AccountEnv>(async (c, next) => {
  c.header('Cache-Control', 'private, no-store');
  // Prevent another web origin from logging a browser into/out of an account.
  const fetchSite = c.req.header('Sec-Fetch-Site');
  if (c.req.method !== 'GET' && fetchSite && !['same-origin', 'none'].includes(fetchSite)) {
    return c.json({ success: false, message: '请求来源不受信任' }, 403);
  }
  await next();
});

accounts.use('/auth/*', restrictAuthOrigin);
accounts.use('/legacy/express/auth/*', restrictAuthOrigin);

async function register(c: Context<AccountEnv>, requireName = false) {
  const data = await jsonObject(c);
  if (!data) return c.json({ success: false, message: '请输入合法的注册信息' }, 400);
  const phone = cleanPhone(data.phone);
  const email = cleanEmail(data.email);
  const name = trim(data.name) || trim(data.username);
  const password = data.password;
  if (requireName && (!phone || !name)) return c.json({ success: false, message: '请填写手机号、姓名和密码' }, 400);
  if ((!phone && !email) || (phone && !phoneIsValid(phone)) || (email && !emailIsValid(email)) ||
      typeof password !== 'string' || password.length < 6 || password.length > 128 || name.length > 64) {
    return c.json({ success: false, message: '请填写有效手机号或邮箱，密码至少 6 个字符' }, 400);
  }
  // One statement makes default number assignment and duplicate handling atomic.
  const result = await c.env.DB.prepare(
    `INSERT INTO users (id, phone, email, username, password_hash)
     SELECT ?,?,?,COALESCE(?,printf('U%06d',COALESCE(MAX(rowid),0)+1)),? FROM users WHERE 1
     ON CONFLICT DO NOTHING`
  ).bind(crypto.randomUUID(), phone || null, email || null, name || null, await hashPassword(password)).run();
  if (!result.meta.changes) return c.json({ success: false, message: '该手机号或邮箱已注册' }, 400);
  return c.json({ success: true, message: '注册成功，请登录' });
}
accounts.post('/auth/register', c => register(c));
accounts.post('/legacy/express/auth/register', c => register(c, true));

export async function login(c: Context<AccountEnv>, adminOnly = false) {
  const data = await jsonObject(c);
  const rawIdentifier = data?.phone ?? data?.email ?? data?.username;
  const phone = cleanPhone(rawIdentifier);
  const email = cleanEmail(rawIdentifier);
  const password = data?.password;
  if ((!phoneIsValid(phone) && !emailIsValid(email)) || typeof password !== 'string' || !password || password.length > 128) {
    return c.json({ success: false, message: '请输入手机号或邮箱及密码' }, 400);
  }
  const user = await c.env.DB.prepare(
    `SELECT ${userFields},u.password_hash FROM users u WHERE u.phone=? OR u.email=?`
  ).bind(phoneIsValid(phone) ? phone : null, emailIsValid(email) ? email : null).first<AccountUser & { password_hash: string }>();
  const unusedPassword = 'pbkdf2-sha256$' + '0'.repeat(32) + '$' + '0'.repeat(64);
  const matches = await verifyPassword(password, user?.password_hash ?? unusedPassword);
  if (!user || !matches || (adminOnly && user.role !== 'admin')) return c.json({ success: false, message: '账号或密码不正确' }, 401);
  const token = randomHex(32);
  const old = sessionToken(c);
  const now = Math.floor(Date.now() / 1000);
  const operations = [
    c.env.DB.prepare('DELETE FROM sessions WHERE expires_at<=?').bind(now),
    c.env.DB.prepare('INSERT INTO sessions (token_hash,user_id,expires_at) VALUES (?,?,?)')
      .bind(await sha256(token), user.id, now + MAX_AGE)
  ];
  if (old) operations.unshift(c.env.DB.prepare('DELETE FROM sessions WHERE token_hash=?').bind(await sha256(old)));
  await c.env.DB.batch(operations);
  setCookie(c, SESSION_COOKIE, token, { ...cookieOptions(c), maxAge: MAX_AGE });
  const { password_hash: _passwordHash, ...publicUser } = user;
  // Legacy API callers use Bearer. Browser V2 can send cookieOnly to omit the raw bearer from JS.
  return c.json({ success: true, message: '登录成功', user: publicUser, ...(data?.cookieOnly === true ? {} : { token }) });
}
accounts.post('/auth/login', c => login(c));
accounts.post('/legacy/express/auth/login', c => login(c));

export async function logout(c: Context<AccountEnv>) {
  const token = sessionToken(c);
  if (token) await c.env.DB.prepare('DELETE FROM sessions WHERE token_hash=?').bind(await sha256(token)).run();
  deleteCookie(c, SESSION_COOKIE, cookieOptions(c));
  return c.json({ success: true });
}
accounts.post('/auth/logout', logout);
accounts.get('/auth/me', requireUser, c => c.json({ success: true, user: c.get('user') }));

const profileFields = [
  'isRapidGrowth', 'screenTimeChild', 'exerciseFreqChild', 'dailyPosture',
  'schoolStage', 'heightGrowth', 'sittingHours', 'exerciseFreqTeen', 'postureSymptoms',
  'occupation', 'exerciseHabit', 'exerciseWeekly', 'sittingHoursYouth', 'screenTimeYouth', 'badPostureHabits',
  'spinePostureIssues', 'chronicPain', 'postureCorrection', 'postureEducation', 'spineIssues',
  'exerciseFrequency', 'grade', 'sleepHours', 'screenTime',
] as const;
const numeric = (v: unknown) => typeof v === 'number' ? v : typeof v === 'string' && v.trim() !== '' ? Number(v) : NaN;

function normalizeProfile(input: Record<string, unknown>) {
  const profile: Record<string, unknown> = {};
  const ageGroup = input.ageGroup;
  const gender = trim(input.gender);
  const birthYear = numeric(input.birthYear);
  const nowYear = new Date().getFullYear();
  const validYear = Number.isInteger(birthYear) && birthYear >= nowYear - 120 && birthYear <= nowYear;
  const age = numeric(input.age ?? (validYear ? nowYear - birthYear : undefined));
  const height = numeric(input.height);
  const weight = numeric(input.weight);
  if (typeof ageGroup !== 'string' || !['child', 'teen', 'youth'].includes(ageGroup) || !gender || gender.length > 32 ||
      !Number.isInteger(age) || age < 0 || age > 120 ||
      !Number.isFinite(height) || height <= 0 || height > 300 ||
      !Number.isFinite(weight) || weight <= 0 || weight > 700 ||
      ![undefined, true, 1].includes(input.consentAgreed as true | 1 | undefined) ||
      (input.birthYear !== undefined && input.birthYear !== null && input.birthYear !== '' && !validYear)) return;
  Object.assign(profile, { ageGroup, gender, birthYear: validYear ? birthYear : null, age, height, weight,
    // Missing consent is accepted only for legacy clients; it is not recorded as agreement.
    consentAgreed: input.consentAgreed === true || input.consentAgreed === 1 });
  for (const key of profileFields) {
    let value = input[key];
    if (Array.isArray(value)) {
      if (value.length > 30 || !value.every(v => typeof v === 'string' && v.length <= 180)) return;
      value = value.join(',');
    }
    if (value == null || value === '') profile[key] = null;
    else if (typeof value === 'string' && value.length <= 2048) profile[key] = value;
    else return;
  }
  const hasSpineIssue = input.hasSpineIssue;
  if (hasSpineIssue != null && typeof hasSpineIssue !== 'boolean' &&
      hasSpineIssue !== 0 && hasSpineIssue !== 1 &&
      !(typeof hasSpineIssue === 'string' && hasSpineIssue.length <= 128)) return;
  profile.hasSpineIssue = hasSpineIssue ?? null;
  return profile;
}

type ProfileRow = { id: string; user_id: string; payload: string; created_at: string; updated_at: string };
const readProfile = (db: D1Database, userId: string) =>
  db.prepare('SELECT id,user_id,payload,created_at,updated_at FROM health_profiles WHERE user_id=?')
    .bind(userId).first<ProfileRow>();
const shapeProfile = (row: ProfileRow | null) => row && ({
  ...(JSON.parse(row.payload) as Record<string, unknown>),
  id: row.id, userId: row.user_id, createdAt: row.created_at, updatedAt: row.updated_at,
});

async function getProfile(c: Context<AccountEnv>) {
  const profile = shapeProfile(await readProfile(c.env.DB, c.get('user').id));
  return c.json({ success: true, profile, data: profile });
}
accounts.get('/profile', requireUser, getProfile);
accounts.get('/legacy/express/profile', requireUser, getProfile);

async function saveProfile(c: Context<AccountEnv>, put: boolean) {
  const data = await jsonObject(c);
  if (!data) return c.json({ success: false, message: '请填写完整档案' }, 400);
  const db = c.env.DB;
  const userId = c.get('user').id;
  const row = put ? await readProfile(db, userId) : null;
  if (put && !row) return c.json({ success: false, message: '档案不存在' }, 404);
  const existing = row ? JSON.parse(row.payload) as Record<string, unknown> : {};
  // Ignore unknown fields and never take ownership or record IDs from request JSON.
  const input = { ...existing, ...data };
  if (existing.consentAgreed === false && data.consentAgreed === undefined) delete input.consentAgreed;
  if (input.ageGroup === 'child' && data.birthYear !== undefined && data.age === undefined) delete input.age;
  const profile = normalizeProfile(input);
  if (!profile) return c.json({ success: false, message: '请检查年龄、身高、体重、问卷及知情同意' }, 400);
  const stored = put
    ? await db.prepare(`UPDATE health_profiles
          SET payload=?,updated_at=strftime('%Y-%m-%dT%H:%M:%fZ','now') WHERE user_id=? AND payload=? RETURNING *`)
        .bind(JSON.stringify(profile), userId, row!.payload).first<ProfileRow>()
    : await db.prepare(`INSERT INTO health_profiles (id,user_id,payload) VALUES (?,?,?)
          ON CONFLICT(user_id) DO UPDATE SET payload=excluded.payload,updated_at=strftime('%Y-%m-%dT%H:%M:%fZ','now')
          RETURNING *`).bind(crypto.randomUUID(), userId, JSON.stringify(profile)).first<ProfileRow>();
  if (!stored) return c.json({ success: false, message: '档案已被更新，请刷新后重试' }, 409);
  const result = shapeProfile(stored);
  return c.json({ success: true, message: '保存成功', profile: result, data: result });
}

accounts.post('/profile', requireUser, c => saveProfile(c, false));
accounts.put('/profile', requireUser, c => saveProfile(c, true));
accounts.post('/legacy/express/profile', requireUser, c => saveProfile(c, false));
accounts.put('/legacy/express/profile', requireUser, c => saveProfile(c, true));
