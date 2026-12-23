// Decode the original photo first. Only codes anchored to the selected label
// can contribute values, but a second distinct serial anywhere requires a retake.
import { darkComponents, loadBitmap, renderRegion, renderRotatedWindow, toneCanvas } from './image.js';
import { findFramedPlate, findModelPlate, isCentralCode } from './locate.js';
import { readCodes } from './barcode.js';
import { mergeReadings, parseGs1Label, parseSideSerial } from '../../shared/barcode.js';
import { modelAmbiguity, parseModelText, parsePowerText, parseSerialText, resolveZeroOh, settleModel, vote } from '../../shared/fields.js';

// Field windows relative to the plate centre. left/right are in plate length (L); top/bottom are in
// plate thickness (T) for the plate itself and in L for the rows below it. Measured row centres:
// power box 0.31L, SN row 0.54–0.58L below the plate centre on all sample photos. Thickness is not
// used for the rows: pen marks over the plate edges shrink it (toric-01), while length stays stable.
const WINDOWS = {
  model: { left: -0.6, right: 0.6, top: -0.7, bottom: 0.7, across: 'thickness', invert: true },
  power: { left: -0.75, right: 0.7, top: 0.17, bottom: 0.46, across: 'length', invert: false },
  serial: { left: -0.75, right: 0.7, top: 0.46, bottom: 0.67, across: 'length', invert: false },
};
const SIDE_WINDOWS = {
  model: WINDOWS.model,
  power: { left: -0.55, right: 0.55, top: 0.17, bottom: 0.49, across: 'length', invert: false },
  serial: { left: 0.77, right: 2.42, top: 0.34, bottom: 0.56, across: 'length', invert: false },
};
const SIDE_THICKNESS_RATIO = 0.28;
// Coordinates in plate lengths. Keep quiet zones around the printed symbols.
const CODE_WINDOWS = {
  DataMatrix: { along: 0.69, across: 0.30, minWidth: 0.16, maxWidth: 0.36, left: 0.46, right: 0.92, top: 0.07, bottom: 0.53 },
  Code39: { along: 1.60, across: 0.20, minWidth: 1.15, maxWidth: 1.90, left: 0.68, right: 2.52, top: 0.02, bottom: 0.38 },
};
const CODE_CENTRE_TOLERANCE = 0.11;
// Shooting modes chosen by the employee: the layout and the only code format that may fill fields.
const MODES = {
  sticker: { format: 'DataMatrix', side: false },
  box: { format: 'Code39', side: true },
};
const MODE_OF_FORMAT = { DataMatrix: 'sticker', Code39: 'box' };
const WRONG_MODE_NOTES = {
  sticker: 'Похоже на наклейку — переключите режим на «Наклейка»',
  box: 'Похоже на коробку — переключите режим на «Коробка»',
};
const MAX_RETRY_WIDTH = 4096;
const TEXT_CHECK_MS = 1000;
// Inside the plate-anchored SN window the row position already identifies the serial.
const PARSERS = { model: parseModelText, power: parsePowerText, serial: text => parseSerialText(text, { requireTag: false }) };
// Preprocessing variants per field; the vote keeps only values several variants agree on.
// size: rendered plate thickness in pixels. channel 'red' drops red/pink pen marks into the background.
// Model variants were chosen on a grid of 60 settings over the sample photos: each alone reads the
// plate text (up to O/0) on 5 of 6 photos, and they differ in scale, channel and binarization so their
// mistakes do not coincide. The previous 60/80 px red + adaptive set read white-on-navy text poorly.
const TEXT_VARIANTS = [60, 80].flatMap(size => [false, 'adaptive'].map(binarize => ({ size, channel: 'red', binarize })));
const VARIANTS = {
  model: [
    { size: 40, channel: 'red', binarize: false },
    { size: 40, channel: 'luma', binarize: true },
    { size: 50, channel: 'luma', binarize: false },
    { size: 60, channel: 'red', binarize: false },
  ],
  power: TEXT_VARIANTS,
  serial: TEXT_VARIANTS,
};
// The model plate carries only "#", capital letters and digits; anything else is noise.
const MODEL_CHARSET = '#ABCDEFGHIJKLMNOPQRSTUVWXYZ0123456789';
const FALLBACK_MAX_SIDE = 2400;
const SINGLE_LINE = '7';
const AUTO_PAGE = '3';

