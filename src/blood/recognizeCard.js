// Reads the first page of the outpatient card. The photo and the text never leave the browser.
import { loadBitmap, renderRegion, toneCanvas } from '../ocr/image.js';
import { parseCardText, settleCard } from '../../shared/blood.js';

// Independent readings of the page; a value is accepted when two of them agree.
// side: long side of the rendered page in pixels. psm: Tesseract page segmentation mode.
const PASSES = [{ side: 2560, psm: '3' }, { side: 3200, psm: '4' }];
const TIE_BREAK = { side: 2560, psm: '6' };
const TURNS = [90, 270, 180];
const TEXT_FIELDS = ['cardNumber', 'fullName', 'birthDate', 'cardDate'];
// Share of the word's width that must be covered by one dark line for it to count as underlined.
const UNDERLINED = 0.8;
const NOT_UNDERLINED = 0.5;
const CROP_KEYWORDS = { cardNumber: /УСЛОВИЯХ/i, fullName: /фамилия|отчеств/i, birthDate: /рождения/i, sex: /рождения/i, cardDate: /число/i };

/**
 * @param {Blob} file
 * @param {object} worker  tesseract.js worker ('rus')
 * @returns {Promise<{fields:object, review:object, crops:object, raw:string}>}
 */
export async function recognizeCard(file, worker) {
  const bitmap = await loadBitmap(file);
  try {
    let angle = 0;
    let first = await readPage(bitmap, worker, PASSES[0], angle);
    for (const turn of TURNS) {
      if (TEXT_FIELDS.some(key => first.values[key])) break;
      const turned = await readPage(bitmap, worker, PASSES[0], turn);
      if (TEXT_FIELDS.some(key => turned.values[key])) { first = turned; angle = turn; }
    }
    const pages = [first, await readPage(bitmap, worker, PASSES[1], angle)];
    if (TEXT_FIELDS.some(key => !first.values[key] || first.values[key] !== pages[1].values[key])) pages.push(await readPage(bitmap, worker, TIE_BREAK, angle));
    const sexes = new Set(pages.map(page => page.sex).filter(Boolean));
    const { fields, review } = settleCard(pages.map(page => page.values), sexes.size === 1 ? [...sexes][0] : '');
    return { fields, review, crops: cropFields(pages), raw: first.text };
  } finally {
    bitmap.close?.();
  }
}

async function readPage(bitmap, worker, { side, psm }, angle) {
  const canvas = toneCanvas(renderRegion(bitmap, { scale: side / Math.max(bitmap.width, bitmap.height), angle }));
  await worker.setParameters({ tessedit_pageseg_mode: psm });
  const { data } = await worker.recognize(canvas, {}, { text: true, blocks: true });
  const lines = (data.blocks ?? []).flatMap(block => block.paragraphs.flatMap(paragraph => paragraph.lines));
  return { canvas, lines, text: data.text, values: parseCardText(data.text), sex: underlinedSex(canvas, lines) };
}

/** The form prints "муж. – 1, жен. – 2" and underlines the right one. */
function underlinedSex(canvas, lines) {
  const words = lines.flatMap(line => line.words ?? []);
  const male = words.find(word => /муж/i.test(word.text));
  const female = words.find(word => /жен\b|жен[.,]/i.test(word.text) || /^\W*жен\W*$/i.test(word.text));
  if (!male || !female) return '';
  const [m, f] = [male, female].map(word => underlineShare(canvas, word.bbox));
  if (m >= UNDERLINED && f <= NOT_UNDERLINED) return 'М';
  if (f >= UNDERLINED && m <= NOT_UNDERLINED) return 'Ж';
  return '';
}

/** Longest dark run, as a share of the word's width, in the strip around and below its baseline. */
function underlineShare(canvas, { x0, y0, x1, y1 }) {
  const height = y1 - y0, width = x1 - x0;
  const top = Math.round(y0 + height * 0.75);
  const rows = Math.min(canvas.height - top, Math.round(height * 0.7));
  if (rows < 3 || width < 5) return 0;
  const { data } = canvas.getContext('2d', { willReadFrequently: true }).getImageData(x0, top, width, rows);
  let sum = 0;
  for (let i = 0; i < data.length; i += 4) sum += data[i];
  const limit = (sum / (data.length / 4)) * 0.75;
  const dark = (x, y) => y >= 0 && y < rows && data[(y * width + x) * 4] < limit;
  let best = 0;
  for (let y = 0; y < rows; y++) {
    // The page may be tilted a little: the line may step one pixel up or down along the word.
    let run = 0, longest = 0;
    for (let x = 0; x < width; x++) {
      run = dark(x, y) || dark(x, y - 1) || dark(x, y + 1) ? run + 1 : 0;
      if (run > longest) longest = run;
    }
    best = Math.max(best, longest);
  }
  return best / width;
}

function cropFields(pages) {
  const crops = {};
  for (const [key, keyword] of Object.entries(CROP_KEYWORDS)) {
    for (const { canvas, lines } of pages) {
      const line = lines.find(item => keyword.test(item.text));
      if (!line) continue;
      const { x0, y0, x1, y1 } = line.bbox;
      const pad = Math.round((y1 - y0) * 0.3);
      const y = Math.max(0, y0 - pad);
      crops[key] = renderRegion(canvas, { x: x0, y, width: x1 - x0, height: Math.min(canvas.height - y, y1 - y0 + pad * 2), scale: 0.6 }).toDataURL('image/jpeg', 0.8);
      break;
    }
  }
  return crops;
}
