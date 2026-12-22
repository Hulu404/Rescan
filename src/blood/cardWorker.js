// The tesseract.js worker that reads the first page of the card. Shared by the blood section and
// the evaluation page (tools/card-lab.html), so the evaluation measures what employees run.
import { createWorker } from 'tesseract.js';

/**
 * @param {(event:{status:string, progress:number})=>void} [logger]
 * @returns {Promise<object>} tesseract.js worker for Russian, LSTM engine
 */
export function createCardWorker(logger) {
  return createWorker('rus', 1, logger ? { logger } : {});
}
