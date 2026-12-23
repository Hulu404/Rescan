import wasmUrl from 'zxing-wasm/reader/zxing_reader.wasm?url';
import { renderRegion } from './image.js';

const MAX_CANVAS_SIDE = 4096;
const WASM_OVERRIDES = { locateFile: () => wasmUrl };
const READER_OPTIONS = {
  formats: ['DataMatrix', 'Code39'],
  textMode: 'Plain', // Keep GS separators instead of formatting GS1 fields as (01)…(21)…
};

function originalBox(position, scale) {
  const corners = Object.values(position);
  const xs = corners.map(point => point.x / scale);
  const ys = corners.map(point => point.y / scale);
  const x = Math.min(...xs);
  const y = Math.min(...ys);
  return { x, y, width: Math.max(...xs) - x, height: Math.max(...ys) - y };
}

/**
 * Read all codes at the first successful scale. Each box is an axis-aligned
 * rectangle in original bitmap pixels, measured from the top left.
 * @param {ImageBitmap} bitmap
 * @returns {Promise<Array<{format: 'DataMatrix'|'Code39', raw: string,
 *   box: {x: number, y: number, width: number, height: number}}>>}
 */
export async function readCodes(bitmap) {
  let reader;
  try {
    reader = await import('zxing-wasm/reader');
    await reader.prepareZXingModule({ overrides: WASM_OVERRIDES, fireImmediately: true });
  } catch (error) {
    reader?.purgeZXingModule();
    console.error('Failed to load ZXing WASM', error);
    return [];
  }

  const maxScale = MAX_CANVAS_SIDE / Math.max(bitmap.width, bitmap.height);
  for (const requested of [1, 2, 3]) {
    const scale = Math.min(requested, maxScale);
    const canvas = renderRegion(bitmap, { scale });
    const image = canvas.getContext('2d').getImageData(0, 0, canvas.width, canvas.height);
    const codes = await reader.readBarcodes(image, READER_OPTIONS);
    if (codes.length) {
      return codes.map(code => ({
        format: code.symbology,
        raw: code.text,
        box: originalBox(code.position, scale),
      }));
    }
    if (scale === maxScale) break;
  }
  return [];
}