/**
 * @param {Blob} file  photo from camera or gallery
 * @param {{recognize:Function,setParameters:Function}} worker  tesseract.js worker ('eng')
 * @param {{framed?:boolean, mode?:'sticker'|'box'}} [options]  framed: the photo is the camera guide area, so
 *   the target label is the one in its middle and labels cut by the border are neighbours. mode: what the
 *   employee is shooting; it fixes the layout and the code format. Without it both are guessed from the photo.
 * @returns {Promise<{fields:{model:string,power:string,serial:string}, review:object, crops:object, raw:string,
 *   method:string, misframed:boolean, suggestedMode:null|'sticker'|'box'}>}
 */
export async function recognizeLabel(file, worker, { framed = false, mode } = {}) {
  if (mode !== undefined && !Object.hasOwn(MODES, mode)) throw new Error(`Unknown shooting mode: ${mode}`);
  return { suggestedMode: null, ...await recognizeInMode(file, worker, framed, MODES[mode]) };
}

async function recognizeInMode(file, worker, framed, mode) {
  let bitmap;
  try {
    bitmap = await loadBitmap(file);
  } catch (error) {
    // The browser could not decode the image for canvas work; Tesseract may still read the file itself.
    console.error('Cannot decode label bitmap', error);
    return combine([], await readPages([{ label: 'файл', image: () => file }], worker, 'undecoded-file'));
  }
  try {
    const allCodes = await readSerialCodes(bitmap);
    if (multipleSerials(allCodes)) return combine(allCodes, null);
    const codes = mode ? allCodes.filter(code => code.format === mode.format) : allCodes;
    const foreign = allCodes.filter(code => !codes.includes(code) && (!framed || isCentralCode(code.box, bitmap)));
    // The label in the guide carries the other mode's code: its layout would fill fields from the wrong places.
    if (!codes.length && foreign.length) return wrongModeResult(MODE_OF_FORMAT[foreign[0].format]);
    const target = framed ? findFramedPlate(bitmap) : null;
    // Only neighbouring or cut labels are in the guide: reading the page would return someone else's values.
    if (target && !target.plate && target.found > 0) return emptyResult('misframed', MISFRAMED_NOTE);
    const plate = target ? target.plate : findModelPlate(bitmap);
    const selected = await selectCodes(bitmap, codes, plate, framed, mode ? [mode.format] : Object.keys(CODE_WINDOWS));
    if (multipleSerials(selected.codes)) return combine(selected.codes, null);
    const hasCode = selected.codes.length > 0;
    // Stickers have a navy plate; a light plate is a box end. Read with the sticker layout it gave a wrong model.
    if (mode && !mode.side && !hasCode && plate?.isLight) return wrongModeResult('box');
    const rejected = !hasCode && codes.length > 0;
    const readText = async reader => {
      if (plate) {
        const located = await recognizeByPlate(bitmap, selected.frame ?? plate, reader, selected.format, mode?.side);
        if (located.found || hasCode) return located.result;
        if (framed || rejected) return emptyResult('unreadable', UNREADABLE_NOTE);
      }
      if (rejected) return emptyResult('misframed', MISFRAMED_NOTE);
      return recognizeWholeImage(bitmap, reader);
    };
    const complete = selected.codes.some(code => code.model && code.power);
    const text = complete ? await checkText(worker, readText) : await readText(worker);
    const result = combine(selected.codes, text);
    return hasCode && !plate ? flagUnanchoredCode(result) : result;
  } finally {
    bitmap.close?.();
  }
}

