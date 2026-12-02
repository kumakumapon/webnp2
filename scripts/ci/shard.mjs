// A fresh verifier/server process and result directory for each case.
import {spawnSync} from 'node:child_process';
import {mkdirSync, readdirSync, renameSync, writeFileSync} from 'node:fs';
import {join} from 'node:path';
import {listCases} from './plan.mjs';

if (process.env.GITHUB_ACTIONS !== 'true') throw Error('E2E groups run only in Actions');
const [shard, ...ids] = process.argv.slice(2);
const known = new Map(listCases().map(item => [item.id,item]));
if (!/^\d{2}$/.test(shard) || !ids.length || new Set(ids).size !== ids.length || ids.some(id => !known.has(id))) {
  throw Error('Invalid E2E group');
}
const reports = [];
mkdirSync('ci-results', {recursive:true});
for (const id of ids) {
  const dest = join('ci-diagnostics', id);
  mkdirSync(dest, {recursive:true});
  mkdirSync('test-results', {recursive:true});
  console.log(`::group::${id}`);
  const started = Date.now();
  const run = spawnSync('timeout', ['--kill-after=15s', known.get(id).timeout + 'm', process.execPath, 'scripts/ci/e2e.mjs', id], {stdio:'inherit'});
  console.log('::endgroup::');
  for (const entry of readdirSync('test-results')) {
    if (entry !== 'practical32-sdk') renameSync(join('test-results', entry), join(dest, entry));
  }
  const ok = run.status === 0;
  reports.push({id, ok, seconds:Math.round((Date.now() - started)/1000)});
  // Keep completed cases available if the runner is interrupted later.
  writeFileSync(`ci-results/${shard}.json`, JSON.stringify(reports));
  if (!ok) {
    console.error(`::error::${id} failed (exit ${run.status}, signal ${run.signal})`);
    process.exitCode = 1;
  }
}
