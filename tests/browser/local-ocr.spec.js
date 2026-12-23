import { test, expect } from '@playwright/test';
import { drawCard } from './drawCard.js';

// The blood section reads with tesseract files from this app's server (/ocr/), never from jsdelivr,
// and fetches them only once a page is being read. Real OCR on an invented card; no stubs.
const PATIENT = { cardNumber: '20001234', fullName: 'Примерова Ольга Тестовна', birthDate: '07.02.1961', sex: 'Ж' };

test('reading a card page loads the model from this server, lazily, and never from jsdelivr', async ({ page }) => {
  test.setTimeout(180_000);
  const requests = [];
  page.on('request', request => requests.push(request.url()));
  await page.route('**/api/access', route => route.fulfill({ json: { timeZone: 'Europe/Moscow' } }));
  await page.goto('/');
  const card = Buffer.from(await page.evaluate(drawCard, PATIENT), 'base64');
  await page.getByRole('button', { name: 'Кровь' }).click();
  await expect(page.getByRole('button', { name: 'Камера' })).toBeVisible();
  const ocr = () => requests.filter(url => new URL(url).pathname.startsWith('/ocr/'));
  expect(ocr()).toEqual([]);
  await page.getByLabel('Фото листа из галереи').setInputFiles({ name: 'card.png', mimeType: 'image/png', buffer: card });
  await expect(page.getByRole('textbox', { name: 'Номер карты' })).toHaveValue(PATIENT.cardNumber, { timeout: 150_000 });
  await expect(page.getByRole('textbox', { name: 'ФИО' })).toHaveValue(PATIENT.fullName);
  expect(ocr().map(url => new URL(url).pathname)).toEqual(expect.arrayContaining(['/ocr/worker.min.js', '/ocr/rus/rus.traineddata.gz']));
  expect(ocr().some(url => new URL(url).pathname.startsWith('/ocr/core/tesseract-core-'))).toBe(true);
  expect(requests.filter(url => url.includes('jsdelivr'))).toEqual([]);
});
