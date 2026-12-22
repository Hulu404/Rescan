import { test, expect } from '@playwright/test';
import { spawnSync } from 'node:child_process';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

// tools/card-eval.mjs on invented card pages drawn here. Real cards never enter the repository.
const PATIENTS = {
  'a.png': { cardNumber: '20001234', fullName: 'Примерова Ольга Тестовна', birthDate: '07.02.1961', sex: 'Ж' },
  'b.png': { cardNumber: '20005678', fullName: 'Тестов Пётр Иванович', birthDate: '15.04.1970', sex: 'М' },
  'c.png': { cardNumber: '20007777', fullName: 'Образцова Анна Петровна', birthDate: '01.01.1980', sex: 'Ж', control: true },
};
// b.png is graded against a card number that differs from what is printed on it.
const WRONG_NUMBER = '20005679';
const SECRETS = [WRONG_NUMBER, ...Object.values(PATIENTS).flatMap(({ cardNumber, fullName, birthDate }) => [cardNumber, birthDate, ...fullName.split(' ')])];

/** Draws the top of form 025/у with the patient's data and the right sex underlined. Runs in the page. */
function drawCard({ cardNumber, fullName, birthDate, sex }) {
  const canvas = document.createElement('canvas');
  canvas.width = 1800; canvas.height = 1000;
  const ctx = canvas.getContext('2d');
  ctx.fillStyle = '#fff'; ctx.fillRect(0, 0, canvas.width, canvas.height);
  ctx.fillStyle = '#111'; ctx.strokeStyle = '#111'; ctx.font = '38px "Times New Roman", serif';
  const lines = ['МЕДИЦИНСКАЯ КАРТА ПАЦИЕНТА, ПОЛУЧАЮЩЕГО МЕДИЦИНСКУЮ ПОМОЩЬ', `В АМБУЛАТОРНЫХ УСЛОВИЯХ № ${cardNumber}`,
    'Дата заполнения медицинской карты: число 05 месяц 03 год 2026', `Фамилия, имя, отчество (при наличии) пациента ${fullName}`];
  lines.forEach((line, i) => ctx.fillText(line, 80, 140 + i * 110));
  const before = `Дата рождения: ${birthDate} Пол: `;
  const y = 140 + lines.length * 110;
  ctx.fillText(`${before}муж. – 1, жен. – 2`, 80, y);
  const start = 80 + ctx.measureText(sex === 'М' ? before : `${before}муж. – 1, `).width;
  ctx.lineWidth = 3;
  ctx.beginPath(); ctx.moveTo(start, y + 8); ctx.lineTo(start + ctx.measureText(sex === 'М' ? 'муж.' : 'жен.').width, y + 8); ctx.stroke();
  return canvas.toDataURL('image/png').split(',')[1];
}

function evaluate(dir, args = []) {
  const run = spawnSync(process.execPath, ['tools/card-eval.mjs', ...args], { env: { ...process.env, CARD_SAMPLES_DIR: dir }, encoding: 'utf8', timeout: 600_000 });
  return { code: run.status, output: `${run.stdout}\n${run.stderr}` };
}
const leaked = output => SECRETS.filter(secret => output.includes(secret));

test.describe('card-eval script', () => {
  test.skip(({ viewport }) => viewport.width > 500, 'runs once, in the mobile project');
  let dir;
  test.beforeAll(() => { dir = mkdtempSync(join(tmpdir(), 'card-eval-')); });
  test.afterAll(() => rmSync(dir, { recursive: true, force: true }));

  test('grades drawn cards, prints no values, fails on an unflagged wrong field and skips control photos', async ({ page }) => {
    test.setTimeout(900_000);
    await page.goto('about:blank');
    for (const [file, patient] of Object.entries(PATIENTS)) writeFileSync(join(dir, file), Buffer.from(await page.evaluate(drawCard, patient), 'base64'));
    writeFileSync(join(dir, 'expected.json'), JSON.stringify({ ...PATIENTS, 'b.png': { ...PATIENTS['b.png'], cardNumber: WRONG_NUMBER } }));

    const work = evaluate(dir);
    expect(leaked(work.output)).toEqual([]);
    expect(work.output).toContain('Набор: рабочий. Снимков: 2.');
    expect(work.output).toContain('Контрольных снимков пропущено: 1');
    expect(work.output).toMatch(/фото 2 \([^)]*\): номер карты — НЕВЕРНО/);
    expect(work.output).toMatch(/фото 1 \([^)]*\): номер карты — верно/);
    expect(work.code).toBe(1);

    const control = evaluate(dir, ['--control']);
    expect(leaked(control.output)).toEqual([]);
    expect(control.output).toContain('Набор: контрольный. Снимков: 1.');
    expect(control.output).toContain('НЕВЕРНО без пометки: 0.');
    expect(control.code).toBe(0);
  });

  test('an empty folder or a broken expected.json stops with code 2 and does not echo the file', () => {
    const empty = mkdtempSync(join(tmpdir(), 'card-eval-empty-'));
    try {
      writeFileSync(join(empty, 'expected.json'), '{}');
      expect(evaluate(empty)).toMatchObject({ code: 2 });
      writeFileSync(join(empty, 'expected.json'), `{"a.png": {"fullName": "${PATIENTS['a.png'].fullName}",`);
      const broken = evaluate(empty);
      expect(broken.code).toBe(2);
      expect(broken.output).toContain('expected.json не разбирается как JSON');
      expect(leaked(broken.output)).toEqual([]);
      writeFileSync(join(empty, 'expected.json'), JSON.stringify({ 'a.png': { ...PATIENTS['a.png'], birthDate: '7.2.1961' } }));
      const malformed = evaluate(empty);
      expect(malformed.code).toBe(2);
      expect(malformed.output).toContain('запись 1: поле birthDate');
      expect(malformed.output).not.toContain('7.2.1961');
    } finally {
      rmSync(empty, { recursive: true, force: true });
    }
  });
});
