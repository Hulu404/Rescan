// Acceptance tests for the owner's rule of 16.12.2026: a model read from label text starts with a letter.
// Written by the orchestrator. Executors must not change this file.
import test from 'node:test';
import assert from 'node:assert/strict';
import { parseModelText } from '../shared/fields.js';

test('a model read from text must start with a Latin letter', () => {
  for (const text of ['#5Y60WF', '#6Y60WF', 'MODEL 12AB3', '#0NW0T2']) assert.equal(parseModelText(text), '', text);
});

test('models starting with a letter are still read, O/0 untouched', () => {
  assert.equal(parseModelText('#SY60WF'), 'SY60WF');
  assert.equal(parseModelText('#CNW0T2 |'), 'CNW0T2');
  assert.equal(parseModelText('#CNWOT2'), 'CNWOT2');
  assert.equal(parseModelText('MODEL ABX42'), 'ABX42');
});
