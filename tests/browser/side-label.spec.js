import { readFileSync } from 'node:fs';
import { expect, test } from '@playwright/test';
import { prepareZXingModule, writeBarcode } from 'zxing-wasm/writer';

const wasm = new URL(import.meta.resolve('zxing-wasm/writer/zxing_writer.wasm'));
prepareZXingModule({ overrides: { wasmBinary: readFileSync(wasm) } });
const SERIAL = '00123456789';
const OTHER = '99876543210';
const FIELDS = { serial: '00123456 789', model: 'PXYWT4', power: '+7' };
const EMPTY = { serial: '', model: '', power: '' };
const MODEL_NOTE = 'Модель не распознана — введите вручную';

async function symbol(format, serial, model = FIELDS.model) {
  if (!format) return null;
  const matrix = format === 'DataMatrix';
  const text = matrix ? `(01)09506000134352(17)301231(21)${serial}(240)${model}070` : serial;
  const { image, error } = await writeBarcode(text, { format, options: matrix ? 'gs1' : '', scale: matrix ? 3 : 2 });
  expect(error).toBe('');
  return { format, bytes: Array.from(await image.bytes()) };
}

test.beforeEach(async ({ page }) => {
  await page.route('**/*', route => {
    const url = new URL(route.request().url());
    if (url.hostname !== '127.0.0.1') return route.abort();
    if (url.pathname === '/') return route.fulfill({ contentType: 'text/html', body: '<!doctype html>' });
    return route.continue();
  });
  await page.goto('/');
});

