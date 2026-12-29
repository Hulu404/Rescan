// Draws the tube stickers into a PDF in the browser, one page per sticker: patient data is not sent anywhere.
import regularUrl from '@expo-google-fonts/tinos/400Regular/Tinos_400Regular.ttf?url';
import boldUrl from '@expo-google-fonts/tinos/700Bold/Tinos_700Bold.ttf?url';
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
  const [{ PDFDocument, rgb }, { default: fontkit }, regularBytes, boldBytes] = await Promise.all([import('pdf-lib'), import('@pdf-lib/fontkit'), font(regularUrl), font(boldUrl)]);
  const pdf = await PDFDocument.create();
  pdf.registerFontkit(fontkit);
  // Whole fonts, not subsets: fontkit's subsetting drops Cyrillic glyphs of this font.
  const regular = await pdf.embedFont(regularBytes, { subset: false });
  const bold = await pdf.embedFont(boldBytes, { subset: false });
  for (const { items } of stickers) {
    const page = pdf.addPage([STICKER.width * MM, STICKER.height * MM]);
    // Millimetres from the top edge → PDF points from the bottom.
    for (const item of items) page.drawText(item.value, { x: item.x * MM, y: (STICKER.height - item.y) * MM, size: item.size * MM, font: item.bold ? bold : regular, color: rgb(0, 0, 0) });
  }
  return new Blob([await pdf.save()], { type: 'application/pdf' });
}
