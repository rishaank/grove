import { createHash, createHmac, randomBytes, randomUUID, scrypt as derive, timingSafeEqual } from 'node:crypto';
import { isIP } from 'node:net';
import { promisify } from 'node:util';
import pg from 'pg';

const scrypt = promisify(derive);
const cost = { N: 2 ** 16, r: 8, p: 2, maxmem: 96 * 1024 ** 2 };
const maxAge = 30 * 24 * 60 * 60;
const maxBody = 1024 ** 2;
const experienceLevels = new Set(['beginner', 'familiar', 'experienced']);
const routes = {
  GET: new Set(['session', 'state']),
  POST: new Set(['signup', 'login', 'recover', 'state', 'profile', 'logout', 'password', 'delete'])
};
const own = (object, key) => Object.hasOwn(object, key);
const plain = value => value !== null && typeof value === 'object' && !Array.isArray(value);
const digest = value => createHash('sha256').update(value).digest('hex');
const secret = () => randomBytes(32).toString('base64url');
const tokenPattern = /^[a-zA-Z0-9_-]{43}$/;

class AccountError extends Error {
  constructor(status, message) {
    super(message);
    this.status = status;
  }
}

function json(data, status = 200, headers = {}) {
  return Response.json(data, {
    status,
    headers: { 'Cache-Control': 'private, no-store', 'X-Content-Type-Options': 'nosniff', ...headers }
  });
}

async function readBody(request) {
  if (request.headers.get('content-type')?.split(';')[0].trim() !== 'application/json') {
    throw new AccountError(415, 'Send a JSON request.');
  }
  if (Number(request.headers.get('content-length')) > maxBody) throw new AccountError(413, 'This update is too large.');
  const reader = request.body?.getReader();
  if (!reader) throw new AccountError(400, 'Send a JSON object.');
  const chunks = [];
  let size = 0;
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    size += value.byteLength;
    if (size > maxBody) {
      await reader.cancel();
      throw new AccountError(413, 'This update is too large.');
    }
    chunks.push(value);
  }
  let body;
  try { body = JSON.parse(Buffer.concat(chunks).toString('utf8')); } catch { /* Report invalid JSON below. */ }
  if (!plain(body)) throw new AccountError(400, 'Send a JSON object.');
  return body;
}

function validUsername(value) {
  if (typeof value !== 'string' || !/^[a-zA-Z0-9_]{3,24}$/.test(value.trim())) {
    throw new AccountError(400, 'Use 3–24 letters, numbers, or underscores for your username.');
  }
  return value.trim().toLowerCase();
}

function validPassword(value) {
  if (typeof value !== 'string' || value.length < 15 || value.length > 128) {
    throw new AccountError(400, 'Use a password or passphrase with 15–128 characters.');
  }
  return value;
}

function validExperience(value) {
  if (!experienceLevels.has(value)) throw new AccountError(400, 'Choose an experience level.');
  return value;
}

async function passwordHash(password, salt = randomBytes(16).toString('hex')) {
  const key = await scrypt(password, salt, 32, cost);
  return salt + ':' + key.toString('hex');
}

const dummyHash = '0'.repeat(32) + ':' + '0'.repeat(64);
async function passwordMatches(password, hash = dummyHash) {
  const computed = await passwordHash(password, hash.split(':')[0]);
  return timingSafeEqual(Buffer.from(computed), Buffer.from(hash));
}

function publicUser(account) {
  return { id: account.id, username: account.username, experience: account.experience };
}

function cookie(request, token = '') {
  const url = new URL(request.url);
  const local = url.protocol === 'http:' && ['localhost', '127.0.0.1', '[::1]'].includes(url.hostname);
  const name = local ? 'grove_session' : '__Host-grove_session';
  return { name, value: `${name}=${token}; Path=/; HttpOnly; SameSite=Lax; Max-Age=${token ? maxAge : 0}${local ? '' : '; Secure'}` };
}

function sessionHash(request) {
  const name = cookie(request).name + '=';
  const raw = request.headers.get('cookie')?.split(';').map(part => part.trim()).find(part => part.startsWith(name))?.slice(name.length);
  return tokenPattern.test(raw || '') ? digest(raw) : null;
}

async function createSession(db, request, account, recovery) {
  const token = secret();
  await db.query(
    'INSERT INTO grove_sessions (token_hash, account_id, expires_at) VALUES ($1, $2, now() + ($3::integer * interval \'1 second\'))',
    [digest(token), account.id, maxAge]);
  await db.query(`DELETE FROM grove_sessions WHERE account_id = $1 AND token_hash <> $2 AND
    (expires_at <= now() OR token_hash IN (
      SELECT token_hash FROM grove_sessions WHERE account_id = $1 AND token_hash <> $2 ORDER BY expires_at DESC OFFSET 14
    ))`, [account.id, digest(token)]);
  return json({ user: publicUser(account), ...(recovery && { recovery }) }, 200, { 'Set-Cookie': cookie(request, token).value });
}

