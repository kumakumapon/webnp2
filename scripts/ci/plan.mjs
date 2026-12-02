import { readFileSync, appendFileSync, writeFileSync } from 'node:fs';
import {createHash} from 'node:crypto';
import {changedScope} from './changed-docs.mjs';
import { pathToFileURL } from 'node:url';
const suites = JSON.parse(readFileSync(new URL('./suites.json', import.meta.url), 'utf8'));
export function listCases() {
  return Object.entries(suites).flatMap(([name, suite]) => {
    let combinations = [{}];
    for (const [key, values] of Object.entries(suite.matrix)) {
      combinations = combinations.flatMap(current => values.map(value => ({ ...current, [key]: value })));
    }
    return combinations.map(values => {
      const expand = word => word.replace(/\{(\w+)\}/g, (_, key) => values[key]);
      return {
        id: [name, ...Object.values(values)].join('-'), timeout: suite.timeout, base: suite.base,
        directories: suite.directories ?? [],
        commands: suite.commands.map(command => ({ argv: command.argv.map(expand), env: command.env ?? {} })),
      };
    });
  });
}

const seconds = JSON.parse(readFileSync(new URL('./case-seconds.json', import.meta.url), 'utf8'));
const policy = createHash('sha256');
for (const file of ['plan.mjs', 'changed-docs.mjs', 'help-structure.py', 'suites.json']) {
  policy.update(readFileSync(new URL(file, import.meta.url)));
}
export const policyId = policy.digest('hex');

export function selectedCases(scope, ids) {
  if (scope === 'docs' || scope === 'mcp') return [];
  if (scope === 'help') return ['help'];
  return ids;
}

export function qualified(scope, evidence) {
  if (evidence.policy !== policyId || !['help','mcp'].includes(scope)) return false;
  const samples = evidence.runs;
  return Array.isArray(samples) && new Set(samples.map(sample => sample.run)).size >= 20
    && samples.some(sample => sample.scope === scope)
    && samples.every(sample => sample.complete && !sample.missed.length);
}

export function schedule(ids, workers = 36) {
  const ranked = [...ids].sort((a,b) => (seconds[b] ?? 120) - (seconds[a] ?? 120) || a.localeCompare(b));
  const groups = Array.from({length:Math.min(workers, ids.length)}, (_, i) => ({
    shard: String(i + 1).padStart(2, '0'), cases: [], seconds: 0,
  }));
  for (const id of ranked) {
    const next = groups.reduce((a,b) => a.seconds <= b.seconds ? a : b);
    next.cases.push(id);
    next.seconds += seconds[id] ?? 120;
  }
  return groups;
}

export function makePlan(scope, event, requested, evidence, forceFull = false) {
  const ids = listCases().map(c => c.id);
  const candidate = selectedCases(scope, ids);
  let mode = 'full', actual = ids;
  if (event === 'workflow_dispatch' && requested) {
    if (!ids.includes(requested)) throw Error('Unknown E2E case: ' + requested);
    mode = 'single'; actual = [requested];
  } else if (!forceFull && scope === 'docs' && event !== 'workflow_dispatch') {
    mode = 'docs'; actual = [];
  } else if (!forceFull && event === 'pull_request' && ['help','mcp'].includes(scope)) {
    mode = qualified(scope, evidence) ? 'scoped' : 'shadow';
    if (mode === 'scoped') actual = candidate;
  }
  return {policy:policyId, scope, mode, candidate, actual, omitted:ids.filter(id => !actual.includes(id)), groups:schedule(actual)};
}

if (process.argv[1] && pathToFileURL(process.argv[1]).href === import.meta.url) {
  const scope = changedScope(process.env.DIFF_BASE, process.env.DIFF_HEAD);
  const evidence = JSON.parse(readFileSync(new URL('./scope-evidence.json', import.meta.url), 'utf8'));
  const plan = makePlan(scope, process.env.GITHUB_EVENT_NAME, process.env.CASE, evidence, process.env.FORCE_FULL === 'true');
  if (process.env.GITHUB_OUTPUT) {
    writeFileSync('ci-plan.json', JSON.stringify({...plan, base:process.env.DIFF_BASE || null}));
    const include = plan.groups.map(({shard, cases}) => ({shard, cases}));
    appendFileSync(process.env.GITHUB_OUTPUT, `matrix=${JSON.stringify({include})}\nrunnable=${!!include.length}\n`);
    appendFileSync(process.env.GITHUB_STEP_SUMMARY, `## CI plan\n\nScope **${scope}**, mode **${plan.mode}**. Scheduled ${plan.actual.length} cases in ${plan.groups.length} groups.\n\nCandidate: ${plan.candidate.join(', ') || 'host checks only'}.\n\nExecuted plan: ${plan.actual.join(', ') || 'host and distribution checks'}.\n\nOmitted: ${plan.omitted.join(', ') || 'none'}.\n`);
  } else {
    console.log(JSON.stringify(plan));
  }
}
