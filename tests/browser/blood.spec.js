import { test, expect } from '@playwright/test';
import { PDFDocument } from 'pdf-lib';

// OCR is replaced: this checks the scenario, not the reading quality. The patient is invented.
const TEXT = ['В АМБУЛАТОРНЫХ УСЛОВИЯХ № 20001234', 'Дата заполнения медицинской карты: число 05 месяц 03 год 2026', 'Фамилия, имя, отчество (при наличии) пациента Примерова Ольга Тестовна', 'Дата рождения: 07.02.1961 Пол: муж. — 1, жен. — 2'].join('\n');
const PIXEL = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==', 'base64');

async function openBlood(page, text = TEXT) {
  const body = `export async function createWorker(){return {setParameters:async()=>{},recognize:async()=>({data:{text:${JSON.stringify(text)},blocks:[]}}),terminate:async()=>{}}} export default {createWorker};`;
  await page.route('**/tesseract__js.js*', route => route.fulfill({ contentType: 'application/javascript', body }));
  await page.route('**/api/**', route => route.fulfill({ json: { sessions: [], timeZone: 'Europe/Moscow' } }));
  await page.goto('/', { waitUntil: 'domcontentloaded' });
  await page.getByRole('button', { name: 'Кровь' }).click();
  await page.getByLabel('Фото листа из галереи').setInputFiles({ name: 'card.png', mimeType: 'image/png', buffer: PIXEL });
}

test('card photo to a filled form and a PDF, with nothing sent to the server', async ({ page }) => {
  const sent = [];
  page.on('request', request => { if (request.method() !== 'GET') sent.push(request.url()); });
  await openBlood(page);
  await expect(page.getByLabel('ФИО')).toHaveValue('Примерова Ольга Тестовна');
  await expect(page.getByLabel('Номер карты')).toHaveValue('20001234');
  await expect(page.getByLabel('Дата рождения')).toHaveValue('07.02.1961');
  // Sex is not guessed from the patronymic: the employee picks it from the card.
  await page.getByRole('button', { name: 'Женский' }).click();
  await page.getByRole('button', { name: 'Сформировать бланк' }).click();
  await expect(page.getByRole('alert')).toHaveText('Выберите процедуру');
  await page.getByRole('button', { name: 'Укол' }).click();
  await expect(page.getByText('Будут отмечены: гемостаз.')).toBeVisible();
  // The only doubtful field was the sex; once the employee picked it, nothing is left to confirm.
  await expect(page.getByLabel('Выделенные поля сверены с картой')).toHaveCount(0);
  await page.getByRole('button', { name: 'Сформировать бланк' }).click();
  await expect(page.getByRole('img', { name: 'Заполненный бланк анализов' })).toContainText('Примерова Ольга Тестовна');
  const download = page.waitForEvent('download');
  await page.getByRole('button', { name: 'Скачать PDF' }).click();
  expect((await download).suggestedFilename()).toBe('blank-20001234.pdf');
  expect(sent).toEqual([]);
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
  await page.getByRole('button', { name: 'Следующий пациент' }).click();
  await expect(page.getByText('Снимите первый лист карты')).toBeVisible();
});

test('an unreadable page leaves the fields empty for manual entry', async ({ page }) => {
  await openBlood(page, 'шум');
  await expect(page.getByLabel('ФИО')).toHaveValue('');
  await expect(page.getByText('Не прочитано — введите вручную').first()).toBeVisible();
});

// Employee check before the section (owner, 22.12): GET /api/access, nothing else goes to the server.
const DENIED = 'Нет доступа. Обратитесь к администратору клиники';
const dateIn = timeZone => new Intl.DateTimeFormat('ru-RU', { timeZone, day: '2-digit', month: '2-digit', year: 'numeric' }).format(new Date());
// A zone whose date today differs from Moscow, so the test shows which zone the form date came from.
const farZone = () => ['Pacific/Kiritimati', 'Pacific/Pago_Pago'].find(zone => dateIn(zone) !== dateIn('Europe/Moscow'));

async function stubApp(page, access, text = TEXT) {
  const body = `export async function createWorker(){return {setParameters:async()=>{},recognize:async()=>({data:{text:${JSON.stringify(text)},blocks:[]}}),terminate:async()=>{}}} export default {createWorker};`;
  await page.route('**/tesseract__js.js*', route => route.fulfill({ contentType: 'application/javascript', body }));
  await page.route('**/api/**', route => route.fulfill({ json: { sessions: [], timeZone: 'Europe/Moscow' } }));
  await page.route('**/api/access', access);
  await page.goto('/', { waitUntil: 'domcontentloaded' });
}
const galleryInput = page => page.getByLabel('Фото листа из галереи');

