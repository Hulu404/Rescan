import { isPlausiblePower } from './fields.js';
import { normalizeSerial } from './label.js';

const GS = '\x1d';
const FIELD_NAMES = ['serial', 'model', 'power'];
const MISSING_NOTE = 'Не распознано — введите по этикетке';
const RETAKE_NOTE = 'В кадре разные серийные номера — переснимите одну коробку';

export function parseSideSerial(raw) {
  return typeof raw === 'string' && /^\d{11}$/.test(raw) ? normalizeSerial(raw) : '';
}

function uniqueValue(elements, ai) {
  const values = elements.filter(s => s.startsWith(ai)).map(s => s.slice(ai.length));
  return new Set(values).size === 1 ? values[0] : '';
}

export function parseGs1Label(raw) {
  // Skip fixed-length (01) GTIN and (17) expiry only at an element boundary.
  // Variable-length data occupies the entire remainder up to the next GS.
  const elements = typeof raw === 'string'
    ? raw.split(GS).map(s => s.replace(/^(?:01\d{14}|17\d{6})+/, ''))
    : [];
  const serial = parseSideSerial(uniqueValue(elements, '21'));
  const label = uniqueValue(elements, '240').match(/^([A-Za-z0-9]+)(\d{3})$/);
  if (label) {
    const power = Number(label[2]) / 10;
    if (isPlausiblePower(power)) return { serial, model: label[1], power: '+' + power };
  }
  return { serial, model: '', power: '' };
}

function readCode({ format, raw }) {
  if (format === 'DataMatrix') return { format, ...parseGs1Label(raw) };
  if (format === 'Code39') return { format, serial: parseSideSerial(raw) };
  return null;
}

function missing(note) {
  return { status: 'missing', candidates: [], needsCheck: true, note };
}

function mergeField(name, readings, ocr) {
  const values = readings.map(reading => reading[name]).filter(Boolean);
  const text = ocr?.fields[name] ?? '';
  if (!values.length) {
    const review = ocr?.review[name] ?? missing(MISSING_NOTE);
    return { value: text, review: text ? { ...review, source: 'text' } : review };
  }

  const candidates = [...new Set([...values, text].filter(Boolean))];
  if (candidates.length > 1) {
    const note = 'Варианты распознавания расходятся — выберите или введите вручную';
    return { value: '', review: { status: 'conflict', candidates, needsCheck: true, note } };
  }

  // Code 39 may lack a checksum. A matching DataMatrix or OCR confirms the serial.
  const needsCheck = name === 'serial' && !text && readings.every(r => r.format === 'Code39');
  const note = needsCheck ? 'Сверьте серийный номер с этикеткой' : '';
  const source = text ? 'both' : 'code';
  return { value: candidates[0], review: { status: 'ok', candidates, needsCheck, note, source } };
}

export function mergeReadings(codes, ocr) {
  const readings = codes.map(readCode).filter(reading => reading?.serial);
  const misframed = new Set(readings.map(reading => reading.serial)).size > 1;
  const fields = {}, review = {};
  for (const name of FIELD_NAMES) {
    const decision = misframed
      ? { value: '', review: missing(RETAKE_NOTE) }
      : mergeField(name, readings, ocr);
    fields[name] = decision.value;
    review[name] = decision.review;
  }
  return { fields, review, misframed };
}
