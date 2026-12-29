// Hand-over of a finished tube stickers PDF to Telegram's native downloader (WebApp.downloadFile).
// Telegram accepts only an HTTPS URL, so the phone uploads the PDF and gets a one-time link.
// The file lives only in this process's memory: never on disk, in the database or in logs,
// and it is gone after PDF_TTL_MS or PDF_MAX_FETCHES downloads, whichever comes first.
import { randomBytes } from 'node:crypto';

export const PDF_TTL_MS = 5 * 60 * 1000;
export const PDF_MAX_BYTES = 3 * 1024 * 1024;
// Telegram clients may fetch a file more than once (a retry, a range request): a few downloads are allowed.
export const PDF_MAX_FETCHES = 3;
// Caps the memory one burst of uploads can take: PDF_MAX_FILES × PDF_MAX_BYTES.
export const PDF_MAX_FILES = 20;
// One employee holds at most this many links: a new upload replaces their oldest, so nobody can fill the relay for others.
export const PDF_MAX_PER_OWNER = 3;
const SWEEP_MS = 30 * 1000;
const TOKEN = /^[A-Za-z0-9_-]{43}$/;

/** A PDF starts with the "%PDF-" signature. */
export function isPdf(buffer) {
  return Buffer.isBuffer(buffer) && buffer.length > 5 && buffer.subarray(0, 5).toString('latin1') === '%PDF-';
}

export class RelayFullError extends Error {
  constructor() { super('Сервер занят. Повторите через минуту'); this.status = 503; }
}

/**
 * @param {{now?: () => number, sweepEvery?: number}} [options] sweepEvery = 0 turns the timer off (tests)
 */
export function createPdfRelay({ now = Date.now, sweepEvery = SWEEP_MS } = {}) {
  const files = new Map();
  const sweep = () => { const time = now(); for (const [token, file] of files) if (file.expires <= time) files.delete(token); };
  // Expired files are removed even when nobody asks for them; the timer does not keep the process alive.
  if (sweepEvery > 0) setInterval(sweep, sweepEvery).unref();

  return {
    /** @returns {string} token, 43 URL-safe characters */
    put(buffer, fileName, owner) {
      sweep();
      // Map keeps insertion order, so the first ones found are the owner's oldest.
      const own = [...files].filter(([, file]) => file.owner === owner).map(([token]) => token);
      own.slice(0, Math.max(0, own.length - PDF_MAX_PER_OWNER + 1)).forEach(token => files.delete(token));
      if (files.size >= PDF_MAX_FILES) throw new RelayFullError();
      const token = randomBytes(32).toString('base64url');
      files.set(token, { buffer, fileName, owner, expires: now() + PDF_TTL_MS, fetches: 0 });
      return token;
    },
    /**
     * @param {{count?: boolean}} [options] count = false for HEAD: looking does not use up a download
     * @returns {{buffer: Buffer, fileName: string} | null}
     */
    take(token, { count = true } = {}) {
      sweep();
      if (!TOKEN.test(String(token ?? ''))) return null;
      const file = files.get(token);
      if (!file) return null;
      if (count) {
        const fetches = file.fetches + 1;
        if (fetches >= PDF_MAX_FETCHES) files.delete(token);
        else files.set(token, { ...file, fetches });
      }
      return { buffer: file.buffer, fileName: file.fileName };
    },
    size() { sweep(); return files.size; },
  };
}
