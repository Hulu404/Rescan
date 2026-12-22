// Dev-only page module for tools/card-eval.mjs: the real card reader with the real worker.
import { recognizeCard } from '/src/blood/recognizeCard.js';
import { createCardWorker } from '/src/blood/cardWorker.js';
window.cardLab = { recognizeCard, createCardWorker, ready: true };
