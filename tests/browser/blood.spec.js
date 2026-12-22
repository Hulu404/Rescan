import { test, expect } from '@playwright/test';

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
  await page.getByRole('button', { name: 'Сформировать бланк' }).click();
  await expect(page.getByRole('alert')).toHaveText('Выберите процедуру');
  await page.getByRole('button', { name: 'Укол' }).click();
  await expect(page.getByText('Будут отмечены: гемостаз.')).toBeVisible();
  await page.getByRole('button', { name: 'Сформировать бланк' }).click();
  await expect(page.getByRole('alert')).toContainText('Сверьте выделенные поля');
  await page.getByLabel('Выделенные поля сверены с картой').check();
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
