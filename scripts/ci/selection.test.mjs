import test from 'node:test';
import assert from 'node:assert/strict';
import {mkdtempSync, mkdirSync, rmSync, writeFileSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {execFileSync} from 'node:child_process';
import {changedScope} from './changed-docs.mjs';
import {makePlan,policyId} from './plan.mjs';
import {checkCases} from './gate.mjs';

test('full, shadow, accepted low-risk, force-full and manual choices schedule exact coverage', () => {
  const history = {policy:policyId,runs:Array.from({length:20},(_,i)=>({run:i+1,scope:'mcp',complete:true,missed:[]}))};
  const plan = makePlan('full','pull_request','',history);
  assert.equal(plan.actual.length,137);
  assert.deepEqual(plan.groups.flatMap(g=>g.cases).sort(),[...plan.actual].sort());
  assert.equal(plan.groups.length,36);
  assert.equal(makePlan('mcp','pull_request','',history).mode,'scoped');
  assert.equal(makePlan('mcp','pull_request','',{...history,runs:history.runs.slice(1)}).mode,'shadow');
  assert.equal(makePlan('help','pull_request','',history).mode,'shadow');
  assert.equal(makePlan('mcp','push','',history).mode,'full');
  assert.equal(makePlan('mcp','pull_request','',history,true).mode,'full');
  assert.deepEqual(makePlan('full','workflow_dispatch','help',history).actual,['help']);
  assert.throws(()=>makePlan('full','workflow_dispatch','unknown',history));
  history.runs[0].missed.push('browser');
  assert.equal(makePlan('mcp','pull_request','',history).mode,'shadow');
});

test('diff ignores only passive help wording and known MCP files', () => {
  const temp=mkdtempSync(join(tmpdir(),'webnp2-scope-'));
  const git=(...args)=>execFileSync('git',args,{cwd:temp,encoding:'utf8'}).trim();
  const save=(path,value)=>writeFileSync(join(temp,path),value);
  const commit=()=>{git('add','-A');git('-c','user.name=test','-c','user.email=test@example.invalid','commit','-qm','sample');return git('rev-parse','HEAD');};
  try {
    git('init','-q'); mkdirSync(join(temp,'public')); mkdirSync(join(temp,'mcp'));
    const html='<html><p>original</p><a href="/">Link</a><script>let x=1</script></html>';
    save('public/help.html',html); save('mcp/server.mjs','export {}');const base=commit();
    save('public/help.html',html.replace('original','other'));assert.equal(changedScope(base,commit(),temp),'help');
    save('public/help.html',html.replace('let x=1','let x=2'));assert.equal(changedScope(base,commit(),temp),'full');
    save('public/help.html',html.replace('href="/"','href="/other"'));assert.equal(changedScope(base,commit(),temp),'full');
    save('public/help.html',html);save('mcp/server.mjs','export const x=2');const mcp=commit();
    assert.equal(changedScope(base,mcp,temp),'mcp');
    save('mcp/package-lock.json','{}');assert.equal(changedScope(base,commit(),temp),'full');
    git('mv','mcp/server.mjs','mcp/bridge.mjs');assert.equal(changedScope(mcp,commit(),temp),'full');
    assert.equal(changedScope('0'.repeat(40),base,temp),'full');
  } finally {rmSync(temp,{recursive:true,force:true});}
});

test('acceptance catches missing, duplicate and unselected failures even on successful matrix metadata', () => {
  const plan={actual:['a','b','c'],candidate:['a']};
  assert.deepEqual(checkCases(plan,[{id:'a',ok:true},{id:'a',ok:true},{id:'b',ok:false}]),{
    unexpected:['a'],missing:['c'],failed:['b'],missed:['b']});
});
