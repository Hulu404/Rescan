// GET /api/access: the employee check of the blood section. It must not depend on the database.
import test, { after, before } from 'node:test';
import assert from 'node:assert/strict';
import { createHmac } from 'node:crypto';

const TOKEN = 'access-test-token';
const ZONE = 'Asia/Yekaterinburg';
let server, base;

before(async () => {
  Object.assign(process.env, { TELEGRAM_BOT_TOKEN: TOKEN, ALLOWED_TELEGRAM_USERNAMES: '@ivan_petrov', CLINIC_TIMEZONE: ZONE, DEV_AUTH: 'false', NODE_ENV: 'test' });
  delete process.env.SUPABASE_URL;
  delete process.env.SUPABASE_SERVICE_ROLE_KEY;
  delete process.env.RAILWAY_ENVIRONMENT_NAME;
  const { app } = await import('../server/app.js');
  await new Promise(resolve => { server = app.listen(0, '127.0.0.1', resolve); });
  base = `http://127.0.0.1:${server.address().port}`;
});
after(() => new Promise(resolve => server.close(resolve)));

function initData({ username = 'Ivan_Petrov', ageSeconds = 0, token = TOKEN } = {}) {
  const params = { auth_date: String(Math.floor(Date.now() / 1000) - ageSeconds), user: JSON.stringify({ id: 42, username }) };
  const data = Object.entries(params).sort(([a], [b]) => (a < b ? -1 : 1)).map(([k, v]) => `${k}=${v}`).join('\n');
  const key = createHmac('sha256', 'WebAppData').update(token).digest();
  return new URLSearchParams({ ...params, hash: createHmac('sha256', key).update(data).digest('hex') }).toString();
}

async function call(path, header) {
  const response = await fetch(base + path, { headers: header === undefined ? {} : { 'X-Telegram-Init-Data': header } });
  return { status: response.status, body: await response.json(), cache: response.headers.get('cache-control') };
}

test('a signed allowed employee gets the clinic time zone, without a configured database', async () => {
  assert.deepEqual(await call('/api/access', initData()), { status: 200, body: { timeZone: ZONE }, cache: 'no-store' });
});

test('a wrong signature is refused', async () => {
  const { status, body } = await call('/api/access', initData({ token: 'someone-else' }));
  assert.equal(status, 401);
  assert.match(body.error, /подпись/i);
});

test('an expired Telegram session is refused', async () => {
  const { status, body } = await call('/api/access', initData({ ageSeconds: 86401 }));
  assert.equal(status, 401);
  assert.match(body.error, /истекла/);
});

test('a username outside the list is refused with the usual text', async () => {
  assert.deepEqual((await call('/api/access', initData({ username: 'stranger_01' }))).body, { error: 'Нет доступа. Обратитесь к администратору клиники' });
});

test('no init data is refused', async () => {
  assert.equal((await call('/api/access')).status, 401);
});

test('other routes still answer 503 without a database', async () => {
  const { status, body } = await call('/api/sessions', initData());
  assert.equal(status, 503);
  assert.match(body.error, /Supabase/);
});

test('the download route still works before the employee check', async () => {
  const { status, body } = await call('/api/download/not-a-token');
  assert.equal(status, 503);
  assert.match(body.error, /Supabase/);
});

test('DEV_AUTH opens access locally only outside production', async () => {
  try {
    process.env.DEV_AUTH = 'true';
    process.env.NODE_ENV = 'development';
    assert.equal((await call('/api/access')).status, 200);
    process.env.NODE_ENV = 'production';
    assert.equal((await call('/api/access')).status, 401);
  } finally {
    process.env.DEV_AUTH = 'false';
    process.env.NODE_ENV = 'test';
  }
});