test('the section opens after the server confirms access and dates the form in its time zone', async ({ page }) => {
  const zone = farZone();
  let release;
  const answered = new Promise(resolve => { release = resolve; });
  await stubApp(page, async route => { await answered; await route.fulfill({ json: { timeZone: zone } }); });
  await page.getByRole('button', { name: 'Кровь' }).click();
  await expect(page.getByText('Проверяем доступ…')).toBeVisible();
  await expect(page.getByRole('button', { name: 'Камера' })).toHaveCount(0);
  release();
  await galleryInput(page).setInputFiles({ name: 'card.png', mimeType: 'image/png', buffer: PIXEL });
  await expect(page.getByText(`Дата забора: ${dateIn(zone)}, сегодня.`)).toBeVisible();
});

test('an employee outside the list sees the server text and cannot shoot', async ({ page }) => {
  await stubApp(page, route => route.fulfill({ status: 401, json: { error: DENIED } }));
  await page.getByRole('button', { name: 'Кровь' }).click();
  await expect(page.getByRole('alert')).toHaveText(DENIED);
  await expect(page.getByRole('button', { name: 'Камера' })).toHaveCount(0);
  await expect(galleryInput(page)).toHaveCount(0);
  await expect(page.getByRole('button', { name: 'Повторить' })).toHaveCount(0);
});

test('a network failure offers a retry, and the section opens only after it succeeds', async ({ page }) => {
  let calls = 0;
  await stubApp(page, route => (++calls === 1 ? route.abort('failed') : route.fulfill({ json: { timeZone: 'Europe/Moscow' } })));
  await page.getByRole('button', { name: 'Кровь' }).click();
  await expect(page.getByRole('alert')).toContainText('Нет связи с сервером');
  await expect(page.getByRole('button', { name: 'Камера' })).toHaveCount(0);
  await page.getByRole('button', { name: 'Повторить' }).click();
  await expect(page.getByRole('button', { name: 'Камера' })).toBeVisible();
  expect(calls).toBe(2);
});

test('staying in the section keeps the data and does not check access again', async ({ page }) => {
  let calls = 0;
  await stubApp(page, route => { calls++; return route.fulfill({ json: { timeZone: 'Europe/Moscow' } }); });
  await page.getByRole('button', { name: 'Кровь' }).click();
  await galleryInput(page).setInputFiles({ name: 'card.png', mimeType: 'image/png', buffer: PIXEL });
  await page.getByRole('textbox', { name: 'ФИО' }).fill('Примерова Ольга Тестовна-Вторая');
  await page.getByRole('button', { name: 'Укол' }).click();
  await page.getByRole('button', { name: 'К выбору раздела' }).click();
  await page.getByRole('button', { name: 'Остаться' }).click();
  await expect(page.getByRole('textbox', { name: 'ФИО' })).toHaveValue('Примерова Ольга Тестовна-Вторая');
  await expect(page.getByRole('button', { name: 'Укол' })).toHaveAttribute('aria-pressed', 'true');
  expect(calls).toBe(1);
});

test('from opening the mini app to the PDF only the bodiless access request reaches the server, and no request carries patient data', async ({ page }) => {
  // Recorded from the moment the mini app opens: the fork asks the server for nothing.
  const requests = [];
  page.on('request', request => requests.push({ method: request.method(), url: request.url(), body: request.postData() ?? '', headers: JSON.stringify(request.headers()) }));
  await stubApp(page, route => route.fulfill({ json: { timeZone: 'Europe/Moscow' } }));
  await page.getByRole('button', { name: 'Кровь' }).click();
  await galleryInput(page).setInputFiles({ name: 'card.png', mimeType: 'image/png', buffer: PIXEL });
  await expect(page.getByRole('textbox', { name: 'ФИО' })).toHaveValue('Примерова Ольга Тестовна');
  await page.getByRole('button', { name: 'Женский' }).click();
  await page.getByRole('button', { name: 'Лазерная операция' }).click();
  await page.getByRole('button', { name: 'Сформировать бланк' }).click();
  const download = page.waitForEvent('download');
  await page.getByRole('button', { name: 'Скачать PDF' }).click();
  await download;
  const api = requests.filter(request => new URL(request.url).pathname.startsWith('/api/'));
  expect(api.map(({ method, url, body }) => [method, new URL(url).pathname, body])).toEqual([['GET', '/api/access', '']]);
  for (const secret of ['Примерова', 'Ольга', 'Тестовна', '20001234', '07.02.1961', '1961']) {
    const leaks = requests.filter(request => [decodeURIComponent(request.url), request.body, request.headers].some(part => part.includes(secret)));
    expect(leaks.map(request => request.url), secret).toEqual([]);
  }
});

