import test from 'node:test';
import assert from 'node:assert/strict';
import { summarizeEndurance } from '../kgui32-endurance.mjs';

const samples = n => Array.from({length:n}, (_,i) => ({pages:24, blocks:11, gap:0, closeMs:100+i}));

test('isolate short heap spikes from persistent growth and report host latency', () => {
  const rows = samples(20);
  rows[17].pages += 52;
  rows[17].blocks += 2;
  const report = summarizeEndurance(rows);
  assert.deepEqual(report.growth, []);
  assert.equal(report.pages.peak, 76);
  assert.equal(report.closeMs.p95, 118);
  assert.equal(report.width, 5);
});

test('detect a page, allocation or extent regression independently', () => {
  for (const k of ['pages','blocks','gap']) {
    const rows = samples(5);
    rows[3][k]++;
    rows[4][k]++;
    assert.deepEqual(summarizeEndurance(rows).growth, [k]);
  }
  assert.throws(() => summarizeEndurance(samples(4)), /five/);
  const bad = samples(5);
  bad[2].blocks = -1;
  assert.throws(() => summarizeEndurance(bad), /blocks/);
});
