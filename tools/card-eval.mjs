// Accuracy of the card reader (src/blood/recognizeCard.js) on real photos of the first card page.
// Usage: CARD_SAMPLES_DIR=<folder> node tools/card-eval.mjs [--control]
//   CARD_SAMPLES_DIR  photos and expected.json; usually outside the project. Photos are handed to the page
//                     by Playwright under their number, never by name, and nothing is copied or saved.
//   --control         evaluate only entries with "control": true; without it they are skipped.
// expected.json: { "<photo file>": { cardNumber, fullName, birthDate: "ДД.ММ.ГГГГ", sex: "М"|"Ж", control? } }
// Photos are numbered in file-name order. Output per photo and field is a grade only:
// верно / верно с пометкой / пусто / неверно с пометкой / НЕВЕРНО, plus photo size and reading time.
// No value, recognised text, crop or file name is printed or written, errors included.
// Exit code: 0 — no field filled wrong without a flag; 1 — at least one; 2 — nothing to evaluate,
// expected.json unusable, or a photo could not be read.
import { createServer } from 'vite';
import { chromium } from '@playwright/test';
import { readFileSync, readdirSync, statSync } from 'node:fs';
import { extname, join, resolve } from 'node:path';
import { FIELDS, FIELD_NAMES, GRADES, expectedProblems, grade, summarize } from './card-grade.mjs';

const CONTROL = process.argv.includes('--control');
const MIME = { '.png': 'image/png', '.jpg': 'image/jpeg', '.jpeg': 'image/jpeg', '.webp': 'image/webp' };
const PHOTO_PREFIX = '/__cards/';
const PORT = 5182;
const READ_TIMEOUT_MS = 180_000;

function stop(message) {
  console.error(message);
  process.exit(2);
}

const { photos, truths, skipped } = loadSamples(process.env.CARD_SAMPLES_DIR);
const results = await readAll(photos);
report(results, skipped);

function loadSamples(dirSetting) {
  if (!dirSetting) stop('Укажите папку со снимками в CARD_SAMPLES_DIR');
  const dir = resolve(dirSetting);
  let names;
  try { names = readdirSync(dir); } catch { stop('Папка из CARD_SAMPLES_DIR не открывается'); }
  if (!names.includes('expected.json')) stop('В папке нет expected.json');
  let expected;
  // JSON.parse quotes the text near an error; its message must not reach the console.
  try { expected = JSON.parse(readFileSync(join(dir, 'expected.json'), 'utf8')); } catch { stop('expected.json не разбирается как JSON'); }
  const problems = expectedProblems(expected);
  if (problems.length) stop(['Ошибки в expected.json:', ...problems].join('\n'));
  const all = names.filter(name => MIME[extname(name).toLowerCase()] && expected[name]).sort();
  const chosen = all.filter(name => Boolean(expected[name].control) === CONTROL);
  if (!chosen.length) stop(`Нет снимков с эталоном${CONTROL ? ' в контрольном наборе' : ' в рабочем наборе'}`);
  return {
    photos: chosen.map((name, index) => ({ number: index + 1, path: join(dir, name), type: MIME[extname(name).toLowerCase()], bytes: statSync(join(dir, name)).size })),
    truths: chosen.map(name => expected[name]),
    skipped: { control: all.length - chosen.length, withoutPhoto: Object.keys(expected).filter(name => !names.includes(name)).length },
  };
}

