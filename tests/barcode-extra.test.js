import test from 'node:test';
import assert from 'node:assert/strict';
import { mergeReadings, parseGs1Label, parseSideSerial } from '../shared/barcode.js';

const GS = '\x1d';
const SN = '00123456007';
const SERIAL = '00123456 007';
const dm = raw => ({ format: 'DataMatrix', raw, box: null });
const side = { format: 'Code39', raw: SN, box: null };

test('GS1: fixed-width data and unknown segments cannot supply embedded identifiers', () => {
  const fixed = '17300131' + '01' + '21123456789012';
  assert.deepEqual(parseGs1Label(fixed + '10LOT21' + SN + GS + '240A10450'), {
    serial: '', model: 'A10', power: '+45',
  });
  assert.deepEqual(parseGs1Label('21' + SN + '240A10450'), { serial: '', model: '', power: '' });
});

test('GS1: repeated identical values are usable, different (240) values invalidate the pair', () => {
  const raw = ['21' + SN, '240A10070', '21' + SN, '240A10070'].join(GS);
  assert.deepEqual(parseGs1Label(raw), { serial: SERIAL, model: 'A10', power: '+7' });
  for (const other of ['240B10070', '240A10225', '240']) {
    assert.deepEqual(parseGs1Label(raw + GS + other), { serial: SERIAL, model: '', power: '' });
  }
});

test('GS1: signs, punctuation and non-Latin letters invalidate (240)', () => {
  for (const label of ['A10+070', 'A10−070', 'A.10070', 'Я10070']) {
    assert.deepEqual(parseGs1Label('21' + SN + GS + '240' + label), {
      serial: SERIAL, model: '', power: '',
    });
  }
});

test('Code 39: validate raw digits before normalizing, even when OCR did not run', () => {
  for (const raw of [SERIAL, ' ' + SN, SN + '\n', 12345678901]) assert.equal(parseSideSerial(raw), '');
  const { fields, review } = mergeReadings([side], null);
  assert.equal(fields.serial, SERIAL);
  assert.equal(review.serial.source, 'code');
  assert.equal(review.serial.needsCheck, true);
  assert.match(review.serial.note, /сверьте/i);
  assert.equal(review.model.status, 'missing');
  assert.equal(review.power.status, 'missing');
});

test('merge: DataMatrix without SN and other formats cannot contribute any fields', () => {
  const codes = [dm('21BAD' + GS + '240A10070'), { format: 'QRCode', raw: SN, box: null }];
  const { fields, review, misframed } = mergeReadings(codes, null);
  assert.equal(misframed, false);
  assert.deepEqual(fields, { serial: '', model: '', power: '' });
  for (const field of Object.values(review)) {
    assert.equal(field.status, 'missing');
    assert.deepEqual(field.candidates, []);
    assert.equal(field.needsCheck, true);
  }
});

test('merge: matching DataMatrix and Code 39 keep the DataMatrix reading in either order', () => {
  const front = dm('21' + SN + GS + '240A10070');
  for (const codes of [[side, front], [front, side]]) {
    const { fields, review, misframed } = mergeReadings(codes, null);
    assert.equal(misframed, false);
    assert.deepEqual(fields, { serial: SERIAL, model: 'A10', power: '+7' });
    assert.equal(review.serial.needsCheck, false);
    assert.equal(review.serial.note, '');
  }
});

test('merge: unusable (240) preserves OCR choices and warnings on text fields', () => {
  const model = { status: 'conflict', candidates: ['A10', 'A1O'], needsCheck: true, note: 'Выберите вариант' };
  const power = { status: 'ok', candidates: ['+7'], needsCheck: true, note: 'Сверьте с этикеткой' };
  const ocr = {
    fields: { serial: '', model: '', power: '+7' },
    review: { model, power, serial: { status: 'missing', candidates: [], needsCheck: true, note: 'Введите SN' } },
  };
  const { fields, review } = mergeReadings([dm('21' + SN + GS + '240A10-070')], ocr);
  assert.deepEqual(fields, { serial: SERIAL, model: '', power: '+7' });
  assert.deepEqual(review.model, model);
  assert.deepEqual(review.power, { ...power, source: 'text' });
  assert.equal(review.serial.source, 'code');
});