async function scan(page, { format, neighbour, ...options }) {
  const target = await symbol(format, SERIAL, options.encodedModel);
  const other = await symbol(neighbour, OTHER);
  return page.evaluate(async ({ target, other, options }) => {
    const { recognizeLabel } = await import('/src/ocr/recognize.js');
    const { readCodes } = await import('/src/ocr/barcode.js');
    const canvas = document.createElement('canvas');
    canvas.width = 920;
    canvas.height = 780;
    const ctx = canvas.getContext('2d');
    ctx.fillStyle = 'white';
    ctx.fillRect(0, 0, canvas.width, canvas.height);
    ctx.translate(canvas.width / 2, canvas.height / 2);
    ctx.rotate(options.flip ? Math.PI : 0);
    const L = 264;
    ctx.translate(-0.95 * L, -0.31 * L);
    async function drawLabel(code, side) {
      const thickness = (side ? 0.29 : 0.26) * L;
      if (!options.noPlate) {
        ctx.fillStyle = options.blue ?? (side ? '#7aa5e1' : '#142a6e');
        ctx.fillRect(-L / 2, -thickness / 2, L, thickness);
        if (options.adjacentTint) {
          ctx.fillStyle = '#8ba0c4';
          ctx.fillRect(-0.54 * L, -0.4 * L, 0.12 * L, 0.42 * L);
        }
        if (options.film) {
          ctx.fillStyle = '#45618e';
          ctx.fillRect(-L / 2, 0, 0.44 * L, thickness / 2);
        }
        if (options.edge) {
          ctx.fillStyle = '#061337';
          ctx.fillRect(-0.72 * L, -0.15 * L, 0.12 * L, 0.9 * L);
        }
        ctx.font = 'bold 43px Arial';
        ctx.fillStyle = 'white';
        ctx.fillText('#PXYWT4', -105, 15);
        if (options.glare) ctx.fillRect(-L / 2, 0, L, thickness / 2 + 1);
      }
      ctx.strokeStyle = 'black';
      ctx.lineWidth = 3;
      ctx.strokeRect(-L / 2, 0.19 * L, L, 0.26 * L);
      ctx.fillStyle = 'black';
      ctx.font = '32px Arial';
      ctx.fillText('+7 D', -34, 0.36 * L);
      ctx.fillStyle = '#00aa00';
      ctx.fillRect(-60, 0.30 * L, 12, 12);
      ctx.fillStyle = 'black';
      ctx.fillText(code === other && other ? 'SN 99876543 210' : 'SN 00123456 789',
        side ? 0.86 * L : -0.5 * L, (side ? 0.49 : 0.61) * L);
      ctx.fillStyle = '#ff0000';
      ctx.fillRect((side ? 1.55 : 0.45) * L, (side ? 0.42 : 0.53) * L, 10, 10);
      if (!code) return;
      const image = await createImageBitmap(new Blob([new Uint8Array(code.bytes)]));
      ctx.imageSmoothingEnabled = false;
      if (side) ctx.drawImage(image, 210, 28, 426, 48);
      else if (options.oversized) ctx.drawImage(image, 107, 4, 150, 150);
      else ctx.drawImage(image, 146, 43);
      image.close();
    }
    await drawLabel(target, options.side ?? target?.format === 'Code39');
    if (other) {
      ctx.translate(0, 0.94 * L);
      await drawLabel(other, other.format === 'Code39');
    }
    const retries = [];
    if (options.hideAtFullScale) {
      // Simulate an earlier scale decoding only the neighbour. The source bitmap stays intact.
      const { getImageData } = CanvasRenderingContext2D.prototype;
      CanvasRenderingContext2D.prototype.getImageData = function (...args) {
        const image = getImageData.apply(this, args);
        const scale = image.width / canvas.width;
        if (Number.isInteger(scale) && image.height === canvas.height * scale) {
          image.data.fill(255, 4 * image.width * 310 * scale, 4 * image.width * 470 * scale);
        }
        return image;
      };
      const { drawImage } = CanvasRenderingContext2D.prototype;
      CanvasRenderingContext2D.prototype.drawImage = function (source, ...args) {
        if (source instanceof ImageBitmap && !this.imageSmoothingEnabled) {
          retries.push({ width: this.canvas.width, height: this.canvas.height });
        }
        return drawImage.call(this, source, ...args);
      };
    }
    const seen = other || options.oversized || options.adjacentTint ? (await readCodes(canvas)).map(code => code.raw) : [];
    const file = await new Promise(resolve => canvas.toBlob(resolve));
    let model = false, started, calls = 0, finish;
    const pending = new Promise(resolve => { finish = resolve; });
    const worker = {
      async setParameters(params) {
        if ('tessedit_char_whitelist' in params) model = Boolean(params.tessedit_char_whitelist);
      },
      async recognize(image) {
        started ??= performance.now();
        calls++;
        if (options.slow && calls === 1) {
          await pending;
          if (options.lateError) throw new Error('late OCR failure');
        }
        const text = model ? '#PXYWT4' : image.width / image.height < 6 ? '+7 D' : options.serial ?? 'SN 00123456 789';
        return { data: { text: options.empty || options.slow ? '' : text, confidence: 95 } };
      },
    };
    const { crops, ...result } = await recognizeLabel(file, worker, { framed: options.framed ?? true, ...(options.mode ? { mode: options.mode } : {}) });
    const elapsed = started ? performance.now() - started : 0;
    if (options.slow) {
      finish();
      await new Promise(resolve => setTimeout(resolve, 0));
    }
    // Colour marks distinguish the two actual windows even if a stub returns plausible text.
    async function containsMark(name) {
      if (!crops[name]) return false;
      const img = new Image();
      img.src = crops[name];
      await img.decode();
      const view = new OffscreenCanvas(img.width, img.height).getContext('2d');
      view.drawImage(img, 0, 0);
      const pixels = view.getImageData(0, 0, img.width, img.height).data;
      for (let i = 0; i < pixels.length; i += 4) {
        const difference = pixels[i] - pixels[i + 1];
        if (name === 'serial' ? difference > 100 : difference < -80) return true;
      }
      return false;
    }
    return { ...result, seen, retries, elapsed, calls, powerMark: await containsMark('power'), serialMark: await containsMark('serial') };
  }, { target, other, options });
}

test('full DataMatrix returns within the check budget even with a slow OCR worker', async ({ page }) => {
  const result = await scan(page, { format: 'DataMatrix', slow: true });
  expect(result.elapsed).toBeLessThan(1200);
  expect(result).toMatchObject({ fields: FIELDS, method: 'code', misframed: false, calls: 1 });
  for (const review of Object.values(result.review)) expect(review).toMatchObject({ source: 'code', needsCheck: false });
});

test('a late OCR failure is logged without starting another pass', async ({ page }) => {
  const errors = [];
  page.on('console', message => { if (message.type() === 'error') errors.push(message.text()); });
  const result = await scan(page, { format: 'DataMatrix', slow: true, lateError: true });
  expect(result).toMatchObject({ fields: FIELDS, method: 'code', calls: 1 });
  expect(errors.some(message => message.includes('late OCR failure'))).toBe(true);
});

