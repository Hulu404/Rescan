// Draws the tube stickers into a PDF in the browser, one page per sticker: patient data is not sent anywhere.
import serifUrl from '@expo-google-fonts/tinos/400Regular/Tinos_400Regular.ttf?url';
import serifBoldUrl from '@expo-google-fonts/tinos/700Bold/Tinos_700Bold.ttf?url';
import sansUrl from '@expo-google-fonts/arimo/400Regular/Arimo_400Regular.ttf?url';
import sansBoldUrl from '@expo-google-fonts/arimo/700Bold/Arimo_700Bold.ttf?url';
import { STICKER } from '../../shared/bloodStickers.js';

const MM = 72 / 25.4;

async function font(url) {
  const response = await fetch(url);
  if (!response.ok) throw new Error('Не удалось загрузить шрифт наклейки');
  return response.arrayBuffer();
}

/**
 * @param {object[]} stickers  result of layoutStickers
 * @returns {Promise<Blob>}
 */
export async function createStickersPdf(stickers) {
  const [{ PDFDocument, rgb }, { default: fontkit }, ...files] = await Promise.all([import('pdf-lib'), import('@pdf-lib/fontkit'), ...[serifUrl, serifBoldUrl, sansUrl, sansBoldUrl].map(font)]);
  const pdf = await PDFDocument.create();
  pdf.registerFontkit(fontkit);
  // Whole fonts, not subsets: fontkit's subsetting drops Cyrillic glyphs of these fonts.
  const [serif, serifBold, sans, sansBold] = await Promise.all(files.map(file => pdf.embedFont(file, { subset: false })));
  const faces = { serif: [serif, serifBold], sans: [sans, sansBold] };
  const color = rgb(0, 0, 0);
  for (const { items } of stickers) {
    const page = pdf.addPage([STICKER.width * MM, STICKER.height * MM]);
    // Millimetres from the top edge → PDF points from the bottom.
    const up = y => (STICKER.height - y) * MM;
    for (const item of items) {
      if (item.type === 'line') page.drawLine({ start: { x: item.x1 * MM, y: up(item.y) }, end: { x: item.x2 * MM, y: up(item.y) }, thickness: item.width * MM, color });
      else page.drawText(item.value, { x: item.x * MM, y: up(item.y), size: item.size * MM, font: faces[item.font][item.bold ? 1 : 0], color });
    }
  }
  return new Blob([await pdf.save()], { type: 'application/pdf' });
}
