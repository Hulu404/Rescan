// Acceptance tests for shared/barcode.js — contract of docs/orchestration/single-box-scan.md, section 6.
// Written by the orchestrator. Executors must not change this file.
//
// Contract additions fixed here (needed by later tasks, not spelled out in section 6):
// - codes: [{ format: 'DataMatrix' | 'Code39' | other, raw: string }] as returned by readCodes (zxing-wasm names).
// - ocr: a recognizeLabel result ({ fields, review }) or null when the text check did not run.
//   A missing text check is not a disagreement.
// - review[field].source: 'code' | 'text' | 'both' for a filled field — the UI shows where the value came from.
import test from 'node:test';
import assert from 'node:assert/strict';
import { parseGs1Label, parseSideSerial, mergeReadings } from '../shared/barcode.js';

const GS = '\x1d';
const EMPTY = { serial: '', model: '', power: '' };
// Values below are invented for the tests; they follow the observed Alcon layout only.
const GTIN = '01' + '07612345678906';
const EXPIRY = '17' + '300131';
const gs1 = ({ serial = '12345678901', label = 'SY60WF225' } = {}) => `${GTIN}${EXPIRY}21${serial}${GS}240${label}`;

const deepFreeze = value => {
  if (value && typeof value === 'object') { Object.values(value).forEach(deepFreeze); Object.freeze(value); }
  return value;
};
const okReview = value => ({ status: 'ok', candidates: [value], needsCheck: false, note: '' });
const missingReview = () => ({ status: 'missing', candidates: [], needsCheck: true, note: 'Не распознано — введите по этикетке' });
const ocrResult = ({ model = '', power = '', serial = '' } = {}) => ({
  fields: { model, power, serial },
  review: {
    model: model ? okReview(model) : missingReview(),
    power: power ? okReview(power) : missingReview(),
    serial: serial ? okReview(serial) : missingReview(),
  },
  crops: {}, raw: '', method: 'plate',
});
const dm = raw => ({ format: 'DataMatrix', raw, box: null });
const c39 = raw => ({ format: 'Code39', raw, box: null });

// ---------- parseGs1Label ----------

test('GS1: model and power from (240), serial from (21) in 8+3 form', () => {
  assert.deepEqual(parseGs1Label(gs1({ serial: '12345678901', label: 'SY60WF225' })), { serial: '12345678 901', model: 'SY60WF', power: '+22.5' });
});

test('GS1: model ending in a digit keeps it, power has no trailing zero', () => {
  assert.deepEqual(parseGs1Label(gs1({ label: 'PXYWT4070' })), { serial: '12345678 901', model: 'PXYWT4', power: '+7' });
});

test('GS1: application identifiers in any order', () => {
  const raw = `${GTIN}${EXPIRY}240CNW0T2205${GS}2112345678901`;
  assert.deepEqual(parseGs1Label(raw), { serial: '12345678 901', model: 'CNW0T2', power: '+20.5' });
});

test('GS1: O and 0 in the model are kept exactly as encoded', () => {
  assert.equal(parseGs1Label(gs1({ label: 'CNW0T2205' })).model, 'CNW0T2');
  assert.equal(parseGs1Label(gs1({ label: 'CNWOT2205' })).model, 'CNWOT2');
});

test('GS1: (240) not of the form code + 3 digits leaves model and power empty, keeps serial', () => {
  for (const label of ['SY60WF22', 'SY60WF', '225', 'SY60 WF225', 'SY60WF-225', '']) {
    assert.deepEqual(parseGs1Label(gs1({ label })), { serial: '12345678 901', model: '', power: '' }, label);
  }
});

test('GS1: power outside the plausible range or step leaves model and power empty', () => {
  for (const label of ['SY60WF990', 'SY60WF223', 'SY60WF461']) {
    assert.deepEqual(parseGs1Label(gs1({ label })), { serial: '12345678 901', model: '', power: '' }, label);
  }
});