test('fast front text is compared with DataMatrix', async ({ page }) => {
  const result = await scan(page, { format: 'DataMatrix' });
  expect(result).toMatchObject({ fields: FIELDS, method: 'code+text', misframed: false });
  for (const review of Object.values(result.review)) expect(review.source).toBe('both');
});

test('the first-letter rule does not change a model encoded in DataMatrix', async ({ page }) => {
  const result = await scan(page, { format: 'DataMatrix', encodedModel: '5Y60WF', empty: true });
  expect(result.fields.model).toBe('5Y60WF');
  expect(result.review.model).toMatchObject({ source: 'code', needsCheck: false, note: '' });
});

for (const flip of [false, true]) {
  test(`side Code 39 and text from the correct windows, flip=${flip}`, async ({ page }) => {
    const result = await scan(page, { format: 'Code39', flip });
    expect(result).toMatchObject({
      fields: FIELDS, method: 'code+text', misframed: false, serialMark: true, powerMark: true,
      review: { serial: { source: 'both', needsCheck: false }, model: { source: 'text' }, power: { source: 'text' } },
    });
  });
}

test('a side without a readable code still uses the SN row on the right', async ({ page }) => {
  expect(await scan(page, { side: true })).toMatchObject({
    method: 'plate', fields: FIELDS, serialMark: true, powerMark: true, review: { serial: { source: 'text' } },
  });
});

test('a glare-thinned light plate still selects the side row without a code', async ({ page }) => {
  expect(await scan(page, { side: true, glare: true, flip: true })).toMatchObject({
    method: 'plate', serialMark: true, powerMark: true,
  });
});

for (const blue of ['#192c5b', '#263050', '#496293']) {
  test(`side background ${blue} identifies a thin plate even beside a navy edge`, async ({ page }) => {
    expect(await scan(page, { side: true, blue, glare: true, edge: true })).toMatchObject({
      method: 'plate', serialMark: true, powerMark: true,
    });
  });
}

for (const blue of ['#263050', '#192c5b']) {
  test(`Code 39 stays anchored with film over a ${blue} plate and a separate box edge`, async ({ page }) => {
    const result = await scan(page, { format: 'Code39', blue, film: true, edge: true, empty: true });
    expect(result).toMatchObject({ method: 'code', fields: { ...EMPTY, serial: FIELDS.serial }, serialMark: true });
  });
}

test('a pale adjoining patch does not displace the plate relative to Code 39', async ({ page }) => {
  const result = await scan(page, { format: 'Code39', adjacentTint: true, empty: true });
  expect(result.seen).toEqual([SERIAL]);
  expect(result).toMatchObject({
    method: 'code', fields: { ...EMPTY, serial: FIELDS.serial }, serialMark: true, powerMark: true,
  });
});

// Seven distinct components, including the printed '#'. The mock OCR can
// duplicate a character even when every preprocessing variant agrees.
async function scanSideModel(page, reading, { framed = true, ambiguous = false, printed = '#AB60T2' } = {}) {
  return page.evaluate(async ({ reading, framed, ambiguous, printed }) => {
    const { recognizeLabel } = await import('/src/ocr/recognize.js');
    const canvas = document.createElement('canvas');
    canvas.width = 500;
    canvas.height = 200;
    const ctx = canvas.getContext('2d');
    ctx.fillStyle = 'white';
    ctx.fillRect(0, 0, 500, 200);
    ctx.fillStyle = '#7aa5e1';
    ctx.fillRect(36, 33, 148, 43);
    ctx.fillStyle = 'white';
    ctx.font = 'bold 29px Arial';
    for (const [i, char] of [...printed].entries()) {
      const x = 45 + 19 * i;
      if (ambiguous && char === '0') {
        // Outer extent 15 × 20, between the calibrated ranges for 0 and O.
        ctx.strokeStyle = 'white';
        ctx.lineWidth = 3;
        ctx.strokeRect(x + 1.5, 46.5, 12, 17);
      } else ctx.fillText(char, x, 65, 14);
    }
    const file = await new Promise(resolve => canvas.toBlob(resolve));
    let model = false, whole = false, pass = 0;
    const worker = {
      async setParameters(params) {
        model = Boolean(params.tessedit_char_whitelist);
        whole = params.tessedit_pageseg_mode === '3';
      },
      async recognize() {
        // Two orientation probes precede the four model variants.
        const text = Array.isArray(reading) ? reading[Math.max(0, pass++ - 2)] ?? '' : reading;
        return { data: { text: model || whole ? text : '', confidence: 95 } };
      },
    };
    const { fields, review } = await recognizeLabel(file, worker, { framed });
    return { fields, review };
  }, { reading, framed, ambiguous, printed });
}

