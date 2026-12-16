import { readFileSync } from 'node:fs';
import { expect, test } from '@playwright/test';
import { prepareZXingModule, writeBarcode } from 'zxing-wasm/writer';
import { parseGs1Label } from '../../shared/barcode.js';

const writerWasm = new URL(import.meta.resolve('zxing-wasm/writer/zxing_writer.wasm'));
prepareZXingModule({ overrides: { wasmBinary: readFileSync(writerWasm) } });

test.beforeEach(async ({ page }) => {
  await page.route('**/*', route => {
    const url = new URL(route.request().url());
    if (url.hostname !== '127.0.0.1') return route.abort();
    if (url.pathname === '/') return route.fulfill({ contentType: 'text/html', body: '<!doctype html>' });
    return route.continue();
  });
  await page.goto('/');
});

async function generate(text, options) {
  const { image, error } = await writeBarcode(text, options);
  expect(error).toBe('');
  return Array.from(await image.bytes());
}

function isWasm(request) {
  return request.resourceType() === 'fetch' && new URL(request.url()).pathname.endsWith('.wasm');
}

function scanPng(page, png) {
  return page.evaluate(async bytes => {
    const { readCodes } = await import('/src/ocr/barcode.js');
    const bitmap = await createImageBitmap(new Blob([new Uint8Array(bytes)]));
    return readCodes(bitmap);
  }, png);
}

test('GS1 DataMatrix preserves GS for parseGs1Label and loads WASM only on first use', async ({ page }) => {
  const png = await generate('(01)09506000134352(17)301231(21)00123456789(240)SY60WF225',
    { format: 'DataMatrix', options: 'gs1', scale: 6 });
  const requests = [];
  page.on('request', request => {
    if (isWasm(request)) requests.push(new URL(request.url()).hostname);
  });
  await page.evaluate(async () => { await import('/src/ocr/barcode.js'); });
  expect(requests).toEqual([]);

  const codes = await scanPng(page, png);

  expect(requests).toEqual(['127.0.0.1']);
  expect(codes).toHaveLength(1);
  expect(codes[0]).toMatchObject({
    format: 'DataMatrix', raw: '0109506000134352173012312100123456789\x1d240SY60WF225',
  });
  expect(parseGs1Label(codes[0].raw)).toEqual({ serial: '00123456 789', model: 'SY60WF', power: '+22.5' });
});

test('Code 39 reports the original position even when the frame exceeds the canvas limit', async ({ page }) => {
  const png = await generate('00123456789', { format: 'Code39', scale: 3 });
  const { codes, center } = await page.evaluate(async bytes => {
    const { readCodes } = await import('/src/ocr/barcode.js');
    const symbol = await createImageBitmap(new Blob([new Uint8Array(bytes)]));
    const frame = new OffscreenCanvas(5120, 400);
    const ctx = frame.getContext('2d');
    ctx.fillStyle = 'white';
    ctx.fillRect(0, 0, frame.width, frame.height);
    ctx.drawImage(symbol, 4200, 80);
    const center = { x: 4200 + symbol.width / 2, y: 80 + symbol.height / 2 };
    return { codes: await readCodes(frame.transferToImageBitmap()), center };
  }, png);

  expect(codes).toHaveLength(1);
  expect(codes[0]).toMatchObject({ format: 'Code39', raw: '00123456789' });
  const { x, y, width, height } = codes[0].box;
  expect(width).toBeGreaterThan(0);
  expect(height).toBeGreaterThan(0);
  expect(Math.abs(x + width / 2 - center.x)).toBeLessThan(4);
  expect(Math.abs(y + height / 2 - center.y)).toBeLessThan(4);
});

test('empty frame tries scales 1, 2 and 3 within the canvas limit', async ({ page }) => {
  const result = await page.evaluate(async () => {
    const { readCodes } = await import('/src/ocr/barcode.js');
    const widths = [];
    const { getImageData } = CanvasRenderingContext2D.prototype;
    CanvasRenderingContext2D.prototype.getImageData = function (...args) {
      widths.push(this.canvas.width);
      return getImageData.apply(this, args);
    };
    const blank = width => createImageBitmap(new ImageData(width, 64));
    const codes = await readCodes(await blank(100));
    const attempts = widths.slice();
    await readCodes(await blank(5120));
    return { codes, attempts, large: widths.slice(attempts.length) };
  });
  expect(result).toEqual({ codes: [], attempts: [100, 200, 300], large: [4096] });
});

test('failed WASM request logs an error, returns no codes and allows a retry', async ({ page }) => {
  const png = await generate('00123456789', { format: 'Code39', scale: 3 });
  const errors = [];
  const uncaught = [];
  page.on('pageerror', error => uncaught.push(error.message));
  page.on('console', message => {
    if (message.type() === 'error') errors.push(message.text());
  });
  let blocked = false;
  const blockWasm = route => {
    if (!isWasm(route.request())) return route.fallback();
    blocked = true;
    return route.abort();
  };
  await page.route('**/*', blockWasm);
  const codes = await scanPng(page, png);
  expect(blocked).toBe(true);
  expect(codes).toEqual([]);
  expect(errors.some(message => message.includes('ZXing'))).toBe(true);

  await page.unroute('**/*', blockWasm);
  expect(await scanPng(page, png)).toMatchObject([{ format: 'Code39', raw: '00123456789' }]);
  expect(uncaught).toEqual([]);
});