// Telegram's WebView ignores blob links: there the PDF goes through the one-time link or the bot (owner's decision 2026-12-23).
async function openBloodInTelegram(page, version) {
  const app = `window.__downloads=[];window.Telegram={WebApp:{initData:"query_id=1&hash=x",ready(){},expand(){},isVersionAtLeast:v=>Number(v)<=${version},downloadFile(params,callback){window.__downloads.push(params);callback&&callback(true);},HapticFeedback:{notificationOccurred(){}},enableClosingConfirmation(){},disableClosingConfirmation(){}}};`;
  await page.route('**/telegram-web-app.js', route => route.fulfill({ contentType: 'application/javascript', body: app }));
  const uploads = [];
  await stubApp(page, route => route.fulfill({ json: { timeZone: 'Europe/Moscow' } }));
  await page.route('**/api/blood/**', route => {
    const request = route.request();
    uploads.push({ path: new URL(request.url()).pathname, type: request.headers()['content-type'], name: request.headers()['x-file-name'] ?? '', pdf: (request.postDataBuffer() ?? Buffer.alloc(0)).subarray(0, 5).toString('latin1') });
    return route.fulfill({ json: request.url().endsWith('/pdf-link') ? { path: '/api/blood/pdf/TOKEN', fileName: 'blank-2026-12-23-1405.pdf' } : { ok: true } });
  });
  await page.getByRole('button', { name: 'Кровь' }).click();
  await galleryInput(page).setInputFiles({ name: 'card.png', mimeType: 'image/png', buffer: PIXEL });
  await expect(page.getByRole('textbox', { name: 'ФИО' })).toHaveValue('Примерова Ольга Тестовна');
  await page.getByRole('button', { name: 'Женский' }).click();
  await page.getByRole('button', { name: 'Укол' }).click();
  await page.getByRole('button', { name: 'Сформировать бланк' }).click();
  return uploads;
}

test('inside Telegram 8.0+ the PDF goes to the native downloader through a one-time link, or to the chat', async ({ page }) => {
  const uploads = await openBloodInTelegram(page, 8);
  await expect(page.getByText('удаляется не позже чем через 5 минут')).toBeVisible();
  await page.getByRole('button', { name: 'Скачать PDF' }).click();
  await expect(page.getByRole('status')).toContainText('Telegram скачивает бланк');
  expect(await page.evaluate(() => window.__downloads)).toEqual([{ url: `${new URL(page.url()).origin}/api/blood/pdf/TOKEN`, file_name: 'blank-2026-12-23-1405.pdf' }]);
  await page.getByRole('button', { name: 'Отправить в чат' }).click();
  await expect(page.getByRole('status')).toHaveText('Бланк отправлен в чат с ботом.');
  expect(uploads).toEqual([
    { path: '/api/blood/pdf-link', type: 'application/pdf', name: '', pdf: '%PDF-' },
    { path: '/api/blood/pdf-to-chat', type: 'application/pdf', name: 'blank-20001234.pdf', pdf: '%PDF-' },
  ]);
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
});

test('in Telegram older than 8.0 only the chat is offered: a download button would do nothing there', async ({ page }) => {
  const uploads = await openBloodInTelegram(page, 7);
  await expect(page.getByRole('button', { name: 'Отправить в чат' })).toBeVisible();
  await expect(page.getByRole('button', { name: 'Скачать PDF' })).toHaveCount(0);
  await page.getByRole('button', { name: 'Отправить в чат' }).click();
  await expect(page.getByRole('status')).toHaveText('Бланк отправлен в чат с ботом.');
  expect(uploads.map(upload => upload.path)).toEqual(['/api/blood/pdf-to-chat']);
});

test('a plain browser offers no chat and sends nothing: the PDF is a local download', async ({ page }) => {
  await openBlood(page);
  await page.getByRole('button', { name: 'Женский' }).click();
  await page.getByRole('button', { name: 'Укол' }).click();
  await page.getByRole('button', { name: 'Сформировать бланк' }).click();
  await expect(page.getByRole('button', { name: 'Отправить в чат' })).toHaveCount(0);
  await expect(page.getByText('удаляется не позже')).toHaveCount(0);
});

test('the clinic logo is on the preview and embedded in the PDF, on a landscape A4 page', async ({ page }) => {
  await openBlood(page);
  await page.getByRole('button', { name: 'Женский' }).click();
  await page.getByRole('button', { name: 'Укол' }).click();
  await page.getByRole('button', { name: 'Сформировать бланк' }).click();
  const logo = page.getByRole('img', { name: 'Заполненный бланк анализов' }).locator('image');
  await expect(logo).toHaveCount(1);
  const href = await logo.getAttribute('href');
  const served = await page.evaluate(async url => { const response = await fetch(url); return { ok: response.ok, type: response.headers.get('content-type') }; }, href);
  expect(served).toEqual({ ok: true, type: 'image/png' });
  // The old stub was a separate «med» text; the address line (www.medvedev.ru) stays.
  expect(await page.locator('svg.blood-form text').allTextContents()).not.toContain('med');
  const download = page.waitForEvent('download');
  await page.getByRole('button', { name: 'Скачать PDF' }).click();
  const chunks = [];
  for await (const chunk of await (await download).createReadStream()) chunks.push(chunk);
  expect(Buffer.concat(chunks).toString('latin1')).toMatch(/\/Subtype\s*\/Image/);
  // The page is a landscape A4 sheet (owner, 25.12): 297 × 210 mm = 841.89 × 595.28 pt.
  const { width, height } = (await PDFDocument.load(Buffer.concat(chunks))).getPage(0).getSize();
  expect([width.toFixed(0), height.toFixed(0)]).toEqual(['842', '595']);
});