for (const reading of ['#ABG00T2', '#ABG99T2', '#ABG999T2']) {
  test(`side model ${reading} cannot use the hash as a letter or bypass the glyph count`, async ({ page }) => {
    expect((await scanSideModel(page, reading)).fields.model).toBe('');
  });
}

test('side model resolves a narrow zero only after matching the printed glyph count', async ({ page }) => {
  const result = await scanSideModel(page, '#AB6OT2');
  expect(result.fields.model).toBe('AB60T2');
  expect(result.review.model).toMatchObject({ source: 'text', needsCheck: true, note: expect.stringContaining('ширине') });
});

test('side model votes agree on a measured zero despite isolated 5 and G misreads', async ({ page }) => {
  const result = await scanSideModel(page, ['#AB6OT2', '#5B60T2', '#AB60T2', '#ABG0T2']);
  expect(result.fields.model).toBe('AB60T2');
});

test('a split vote on a side letter stays unresolved even when zero is narrow', async ({ page }) => {
  const result = await scanSideModel(page, ['#AB6OT2', '#SB60T2', '#AB60T2', '#SB60T2']);
  expect(result.fields.model).toBe('');
  expect(result.review.model).toMatchObject({ note: MODEL_NOTE, candidates: ['AB60T2', 'SB60T2'] });
});

test('side OCR discards leading 5 before voting, so two S readings can agree', async ({ page }) => {
  const result = await scanSideModel(page, ['#5Y60WF', '#SY6OWF', '#5Y60WF', '#SY60WF'], { printed: '#SY60WF' });
  expect(result.fields.model).toBe('SY60WF');
  expect(result.review.model).toMatchObject({ candidates: ['SY60WF'], source: 'text' });
});

test('a majority of leading 5 readings cannot win or appear as alternatives', async ({ page }) => {
  const result = await scanSideModel(page, ['#5Y60WF', '#5Y60WF', '#SY60WF', '#5Y60WF'], { printed: '#SY60WF' });
  expect(result.fields.model).toBe('');
  expect(result.review.model).toMatchObject({ note: MODEL_NOTE, needsCheck: true, candidates: ['SY60WF'] });
});

test('an unreadable side with only digit-first models requests manual entry', async ({ page }) => {
  const result = await scanSideModel(page, '#5Y60WF', { printed: '#SY60WF' });
  expect(result.fields.model).toBe('');
  expect(result.review.model).toMatchObject({ note: MODEL_NOTE, needsCheck: true, candidates: [] });
});

test('glyph width cannot turn a leading O into a digit-first side model', async ({ page }) => {
  const result = await scanSideModel(page, '#OB62T2', { printed: '#0B62T2' });
  expect(result.fields.model).toBe('');
  expect(result.review.model.note).toBe(MODEL_NOTE);
  expect(result.review.model.candidates.every(value => /^[A-Z]/.test(value))).toBe(true);
});

test('unsettled leading O never offers a digit-first spelling', async ({ page }) => {
  const result = await scanSideModel(page, '#OB62T2', { printed: '#0B62T2', ambiguous: true });
  expect(result.fields.model).toBe('');
  expect(result.review.model).toMatchObject({ note: MODEL_NOTE, candidates: ['OB62T2'] });
});

test('an intermediate side glyph width still requires a manual O/0 choice', async ({ page }) => {
  const result = await scanSideModel(page, '#AB60T2', { ambiguous: true });
  expect(result.fields.model).toBe('');
  expect(result.review.model.candidates).toEqual(expect.arrayContaining(['AB60T2', 'AB6OT2']));
});

test('whole-image fallback cannot restore a side model rejected by glyph count', async ({ page }) => {
  expect((await scanSideModel(page, '#ABG99T2', { framed: false })).fields.model).toBe('');
});

test('a DataMatrix at the right centre but far too large for this plate is rejected', async ({ page }) => {
  const result = await scan(page, { format: 'DataMatrix', oversized: true, empty: true });
  expect(result.seen).toEqual([expect.stringContaining(SERIAL)]);
  expect(result.fields).toEqual(EMPTY);
});