async function readSerialCodes(source) {
  try {
    const codes = await readCodes(source);
    return codes.map(code => code.format === 'DataMatrix'
      ? { ...code, ...parseGs1Label(code.raw) }
      : { ...code, serial: parseSideSerial(code.raw) }).filter(code => code.serial);
  } catch (error) {
    console.error('ZXing barcode recognition failed', error);
    return [];
  }
}

function multipleSerials(codes) {
  return new Set(codes.map(code => code.serial)).size > 1;
}

function matchesPlate({ box, format }, frame) {
  const dx = (box.x + box.width / 2 - frame.cx) / frame.length;
  const dy = (box.y + box.height / 2 - frame.cy) / frame.length;
  const cos = Math.cos(frame.angle), sin = Math.sin(frame.angle);
  const expected = CODE_WINDOWS[format];
  // ZXing returns an axis-aligned box. Undo the expansion of a rotated square.
  // For bars use the span along the plate (the scanner may report a single row).
  const width = format === 'DataMatrix'
    ? Math.max(box.width, box.height) / (Math.abs(cos) + Math.abs(sin))
    : box.width * Math.abs(cos) + box.height * Math.abs(sin);
  return width >= expected.minWidth * frame.length && width <= expected.maxWidth * frame.length
    && Math.abs(dx * cos + dy * sin - expected.along) <= CODE_CENTRE_TOLERANCE
    && Math.abs(-dx * sin + dy * cos - expected.across) <= CODE_CENTRE_TOLERANCE;
}

async function retryWindow(bitmap, frame, format) {
  const { left, right, top, bottom } = CODE_WINDOWS[format];
  const length = Math.min(2 * frame.length, MAX_RETRY_WIDTH / (right - left));
  const crop = renderRotatedWindow(bitmap, {
    ...frame, scale: length / frame.length, smoothing: false,
    left: left * frame.length, right: right * frame.length, top: top * frame.length, bottom: bottom * frame.length,
  });
  // The crop is already upright. Check the returned boxes in its own coordinates.
  const origin = { cx: -left * length, cy: -top * length, length, angle: 0 };
  return (await readSerialCodes(crop)).filter(code => code.format === format && matchesPlate(code, origin));
}

async function selectCodes(bitmap, codes, plate, framed, formats) {
  if (!plate) return { codes: framed ? codes.filter(code => isCentralCode(code.box, bitmap)) : codes };
  const frames = framed ? [plate] : [plate, { ...plate, angle: plate.angle + Math.PI }];
  for (const frame of frames) {
    const matches = codes.filter(code => matchesPlate(code, frame));
    if (matches.length) return { codes: matches, frame, format: matches[0].format };
  }
  // ZXing stops at the first successful scale, even if it only decoded a neighbour.
  for (const frame of frames) {
    for (const format of formats) {
      const matches = await retryWindow(bitmap, frame, format);
      if (!matches.length) continue;
      const all = [...codes, ...matches];
      return { codes: multipleSerials(all) ? all : matches, frame, format };
    }
  }
  return { codes: [] };
}

function withModelNote(result) {
  if (result.fields.model || result.misframed) return result;
  const model = { ...result.review.model, note: 'Модель не распознана — введите вручную' };
  return { ...result, review: { ...result.review, model } };
}

function combine(codes, text) {
  const merged = mergeReadings(codes, text);
  if (merged.misframed) return { ...merged, method: 'misframed', crops: {}, raw: '' };
  if (!codes.length) return withModelNote({ ...text, ...merged, misframed: text.method === 'misframed' });
  const compared = codes.some(code => Object.keys(WINDOWS).some(name => code[name] && text?.fields[name]));
  return withModelNote({ ...merged, method: compared ? 'code+text' : 'code', crops: text?.crops ?? {}, raw: text?.raw ?? '' });
}

function flagUnanchoredCode(result) {
  const note = 'Код прочитан без привязки к этикетке — сверьте с фотографией';
  const review = Object.fromEntries(Object.entries(result.review).map(([name, field]) => {
    if (field.source !== 'code' && field.source !== 'both') return [name, field];
    return [name, { ...field, needsCheck: true, note: [field.note, note].filter(Boolean).join('. ') }];
  }));
  return { ...result, review };
}