test('GS1: serial that is not exactly 11 digits is empty, model and power stay', () => {
  for (const serial of ['1234567890', '123456789012', '1234567890A', '']) {
    assert.deepEqual(parseGs1Label(gs1({ serial })), { serial: '', model: 'SY60WF', power: '+22.5' }, serial);
  }
});

test('GS1: missing (240) gives an empty model and power, serial stays', () => {
  assert.deepEqual(parseGs1Label(`${GTIN}${EXPIRY}2112345678901`), { serial: '12345678 901', model: '', power: '' });
});

test('GS1: the same identifier twice with different values is not resolved', () => {
  const raw = `${GTIN}${EXPIRY}2112345678901${GS}2112345678902${GS}240SY60WF225`;
  assert.equal(parseGs1Label(raw).serial, '');
});

test('GS1: garbage, empty and non-string input give empty fields without throwing', () => {
  for (const raw of ['', 'hello world', 'http://example.com/x', '0107612345', null, undefined, 42]) {
    assert.deepEqual(parseGs1Label(raw), EMPTY, String(raw));
  }
});

// ---------- parseSideSerial ----------

test('Code 39: 11 digits become the 8+3 serial', () => {
  assert.equal(parseSideSerial('26015256049'), '26015256 049');
});

test('Code 39: anything but exactly 11 digits is empty', () => {
  for (const raw of ['2601525604', '260152560491', '2601525604O', '26015256-049', '', null, undefined]) {
    assert.equal(parseSideSerial(raw), '', String(raw));
  }
});

// ---------- mergeReadings ----------

const FULL = gs1({ serial: '12345678901', label: 'SY60WF225' });
const FULL_FIELDS = { model: 'SY60WF', power: '+22.5', serial: '12345678 901' };

test('merge: DataMatrix read and no text check — all fields filled, nothing flagged', () => {
  const out = mergeReadings([dm(FULL)], null);
  assert.deepEqual(out.fields, FULL_FIELDS);
  assert.equal(out.misframed, false);
  for (const f of ['model', 'power', 'serial']) {
    assert.equal(out.review[f].needsCheck, false, f);
    assert.equal(out.review[f].status, 'ok', f);
    assert.equal(out.review[f].source, 'code', f);
  }
});

test('merge: DataMatrix read and OCR empty — filled from code, nothing flagged', () => {
  const out = mergeReadings([dm(FULL)], ocrResult());
  assert.deepEqual(out.fields, FULL_FIELDS);
  for (const f of ['model', 'power', 'serial']) assert.equal(out.review[f].needsCheck, false, f);
});

test('merge: DataMatrix and OCR agree — filled, nothing flagged, source both', () => {
  const out = mergeReadings([dm(FULL)], ocrResult(FULL_FIELDS));
  assert.deepEqual(out.fields, FULL_FIELDS);
  for (const f of ['model', 'power', 'serial']) {
    assert.equal(out.review[f].needsCheck, false, f);
    assert.equal(out.review[f].source, 'both', f);
  }
});

test('merge: code and OCR disagree — field empty, both values offered', () => {
  const out = mergeReadings([dm(FULL)], ocrResult({ model: 'SY60WF', power: '+2.5', serial: '12345678 901' }));
  assert.equal(out.fields.power, '');
  assert.equal(out.review.power.status, 'conflict');
  assert.equal(out.review.power.needsCheck, true);
  assert.ok(out.review.power.candidates.includes('+22.5'));
  assert.ok(out.review.power.candidates.includes('+2.5'));
  assert.equal(out.fields.model, 'SY60WF');
  assert.equal(out.fields.serial, '12345678 901');
});

test('merge: serial from code and a different serial from OCR — serial empty, both offered', () => {
  const out = mergeReadings([dm(FULL)], ocrResult({ serial: '12345678 907' }));
  assert.equal(out.fields.serial, '');
  assert.deepEqual([...out.review.serial.candidates].sort(), ['12345678 901', '12345678 907']);
  assert.equal(out.misframed, false);
});

