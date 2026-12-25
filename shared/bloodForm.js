// The laboratory request form as drawing primitives in millimetres (A5 landscape).
// The on-screen preview and the PDF are both drawn from this one layout, so they cannot differ.
import { BLOCKS, PROCEDURES } from './blood.js';

export const PAGE = { width: 210, height: 148 };
// Printing (owner, 2026-12-25): the PDF page is an A4 sheet, landscape, and the form takes a quarter of it,
// A6 (148 × 104 mm), in the top left corner, the size of the clinic's paper form. The layout stays in
// PAGE millimetres; only the PDF scales and places it. The form's own margins (≥ 7 mm after scaling)
// keep it inside a printer's unprintable edge.
export const SHEET = { width: 297, height: 210 };
export const FORM_ON_SHEET = { x: 0, y: 0, scale: 148 / PAGE.width };
const LINE = 0.3;
const ROW = 5.2;
const TEXT = 3.5;
// Average width of a Times-like bold character in ems; used to shrink a long name to its line.
const CHAR_WIDTH = 0.56;

// `box: false` — sub-items of the leukocyte formula: the form has no checkbox for them.
const TABLES = [
  { block: 'hematology', x: 20, y: 76, width: 43, items: [
    { text: ['Клинический анализ', 'крови'], box: true }, { text: ['СОЭ'], box: true }, { text: ['Лейкоформула'], box: true },
    ...['П/Я нейтрофилы', 'С/Я нейтрофилы', 'Эозинофилы', 'Базофилы', 'Лимфоциты', 'Моноциты'].map(name => ({ text: [name], box: false })),
  ] },
  { block: 'biochemistry', x: 74, y: 76, width: 50, items: ['АЛТ', 'АСТ', 'Общий белок', 'Билирубин общий', 'Билирубин прямой', 'Глюкоза', 'Креатинин', 'Мочевина', 'Холестерин общий'].map(name => ({ text: [name], box: true })) },
  { block: 'hemostasis', x: 135, y: 76, width: 65, items: ['Фибриноген', 'АЧТВ', 'Протромбин'].map(name => ({ text: [name], box: true })) },
  { block: 'serology', x: 135, y: 98.6, width: 65, items: ['АТ к бледной трепонеме', 'Поверхностный АГ вируса Гепатита В', 'АТ к вирусу Гепатита С, сум.', 'АТ и АГ ВИЧ'].map(name => ({ text: [name], box: true })) },
];

/** Fits an image of the given size into a box, keeping its proportions and centring it (like SVG "xMidYMid meet"). */
export function fitInto(box, size) {
  const scale = Math.min(box.width / size.width, box.height / size.height);
  const width = size.width * scale, height = size.height * scale;
  return { x: box.x + (box.width - width) / 2, y: box.y + (box.height - height) / 2, width, height };
}

const text = (value, x, y, size, options = {}) => ({ type: 'text', value, x, y, size, bold: false, align: 'left', ...options });
const line = (x1, y1, x2, y2, width = LINE) => ({ type: 'line', x1, y1, x2, y2, width });

function fitted(value, x, y, maxWidth, size) {
  return text(value, x, y, Math.min(size, maxWidth / Math.max(1, value.length * CHAR_WIDTH)), { role: 'value' });
}

function cross(x, y, size, width) {
  return [line(x, y, x + size, y + size, width), line(x + size, y, x, y + size, width)].map(item => ({ ...item, role: 'mark' }));
}

function table({ block, x, y, width, items }, selected) {
  const out = [text(BLOCKS[block], x + 2, y - 1.4, 4.4, { bold: true })];
  if (selected) out.push(...cross(x - 5.4, y - 5, 4, 0.6));
  let top = y;
  for (const item of items) {
    const height = ROW * item.text.length - (item.text.length > 1 ? 1.4 : 0);
    out.push({ type: 'rect', x, y: top, width, height, line: LINE });
    item.text.forEach((value, i) => out.push(text(value, x + 1.8, top + 3.8 + i * 4, TEXT)));
    if (item.box) {
      out.push({ type: 'rect', x: x - 4.6, y: top + 1.4, width: 2.4, height: 2.4, line: LINE });
      if (selected) out.push(...cross(x - 4.6, top + 1.4, 2.4, 0.5));
    }
    top += height;
  }
  return out;
}

/**
 * @param {{cardNumber:string, fullName:string, birthDate:string, sex:'М'|'Ж'}} patient
 * @param {'laser'|'cataract'|'injection'} procedure
 * @param {string} sampleDate  DD.MM.YYYY
 */
export function layoutBloodForm(patient, procedure, sampleDate) {
  const selected = new Set(PROCEDURES[procedure].blocks);
  const bold = { bold: true };
  return [
    // The clinic logo, fitted into this box with its proportions kept (src/blood/assets/clinic-logo.png).
    { type: 'image', name: 'clinicLogo', x: 14, y: 11, width: 24, height: 15 },
    text('МЕЖДУНАРОДНЫЙ ЦЕНТР ОХРАНЫ ЗДОРОВЬЯ', 41, 16, 5.3, bold),
    line(41, 18, 200, 18, 0.5),
    text('127018, г. Москва, ул. Октябрьская, д.2, т/факс (495) 681-23-45, www.medvedev.ru', 41, 22.5, 3.9, bold),
    text('Ф.И.О.:', 14, 39, 4.7, bold), line(31, 40, 137, 40),
    fitted(patient.fullName, 33, 38.8, 102, 5),
    text('№ А/К', 138, 39, 4.7, bold), line(153, 40, 200, 40),
    fitted(patient.cardNumber, 155, 38.8, 43, 5),
    text('Дата рождения:', 14, 51, 4.7, bold), line(48, 52, 92, 52),
    fitted(patient.birthDate, 50, 50.8, 40, 5),
    text('Пол:', 93, 51, 4.7, bold), text('М', 106.2, 51, 4.7, { ...bold, align: 'center' }), text('/', 111.8, 51, 4.7, { ...bold, align: 'center' }), text('Ж', 117.6, 51, 4.7, { ...bold, align: 'center' }),
    { type: 'ellipse', cx: patient.sex === 'М' ? 106.2 : 117.6, cy: 49.5, rx: 3.4, ry: 3.2, line: 0.5, role: 'mark' },
    text('Дата забора:', 123, 51, 4.7, bold), line(151, 52, 200, 52),
    fitted(sampleDate, 153, 50.8, 45, 5),
    text('Клинико-диагностическая лаборатория:', 105, 62, 4.7, { ...bold, align: 'center' }),
    text('Предоперационная подготовка', 105, 67.5, 4.7, { align: 'center' }),
    ...TABLES.flatMap(item => table(item, selected.has(item.block))),
  ];
}