// Tesseract cannot cancel an individual job. Stop at the pending await so a late
// completion cannot start another pass, access a closed bitmap or reset the next scan.
async function checkText(worker, readText) {
  const deadline = performance.now() + TEXT_CHECK_MS;
  const stopped = new Error('OCR check stopped');
  let timer, finished = false;
  const timeout = new Promise(resolve => { timer = setTimeout(resolve, TEXT_CHECK_MS, null); });
  async function guarded(method, arg) {
    if (finished || performance.now() >= deadline) throw stopped;
    let result;
    try {
      result = await worker[method](arg);
    } catch (error) {
      // Report at the job boundary, even if cleanup is also past the deadline.
      console.error('OCR check failed', error);
      throw stopped;
    }
    if (finished || performance.now() >= deadline) throw stopped;
    return result;
  }
  const reader = {
    setParameters: params => guarded('setParameters', params),
    recognize: image => guarded('recognize', image),
  };
  try {
    const checking = readText(reader).catch(error => {
      if (error !== stopped) console.error('OCR check failed', error);
      return null;
    });
    const result = await Promise.race([checking, timeout]);
    return performance.now() < deadline ? result : null;
  } finally {
    finished = true;
    clearTimeout(timer);
  }
}

const MISFRAMED_NOTE = 'Этикетка в рамке не целиком или не по центру — переснимите';
const UNREADABLE_NOTE = 'Этикетка в рамке не читается — переснимите ближе и без бликов';

/** Nothing is filled: the target label could not be read, and other text in the guide may be a neighbour's. */
function emptyResult(method, note) {
  const names = Object.keys(WINDOWS);
  const review = Object.fromEntries(names.map(name => [name, { status: 'missing', candidates: [], needsCheck: true, note }]));
  return { fields: Object.fromEntries(names.map(name => [name, ''])), review, crops: {}, raw: '', method, misframed: method === 'misframed' };
}

function wrongModeResult(suggestedMode) {
  return { ...emptyResult('wrong-mode', WRONG_MODE_NOTES[suggestedMode]), suggestedMode };
}

async function orientByModel(bitmap, plate, worker) {
  let best = null;
  for (const flip of [0, Math.PI]) {
    const frame = { ...plate, angle: plate.angle + flip };
    const model = await readField(bitmap, frame, 'model', worker, VARIANTS.model.slice(0, 1));
    const score = model.readings.filter(Boolean).length * 100 + model.confidence;
    if (!best || score > best.score) best = { frame, score };
  }
  return best.frame;
}

async function recognizeByPlate(bitmap, plate, worker, format, forcedSide) {
  await worker.setParameters({ tessedit_pageseg_mode: SINGLE_LINE });
  const frame = format ? plate : await orientByModel(bitmap, plate, worker);
  // Glare can remove half of a side plate. Its colour still identifies the layout.
  const side = forcedSide ?? (format ? format === 'Code39' : plate.isLight || plate.thickness / plate.length >= SIDE_THICKNESS_RATIO);
  const windows = side ? SIDE_WINDOWS : WINDOWS;
  const fields = {}, review = {}, crops = {}, raw = [];
  let found = 0;
  for (const name of Object.keys(WINDOWS)) {
    const read = await readField(bitmap, frame, name, worker, VARIANTS[name], windows[name]);
    const { decision, shape } = decideField(bitmap, frame, name, read.readings, side);
    fields[name] = decision.value;
    review[name] = describe(name, decision, '', shape);
    crops[name] = read.crop;
    raw.push(`[${name}] ` + read.texts.join(' ‖ '));
    // A rejected side model must not be reintroduced by whole-page OCR,
    // which has no glyph count to check it against.
    if (decision.value || decision.candidates.length || (side && name === 'model' && read.readings.some(Boolean))) found++;
  }
  return { found, result: { fields, review, crops, raw: raw.join('\n'), method: 'plate' } };
}

