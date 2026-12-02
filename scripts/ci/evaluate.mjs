// Reconcile the selector with complete, recorded GitHub runs. Run in a full checkout.
import {execFileSync} from 'node:child_process';
import {readFileSync,writeFileSync,mkdtempSync,rmSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {parseArgs} from 'node:util';
import {changedScope} from './changed-docs.mjs';
import {listCases,policyId,selectedCases} from './plan.mjs';
import {checkCases} from './gate.mjs';

const {values,positionals} = parseArgs({allowPositionals:true, options:{
  repo:{type:'string',default:'kumakumapon/webnp2'}, out:{type:'string'}, observations:{type:'string'}, 'metrics-only':{type:'boolean'},
}});
if (!positionals.length || !positionals.every(id => /^\d+$/.test(id))) throw Error('Pass distinct Actions run IDs');
const unique = [...new Set(positionals)];
const api = 'repos/'+values.repo+'/actions/runs/';
const call = (command, args) => execFileSync(command,args,{encoding:'utf8',maxBuffer:24*1024*1024,timeout:120000}).trim();
const git = (...args) => call('git',args);
function request(endpoint) {
  let failure;
  for (let retry=0;retry<3;retry++) {
    const url = retry ? endpoint+(endpoint.includes('?') ? '&' : '?')+'ci_retry='+retry : endpoint;
    try { return JSON.parse(call('gh',['api','--cache','1h',url])); }
    catch (error) { failure = error; }
  }
  throw failure;
}
const seconds = (start,end) => (Date.parse(end)-Date.parse(start))/1000;

function historical(run,jobs) {
  const head = run.head_sha;
  const previous = git('rev-list','--first-parent','-1','--before='+run.created_at,'origin/master');
  const base = git('merge-base',previous,head);
  const scope = changedScope(base,head);
  const suite = JSON.parse(git('show',head+':scripts/ci/suites.json'));
  const ids = Object.entries(suite).flatMap(([name,item]) => Object.values(item.matrix)
    .reduce((names,options) => names.flatMap(prefix => options.map(value => prefix+'-'+value)),[name]));
  const browser = jobs.filter(j => /^E2E \(.+\)$/.test(j.name));
  const actual = new Map(browser.map(j => [j.name.slice(5,-1),j.conclusion]));
  const failed = browser.filter(j => j.conclusion === 'failure').map(j => j.name.slice(5,-1));
  const candidate = selectedCases(scope,ids);
  const complete = jobs.some(j => j.name==='build' && j.conclusion==='success')
    && ids.length === actual.size && ids.every(id => ['success','failure'].includes(actual.get(id)))
    && candidate.every(id => actual.has(id));
  return {run:run.id,attempt:1,scope,complete,failed,missed:failed.filter(id => !candidate.includes(id))};
}

function current(run,jobs) {
  const temp = mkdtempSync(join(tmpdir(),'webnp2-observation-'));
  try {
    let file;
    if (values.observations) {
      file = join(values.observations,run.id+'.json');
    } else {
      call('gh',['run','download',String(run.id),'-R',values.repo,'-n','ci-observation','-D',temp]);
      file = join(temp,'ci-observation.json');
    }
    const o = JSON.parse(readFileSync(file,'utf8'));
    const ids = listCases().map(c => c.id);
    const candidate = selectedCases(o.scope,ids);
    const {missing,unexpected,failed,missed} = checkCases({actual:ids,candidate},o.reports);
    const browsers = jobs.filter(j => j.name.startsWith('E2E group '));
    const complete = o.policy === policyId && o.run === run.id && o.attempt === 1
      && (run.event==='pull_request' || (run.event==='workflow_dispatch' && /^[a-f0-9]{40}$/.test(o.base)))
      && ['full','shadow'].includes(o.mode) && !missing.length && !unexpected.length
      && ['Host checks','build'].every(name => jobs.some(j => j.name===name && j.conclusion==='success'))
      && browsers.length > 0 && browsers.every(j => ['success','failure'].includes(j.conclusion));
    return {run:run.id,attempt:o.attempt,scope:o.scope,complete,failed,missed};
  } finally { rmSync(temp,{force:true,recursive:true}); }
}

const rows = [], runs = [];
for (const id of unique) {
  const run = request(api+id);
  if (run.status !== 'completed') throw Error('Run has not completed: '+id);
  // Compare the first attempt, including failures later repaired by a rerun.
  // Runner consumption covers all attempts during the reported wall time.
  const all = [];
  for (let page=1;;page++) {
    const data = request(api+id+'/jobs?filter=all&per_page=25&page='+page);
    all.push(...data.jobs);
    if (all.length >= data.total_count) break;
    if (!data.jobs.length) throw Error('Incomplete GitHub job response');
  }
  const jobs = all.filter(j => j.run_attempt === 1);
  const done = all.filter(j => j.started_at && j.completed_at && j.conclusion !== 'skipped');
  const first = done.find(j => ['Host checks','Host logic'].includes(j.name)) ?? done.find(j => j.name==='build') ?? done[0];
  const wall = seconds(run.created_at,run.updated_at);
  const runner = done.reduce((sum,j) => sum+seconds(j.started_at,j.completed_at),0)/60;
  rows.push({id,wall,runner,first:first ? seconds(run.created_at,first.completed_at) : null,retry:run.run_attempt>1});
  if (!values['metrics-only'] && (run.event==='pull_request' || (run.event==='workflow_dispatch' && jobs.some(j => j.name==='CI acceptance')))) {
    const entry = jobs.some(j => j.name==='CI acceptance') ? current(run,jobs) : historical(run,jobs);
    if (entry.complete) runs.push(entry);
    console.log(`run ${id}: ${entry.scope}, complete=${entry.complete}, failed=[${entry.failed}], missed=[${entry.missed}]`);
  }
}
if (values.out) writeFileSync(values.out,JSON.stringify({policy:policyId,runs},null,2)+'\n');
function quantile(numbers,fraction) {
  const array=numbers.filter(n=>Number.isFinite(n)).sort((a,b)=>a-b);
  if (!array.length) return null;
  if (fraction===0.5 && array.length%2===0) return (array[array.length/2-1]+array[array.length/2])/2;
  return array[Math.ceil(fraction*array.length)-1];
}
console.log(JSON.stringify({rows,medianWallSeconds:quantile(rows.map(r=>r.wall),.5),
  p95WallSeconds:quantile(rows.map(r=>r.wall),.95),medianFirstSeconds:quantile(rows.map(r=>r.first),.5),
  medianRunnerMinutes:quantile(rows.map(r=>r.runner),.5),
  retryRate:rows.filter(r=>r.retry).length/rows.length,completeComparisons:runs.length},null,2));
