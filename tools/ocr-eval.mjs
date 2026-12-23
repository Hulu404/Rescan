// OCR evaluation on real label photos against a human-made ground truth.
// Usage: node tools/ocr-eval.mjs [--no-synthetic] [--control] [--no-mode | --wrong-mode]
//   OCR_SAMPLES_DIR  folder with photos and expected.json (default samples/labels). It may lie outside
//                    the project: photos are served to the page by Playwright, not by Vite.
//   --control        evaluate only entries marked "control": true; by default they are skipped.
//   (default)        each photo is recognised in its own shooting mode: front → 'sticker', side → 'box'.
//   --no-mode        call recognizeLabel without a mode (layout guessed from the photo, as before modes).
//   --wrong-mode     recognise each photo in the other mode; a wrong mode must leave fields empty, never wrong.
// expected.json entry: { model, power, serial, side?: 'front'|'side', control?: boolean }; side defaults to front.
// Runs the real tesseract.js + src/ocr pipeline in Chromium. No stubs, no network OCR services.
// Writes the full report to test-results/ocr-report.md.
// Exit code: 0 — no field filled wrong; 1 — at least one field filled wrong; 2 — nothing to evaluate.
import { createServer } from 'vite';
import { chromium } from '@playwright/test';
import { mkdirSync, readFileSync, readdirSync, writeFileSync } from 'node:fs';
import { extname, join, resolve } from 'node:path';

const DIR = resolve(process.env.OCR_SAMPLES_DIR || 'samples/labels');
const FIELDS = ['model', 'power', 'serial'];
const SIDES = ['front', 'side'];
const CONTROL = process.argv.includes('--control');
const MODE_RUN = process.argv.includes('--no-mode') ? 'none' : process.argv.includes('--wrong-mode') ? 'wrong' : 'own';
// expected.json says 'front' for stickers and 'side' for the box end (historical names).
const MODE_OF_SIDE = { front: 'sticker', side: 'box' };
const OTHER_MODE = { sticker: 'box', box: 'sticker' };
const MIME = { '.png': 'image/png', '.jpg': 'image/jpeg', '.jpeg': 'image/jpeg', '.webp': 'image/webp' };
const SAMPLE_PREFIX = '/__samples/';
const expected = JSON.parse(readFileSync(join(DIR, 'expected.json'), 'utf8'));
const files = readdirSync(DIR).filter(f => MIME[extname(f).toLowerCase()] && expected[f] && Boolean(expected[f].control) === CONTROL);
// Derived variants of each real photo check orientation/scale handling; they are not new evidence of accuracy.
const VARIANTS = process.argv.includes('--no-synthetic') ? ['original'] : ['original', 'rot90', 'rot180', 'rot270', 'skew8', 'half', 'jpeg60'];

if (!files.length) {
  console.error(`Нет снимков с эталоном в ${DIR}${CONTROL ? ' (контрольный набор)' : ''}`);
  process.exit(2);
}
const sideOf = file => expected[file].side ?? 'front';
const modeOf = file => MODE_RUN === 'none' ? undefined
  : MODE_RUN === 'wrong' ? OTHER_MODE[MODE_OF_SIDE[sideOf(file)]] : MODE_OF_SIDE[sideOf(file)];
for (const f of files) if (!SIDES.includes(sideOf(f))) throw new Error(`${f}: side должен быть front или side`);

const rows = await runAll();
const report = buildReport(rows);
mkdirSync('test-results', { recursive: true });
writeFileSync('test-results/ocr-report.md', report);
console.log(`Режим: ${{ own: 'свой (front → sticker, side → box)', wrong: 'ЧУЖОЙ', none: 'без режима' }[MODE_RUN]}`);
console.log(report.split('## Сырой текст')[0]);
const wrongCount = rows.reduce((n, r) => n + FIELDS.filter(f => grade(f, r.new.fields[f], r.truth[f]) === 'неверно').length, 0);
process.exitCode = wrongCount ? 1 : 0;
if (wrongCount) console.error(`НЕВЕРНО заполненных полей: ${wrongCount}`);

async function runAll() {
  const server = await createServer({ server: { port: 5181, host: '127.0.0.1', strictPort: true }, logLevel: 'error' });
  await server.listen();
  const browser = await chromium.launch();
  const out = [];
  try {
    const page = await browser.newPage();
    await page.route(`**${SAMPLE_PREFIX}*`, route => {
      const name = decodeURIComponent(new URL(route.request().url()).pathname.slice(SAMPLE_PREFIX.length));
      if (!files.includes(name)) return route.fulfill({ status: 404 });
      return route.fulfill({ body: readFileSync(join(DIR, name)), contentType: MIME[extname(name).toLowerCase()] });
    });
    await page.goto('http://127.0.0.1:5181/tools/ocr-lab.html');
    await page.waitForFunction(() => window.lab?.ready);
    for (const file of files) for (const variant of VARIANTS) {
      const result = await page.evaluate(runOne, { url: SAMPLE_PREFIX + encodeURIComponent(file), variant, mode: modeOf(file) });
      out.push({ file, side: sideOf(file), mode: modeOf(file), variant, truth: expected[file], ...result });
      console.error(`done ${file} ${variant}: ${result.ms} ms`);
    }
  } finally {
    await browser.close();
    await server.close();
  }
  return out;
}

function same(field, got, truth) {
  if (!got) return false;
  return field === 'power' ? Number(String(got).replace(',', '.')) === Number(truth) : got === truth;
}

