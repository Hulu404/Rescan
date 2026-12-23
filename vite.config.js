import { defineConfig } from 'vite';
import { readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { dirname, join } from 'node:path';

const require = createRequire(import.meta.url);
const packageDir = name => dirname(require.resolve(`${name}/package.json`));
// Tesseract files for the blood section, served by this app instead of jsdelivr. Versions are pinned
// in package.json. The worker picks one core build by what the browser supports (LSTM only, OEM 1).
const OCR_FILES = {
  'ocr/worker.min.js': join(packageDir('tesseract.js'), 'dist/worker.min.js'),
  ...Object.fromEntries(['lstm', 'simd-lstm', 'relaxedsimd-lstm'].map(build => [`ocr/core/tesseract-core-${build}.wasm.js`, join(packageDir('tesseract.js-core'), `tesseract-core-${build}.wasm.js`)])),
  'ocr/rus/rus.traineddata.gz': join(packageDir('@tesseract.js-data/rus'), '4.0.0_best_int/rus.traineddata.gz'),
};
const TYPES = { '.js': 'text/javascript', '.gz': 'application/gzip' };

/** Serves OCR_FILES in development and writes them into dist on build. */
function localOcrFiles() {
  return {
    name: 'local-ocr-files',
    configureServer(server) {
      server.middlewares.use((req, res, next) => {
        const source = OCR_FILES[decodeURIComponent((req.url ?? '').split('?')[0]).slice(1)];
        if (!source) return next();
        res.setHeader('Content-Type', TYPES[source.slice(source.lastIndexOf('.'))]);
        res.end(readFileSync(source));
      });
    },
    generateBundle() {
      for (const [fileName, source] of Object.entries(OCR_FILES)) this.emitFile({ type: 'asset', fileName, source: readFileSync(source) });
    },
  };
}

export default defineConfig({ plugins: [localOcrFiles()], server: { proxy: { '/api': 'http://127.0.0.1:3001' } } });
