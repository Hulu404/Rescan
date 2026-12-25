import test from 'node:test';
import assert from 'node:assert/strict';
import { formProblem, parseCardText, settleCard, settleSex, sexFromName, validDate, voteField } from '../shared/blood.js';
import { FORM_ON_SHEET, PAGE as FORM_PAGE, SHEET, fitInto, layoutBloodForm } from '../shared/bloodForm.js';

// Invented patient.
const PAGE = `В АМБУЛАТОРНЫХ УСЛОВИЯХ № 20001234
Дата заполнения медицинской карты: число 05 › есяП 03. год 2026
Фамилия, имя, отчество (при наличии) пациейта_ Примерова Ольга Тестовна
Дата рождения: _ (07.02.1961 —) Пол: муж. — 1, жен. — 2 Гражданство: неизвестно
Документ, удостоверяющий личность: Паспорт РФ серия 00 00 № 123456
фамилия, имя, отчество (при наличии), номер контактного телефона`;
const NOW = new Date(2026, 11, 22);
const patient = { cardNumber: '20001234', fullName: 'Примерова Ольга Тестовна', birthDate: '07.02.1961', sex: 'Ж' };

test('reads the card fields from noisy OCR text', () => {
  assert.deepEqual(parseCardText(PAGE, NOW), { cardNumber: '20001234', fullName: 'Примерова Ольга Тестовна', birthDate: '07.02.1961', cardDate: '05.03.2026' });
});
test('does not take digits of a misread number sign, or the passport number', () => {
  for (const line of ['УСЛОВИЯХ 1620001234', 'УСЛОВИЯХ №6 20001234', 'УСЛОВИЯХ\nПаспорт РФ № 123456']) assert.equal(parseCardText(line, NOW).cardNumber, '', line);
});
test('impossible and future dates are empty', () => {
  assert.equal(validDate('31.02.1961', NOW), '');
  assert.equal(validDate('01.01.2027', NOW), '');
  assert.equal(validDate('7.2.1961', NOW), '07.02.1961');
});
test('compound and Turkic names', () => {
  assert.equal(parseCardText('отчество пациента Римская-Корсакова Анна Ильинична _', NOW).fullName, 'Римская-Корсакова Анна Ильинична');
  assert.equal(parseCardText('отчество пациента Примеров Али Тест оглы', NOW).fullName, 'Примеров Али Тест оглы');
  assert.equal(sexFromName('Римская-Корсакова Анна Ильинична'), 'Ж');
  assert.equal(sexFromName('Примеров Пётр Кузьмич'), 'М');
  assert.equal(sexFromName('Абрамович Анна'), '');
});
test('two readings must agree; a tie is left empty with options', () => {
  assert.deepEqual(voteField(['а', 'а']), { value: 'а', needsCheck: false, note: '', candidates: ['а'] });
  assert.equal(voteField(['а', '']).needsCheck, true);
  const tie = voteField(['а', 'б', '']);
  assert.equal(tie.value, '');
  assert.deepEqual(tie.candidates, ['а', 'б']);
});
test('a name that lost its surname does not outvote the full one', () => {
  const card = settleCard([{ fullName: 'Ольга Тестовна' }, { fullName: patient.fullName }], '');
  assert.equal(card.fields.fullName, patient.fullName);
  assert.equal(card.review.fullName.needsCheck, true);
  assert.equal(settleCard([{ fullName: 'Ольга Тестовна' }, { fullName: 'Ольга Тестовна' }], '').review.fullName.needsCheck, true);
});
test('a card date with a lost digit is empty', () => assert.equal(parseCardText('число 1 месяц 11 год 2026', NOW).cardDate, ''));
test('sex: underline and patronymic must not contradict', () => {
  assert.equal(settleSex('Ж', patient.fullName).needsCheck, false);
  assert.equal(settleSex('М', patient.fullName).value, '');
  assert.equal(settleSex('', patient.fullName).needsCheck, true);
  assert.equal(settleCard([parseCardText(PAGE, NOW), parseCardText(PAGE, NOW)], 'Ж').fields.sex, 'Ж');
});
test('the form is not made without required data', () => {
  assert.equal(formProblem(patient, 'laser', NOW), '');
  assert.match(formProblem(patient, '', NOW), /процедуру/);
  assert.match(formProblem({ ...patient, birthDate: '31.02.1961' }, 'laser', NOW), /рождения/);
  assert.match(formProblem({ ...patient, sex: '' }, 'laser', NOW), /пол/);
});

