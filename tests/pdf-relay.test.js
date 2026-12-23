// One-time hand-over of the blood form PDF: memory only, expiry, a few downloads, a cap.
import test from 'node:test';
import assert from 'node:assert/strict';
import { createPdfRelay, isPdf, PDF_MAX_FETCHES, PDF_MAX_FILES, PDF_MAX_PER_OWNER, PDF_TTL_MS, RelayFullError } from '../server/pdfRelay.js';

const PDF = Buffer.from('%PDF-1.7\n%test\n');
const clock = (start = 1_000_000) => { let time = start; return { now: () => time, advance: ms => { time += ms; } }; };

test('a stored PDF comes back by its token with its name', () => {
  const relay = createPdfRelay({ sweepEvery: 0 });
  const token = relay.put(PDF, 'blank.pdf');
  assert.match(token, /^[A-Za-z0-9_-]{43}$/);
  assert.deepEqual(relay.take(token), { buffer: PDF, fileName: 'blank.pdf' });
});

test('tokens are random and do not repeat', () => {
  const relay = createPdfRelay({ sweepEvery: 0 });
  assert.notEqual(relay.put(PDF, 'a.pdf'), relay.put(PDF, 'b.pdf'));
});

test('the file is gone after the allowed number of downloads', () => {
  const relay = createPdfRelay({ sweepEvery: 0 });
  const token = relay.put(PDF, 'blank.pdf');
  for (let i = 0; i < PDF_MAX_FETCHES; i += 1) assert.ok(relay.take(token));
  assert.equal(relay.take(token), null);
  assert.equal(relay.size(), 0);
});

test('a HEAD look does not use up a download', () => {
  const relay = createPdfRelay({ sweepEvery: 0 });
  const token = relay.put(PDF, 'blank.pdf');
  for (let i = 0; i < 10; i += 1) assert.ok(relay.take(token, { count: false }));
  for (let i = 0; i < PDF_MAX_FETCHES; i += 1) assert.ok(relay.take(token));
  assert.equal(relay.take(token), null);
});

test('the file expires after the time to live', () => {
  const time = clock();
  const relay = createPdfRelay({ now: time.now, sweepEvery: 0 });
  const token = relay.put(PDF, 'blank.pdf');
  time.advance(PDF_TTL_MS - 1);
  assert.ok(relay.take(token, { count: false }));
  time.advance(1);
  assert.equal(relay.take(token), null);
  assert.equal(relay.size(), 0);
});

test('unknown and malformed tokens give nothing', () => {
  const relay = createPdfRelay({ sweepEvery: 0 });
  relay.put(PDF, 'blank.pdf');
  for (const token of ['', 'x', '../etc/passwd', 'A'.repeat(43), undefined, null]) assert.equal(relay.take(token), null);
});

test('the relay refuses new files when full, and takes them again once old ones expire', () => {
  const time = clock();
  const relay = createPdfRelay({ now: time.now, sweepEvery: 0 });
  for (let i = 0; i < PDF_MAX_FILES; i += 1) relay.put(PDF, 'blank.pdf', `owner-${i}`);
  assert.throws(() => relay.put(PDF, 'blank.pdf'), RelayFullError);
  time.advance(PDF_TTL_MS);
  assert.doesNotThrow(() => relay.put(PDF, 'blank.pdf'));
});

test('only the PDF signature counts as a PDF', () => {
  assert.equal(isPdf(PDF), true);
  assert.equal(isPdf(Buffer.from('<html>%PDF-')), false);
  assert.equal(isPdf(Buffer.from('%PDF')), false);
  assert.equal(isPdf('%PDF-1.7 as a string'), false);
  assert.equal(isPdf({}), false);
});

test('one employee keeps only their newest links: a new upload replaces their oldest, others are untouched', () => {
  const relay = createPdfRelay({ sweepEvery: 0 });
  const other = relay.put(PDF, 'other.pdf', 'someone-else');
  const mine = Array.from({ length: PDF_MAX_PER_OWNER + 2 }, (_, i) => relay.put(PDF, `mine-${i}.pdf`, 'busy-employee'));
  assert.equal(relay.take(mine[0], { count: false }), null);
  assert.equal(relay.take(mine[1], { count: false }), null);
  for (const token of mine.slice(2)) assert.ok(relay.take(token, { count: false }));
  assert.ok(relay.take(other, { count: false }));
  assert.equal(relay.size(), PDF_MAX_PER_OWNER + 1);
});

test('one employee cannot fill the relay and lock others out', () => {
  const relay = createPdfRelay({ sweepEvery: 0 });
  for (let i = 0; i < PDF_MAX_FILES * 2; i += 1) relay.put(PDF, 'junk.pdf', 'busy-employee');
  assert.doesNotThrow(() => relay.put(PDF, 'blank.pdf', 'someone-else'));
});