async function sessionAccount(db, request) {
  const token = sessionHash(request);
  if (!token) return null;
  const { rows } = await db.query(`SELECT a.id, a.username, a.experience
    FROM grove_sessions s JOIN grove_accounts a ON a.id = s.account_id
    WHERE s.token_hash = $1 AND s.expires_at > now()`, [token]);
  return rows[0] || null;
}

async function requireSession(db, request) {
  const account = await sessionAccount(db, request);
  if (!account || request.headers.get('x-grove-account') !== account.id) {
    throw new AccountError(401, 'Your session changed. Reload Grove and sign in again.');
  }
  return account;
}

async function lockAccount(db, id) {
  const { rows } = await db.query('SELECT * FROM grove_accounts WHERE id = $1 FOR UPDATE', [id]);
  return rows[0];
}

async function transaction(pool, work) {
  const db = await pool.connect();
  try {
    await db.query('BEGIN');
    const result = await work(db);
    await db.query('COMMIT');
    return result;
  } catch (error) {
    await db.query('ROLLBACK');
    throw error;
  } finally {
    db.release();
  }
}

async function limit(db, key, request, username, action) {
  // Vercel supplies this header at its edge. The socket-free fallback groups local requests.
  const forwarded = request.headers.get('x-vercel-forwarded-for')?.split(',')[0].trim();
  const address = isIP(forwarded || '') ? forwarded : 'unknown';
  const bucket = Math.floor(Date.now() / (15 * 60 * 1000));
  const limits = action === 'signup' ? [['signup:' + address, 8]]
    : [['auth:' + address, 35], ['username:' + username, 20]];
  for (const [scope, maximum] of limits) {
    const hash = createHmac('sha256', key).update(scope).digest('hex');
    const { rows } = await db.query(`INSERT INTO grove_account_attempts (scope, bucket, attempts)
      VALUES ($1, $2, 1) ON CONFLICT (scope, bucket)
      DO UPDATE SET attempts = LEAST(grove_account_attempts.attempts + 1, $3) RETURNING attempts`, [hash, bucket, maximum + 1]);
    if (rows[0].attempts > maximum) throw new AccountError(429, 'Too many attempts. Try again in a few minutes.');
  }
  if (randomBytes(1)[0] < 8) await db.query('DELETE FROM grove_account_attempts WHERE bucket < $1', [bucket - 1]);
}

async function authenticate(pool, request, body, action, rateKey) {
  const username = validUsername(body.username);
  const password = validPassword(body.password);
  await limit(pool, rateKey, request, username, action);
  if (action === 'signup') {
    if (body.ageConfirmed !== 'on') throw new AccountError(400, 'You must be at least 13 to create a Grove account.');
    const experience = validExperience(body.experience);
    const recovery = secret();
    const hash = await passwordHash(password);
    return transaction(pool, async db => {
      const { rows } = await db.query(`INSERT INTO grove_accounts (id, username, experience, password_hash, recovery_hash)
        VALUES ($1, $2, $3, $4, $5) ON CONFLICT (username) DO NOTHING RETURNING id, username, experience`,
      [randomUUID(), username, experience, hash, digest(recovery)]);
      if (!rows.length) throw new AccountError(409, 'That username is already in use.');
      return createSession(db, request, rows[0], recovery);
    });
  }
  const { rows } = await pool.query('SELECT id, password_hash, recovery_hash FROM grove_accounts WHERE username = $1', [username]);
  const existing = rows[0];
  if (action === 'login') {
    const matches = await passwordMatches(password, existing?.password_hash);
    if (!matches || !existing) throw new AccountError(401, 'Username or password is incorrect.');
    return transaction(pool, async db => {
      const account = await lockAccount(db, existing.id);
      if (account?.password_hash !== existing.password_hash) throw new AccountError(401, 'Username or password is incorrect.');
      await db.query('DELETE FROM grove_sessions WHERE token_hash = $1', [sessionHash(request)]);
      return createSession(db, request, account);
    });
  }

  const recovery = typeof body.recovery === 'string' ? body.recovery.trim() : '';
  const matches = tokenPattern.test(recovery)
    && timingSafeEqual(Buffer.from(digest(recovery)), Buffer.from(existing?.recovery_hash || '0'.repeat(64)));
  if (!existing || !matches) throw new AccountError(401, 'Username or recovery code is incorrect.');
  return replacePassword(pool, request, existing, password, 'recovery_hash');
}

async function replacePassword(pool, request, existing, password, proof) {
  const hash = await passwordHash(password);
  const recovery = secret();
  return transaction(pool, async db => {
    const account = await lockAccount(db, existing.id);
    if (!account || account[proof] !== existing[proof]) throw new AccountError(401, 'Your credentials changed. Try again.');
    if (proof === 'password_hash') await requireSession(db, request);
    await db.query('UPDATE grove_accounts SET password_hash = $2, recovery_hash = $3 WHERE id = $1',
      [account.id, hash, digest(recovery)]);
    await db.query('DELETE FROM grove_sessions WHERE account_id = $1', [account.id]);
    return createSession(db, request, account, recovery);
  });
}

