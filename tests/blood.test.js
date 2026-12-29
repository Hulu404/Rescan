import test from 'node:test';
import assert from 'node:assert/strict';
import { formProblem, parseCardText, settleCard, settleSex, sexFromName, validDate, voteField } from '../shared/blood.js';
import { STICKER, layoutStickers, nameFitsSticker } from '../shared/bloodStickers.js';
import { TESTS } from '../shared/summarySticker.js';
import { arimoWidth } from '../shared/arimoWidths.js';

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

const values = sticker => sticker.items.map(item => item.value);
test('each procedure gives one sticker per block of its tests and the common one', () => {
  const blocks = procedure => layoutStickers(patient, procedure, '29.12.2026').map(sticker => sticker.key);
  assert.deepEqual(blocks('laser'), ['serology', 'summary']);
  assert.deepEqual(blocks('injection'), ['hemostasis', 'summary']);
  assert.deepEqual(blocks('cataract'), ['hematology', 'biochemistry', 'hemostasis', 'serology', 'summary']);
});

test('a sticker carries the patient, the card, the sampling date and its own block', () => {
  assert.deepEqual(values(layoutStickers(patient, 'injection', '29.12.2026')[0]), ['Примерова', 'Ольга Тестовна', 'Д.р. 07.02.1961', 'Карта 20001234  Забор 29.12.2026', 'ГЕМОСТАЗ']);
});

// Letter size and baseline from the bottom, in points, as measured in the approved stickers-primer.pdf.
test('the layout repeats the approved sample', () => {
  const POINT = 72 / 25.4;
  const HEAD = [[19.41, 88.096], [12.478, 70.184], [14.287, 51.693], [8.384, 35.9]];
  const LAST = [[15.881, 12.938], [12.478, 14.129], [19.624, 11.628], [19.41, 11.702]];
  layoutStickers(patient, 'cataract', '29.12.2026').slice(0, 4).forEach((sticker, i) => {
    [...HEAD, LAST[i]].forEach(([size, y], line) => {
      const item = sticker.items[line];
      assert.ok(Math.abs(item.size * POINT - size) < 0.01, `${item.value}: size ${item.size * POINT}`);
      assert.ok(Math.abs((STICKER.height - item.y) * POINT - y) < 0.01, `${item.value}: y ${(STICKER.height - item.y) * POINT}`);
      assert.equal(item.x, 2.5);
    });
  });
});

test('a long name is shrunk to the sticker, an unreadably long one is refused', () => {
  const [sticker] = layoutStickers({ ...patient, fullName: 'Константинопольская-Задунайская Александра Константиновна' }, 'laser', '29.12.2026');
  assert.ok(sticker.items[0].size < 2.5);
  assert.equal(nameFitsSticker('Константинопольская-Задунайская Александра Константиновна'), true);
  assert.equal(nameFitsSticker(`${'А'.repeat(40)} Ольга`), false);
});

test('a name of one word leaves no empty line', () => {
  assert.equal(values(layoutStickers({ ...patient, fullName: ' Примерова ' }, 'laser', '29.12.2026')[0]).length, 4);
});

const summary = (procedure, who = patient) => layoutStickers(who, procedure, '29.12.2026').at(-1).items;
const words = items => items.filter(item => item.type === 'text').map(item => item.value).join(' ');
test('the common sticker lists every test of the procedure, the leukocyte formula in full', () => {
  const text = words(summary('cataract'));
  for (const name of ['Примерова Ольга Тестовна', 'Д.р. 07.02.1961', 'Карта 20001234', 'Забор 29.12.2026', ...Object.values(TESTS).flat()]) assert.ok(text.includes(name), name);
  for (const name of ['П/Я и С/Я нейтрофилы', 'эозинофилы', 'базофилы', 'лимфоциты', 'моноциты']) assert.ok(text.includes(name), name);
  assert.equal(words(summary('laser')).includes('ГЕМОСТАЗ'), false);
});

test('the common sticker stays inside the sticker with readable letters', () => {
  const long = { ...patient, cardNumber: '123456789012', fullName: 'Константинопольская-Задунайская Александра Константиновна' };
  for (const who of [patient, long]) for (const procedure of ['laser', 'cataract', 'injection']) {
    for (const item of summary(procedure, who).filter(entry => entry.type === 'text')) {
      assert.ok(item.x >= 1.2 && item.x + arimoWidth(item.value, item.bold) * item.size <= STICKER.width - 1.2 + 1e-6, item.value);
      assert.ok(item.y - 0.72 * item.size >= 1.2 - 1e-6 && item.y + 0.21 * item.size <= STICKER.height - 1.2 + 1e-6, item.value);
      assert.ok(item.size >= 1.9, `${item.value}: ${item.size}`);
    }
  }
  assert.ok(summary('cataract').at(-1).size >= 2.5);
});