test('a fragment of the side row cannot contradict a complete encoded SN', async ({ page }) => {
  const result = await scan(page, { format: 'Code39', serial: 'SN 00123456' });
  expect(result.fields.serial).toBe(FIELDS.serial);
  expect(result.review.serial).toMatchObject({ source: 'code', needsCheck: true });
});

for (const neighbour of ['Code39', 'DataMatrix']) {
  test(`a readable ${neighbour} on the next label cannot fill a blank target`, async ({ page }) => {
    const result = await scan(page, { neighbour, side: neighbour === 'Code39', empty: true });
    expect(result.seen).toEqual([expect.stringContaining(OTHER)]);
    expect(result).toMatchObject({ fields: EMPTY, method: 'unreadable', misframed: false });
  });
}

test('two distinct decoded serials require a retake', async ({ page }) => {
  const result = await scan(page, { format: 'DataMatrix', neighbour: 'Code39' });
  expect(result.seen).toHaveLength(2);
  expect(result).toMatchObject({ method: 'misframed', misframed: true, fields: EMPTY, calls: 0 });
});

for (const format of ['Code39', 'DataMatrix']) {
  test(`a nearest-neighbour crop recovers ${format} on its own`, async ({ page }) => {
    const result = await scan(page, { format, hideAtFullScale: true, empty: true, framed: false, flip: true });
    const width = format === 'Code39' ? 426 : 72;
    expect(result.retries.some(crop => crop.width > width * 1.5 && crop.height < 390)).toBe(true);
    expect(result).toMatchObject({
      fields: format === 'Code39' ? { ...EMPTY, serial: FIELDS.serial } : FIELDS, method: 'code', misframed: false,
    });
  });

  test(`a narrow retry finds ${format} when only the neighbour decoded on the full frame`, async ({ page }) => {
    const result = await scan(page, { format, neighbour: 'DataMatrix', hideAtFullScale: true, empty: true });
    expect(result.seen).toEqual([expect.stringContaining(OTHER)]);
    expect(result).toMatchObject({ method: 'misframed', misframed: true, fields: EMPTY });
  });
}

test('without a plate the guide rejects a peripheral code but the gallery accepts a unique SN', async ({ page }) => {
  const options = { noPlate: true, neighbour: 'DataMatrix', empty: true };
  expect(await scan(page, options)).toMatchObject({ fields: EMPTY });
  const gallery = await scan(page, { ...options, framed: false });
  expect(gallery).toMatchObject({
    fields: { ...FIELDS, serial: '99876543 210' }, method: 'code',
  });
  const guide = await scan(page, { noPlate: true, format: 'DataMatrix', empty: true });
  expect(guide).toMatchObject({ fields: FIELDS });
  for (const result of [gallery, guide]) {
    for (const review of Object.values(result.review)) {
      expect(review).toMatchObject({ source: 'code', needsCheck: true, note: expect.stringContaining('без привязки к этикетке') });
    }
  }
});

test('a conflicting OCR serial stays empty with both candidates', async ({ page }) => {
  const result = await scan(page, { format: 'Code39', serial: 'SN ' + OTHER });
  expect(result).toMatchObject({ fields: { ...FIELDS, serial: '' }, method: 'code+text', misframed: false });
  expect(result.review.serial.candidates.sort()).toEqual([FIELDS.serial, '99876543 210']);
});

test('Code 39 without OCR needs confirmation', async ({ page }) => {
  expect(await scan(page, { format: 'Code39', empty: true })).toMatchObject({
    fields: { ...EMPTY, serial: FIELDS.serial }, method: 'code',
    review: { serial: { source: 'code', needsCheck: true }, model: { note: MODEL_NOTE, needsCheck: true } },
  });
});

test('a blocked reader WASM is logged and plate OCR still runs', async ({ page }) => {
  const errors = [];
  page.on('console', message => { if (message.type() === 'error') errors.push(message.text()); });
  await page.route('**/*.wasm*', route => route.request().resourceType() === 'fetch' ? route.abort() : route.fallback());
  const result = await scan(page, { format: 'DataMatrix' });
  expect(errors.some(error => error.includes('ZXing'))).toBe(true);
  expect(result).toMatchObject({ fields: FIELDS, method: 'plate', misframed: false });
  for (const review of Object.values(result.review)) expect(review.source).toBe('text');
});

