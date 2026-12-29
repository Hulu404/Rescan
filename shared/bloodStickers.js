// Tube stickers as drawing primitives in millimetres: one sticker per block of tests.
// The on-screen preview and the PDF are both drawn from this one layout, so they cannot differ.
// The look is the owner's approved sample (2026-12-29, stickers-primer.pdf): 58 × 40 mm, Tinos.
import { BLOCKS, PROCEDURES } from './blood.js';

export const STICKER = { width: 58, height: 40 };
const MARGIN = 2.5;
const TEXT_WIDTH = STICKER.width - 2 * MARGIN;
// Average character width in ems, on the safe side; used to shrink a long value to its line.
const CHAR_WIDTH = { regular: 0.56, bold: 0.86 };
// From a line's centre down to the baseline, in ems.
const BASELINE = 0.35;
// Smaller letters (about 5.5 pt) are not readable on a 203 dpi thermal print.
const MIN_SIZE = 1.9;

// Centre of each line from the top edge and its largest letter size, mm.
const ROWS = {
  surname: { centre: 6.525, size: 6.923, bold: true },
  names: { centre: 13.7, size: 5.04, bold: true },
  birthDate: { centre: 20, size: 5.04, bold: false },
  card: { centre: 26.3, size: 3.2, bold: false },
  block: { centre: 33.475, size: 6.923, bold: true },
};

const fittedSize = (value, { size, bold }) => Math.min(size, TEXT_WIDTH / Math.max(1, value.length * CHAR_WIDTH[bold ? 'bold' : 'regular']));

function row(name, value) {
  const size = fittedSize(value, ROWS[name]);
  return { value, x: MARGIN, y: ROWS[name].centre + BASELINE * size, size, bold: ROWS[name].bold };
}

function nameLines(fullName) {
  const [surname = '', ...names] = fullName.trim().split(/\s+/);
  return { surname, names: names.join(' ') };
}

/** Whether both lines of the name stay readable on the sticker. */
export function nameFitsSticker(fullName) {
  return Object.entries(nameLines(fullName)).every(([name, value]) => fittedSize(value, ROWS[name]) >= MIN_SIZE);
}

/**
 * @param {{cardNumber:string, fullName:string, birthDate:string}} patient
 * @param {'laser'|'cataract'|'injection'} procedure
 * @param {string} sampleDate  DD.MM.YYYY
 * @returns {{block:string, items:{value:string, x:number, y:number, size:number, bold:boolean}[]}[]} in printing order
 */
export function layoutStickers(patient, procedure, sampleDate) {
  const { surname, names } = nameLines(patient.fullName);
  return PROCEDURES[procedure].blocks.map(block => ({
    block,
    items: [
      row('surname', surname),
      ...(names ? [row('names', names)] : []),
      row('birthDate', `Д.р. ${patient.birthDate}`),
      row('card', `Карта ${patient.cardNumber}  Забор ${sampleDate}`),
      row('block', BLOCKS[block]),
    ],
  }));
}
