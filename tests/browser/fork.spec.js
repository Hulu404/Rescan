import { test, expect } from '@playwright/test';

// First screen "Линзы или кровь?" and the blood path (owner, 22.12). OCR is replaced; patients are invented.
const PATIENT_A = ['В АМБУЛАТОРНЫХ УСЛОВИЯХ № 20001234', 'Дата заполнения медицинской карты: число 05 месяц 03 год 2026', 'Фамилия, имя, отчество (при наличии) пациента Примерова Ольга Тестовна', 'Дата рождения: 07.02.1961 Пол: муж. — 1, жен. — 2'].join('\n');
const PATIENT_B = ['В АМБУЛАТОРНЫХ УСЛОВИЯХ № 20005678', 'Дата заполнения медицинской карты: число 10 месяц 04 год 2025', 'Фамилия, имя, отчество (при наличии) пациента Тестов Пётр Иванович', 'Дата рождения: 15.04.1970 Пол: муж. — 1, жен. — 2'].join('\n');
const PIXEL = { name: 'card.png', mimeType: 'image/png', buffer: Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==', 'base64') };
const reply = text => `{data:{text:${JSON.stringify(text)},blocks:[]}}`;
// recognize() body per call number n (1-based), as JavaScript.
const worker = recognize => `let n=0;export async function createWorker(){return {setParameters:async()=>{},recognize:async()=>{n++;${recognize}},terminate:async()=>{}}} export default {createWorker};`;
const always = text => worker(`return ${reply(text)};`);
// The first reading waits for window.__release() and returns patient A; every later one returns patient B.
const firstWaits = worker(`if(n===1){await new Promise(r=>{window.__release=r;});return ${reply(PATIENT_A)};}return ${reply(PATIENT_B)};`);

async function start(page, ocr = always(PATIENT_A)) {
  await page.route('**/tesseract__js.js*', route => route.fulfill({ contentType: 'application/javascript', body: ocr }));
  await page.route('**/api/**', route => route.fulfill({ json: { sessions: [], timeZone: 'Europe/Moscow' } }));
  await page.route('**/api/access', route => route.fulfill({ json: { timeZone: 'Europe/Moscow' } }));
  page.on('dialog', dialog => { throw new Error(`Browser dialog opened: ${dialog.message()}`); });
  await page.goto('/', { waitUntil: 'domcontentloaded' });
}
const name = page => page.getByRole('textbox', { name: 'ФИО' });
const card = page => page.getByRole('textbox', { name: 'Номер карты' });
const birth = page => page.getByRole('textbox', { name: 'Дата рождения' });
const shoot = page => page.getByLabel('Фото листа из галереи').setInputFiles(PIXEL);
async function enterBlood(page) {
  await page.getByRole('button', { name: 'Кровь' }).click();
  await expect(page.getByRole('button', { name: 'Камера' })).toBeVisible();
}
async function makeForm(page, procedure, sex = 'Женский') {
  // Sex is never guessed: the employee picks it from the card.
  const sexes = page.getByRole('group', { name: 'Пол' });
  if (!(await sexes.getByRole('button', { pressed: true }).count())) await sexes.getByRole('button', { name: sex }).click();
  await page.getByRole('button', { name: procedure }).click();
  const confirm = page.getByLabel('Выделенные поля сверены с картой');
  if (await confirm.count()) await confirm.check();
  await page.getByRole('button', { name: 'Сформировать бланк' }).click();
  await expect(page.getByRole('img', { name: 'Заполненный бланк анализов' })).toBeVisible();
}

test('the first screen asks lenses or blood, with nothing chosen and nothing asked of the server', async ({ page }) => {
  const api = [];
  page.on('request', request => { if (new URL(request.url()).pathname.startsWith('/api/')) api.push(request.url()); });
  await start(page);
  await expect(page.getByRole('heading', { name: 'Линзы или кровь?' })).toBeVisible();
  for (const choice of ['Линзы', 'Кровь']) await expect(page.getByRole('button', { name: choice })).toBeVisible();
  await expect(page.getByRole('button', { pressed: true })).toHaveCount(0);
  await expect(page.getByRole('button', { name: 'Начать сканирование' })).toHaveCount(0);
  await expect(page.getByRole('button', { name: 'Камера' })).toHaveCount(0);
  expect(api).toEqual([]);
});

test('lenses open the sessions screen, and the employee can go back to the choice', async ({ page }) => {
  await start(page);
  await page.getByRole('button', { name: 'Линзы' }).click();
  await expect(page.getByRole('button', { name: 'Начать сканирование' })).toBeVisible();
  await expect(page.locator('header')).toContainText('УЧЁТ ЛИНЗ');
  await expect(page.locator('footer')).toContainText('Данные этикетки → Excel');
  await page.getByRole('button', { name: 'К выбору раздела' }).click();
  await expect(page.getByRole('heading', { name: 'Линзы или кровь?' })).toBeVisible();
});

test('blood starts with the access check and never speaks of lenses', async ({ page }) => {
  await start(page);
  await page.getByRole('button', { name: 'Кровь' }).click();
  await expect(page.getByRole('button', { name: 'Камера' })).toBeVisible();
  for (const part of ['header', 'footer']) {
    await expect(page.locator(part)).not.toContainText(/учёт линз/i);
    await expect(page.locator(part)).not.toContainText('Данные этикетки → Excel');
  }
  await expect(page.getByRole('button', { name: 'Начать сканирование' })).toHaveCount(0);
});

test('leaving an empty blood section returns to the choice at once', async ({ page }) => {
  await start(page);
  await enterBlood(page);
  await page.getByRole('button', { name: 'К выбору раздела' }).click();
  await expect(page.getByRole('heading', { name: 'Линзы или кровь?' })).toBeVisible();
});

test('leaving with patient data asks on the page first, then wipes everything', async ({ page }) => {
  await start(page);
  await enterBlood(page);
  await shoot(page);
  await expect(name(page)).toHaveValue('Примерова Ольга Тестовна');
  await page.getByRole('button', { name: 'К выбору раздела' }).click();
  await expect(page.getByRole('alert')).toContainText('Данные пациента будут стёрты');
  await page.getByRole('button', { name: 'Стереть и выйти' }).click();
  await expect(page.getByRole('heading', { name: 'Линзы или кровь?' })).toBeVisible();
  await enterBlood(page);
  await expect(page.getByText('Снимите первый лист карты')).toBeVisible();
  await expect(name(page)).toHaveCount(0);
  await expect(page.locator('body')).not.toContainText('Примерова');
});

// Every cross is two lines: one by the block title and one in each checkbox of the block.
const MARKED = { laser: ['Лазерная операция', { hematology: 0, biochemistry: 0, hemostasis: 0, serology: 5 }], injection: ['Укол', { hematology: 0, biochemistry: 0, hemostasis: 4, serology: 0 }], cataract: ['Удаление катаракты', { hematology: 4, biochemistry: 10, hemostasis: 4, serology: 5 }] };
for (const [key, [procedure, expected]] of Object.entries(MARKED)) {
  test(`${key}: the form marks only the blocks of «${procedure}»`, async ({ page }) => {
    await start(page);
    await enterBlood(page);
    await shoot(page);
    await expect(name(page)).toHaveValue('Примерова Ольга Тестовна');
    await makeForm(page, procedure);
    const counts = await page.locator('svg.blood-form line.mark').evaluateAll(lines => {
      const crosses = (x, from, to) => lines.filter(line => { const x1 = Number(line.getAttribute('x1')), y1 = Number(line.getAttribute('y1')); return x1 > x - 7 && x1 < x && y1 >= from && y1 < to; }).length / 2;
      return { hematology: crosses(20, 0, 148), biochemistry: crosses(74, 0, 148), hemostasis: crosses(135, 0, 93), serology: crosses(135, 93, 148) };
    });
    expect(counts).toEqual(expected);
  });
}

test('a second photo taken before the first is read shows only the second patient', async ({ page }) => {
  await start(page, firstWaits);
  await enterBlood(page);
  await shoot(page);
  await expect(page.getByText(/Читаем лист/)).toBeVisible();
  await shoot(page);
  await expect(name(page)).toHaveValue('Тестов Пётр Иванович');
  await page.evaluate(() => window.__release());
  await page.waitForTimeout(1500);
  await expect(name(page)).toHaveValue('Тестов Пётр Иванович');
  await expect(card(page)).toHaveValue('20005678');
  await expect(page.locator('body')).not.toContainText('Примерова');
});

test('leaving during reading stops it: the late result never reaches the next visit', async ({ page }) => {
  await start(page, firstWaits);
  await enterBlood(page);
  await shoot(page);
  await expect(page.getByText(/Читаем лист/)).toBeVisible();
  await page.getByRole('button', { name: 'К выбору раздела' }).click();
  await page.getByRole('button', { name: 'Стереть и выйти' }).click();
  await enterBlood(page);
  await page.evaluate(() => window.__release());
  await page.waitForTimeout(1500);
  await expect(page.getByText('Снимите первый лист карты')).toBeVisible();
  await expect(name(page)).toHaveCount(0);
  await expect(page.locator('body')).not.toContainText('Примерова');
});

test('«Следующий пациент» leaves nothing of the previous one', async ({ page }) => {
  // The first photo takes two agreeing readings; everything after it is an unreadable page.
  await start(page, worker(`return n<=2?${reply(PATIENT_A)}:${reply('шум')};`));
  await enterBlood(page);
  await shoot(page);
  await expect(name(page)).toHaveValue('Примерова Ольга Тестовна');
  await makeForm(page, 'Удаление катаракты');
  await page.getByRole('button', { name: 'Следующий пациент' }).click();
  await expect(page.getByText('Снимите первый лист карты')).toBeVisible();
  await expect(page.locator('main')).not.toContainText(/Примерова|20001234|07\.02\.1961/);
  await expect(page.getByRole('img', { name: 'Снимок первого листа карты' })).toHaveCount(0);
  await shoot(page);
  // An unreadable page goes through every pass and turn; wait until the reading has finished.
  await expect(page.getByText('Не прочитано — введите вручную').first()).toBeVisible({ timeout: 30_000 });
  await expect(name(page)).toHaveValue('');
  await expect(card(page)).toHaveValue('');
  await expect(birth(page)).toHaveValue('');
  await expect(page.getByRole('group', { name: 'Процедура' }).getByRole('button', { pressed: true })).toHaveCount(0);
  await expect(page.getByRole('group', { name: 'Пол' }).getByRole('button', { pressed: true })).toHaveCount(0);
  await expect(page.getByLabel('Выделенные поля сверены с картой')).not.toBeChecked();
  await expect(page.locator('main')).not.toContainText(/Примерова|20001234|07\.02\.1961|Будут отмечены/);
});

test('editing a field removes only its own recognition flag', async ({ page }) => {
  // Three readings that disagree on the card number and the birth date: both are flagged.
  const texts = ['20001111', '20002222', '20003333'].map((number, i) => PATIENT_A.replace('20001234', number).replace('07.02.1961', `0${i + 1}.0${i + 1}.196${i + 1}`));
  await start(page, worker(`const t=${JSON.stringify(texts)};return {data:{text:t[(n-1)%3],blocks:[]}};`));
  await enterBlood(page);
  await shoot(page);
  const field = label => page.locator('.field').filter({ has: page.getByRole('textbox', { name: label }) });
  await expect(field('Номер карты')).toHaveClass(/field-flagged/);
  await expect(field('Дата рождения')).toHaveClass(/field-flagged/);
  await card(page).fill('20001234');
  await expect(field('Номер карты')).not.toHaveClass(/field-flagged/);
  await expect(field('Номер карты').locator('.field-note')).toHaveCount(0);
  await expect(field('Дата рождения')).toHaveClass(/field-flagged/);
  await expect(field('Дата рождения').locator('.field-note')).toHaveCount(1);
});

test('a flagged field still left blocks the form until the employee confirms it against the card', async ({ page }) => {
  // The two main passes disagree and the tie-break sides with the first: filled, but flagged.
  const texts = ['20001234', '20009999', '20001234'].map(number => PATIENT_A.replace('20001234', number));
  await start(page, worker(`const t=${JSON.stringify(texts)};return {data:{text:t[(n-1)%3],blocks:[]}};`));
  await enterBlood(page);
  await shoot(page);
  await page.getByRole('group', { name: 'Пол' }).getByRole('button', { name: 'Женский' }).click();
  await expect(card(page)).toHaveValue('20001234');
  await page.getByRole('button', { name: 'Укол' }).click();
  await page.getByRole('button', { name: 'Сформировать бланк' }).click();
  await expect(page.getByRole('alert')).toContainText('Сверьте выделенные поля');
  await expect(page.getByRole('img', { name: 'Заполненный бланк анализов' })).toHaveCount(0);
  await page.getByLabel('Выделенные поля сверены с картой').check();
  await page.getByRole('button', { name: 'Сформировать бланк' }).click();
  await expect(page.getByRole('img', { name: 'Заполненный бланк анализов' })).toBeVisible();
});

test('the sex is not guessed from the patronymic', async ({ page }) => {
  await start(page);
  await enterBlood(page);
  await shoot(page);
  await expect(name(page)).toHaveValue('Примерова Ольга Тестовна');
  await expect(page.getByRole('group', { name: 'Пол' }).getByRole('button', { pressed: true })).toHaveCount(0);
});

test('Telegram asks before closing while patient data is on the screen', async ({ page }) => {
  await page.route('**/telegram-web-app.js', route => route.fulfill({ contentType: 'application/javascript', body: 'window.__closing=[];window.Telegram={WebApp:{initData:"query_id=1&hash=x",ready(){},expand(){},isVersionAtLeast:()=>true,HapticFeedback:{notificationOccurred(){}},enableClosingConfirmation(){window.__closing.push("on");},disableClosingConfirmation(){window.__closing.push("off");}}};' }));
  await start(page);
  const closing = () => page.evaluate(() => window.__closing.at(-1));
  await enterBlood(page);
  expect(await closing()).not.toBe('on');
  await shoot(page);
  await expect(name(page)).toHaveValue('Примерова Ольга Тестовна');
  await expect.poll(closing).toBe('on');
  await makeForm(page, 'Укол');
  await page.getByRole('button', { name: 'Следующий пациент' }).click();
  await expect.poll(closing).toBe('off');
  await shoot(page);
  await expect.poll(closing).toBe('on');
  await page.getByRole('button', { name: 'К выбору раздела' }).click();
  await page.getByRole('button', { name: 'Стереть и выйти' }).click();
  await expect.poll(closing).toBe('off');
});

test('390×844: the choice, the check and the ready form fit without horizontal scrolling', async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  const fits = () => page.evaluate(() => document.documentElement.scrollWidth <= innerWidth);
  await start(page);
  expect(await fits()).toBe(true);
  await enterBlood(page);
  await shoot(page);
  await expect(name(page)).toHaveValue('Примерова Ольга Тестовна');
  expect(await fits()).toBe(true);
  await makeForm(page, 'Удаление катаракты');
  expect(await fits()).toBe(true);
});
