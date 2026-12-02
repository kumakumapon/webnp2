import {existsSync, readdirSync, readFileSync, writeFileSync, appendFileSync} from 'node:fs';
import {pathToFileURL} from 'node:url';

export function checkCases(plan, reports) {
  const expected = new Set(plan.actual);
  const seen = new Set();
  const failed = [], unexpected = [];
  for (const report of reports) {
    if (!expected.has(report.id) || seen.has(report.id)) unexpected.push(report.id);
    seen.add(report.id);
    if (report.ok !== true) failed.push(report.id);
  }
  const missing = plan.actual.filter(id => !seen.has(id));
  const missed = failed.filter(id => !plan.candidate.includes(id));
  return {missing,unexpected,failed,missed};
}

if (process.argv[1] && pathToFileURL(process.argv[1]).href === import.meta.url) {
  const plan = JSON.parse(process.env.CI_PLAN || readFileSync('ci-plan.json','utf8'));
  const reports = existsSync('ci-results') ? readdirSync('ci-results').flatMap(file =>
    JSON.parse(readFileSync('ci-results/'+file,'utf8'))) : [];
  const result = checkCases(plan, reports);
  const prerequisites = process.env.HOST === 'success' && process.env.BUILD === 'success'
    && process.env.BROWSER === (plan.actual.length ? 'success' : 'skipped');
  const observation = {policy:plan.policy,scope:plan.scope,mode:plan.mode,base:plan.base,run:Number(process.env.GITHUB_RUN_ID),
    attempt:Number(process.env.GITHUB_RUN_ATTEMPT),sha:process.env.GITHUB_SHA,
    candidate:plan.candidate,reports,...result,prerequisites};
  writeFileSync('ci-observation.json', JSON.stringify(observation));
  const ok = prerequisites && !result.failed.length && !result.missing.length && !result.unexpected.length;
  appendFileSync(process.env.GITHUB_STEP_SUMMARY,
    `## CI acceptance\n\n${reports.length}/${plan.actual.length} case reports. Host ${process.env.HOST}, build ${process.env.BUILD}, browser ${process.env.BROWSER}.\n\nFailed: ${result.failed.join(', ') || 'none'}. Missing: ${result.missing.join(', ') || 'none'}. Unexpected/duplicate: ${result.unexpected.join(', ') || 'none'}. Outside candidate: ${result.missed.join(', ') || 'none'}.\n`);
  if (!ok) process.exitCode = 1;
}
