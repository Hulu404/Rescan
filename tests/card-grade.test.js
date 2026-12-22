import test from 'node:test';
import assert from 'node:assert/strict';
import { expectedProblems, grade, summarize } from '../tools/card-grade.mjs';

// Invented patient; real ones never appear in the repository.
const ENTRY = { cardNumber: '20001234', fullName: 'Примерова Ольга Тестовна', birthDate: '07.02.1961', sex: 'Ж' };

test('grade tells right, flagged, empty and wrong apart', () => {
  assert.equal(grade('cardNumber', { value: '20001234', needsCheck: false }, '20001234'), 'верно');
  assert.equal(grade('cardNumber', { value: '20001234', needsCheck: true }, '20001234'), 'верно с пометкой');
  assert.equal(grade('cardNumber', { value: '', needsCheck: true }, '20001234'), 'пусто');
  assert.equal(grade('cardNumber', { value: '20001284', needsCheck: true }, '20001234'), 'неверно с пометкой');
  assert.equal(grade('cardNumber', { value: '20001284', needsCheck: false }, '20001234'), 'НЕВЕРНО');
});

test('grade ignores spacing but not letters: Е for Ё is wrong', () => {
  assert.equal(grade('fullName', { value: ' Примерова  Ольга Тестовна', needsCheck: false }, 'Примерова Ольга Тестовна'), 'верно');
  assert.equal(grade('fullName', { value: 'Семенова Ольга Тестовна', needsCheck: false }, 'Семёнова Ольга Тестовна'), 'НЕВЕРНО');
  assert.equal(grade('sex', { value: 'Ж', needsCheck: false }, 'ж'), 'верно');
});

test('expected.json problems name the entry number and field, never the file or the value', () => {
  const problems = expectedProblems({ 'a-Примерова.jpg': { ...ENTRY, birthDate: '7.2.61' }, 'b.jpg': ENTRY, 'c.jpg': { ...ENTRY, sex: 'женский', control: 'да' } });
  assert.deepEqual(problems, ['запись 1: поле birthDate отсутствует или не в нужном виде', 'запись 3: поле sex отсутствует или не в нужном виде', 'запись 3: control должен быть true или false']);
  assert.equal(problems.join(' ').includes('Примерова'), false);
  assert.equal(problems.join(' ').includes('7.2.61'), false);
  assert.deepEqual(expectedProblems([ENTRY]), ['expected.json должен быть объектом { "имя фото": { … } }']);
  assert.deepEqual(expectedProblems({ 'a.jpg': ENTRY }), []);
});

test('summary counts right answers with and without a flag', () => {
  const summary = summarize([
    { cardNumber: 'верно', fullName: 'пусто', birthDate: 'НЕВЕРНО', sex: 'верно с пометкой' },
    { cardNumber: 'верно с пометкой', fullName: 'верно', birthDate: 'верно', sex: 'пусто' },
  ]);
  assert.equal(summary.cardNumber.right, 2);
  assert.equal(summary.fullName.right, 1);
  assert.equal(summary.birthDate['НЕВЕРНО'], 1);
  assert.equal(summary.sex.share, 0.5);
});
