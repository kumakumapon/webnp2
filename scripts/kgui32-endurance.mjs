// Compare equal workloads only. Use disjoint groups of up to five cycles
// to tolerate transient GUI allocations between the CPU and desktop reads.
export function summarizeEndurance(samples) {
  if (samples.length < 5) throw new Error('Need at least five trim cycles');
  const width = Math.min(5, Math.floor(samples.length / 2));
  const growth = [];
  const result = { cycles: samples.length, width, growth };
  for (const key of ['pages', 'blocks', 'gap', 'closeMs']) {
    const values = samples.map(s => s[key]);
    if (!values.every(n => Number.isSafeInteger(n) && n >= 0)) throw new Error('Invalid ' + key);
    const first = Math.min(...values.slice(0, width));
    const last = Math.min(...values.slice(-width));
    const sorted = [...values].sort((a,b) => a-b);
    result[key] = { first, last, peak: sorted.at(-1), p95: sorted[Math.ceil(sorted.length * 0.95)-1] };
    if (key !== 'closeMs' && last > first) growth.push(key);
  }
  return result;
}
