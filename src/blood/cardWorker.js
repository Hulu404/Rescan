// The tesseract.js worker that reads the first page of the card. Shared by the blood section and
// the evaluation page (tools/card-lab.html), so the evaluation measures what employees run.
// Worker, engine and Russian model (4.0.0_best_int) come from this app's own server (/ocr/, see
// vite.config.js), not from a CDN. They are fetched on the first reading, only in the blood section.
import { createWorker } from 'tesseract.js';

const local = path => new URL(path, window.location.origin).href;

/**
 * @param {(event:{status:string, progress:number})=>void} [logger]
 * @returns {Promise<object>} tesseract.js worker for Russian, LSTM engine
 */
export function createCardWorker(logger) {
  return createWorker('rus', 1, {
    workerPath: local('/ocr/worker.min.js'),
    corePath: local('/ocr/core'),
    langPath: local('/ocr/rus'),
    workerBlobURL: false,
    ...(logger ? { logger } : {}),
  });
}