test('a decoder exception is logged and does not break plate OCR', async ({ page }) => {
  const errors = [];
  page.on('console', message => { if (message.type() === 'error') errors.push(message.text()); });
  await page.route('**/src/ocr/barcode.js*', route => route.fulfill({
    contentType: 'text/javascript', body: 'export async function readCodes() { throw new Error("reader failed"); }',
  }));
  const result = await scan(page, { format: 'DataMatrix' });
  expect(errors.some(message => message.includes('reader failed'))).toBe(true);
  expect(result).toMatchObject({ method: 'plate', fields: FIELDS, misframed: false });
});

// Shooting modes (owner, 21.12): the employee says what is in the guide. A sticker is read with the
// sticker layout and DataMatrix only, a box end with the side layout and Code 39 only.
const STICKER_NOTE = 'Похоже на наклейку — переключите режим на «Наклейка»';
const BOX_NOTE = 'Похоже на коробку — переключите режим на «Коробка»';

test('without a mode the result says no mode switch is suggested', async ({ page }) => {
  expect(await scan(page, { format: 'DataMatrix' })).toMatchObject({ fields: FIELDS, suggestedMode: null });
});

test('sticker mode reads a sticker with its DataMatrix', async ({ page }) => {
  expect(await scan(page, { format: 'DataMatrix', mode: 'sticker' })).toMatchObject({
    fields: FIELDS, method: 'code+text', misframed: false, suggestedMode: null,
  });
});

test('box mode reads a box end with its Code 39', async ({ page }) => {
  expect(await scan(page, { format: 'Code39', mode: 'box' })).toMatchObject({
    fields: FIELDS, method: 'code+text', misframed: false, suggestedMode: null, serialMark: true,
  });
});

test('box mode forces the side layout on a plate that looks like a sticker', async ({ page }) => {
  // The red mark sits only in the sticker SN window, so it shows which layout was used.
  const auto = await scan(page, {});
  const box = await scan(page, { mode: 'box' });
  expect(auto.serialMark).toBe(true);
  expect(box).toMatchObject({ serialMark: false, suggestedMode: null });
});

test('sticker mode forces the sticker layout on a navy plate shaped like a box end', async ({ page }) => {
  const auto = await scan(page, { side: true, blue: '#142a6e' });
  const sticker = await scan(page, { side: true, blue: '#142a6e', mode: 'sticker' });
  expect(auto.serialMark).toBe(true);
  expect(sticker).toMatchObject({ serialMark: false, suggestedMode: null });
});

test('sticker mode on a light box-end plate without a code leaves every field empty and suggests box', async ({ page }) => {
  // image_v2 turned 180°: Code 39 not decoded, the sticker layout read SYG60WF instead of SY60WF.
  const result = await scan(page, { side: true, mode: 'sticker' });
  expect(result).toMatchObject({ fields: EMPTY, method: 'wrong-mode', misframed: false, suggestedMode: 'box' });
  for (const review of Object.values(result.review)) expect(review).toMatchObject({ needsCheck: true, note: BOX_NOTE, candidates: [] });
});

for (const [mode, format, suggestedMode, note] of [['box', 'DataMatrix', 'sticker', STICKER_NOTE], ['sticker', 'Code39', 'box', BOX_NOTE]]) {
  test(`${mode} mode on a ${format} label leaves every field empty and suggests ${suggestedMode}`, async ({ page }) => {
    const result = await scan(page, { format, mode });
    expect(result).toMatchObject({ fields: EMPTY, method: 'wrong-mode', misframed: false, suggestedMode });
    for (const review of Object.values(result.review)) expect(review).toMatchObject({ needsCheck: true, note, candidates: [] });
  });
}

for (const [mode, format] of [['sticker', 'DataMatrix'], ['box', 'Code39']]) {
  test(`two distinct serials still require a retake in ${mode} mode`, async ({ page }) => {
    expect(await scan(page, { format, neighbour: format, mode })).toMatchObject({
      fields: EMPTY, method: 'misframed', misframed: true, suggestedMode: null,
    });
  });
}

test('an unknown mode is rejected instead of guessing', async ({ page }) => {
  const message = await page.evaluate(async () => {
    const { recognizeLabel } = await import('/src/ocr/recognize.js');
    try { await recognizeLabel(new Blob(), {}, { mode: 'label' }); return 'no error'; } catch (error) { return error.message; }
  });
  expect(message).toContain('label');
});