function decideField(bitmap, frame, name, readings, side) {
  if (name === 'model') {
    const { boxes, count } = plateGlyphBoxes(bitmap, frame, side);
    const matching = side
      ? readings.map(value => sideModelReading(value, boxes, count))
      : matchGlyphCount(readings, boxes);
    const voted = vote(matching);
    const shape = shapeFromBoxes(voted.value, boxes);
    return { decision: settleModel(voted, shape), shape };
  }
  const values = side && name === 'serial'
    ? readings.map(value => parseSideSerial(value.replace(/ /g, '')))
    : readings;
  return { decision: vote(values) };
}

function sideModelReading(value, boxes, count) {
  // The printed '#' must have its own component. Only combine votes for
  // O and 0 when the corresponding glyph width resolves the ambiguity.
  if (!value || value.length + 1 !== count) return '';
  const measured = shapeFromBoxes(value, boxes)?.value ?? value;
  return measured.startsWith('0') ? '' : measured;
}

async function readField(bitmap, frame, name, worker, variants, win = WINDOWS[name]) {
  const acrossUnit = win.across === 'length' ? frame.length : frame.thickness;
  const readings = [], texts = [];
  const regions = new Map();
  let crop = '', confidence = 0;
  const isModel = name === 'model';
  await worker.setParameters({ tessedit_char_whitelist: isModel ? MODEL_CHARSET : '' });
  try {
    for (const { size, channel, binarize } of variants) {
      if (!regions.has(size)) regions.set(size, renderFieldWindow(bitmap, frame, win, acrossUnit, size));
      const region = regions.get(size);
      if (!crop) crop = region.toDataURL('image/jpeg', 0.85);
      const { data } = await worker.recognize(toneCanvas(region, { channel, invert: win.invert, binarize }));
      texts.push(data.text.trim().replace(/\s*\n\s*/g, ' / '));
      readings.push(PARSERS[name](data.text));
      confidence = Math.max(confidence, data.confidence);
    }
  } finally {
    if (isModel) await worker.setParameters({ tessedit_char_whitelist: '' });
  }
  return { readings, texts, crop, confidence };
}

function renderFieldWindow(bitmap, frame, win, acrossUnit, size) {
  return renderRotatedWindow(bitmap, {
    cx: frame.cx, cy: frame.cy, angle: frame.angle, scale: size / frame.thickness,
    left: win.left * frame.length, right: win.right * frame.length,
    top: win.top * acrossUnit, bottom: win.bottom * acrossUnit,
  });
}

// Glyph geometry is measured on our own segmentation of the plate, not on Tesseract symbol boxes:
// those are unreliable (a "W" box spanning the whole word, a 5 px wide "3" were observed).
const GEOMETRY_PIXELS = 80;
// Letters on the plate are about half to 0.9 of the plate thickness tall; smaller blobs are noise.
const GLYPH_MIN_HEIGHT = 0.4;
const GLYPH_MAX_HEIGHT = 1.0;
const GLYPH_MAX_WIDTH = 1.2;

function plateGlyphBoxes(bitmap, frame, side) {
  const region = renderFieldWindow(bitmap, frame, WINDOWS.model, frame.thickness, GEOMETRY_PIXELS);
  const toned = toneCanvas(region, { channel: 'red', invert: true, binarize: true });
  const boxes = glyphBoxes(toned, false);
  // Erosion separates touching letters on the side. Widths were calibrated
  // without erosion, so use them only if both segmentations agree on count.
  const count = side ? glyphBoxes(toned, true).length : boxes.length;
  return { boxes: boxes.length === count ? boxes : [], count };
}