async function readAll(list) {
  const server = await createServer({ server: { port: PORT, host: '127.0.0.1', strictPort: true }, logLevel: 'silent' });
  await server.listen();
  const browser = await chromium.launch();
  const out = [];
  try {
    const page = await browser.newPage();
    await page.route(`**${PHOTO_PREFIX}*`, route => {
      const photo = list[Number(new URL(route.request().url()).pathname.slice(PHOTO_PREFIX.length)) - 1];
      if (!photo) return route.fulfill({ status: 404 });
      return route.fulfill({ body: readFileSync(photo.path), contentType: photo.type });
    });
    await page.goto(`http://127.0.0.1:${PORT}/tools/card-lab.html`);
    await page.waitForFunction(() => window.cardLab?.ready);
    const loading = Date.now();
    await page.evaluate(async () => { window.__cardWorker = await window.cardLab.createCardWorker(); });
    console.log(`Загрузка модели: ${((Date.now() - loading) / 1000).toFixed(1)} с`);
    for (const photo of list) {
      try {
        out.push({ photo, ...(await page.evaluate(readOne, { url: PHOTO_PREFIX + photo.number, timeout: READ_TIMEOUT_MS })) });
      } catch {
        // The error text could carry recognised text; only the fact of failure is reported.
        out.push({ photo, failed: true });
      }
      console.error(`прочитано фото ${photo.number} из ${list.length}`);
    }
  } finally {
    await browser.close();
    await server.close();
  }
  return out;
}

function report(rows, skippedCounts) {
  const seconds = ms => (ms / 1000).toFixed(1);
  const megabytes = bytes => (bytes / 1024 / 1024).toFixed(1);
  console.log(`Набор: ${CONTROL ? 'контрольный' : 'рабочий'}. Снимков: ${rows.length}. Номера — по порядку имён файлов.`);
  if (!CONTROL && skippedCounts.control) console.log(`Контрольных снимков пропущено: ${skippedCounts.control} (запуск с --control)`);
  if (skippedCounts.withoutPhoto) console.log(`Записей в expected.json без снимка: ${skippedCounts.withoutPhoto}`);
  const graded = [];
  for (const row of rows) {
    const head = `фото ${row.photo.number} (${megabytes(row.photo.bytes)} МБ`;
    if (row.failed) { console.log(`${head}): ошибка чтения`); continue; }
    const grades = Object.fromEntries(FIELDS.map(field => [field, grade(field, row.read[field], truths[row.photo.number - 1][field])]));
    graded.push(grades);
    console.log(`${head}, ${row.width}×${row.height}, ${seconds(row.ms)} с): ${FIELDS.map(field => `${FIELD_NAMES[field]} — ${grades[field]}`).join('; ')}`);
  }
  const summary = summarize(graded);
  console.log('');
  console.log(`| поле | ${GRADES.join(' | ')} | верно всего |`);
  console.log(`|---|${GRADES.map(() => '---|').join('')}---|`);
  for (const field of FIELDS) {
    const line = summary[field];
    console.log(`| ${FIELD_NAMES[field]} | ${GRADES.map(name => line[name]).join(' | ')} | ${line.right}/${line.total} (${Math.round(line.share * 100)}%) |`);
  }
  const times = rows.filter(row => !row.failed).map(row => row.ms).sort((a, b) => a - b);
  if (times.length) console.log(`Время чтения листа: медиана ${seconds(times[Math.floor(times.length / 2)])} с, максимум ${seconds(times.at(-1))} с`);
  const wrong = graded.reduce((n, grades) => n + FIELDS.filter(field => grades[field] === 'НЕВЕРНО').length, 0);
  const failed = rows.filter(row => row.failed).length;
  console.log(`НЕВЕРНО без пометки: ${wrong}. Ошибок чтения: ${failed}.`);
  process.exitCode = failed ? 2 : wrong ? 1 : 0;
}

// Runs inside the page. Returns only what grading needs: the values stay in this process's memory.
async function readOne({ url, timeout }) {
  const blob = await (await fetch(url)).blob();
  const bitmap = await createImageBitmap(blob);
  const size = { width: bitmap.width, height: bitmap.height };
  bitmap.close();
  const started = performance.now();
  const result = await Promise.race([
    window.cardLab.recognizeCard(blob, window.__cardWorker),
    new Promise((_, reject) => setTimeout(() => reject(new Error('timeout')), timeout)),
  ]);
  const ms = Math.round(performance.now() - started);
  const read = {};
  for (const key of ['cardNumber', 'fullName', 'birthDate', 'sex']) read[key] = { value: result.fields[key] ?? '', needsCheck: Boolean(result.review?.[key]?.needsCheck) };
  return { read, ms, ...size };
}