function validRecord(key, value) {
  const match = /^(saved|notes|paths|notebook|meta|settings|reflections|curriculum):([a-zA-Z0-9_./:-]{1,240})$/.exec(key);
  if (!match || ['__proto__', 'constructor', 'prototype'].includes(match[2])) return false;
  const [, group, id] = match;
  if (group === 'meta' && id !== 'migrated' || group === 'settings' && id !== 'reading') return false;
  if (value === null) return true;
  if (Buffer.byteLength(JSON.stringify(value)) > 96 * 1024) return false;
  switch (group) {
    case 'saved':
    case 'meta': return value === true;
    case 'notes': return typeof value === 'string';
    case 'notebook': return plain(value) && value.id === id && typeof value.title === 'string'
      && typeof value.note === 'string' && /^#(?:read|excerpt|path)\//.test(value.route);
    case 'curriculum': return plain(value) && (/^[a-z0-9-]+:(writing|recognition|comprehension|application|evaluation|synthesis)$/.test(id));
    default: return plain(value);
  }
}

function stateUpdate(records, body) {
  if (!Array.isArray(body.operations) || body.operations.length > 100 ||
      body.operations.some(item => !plain(item) || typeof item.key !== 'string' || !own(item, 'value') || !validRecord(item.key, item.value))) {
    throw new AccountError(400, 'This update contains an unsupported record.');
  }
  for (const { key, value } of body.operations) {
    if (body.import === true && own(records, key)) continue;
    if (value === null) delete records[key];
    else records[key] = value;
  }
  if (Object.keys(records).length > 5000 || Buffer.byteLength(JSON.stringify(records)) > 2 * maxBody) {
    throw new AccountError(413, 'This account has reached its storage limit. Export your notebook before removing older entries.');
  }
}

async function accountAction(pool, request, body, action, rateKey) {
  const identity = await requireSession(pool, request);
  if (action === 'logout') {
    await pool.query('DELETE FROM grove_sessions WHERE token_hash = $1', [sessionHash(request)]);
    return json({ ok: true }, 200, { 'Set-Cookie': cookie(request).value });
  }
  if (action === 'password' || action === 'delete') {
    const password = validPassword(body.password);
    await limit(pool, rateKey, request, identity.username, action);
    const { rows: [existing] } = await pool.query('SELECT id, password_hash FROM grove_accounts WHERE id = $1', [identity.id]);
    if (!await passwordMatches(password, existing?.password_hash) || !existing) throw new AccountError(401, 'Password is incorrect.');
    if (action === 'password') return replacePassword(pool, request, existing, validPassword(body.newPassword), 'password_hash');
    return transaction(pool, async db => {
      const account = await lockAccount(db, identity.id);
      await requireSession(db, request);
      if (account?.password_hash !== existing.password_hash) throw new AccountError(401, 'Your credentials changed. Try again.');
      await db.query('DELETE FROM grove_accounts WHERE id = $1', [identity.id]);
      return json({ ok: true }, 200, { 'Set-Cookie': cookie(request).value });
    });
  }
  return transaction(pool, async db => {
    const account = await lockAccount(db, identity.id);
    await requireSession(db, request);
    if (action === 'profile') {
      account.experience = validExperience(body.experience);
      await db.query('UPDATE grove_accounts SET experience = $2 WHERE id = $1', [account.id, account.experience]);
      return json({ user: publicUser(account) });
    }
    if (request.method === 'GET') return json({ records: account.records });
    stateUpdate(account.records, body);
    await db.query('UPDATE grove_accounts SET records = $2::jsonb WHERE id = $1', [account.id, JSON.stringify(account.records)]);
    return json({ ok: true });
  });
}

export function createAccountHandler(pool, rateKey) {
  return async request => {
    try {
      const url = new URL(request.url);
      const action = url.searchParams.get('action') || 'session';
      if (!routes[request.method]?.has(action)) throw new AccountError(405, 'This account action is unavailable.');
      if (request.method === 'POST' && request.headers.get('origin') !== url.origin) {
        throw new AccountError(403, 'Open Grove directly to manage your account.');
      }
      if (!pool || !rateKey || rateKey.length < 32) throw new AccountError(503, 'Grove accounts are unavailable.');
      if (action === 'session') {
        const account = await sessionAccount(pool, request);
        return json({ user: account && publicUser(account) });
      }
      const body = request.method === 'POST' ? await readBody(request) : {};
      if (['login', 'signup', 'recover'].includes(action)) return await authenticate(pool, request, body, action, rateKey);
      return await accountAction(pool, request, body, action, rateKey);
    } catch (error) {
      if (error instanceof AccountError) return json({ error: error.message }, error.status);
      console.error('Grove account service failed.', error.code || error.name);
      return json({ error: 'Grove accounts are temporarily unavailable.' }, 503);
    }
  };
}

const connectionString = process.env.GROVE_DATABASE_URL || process.env.DATABASE_URL;
const pool = connectionString ? new pg.Pool({ connectionString, max: 5, connectionTimeoutMillis: 4000, idleTimeoutMillis: 5000 }) : null;
pool?.on('error', error => console.error('Grove database connection failed.', error.code || error.name));
export default { fetch: createAccountHandler(pool, process.env.GROVE_ACCOUNT_RATE_SECRET) };
