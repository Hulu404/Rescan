// Tube stickers PDF routes: one-time link for Telegram's downloader and sending to the bot's chat.
// Work without a database; only allowed employees may upload; the downloader needs no header.
import test, { after, before } from 'node:test';
import assert from 'node:assert/strict';
import { createHmac } from 'node:crypto';

const TOKEN = 'blood-pdf-test-token';
const PDF = Buffer.from('%PDF-1.7\n% invented patient\n');
let server, base;
const realFetch = globalThis.fetch;
let telegramCalls = [];
let telegramAnswer = { ok: true };

before(async () => {
  Object.assign(process.env, { TELEGRAM_BOT_TOKEN: TOKEN, ALLOWED_TELEGRAM_USERNAMES: '@ivan_petrov', CLINIC_TIMEZONE: 'Europe/Moscow', DEV_AUTH: 'false', NODE_ENV: 'test' });
  delete process.env.SUPABASE_URL;
  delete process.env.SUPABASE_SERVICE_ROLE_KEY;
  delete process.env.RAILWAY_ENVIRONMENT_NAME;
  // The Bot API is replaced; requests to the test server go through as usual.
  globalThis.fetch = async (url, options) => {
    if (String(url).startsWith('https://api.telegram.org/')) {
      telegramCalls.push({ url: String(url), form: options.body });
      return new Response(JSON.stringify(telegramAnswer));
    }
    return realFetch(url, options);
  };
  const { app } = await import('../server/app.js');
  await new Promise(resolve => { server = app.listen(0, '127.0.0.1', resolve); });
  base = `http://127.0.0.1:${server.address().port}`;
});
after(() => { globalThis.fetch = realFetch; return new Promise(resolve => server.close(resolve)); });

function initData({ username = 'Ivan_Petrov', id = 42 } = {}) {
  const params = { auth_date: String(Math.floor(Date.now() / 1000)), user: JSON.stringify({ id, username }) };
  const data = Object.entries(params).sort(([a], [b]) => (a < b ? -1 : 1)).map(([k, v]) => `${k}=${v}`).join('\n');
  const key = createHmac('sha256', 'WebAppData').update(TOKEN).digest();
  return new URLSearchParams({ ...params, hash: createHmac('sha256', key).update(data).digest('hex') }).toString();
}

const upload = (path, body = PDF, headers = {}) => realFetch(`${base}/api/blood/${path}`, { method: 'POST', headers: { 'Content-Type': 'application/pdf', 'X-Telegram-Init-Data': initData(), ...headers }, body });

test('an employee gets a one-time link; Telegram downloads the same PDF without any header', async () => {
  const response = await upload('pdf-link');
  assert.equal(response.status, 200);
  const { path, fileName } = await response.json();
  assert.match(path, /^\/api\/blood\/pdf\/[A-Za-z0-9_-]{43}$/);
  // The name goes through Telegram: a date and time only, no patient data.
  assert.match(fileName, /^stickers-\d{4}-\d{2}-\d{2}-\d{4}\.pdf$/);
  const file = await realFetch(base + path);
  assert.equal(file.status, 200);
  assert.equal(file.headers.get('content-type'), 'application/pdf');
  assert.equal(file.headers.get('content-disposition'), `attachment; filename="${fileName}"`);
  assert.equal(file.headers.get('cache-control'), 'no-store');
  assert.deepEqual(Buffer.from(await file.arrayBuffer()), PDF);
});

test('the link stops working after three downloads', async () => {
  const { path } = await (await upload('pdf-link')).json();
  for (let i = 0; i < 3; i += 1) assert.equal((await realFetch(base + path)).status, 200);
  const gone = await realFetch(base + path);
  assert.equal(gone.status, 404);
  assert.match((await gone.json()).error, /устарела/);
});

test('an unknown token is not found', async () => {
  assert.equal((await realFetch(`${base}/api/blood/pdf/${'A'.repeat(43)}`)).status, 404);
});

test('without the Telegram signature nothing is uploaded', async () => {
  assert.equal((await upload('pdf-link', PDF, { 'X-Telegram-Init-Data': '' })).status, 401);
  assert.equal((await upload('pdf-to-chat', PDF, { 'X-Telegram-Init-Data': '' })).status, 401);
});

test('a body that is not a PDF is refused', async () => {
  const response = await upload('pdf-link', Buffer.from('<html>not a pdf</html>'));
  assert.equal(response.status, 400);
  assert.equal((await upload('pdf-link', PDF, { 'Content-Type': 'application/json' })).status, 400);
});

test('a PDF over the limit is refused with a clear text', async () => {
  const big = Buffer.concat([PDF, Buffer.alloc(3 * 1024 * 1024)]);
  const response = await upload('pdf-link', big);
  assert.equal(response.status, 413);
  assert.deepEqual(await response.json(), { error: 'Файл слишком большой' });
});

test('the bot sends the PDF to the employee\'s chat with the given file name and a neutral caption', async () => {
  telegramCalls = []; telegramAnswer = { ok: true };
  const response = await upload('pdf-to-chat', PDF, { 'X-File-Name': encodeURIComponent('stickers-20001234.pdf') });
  assert.equal(response.status, 200);
  assert.equal(telegramCalls.length, 1);
  assert.equal(telegramCalls[0].url, `https://api.telegram.org/bot${TOKEN}/sendDocument`);
  const form = telegramCalls[0].form;
  assert.equal(form.get('chat_id'), '42');
  assert.equal(form.get('caption'), 'Наклейки на пробирки');
  assert.equal(form.get('document').name, 'stickers-20001234.pdf');
  assert.deepEqual(Buffer.from(await form.get('document').arrayBuffer()), PDF);
});

test('a strange file name for the chat is replaced with the neutral one', async () => {
  telegramCalls = []; telegramAnswer = { ok: true };
  await upload('pdf-to-chat', PDF, { 'X-File-Name': encodeURIComponent('../../evil".pdf') });
  assert.match(telegramCalls[0].form.get('document').name, /^stickers-\d{4}-\d{2}-\d{2}-\d{4}\.pdf$/);
});

test('when Telegram refuses, the employee is told to start the bot', async () => {
  telegramAnswer = { ok: false, error_code: 403, description: 'Forbidden: bot was blocked by the user' };
  const response = await upload('pdf-to-chat');
  assert.equal(response.status, 502);
  assert.match((await response.json()).error, /«Старт»/);
  telegramAnswer = { ok: true };
});

test('a body that fails JSON parsing is refused without its content reaching the log', async () => {
  const logged = [];
  const original = console.error;
  console.error = (...args) => logged.push(args.join(' '));
  try {
    const response = await upload('pdf-link', PDF, { 'Content-Type': 'application/json' });
    assert.equal(response.status, 400);
  } finally {
    console.error = original;
  }
  assert.equal(logged.some(line => line.includes('invented patient') || line.includes('%PDF')), false);
});
