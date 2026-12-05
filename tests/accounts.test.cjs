const assert = require('node:assert/strict');
const { readFile } = require('node:fs/promises');
const { test, before, after } = require('node:test');

const origin = 'https://grove.test';
const password = 'a long test-only passphrase';
let db, handle, unconfigured;

before(async () => {
  const { PGlite } = await import('@electric-sql/pglite');
  const { createAccountHandler } = await import('../api/account.js');
  db = new PGlite();
  await db.exec(await readFile(new URL('../scripts/accounts.sql', require('node:url').pathToFileURL(__filename)), 'utf8'));

  // Allocate the in-process SQL connection to one transaction at a time.
  let released = Promise.resolve();
  const pool = {
    async connect() {
      const wait = released;
      let release;
      released = new Promise(resolve => { release = resolve; });
      await wait;
      return { query: db.query.bind(db), release };
    },
    async query(...args) {
      const connection = await this.connect();
      try { return await connection.query(...args); }
      finally { connection.release(); }
    }
  };
  handle = createAccountHandler(pool, 'a'.repeat(32));
  unconfigured = createAccountHandler(null, null);
});

after(() => db?.close());

async function request(action, body, session = {}, options = {}) {
  const headers = { 'x-vercel-forwarded-for': options.ip || '192.0.2.1' };
  if (session.cookie) headers.cookie = session.cookie;
  if (session.user) headers['x-grove-account'] = session.user.id;
  if (body !== undefined) {
    headers.origin = options.origin || origin;
    headers['Content-Type'] = 'application/json';
  }
  const response = await (options.handle || handle)(new Request(origin + '/api/account?action=' + action, {
    method: body === undefined ? 'GET' : 'POST', headers,
    body: body === undefined ? undefined : JSON.stringify(body)
  }));
  assert.equal(response.headers.get('Cache-Control'), 'private, no-store');
  return {
    status: response.status, cookie: response.headers.getSetCookie()[0]?.split(';')[0],
    cookieAttributes: response.headers.getSetCookie()[0], ...await response.json()
  };
}

const signup = (username, options) => request('signup', {
  username, password, experience: 'beginner', ageConfirmed: 'on'
}, undefined, options);

test('guest requests work and unavailable services fail closed', async () => {
  assert.equal((await request('session')).user, null);
  assert.equal((await request('session', undefined, {}, { handle: unconfigured })).status, 503);
  assert.equal((await request('state')).status, 401);
  assert.equal((await request('login', { username: 'test', password }, {}, { origin: 'https://other.test' })).status, 403);
  assert.equal((await request('signup', { username: 'test', password, experience: 'beginner' })).status, 400);
});

test('accounts sync across sessions, preserve existing data on import and support recovery and deletion', async () => {
  const first = await signup('Reader_1');
  assert.equal(first.status, 200);
  assert.equal(first.user.username, 'reader_1');
  assert.match(first.cookieAttributes, /^__Host-grove_session=.*; Path=\/; HttpOnly; SameSite=Lax; Max-Age=2592000; Secure$/);
  assert.equal(first.recovery.length, 43);
  assert.equal((await signup('READER_1')).status, 409);
  assert.equal((await request('session', undefined, first)).user.id, first.user.id);
  const { rows: [stored] } = await db.query('SELECT password_hash, recovery_hash FROM grove_accounts WHERE id = $1', [first.user.id]);
  assert.match(stored.password_hash, /^[0-9a-f]{32}:[0-9a-f]{64}$/);
  assert.notEqual(stored.recovery_hash, first.recovery);

  const second = await request('login', { username: 'Reader_1', password });
  assert.equal(second.status, 200);
  const notebook = { id: 'note-1', title: 'Examined Life', route: '#read/examined-life', note: 'Private draft' };
  assert.equal((await request('state', { operations: [{ key: 'notebook:note-1', value: notebook }] }, first)).status, 200);
  const progress = { index: 0, passed: true };
  const key = 'curriculum:examined-life:recognition';
  const imported = await request('state', { import: true, operations: [
    { key: 'notebook:note-1', value: { ...notebook, note: 'Guest copy' } }, { key, value: progress }
  ] }, second);
  assert.equal(imported.status, 200);
  assert.deepEqual((await request('state', undefined, second)).records, { 'notebook:note-1': notebook, [key]: progress });
  const outsider = await signup('Reader_2');
  assert.deepEqual((await request('state', undefined, outsider)).records, {});
  assert.equal((await request('state', undefined, { ...outsider, user: first.user })).status, 401);
  assert.equal((await request('state', { operations: [{ key, value: null }, { key: 'unsupported:key', value: true }] }, second)).status, 400);
  assert.deepEqual((await request('state', undefined, first)).records[key], progress);
  assert.equal((await request('profile', { experience: 'experienced' }, first)).user.experience, 'experienced');

  const newPassword = 'another long test-only passphrase';
  const recovered = await request('recover', { username: 'reader_1', password: newPassword, recovery: first.recovery });
  assert.equal(recovered.status, 200);
  assert.notEqual(recovered.recovery, first.recovery);
  for (const old of [first, second]) assert.equal((await request('state', undefined, old)).status, 401);
  assert.equal((await request('recover', { username: 'reader_1', password, recovery: first.recovery })).status, 401);
  assert.equal((await request('login', { username: 'reader_1', password })).status, 401);
  const changed = await request('password', { password: newPassword, newPassword: password }, recovered);
  assert.equal(changed.status, 200);
  assert.equal((await request('state', undefined, recovered)).status, 401);
  assert.equal((await request('state', { operations: [{ key, value: null }] }, changed)).status, 200);
  assert.equal((await request('state', undefined, changed)).records[key], undefined);
  assert.equal((await request('logout', {}, changed)).status, 200);
  assert.equal((await request('state', undefined, changed)).status, 401);
  const final = await request('login', { username: 'reader_1', password });
  assert.equal((await request('delete', { password }, final)).status, 200);
  assert.equal((await request('state', undefined, final)).status, 401);
  const recreated = await signup('reader_1');
  assert.notEqual(recreated.user.id, first.user.id);
  assert.deepEqual((await request('state', undefined, recreated)).records, {});
});

test('authentication rate limits are persisted in the database', async () => {
  // Invalid age confirmation exercises the signup throttle without creating test users.
  const body = { username: 'reader_again', password, experience: 'beginner' };
  for (let index = 0; index < 8; index++) {
    assert.equal((await request('signup', body, {}, { ip: '192.0.2.2' })).status, 400);
  }
  assert.equal((await request('signup', body, {}, { ip: '192.0.2.2' })).status, 429);
});
