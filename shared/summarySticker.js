// The common sticker with every test of the procedure: it replaces the list of the old lab form.
// Unlike the tube stickers it is dense, so its margins are small and the letters take all the room left.
import { BLOCKS, PROCEDURES } from './blood.js';
import { arimoWidth } from './arimoWidths.js';

/** Tests of each block, in the words of the clinic's paper form; paired ones share a word to leave room for the letters. */
export const TESTS = {
  hematology: ['клинический анализ крови', 'СОЭ', 'лейкоформула (П/Я и С/Я нейтрофилы', 'эозинофилы', 'базофилы', 'лимфоциты', 'моноциты)'],
  biochemistry: ['АЛТ', 'АСТ', 'общий белок', 'билирубин общий и прямой', 'глюкоза', 'креатинин', 'мочевина', 'холестерин общий'],
  hemostasis: ['фибриноген', 'АЧТВ', 'протромбин'],
  serology: ['АТ к бледной трепонеме', 'поверхностный АГ вируса гепатита В', 'АТ к вирусу гепатита С (сум.)', 'АТ и АГ ВИЧ'],
};

const TITLES = { biochemistry: 'БИОХИМИЯ' };
const MARGIN = 1.2;
const NAME = { max: 4.6, oneLineMin: 3.2 };
const DETAILS_MAX = 3.2;
const LIST = { max: 3.6, min: 1.6, step: 0.02 };
// In ems: capital letters above the baseline, tails below it, distance between baselines, gap between blocks.
const CAPS = 0.72;
const TAILS = 0.21;
const LEADING = 1.04;
const BLOCK_GAP = 0.12;
const RULE = 0.25;
const SPACE = arimoWidth(' ', false);

const fit = (value, max, bold, width) => Math.min(max, width / arimoWidth(value, bold));
const textItem = (value, x, y, size, bold) => ({ type: 'text', font: 'sans', value, x, y, size, bold });

/** Name on one line, or surname and the rest on two when one line would be small. */
function nameRows(fullName, width) {
  const [surname = '', ...rest] = fullName.trim().split(/\s+/);
  const whole = [surname, ...rest].join(' ');
  const values = rest.length && fit(whole, NAME.max, true, width) < NAME.oneLineMin ? [surname, rest.join(' ')] : [whole];
  return values.map(value => ({ value, size: fit(value, values.length > 1 ? NAME.oneLineMin : NAME.max, true, width), bold: true }));
}

/** Words of one block laid into lines of the given width (all in ems). */
function wrap(block, width) {
  const words = [{ value: `${TITLES[block] ?? BLOCKS[block]}:`, bold: true }, ...TESTS[block].join(', ').split(' ').map(value => ({ value, bold: false }))];
  return words.reduce((lines, word) => {
    const line = lines.at(-1);
    const last = line?.at(-1);
    const x = last ? last.x + last.width + SPACE : 0;
    const placed = { ...word, width: arimoWidth(word.value, word.bold) };
    if (!line || x + placed.width > width) return [...lines, [{ ...placed, x: 0 }]];
    return [...lines.slice(0, -1), [...line, { ...placed, x }]];
  }, []);
}

/** Neighbouring words of one weight become one text, so the PDF has lines rather than loose words. */
function joinWords(line) {
  return line.reduce((runs, word) => {
    const run = runs.at(-1);
    return run && run.bold === word.bold ? [...runs.slice(0, -1), { ...run, value: `${run.value} ${word.value}` }] : [...runs, word];
  }, []);
}

function listItems(blocks, top, size, width) {
  let y = top + CAPS * size;
  const items = [];
  blocks.forEach((block, i) => {
    if (i) y += BLOCK_GAP * size;
    for (const line of wrap(block, width / size)) {
      items.push(...joinWords(line).map(run => textItem(run.value, MARGIN + run.x * size, y, size, run.bold)));
      y += LEADING * size;
    }
  });
  return { items, bottom: y - LEADING * size + TAILS * size };
}

/** @returns {object[]} drawing primitives of the common sticker, mm */
export function layoutSummary(patient, procedure, sampleDate, sticker) {
  const width = sticker.width - 2 * MARGIN;
  const details = `Д.р. ${patient.birthDate}  Карта ${patient.cardNumber}  Забор ${sampleDate}`;
  const rows = [...nameRows(patient.fullName, width), { value: details, size: fit(details, DETAILS_MAX, false, width), bold: false }];
  let y = MARGIN;
  const header = rows.map(({ value, size, bold }) => {
    const item = textItem(value, MARGIN, y + CAPS * size, size, bold);
    y += (CAPS + TAILS + 0.1) * size;
    return item;
  });
  const rule = { type: 'line', x1: MARGIN, x2: sticker.width - MARGIN, y, width: RULE };
  const top = y + RULE + 0.6;
  // The largest letters with which the whole list still fits.
  let size = LIST.max;
  let list = listItems(PROCEDURES[procedure].blocks, top, size, width);
  while (list.bottom > sticker.height - MARGIN && size > LIST.min) {
    size -= LIST.step;
    list = listItems(PROCEDURES[procedure].blocks, top, size, width);
  }
  return [...header, rule, ...list.items];
}