function glyphBoxes(toned, erode) {
  const trim = erode ? 2 : 0;
  return darkComponents(toned, { erode })
    .map(b => ({ width: b.x1 - b.x0 + 1 + trim, height: b.y1 - b.y0 + 1 + trim, touchesBorder: b.touchesBorder }))
    .filter(b => !b.touchesBorder && b.height >= GLYPH_MIN_HEIGHT * GEOMETRY_PIXELS && b.height <= GLYPH_MAX_HEIGHT * GEOMETRY_PIXELS && b.width <= GLYPH_MAX_WIDTH * GEOMETRY_PIXELS);
}

/** Glyph boxes for the characters of `model`: with the '#' box first, or without it. */
function boxesFor(model, boxes) {
  if (boxes.length === model.length + 1) return boxes.slice(1);
  if (boxes.length === model.length) return boxes;
  return null;
}

/**
 * Drops readings whose length disagrees with the number of glyphs on the plate ("CNWO0T2" for six
 * glyphs). Applied only when at least one reading agrees, i.e. the segmentation itself is confirmed.
 */
function matchGlyphCount(readings, boxes) {
  const fits = readings.map(r => Boolean(r && boxesFor(r, boxes)));
  return fits.some(Boolean) ? readings.map((r, i) => (fits[i] ? r : '')) : readings;
}

/** O/0 decision for the voted model from the measured glyph boxes; null when they do not line up. */
function shapeFromBoxes(value, boxes) {
  const matched = value && boxesFor(value, boxes);
  return matched ? resolveZeroOh([...value].map((text, i) => ({ text, width: matched[i].width, height: matched[i].height }))) : null;
}

async function recognizeWholeImage(bitmap, worker) {
  const scale = Math.min(2, FALLBACK_MAX_SIDE / Math.max(bitmap.width, bitmap.height));
  const pages = [0, 90, 270, 180].map(angle => ({ label: `${angle}°`, image: () => toneCanvas(renderRegion(bitmap, { scale, angle }), { channel: 'red' }) }));
  return readPages(pages, worker, 'whole-image');
}

/** Reads whole pages in order until one yields any field; values cannot be cross-checked and are flagged. */
async function readPages(pages, worker, method) {
  await worker.setParameters({ tessedit_pageseg_mode: AUTO_PAGE, tessedit_char_whitelist: '' });
  const readings = { model: [], power: [], serial: [] }, raw = [];
  for (const { label, image } of pages) {
    const { data } = await worker.recognize(image());
    raw.push(`[${label}] ${data.text.trim()}`);
    const lines = data.text.split('\n');
    readings.model.push(firstParsed(lines, parseModelText));
    readings.power.push(firstParsed(lines, parsePowerText));
    readings.serial.push(firstParsed(lines, parseSerialText));
    if (readings.model.at(-1) || readings.power.at(-1) || readings.serial.at(-1)) break;
  }
  const fields = {}, review = {};
  for (const name of Object.keys(readings)) {
    // A single whole-image pass cannot be cross-checked, so any value still needs review.
    const voted = vote(readings[name], { minVotes: 1 });
    // Without the plate there is no glyph geometry: a model with O/0 is left for the employee to pick.
    const shape = null;
    const decision = name === 'model' ? settleModel(voted, shape) : voted;
    fields[name] = decision.value;
    review[name] = describe(name, decision, 'Этикетка не найдена на снимке — значение прочитано без привязки к полю', shape);
  }
  return { fields, review, crops: {}, raw: raw.join('\n'), method };
}

function firstParsed(lines, parser) {
  const values = [...new Set(lines.map(parser).filter(Boolean))];
  return values.length === 1 ? values[0] : '';
}

function describe(name, decision, extra = '', shape = null) {
  const notes = [];
  if (decision.status === 'missing') notes.push('Не распознано — введите по этикетке');
  if (decision.status === 'conflict') notes.push('Варианты распознавания расходятся — выберите или введите вручную');
  if (name === 'model') { const hint = modelAmbiguity(decision.value, shape ?? {}); if (hint) notes.push(hint); }
  if (extra && decision.value) notes.push(extra);
  return { status: decision.status, candidates: decision.candidates, needsCheck: decision.status !== 'ok' || notes.length > 0, note: notes.join('. ') };
}