test('merge: Code 39 and OCR serial agree — filled, not flagged; model and power from text', () => {
  const ocr = ocrResult({ model: 'PXYWT4', power: '+7', serial: '26015256 049' });
  const out = mergeReadings([c39('26015256049')], ocr);
  assert.deepEqual(out.fields, { model: 'PXYWT4', power: '+7', serial: '26015256 049' });
  assert.equal(out.review.serial.needsCheck, false);
  assert.equal(out.review.serial.source, 'both');
  assert.equal(out.review.model.source, 'text');
  assert.equal(out.review.power.source, 'text');
});

test('merge: Code 39 read, OCR serial empty — filled but flagged for checking', () => {
  const out = mergeReadings([c39('26015256049')], ocrResult({ model: 'PXYWT4', power: '+7' }));
  assert.equal(out.fields.serial, '26015256 049');
  assert.equal(out.review.serial.needsCheck, true);
  assert.match(out.review.serial.note, /сверьте/i);
  assert.equal(out.review.serial.source, 'code');
});

test('merge: Code 39 only — model and power keep the OCR review unchanged', () => {
  const ocr = ocrResult({ power: '+7' });
  const out = mergeReadings([c39('26015256049')], ocr);
  assert.equal(out.fields.model, '');
  assert.equal(out.review.model.status, 'missing');
  assert.equal(out.review.model.needsCheck, true);
});

test('merge: two different serials in the frame — everything empty, retake one box', () => {
  for (const codes of [
    [c39('26015256049'), c39('26015256050')],
    [dm(FULL), c39('26015256049')],
    [dm(FULL), dm(gs1({ serial: '12345678902' }))],
  ]) {
    const out = mergeReadings(codes, ocrResult(FULL_FIELDS));
    assert.equal(out.misframed, true);
    assert.deepEqual(out.fields, { model: '', power: '', serial: '' });
    for (const f of ['model', 'power', 'serial']) {
      assert.equal(out.review[f].needsCheck, true, f);
      assert.match(out.review[f].note, /переснимите/i, f);
    }
  }
});

test('merge: the same serial read twice is one box', () => {
  const out = mergeReadings([c39('26015256049'), c39('26015256049')], ocrResult({ serial: '26015256 049' }));
  assert.equal(out.misframed, false);
  assert.equal(out.fields.serial, '26015256 049');
});

test('merge: codes that are not a serial are ignored', () => {
  const out = mergeReadings([c39('26015256049'), c39('LOT123'), { format: 'QRCode', raw: 'http://example.com', box: null }], ocrResult({ serial: '26015256 049' }));
  assert.equal(out.misframed, false);
  assert.equal(out.fields.serial, '26015256 049');
});

test('merge: no codes — OCR result is returned as is', () => {
  const ocr = ocrResult({ model: 'SY60WF', serial: '12345678 901' });
  const out = mergeReadings([], ocr);
  assert.deepEqual(out.fields, ocr.fields);
  assert.equal(out.misframed, false);
  for (const f of ['model', 'power', 'serial']) {
    assert.equal(out.review[f].status, ocr.review[f].status, f);
    assert.equal(out.review[f].needsCheck, ocr.review[f].needsCheck, f);
  }
  assert.equal(out.review.model.source, 'text');
});

test('merge: DataMatrix with an unusable (240) falls back to OCR for model and power only', () => {
  const ocr = ocrResult({ model: 'SY60WF', power: '+22.5' });
  const out = mergeReadings([dm(gs1({ label: 'SY60WF990' }))], ocr);
  assert.deepEqual(out.fields, FULL_FIELDS);
  assert.equal(out.review.serial.source, 'code');
  assert.equal(out.review.model.source, 'text');
});

test('merge: nothing read anywhere — all empty, all flagged', () => {
  const out = mergeReadings([], ocrResult());
  assert.deepEqual(out.fields, { model: '', power: '', serial: '' });
  for (const f of ['model', 'power', 'serial']) assert.equal(out.review[f].needsCheck, true, f);
});

test('merge: inputs are not mutated', () => {
  const codes = deepFreeze([dm(FULL)]);
  const ocr = deepFreeze(ocrResult({ power: '+2.5' }));
  assert.doesNotThrow(() => mergeReadings(codes, ocr));
});