/** верно | пусто | неверно — the three outcomes the acceptance thresholds are stated in. */
function grade(field, got, truth) {
  if (!got) return 'пусто';
  return same(field, got, truth) ? 'верно' : 'неверно';
}

function countBy(rows, algo, field) {
  const counts = { верно: 0, пусто: 0, неверно: 0 };
  for (const r of rows) counts[grade(field, r[algo].fields[field], r.truth[field])]++;
  return counts;
}

/** side × field — верно / пусто / неверно, for originals and for all variants. */
function summaryTable(rows) {
  const lines = ['| сторона | набор | алгоритм | поле | верно | пусто | неверно | всего |', '|---|---|---|---|---|---|---|---|'];
  for (const side of SIDES) for (const [set, pick] of [['original', r => r.variant === 'original'], ['все варианты', () => true]]) {
    const subset = rows.filter(r => r.side === side && pick(r));
    if (!subset.length) continue;
    for (const algo of ['new', 'old']) for (const f of FIELDS) {
      const c = countBy(subset, algo, f);
      lines.push(`| ${side} | ${set} | ${algo === 'new' ? 'новый' : 'старый'} | ${f} | ${c.верно} | ${c.пусто} | ${c.неверно} | ${subset.length} |`);
    }
    const allRight = subset.filter(r => FIELDS.every(f => same(f, r.new.fields[f], r.truth[f]))).length;
    lines.push(`| ${side} | ${set} | новый | все 3 верно | ${allRight} | | | ${subset.length} |`);
  }
  return lines;
}

function buildReport(rows) {
  const table = ['| изображение | сторона | вариант | алгоритм | поле | эталон | результат | оценка | пометка для сотрудника |', '|---|---|---|---|---|---|---|---|---|'];
  for (const r of rows) for (const algo of ['old', 'new']) for (const f of FIELDS) {
    const got = r[algo].fields[f] ?? '';
    const review = algo === 'new' ? r.new.review?.[f] : null;
    const g = grade(f, got, r.truth[f]);
    const shown = g === 'пусто' && review?.candidates?.length ? 'пусто, есть варианты' : g === 'неверно' ? 'НЕВЕРНО' : g;
    const note = review ? [review.note, review.candidates?.length ? 'варианты: ' + review.candidates.join(', ') : ''].filter(Boolean).join('; ') : '';
    table.push(`| ${r.file} | ${r.side} | ${r.variant} | ${algo === 'old' ? 'старый' : 'новый'} | ${f} | ${r.truth[f]} | ${got || '—'} | ${shown} | ${note} |`);
  }
  const perLabel = rows.map(r => {
    const all = algo => FIELDS.every(f => same(f, r[algo].fields[f], r.truth[f]));
    const wrong = FIELDS.filter(f => grade(f, r.new.fields[f], r.truth[f]) === 'неверно');
    return `- ${r.file} / ${r.side} / ${r.variant}: старый — ${all('old') ? 'все 3 верно' : 'не все'}; новый — ${all('new') ? 'все 3 верно' : 'не все'}${wrong.length ? '; НЕВЕРНО заполнено: ' + wrong.join(', ') : ''} (метод: ${r.new.method}, ${r.ms} мс)`;
  });
  const raw = rows.map(r => `### ${r.file} ${r.variant}\n\`\`\`\n${r.new.raw}\n\`\`\``);
  const head = `# Проверка OCR\n\nНабор: ${CONTROL ? 'контрольный' : 'рабочий'}. Снимков с эталоном: ${files.length}. Вариантов на снимок: ${VARIANTS.length} (кроме original — синтетические производные того же снимка).`;
  return [head, '', '## Итог: сторона × поле', ...summaryTable(rows), '', '## По этикетке целиком', ...perLabel, '', '## Все поля', ...table, '', '## Сырой текст (новый)', ...raw].join('\n');
}

// Runs inside the page.
async function runOne({ url, variant, mode }) {
  const bitmap = await createImageBitmap(await (await fetch(url)).blob());
  const rotation = { rot90: 90, rot180: 180, rot270: 270 }[variant] ?? 0;
  const k = variant === 'half' ? 0.5 : 1;
  const skew = variant === 'skew8' ? (8 * Math.PI) / 180 : 0;
  const swap = rotation === 90 || rotation === 270;
  const canvas = document.createElement('canvas');
  canvas.width = Math.round((swap ? bitmap.height : bitmap.width) * k);
  canvas.height = Math.round((swap ? bitmap.width : bitmap.height) * k);
  const ctx = canvas.getContext('2d');
  ctx.fillStyle = '#fff';
  ctx.fillRect(0, 0, canvas.width, canvas.height);
  ctx.translate(canvas.width / 2, canvas.height / 2);
  ctx.rotate((rotation * Math.PI) / 180 + skew);
  ctx.scale(k, k);
  ctx.drawImage(bitmap, -bitmap.width / 2, -bitmap.height / 2);
  const input = await new Promise(resolve => canvas.toBlob(resolve, variant === 'jpeg60' ? 'image/jpeg' : 'image/png', 0.6));
  window.__worker ??= await window.lab.createWorker('eng', 1);
  const worker = window.__worker;
  // tesseract.js default (PSM 6) — what the app used before the rework.
  await worker.setParameters({ tessedit_pageseg_mode: '6' });
  const old = { fields: window.lab.parseLabelLegacy((await worker.recognize(input)).data.text) };
  const started = performance.now();
  const res = await window.lab.recognizeLabel(input, worker, mode ? { mode } : {});
  return { old, new: { fields: res.fields, review: res.review, raw: res.raw, method: res.method }, ms: Math.round(performance.now() - started) };
}
