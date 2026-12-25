// Draws the form layout into a PDF in the browser: patient data is not sent anywhere.
import regularUrl from '@expo-google-fonts/tinos/400Regular/Tinos_400Regular.ttf?url';
import boldUrl from '@expo-google-fonts/tinos/700Bold/Tinos_700Bold.ttf?url';
import { FORM_ON_SHEET, SHEET, fitInto } from '../../shared/bloodForm.js';
import { IMAGES } from './images.js';

const MM = 72 / 25.4;

async function load(url, what) {
  const response = await fetch(url);
  if (!response.ok) throw new Error(`Не удалось загрузить ${what}`);
  return response.arrayBuffer();
}
const font = url => load(url, 'шрифт бланка');


/** @returns {Promise<Blob>} */
export async function createBloodPdf(items) {
  const [{ PDFDocument, rgb }, { default: fontkit }, regularBytes, boldBytes] = await Promise.all([import('pdf-lib'), import('@pdf-lib/fontkit'), font(regularUrl), font(boldUrl)]);
  const pdf = await PDFDocument.create();
  pdf.registerFontkit(fontkit);
  // Whole fonts, not subsets: fontkit's subsetting drops Cyrillic glyphs of this font.
  const regular = await pdf.embedFont(regularBytes, { subset: false });
  const bold = await pdf.embedFont(boldBytes, { subset: false });
  const names = [...new Set(items.filter(item => item.type === 'image').map(item => item.name))];
  const images = Object.fromEntries(await Promise.all(names.map(async name => [name, await pdf.embedPng(await load(IMAGES[name], 'логотип бланка'))])));
  const page = pdf.addPage([SHEET.width * MM, SHEET.height * MM]);
  const color = rgb(0, 0, 0);
  // Layout millimetres → PDF points on the sheet: scaled, moved to the form's corner, y counted from the bottom.
  const { x: left, y: top, scale } = FORM_ON_SHEET;
  const len = value => value * scale * MM;
  const across = x => (left + x * scale) * MM;
  const up = y => (SHEET.height - top - y * scale) * MM;
  for (const item of items) {
    if (item.type === 'line') page.drawLine({ start: { x: across(item.x1), y: up(item.y1) }, end: { x: across(item.x2), y: up(item.y2) }, thickness: len(item.width), color });
    if (item.type === 'rect') page.drawRectangle({ x: across(item.x), y: up(item.y + item.height), width: len(item.width), height: len(item.height), borderWidth: len(item.line), borderColor: color });
    if (item.type === 'image') {
      const image = images[item.name];
      const box = fitInto(item, image.size());
      page.drawImage(image, { x: across(box.x), y: up(box.y + box.height), width: len(box.width), height: len(box.height) });
    }
    if (item.type === 'ellipse') page.drawEllipse({ x: across(item.cx), y: up(item.cy), xScale: len(item.rx), yScale: len(item.ry), borderWidth: len(item.line), borderColor: color });
    if (item.type === 'text') {
      const face = item.bold ? bold : regular, size = len(item.size);
      const shift = item.align === 'center' ? face.widthOfTextAtSize(item.value, size) / 2 : 0;
      page.drawText(item.value, { x: across(item.x) - shift, y: up(item.y), size, font: face, color });
    }
  }
  return new Blob([await pdf.save()], { type: 'application/pdf' });
}