// Every cross is two lines: one cross by the block title and one in each checkbox.
const crossed = (procedure, x, from, to) => layoutBloodForm(patient, procedure, '22.12.2026')
  .filter(item => item.role === 'mark' && item.type === 'line' && item.x1 > x - 7 && item.x1 < x && item.y1 >= from && item.y1 < to).length / 2;
const counts = procedure => ({ hematology: crossed(procedure, 20, 0, 148), biochemistry: crossed(procedure, 74, 0, 148), hemostasis: crossed(procedure, 135, 0, 93), serology: crossed(procedure, 135, 93, 148) });
test('each procedure marks its own tests', () => {
  assert.deepEqual(counts('laser'), { hematology: 0, biochemistry: 0, hemostasis: 0, serology: 5 });
  assert.deepEqual(counts('injection'), { hematology: 0, biochemistry: 0, hemostasis: 4, serology: 0 });
  assert.deepEqual(counts('cataract'), { hematology: 4, biochemistry: 10, hemostasis: 4, serology: 5 });
});
test('patient data and the sampling date are on the form', () => {
  const values = layoutBloodForm(patient, 'laser', '22.12.2026').filter(item => item.role === 'value').map(item => item.value);
  assert.deepEqual(values, [patient.fullName, patient.cardNumber, patient.birthDate, '22.12.2026']);
});

test('the clinic logo takes the place of the old "med" stub, in the same box', () => {
  const items = layoutBloodForm(patient, 'laser', '22.12.2026');
  assert.deepEqual(items.filter(item => item.type === 'image'), [{ type: 'image', name: 'clinicLogo', x: 14, y: 11, width: 24, height: 15 }]);
  assert.equal(items.some(item => item.type === 'text' && item.value === 'med'), false);
});

test('an image is fitted into its box with its proportions kept and centred', () => {
  const box = { x: 14, y: 11, width: 24, height: 15 };
  // The logo file is 1900 × 1240: limited by height, centred horizontally.
  const logo = fitInto(box, { width: 1900, height: 1240 });
  assert.ok(Math.abs(logo.height - 15) < 1e-9);
  assert.ok(Math.abs(logo.width / logo.height - 1900 / 1240) < 1e-9);
  assert.ok(Math.abs(logo.x - (14 + (24 - logo.width) / 2)) < 1e-9);
  assert.equal(logo.y, 11);
  // A wide picture is limited by width and centred vertically.
  const wide = fitInto(box, { width: 400, height: 100 });
  assert.deepEqual([wide.x, wide.width], [14, 24]);
  assert.ok(Math.abs(wide.y - (11 + (15 - 6) / 2)) < 1e-9);
});

test('the printed form is a quarter of a landscape A4 sheet, A6, in its top left corner', () => {
  assert.deepEqual(SHEET, { width: 297, height: 210 });
  const width = FORM_PAGE.width * FORM_ON_SHEET.scale, height = FORM_PAGE.height * FORM_ON_SHEET.scale;
  assert.ok(Math.abs(width - 148) < 1e-9);
  assert.ok(Math.abs(height - 104.4) < 0.1);
  assert.deepEqual([FORM_ON_SHEET.x, FORM_ON_SHEET.y], [0, 0]);
  // Everything drawn stays at least 5 mm from the sheet edges, inside a printer's printable area.
  const items = layoutBloodForm(patient, 'cataract', '22.12.2026');
  const xs = items.flatMap(item => [item.x, item.x1, item.x2, item.x !== undefined && item.width !== undefined ? item.x + item.width : undefined]).filter(Number.isFinite);
  const ys = items.flatMap(item => [item.y, item.y1, item.y2, item.y !== undefined && item.height !== undefined ? item.y + item.height : undefined]).filter(Number.isFinite);
  assert.ok(Math.min(...xs) * FORM_ON_SHEET.scale >= 5);
  assert.ok(Math.min(...ys) * FORM_ON_SHEET.scale >= 5);
  assert.ok(Math.max(...xs) * FORM_ON_SHEET.scale <= width);
  assert.ok(Math.max(...ys) * FORM_ON_SHEET.scale <= height);
});
