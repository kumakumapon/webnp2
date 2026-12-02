import {fileURLToPath} from 'node:url';
import {execFileSync} from 'node:child_process';

export function documentationOnly(paths) {
  return paths.length > 0 && paths.every(path =>
    /^(?:README(?:\.ja)?\.md|docs\/.+\.md)$/.test(path));
}

/** A deleted path, a rename or an unavailable comparison uses the full matrix. */
export function changedScope(base, head, cwd = process.cwd()) {
  if (![base, head].every(sha => /^[0-9a-f]{40}$/.test(sha) && !/^0+$/.test(sha))) return 'full';
  try {
    execFileSync('git',['merge-base','--is-ancestor',base,head],{cwd,stdio:'ignore'});
    const fields = execFileSync('git', ['diff', '--no-renames', '--name-status', '-z', base, head],
      {encoding:'utf8',cwd}).split('\0');
    fields.pop();
    const paths = [];
    for (let i = 0; i < fields.length; i += 2) {
      if (!['A', 'M'].includes(fields[i])) return 'full';
      paths.push(fields[i+1]);
    }
    if (documentationOnly(paths)) return 'docs';
    const code = paths.filter(path => !documentationOnly([path]));
    if (code.length && code.every(path => /^mcp\/(?:README\.md|server\.mjs|bridge\.mjs|test\/[^/]+\.test\.mjs)$/.test(path))) return 'mcp';
    if (code.length === 1 && code[0] === 'public/help.html') {
      execFileSync('python3', [fileURLToPath(new URL('./help-structure.py',import.meta.url)), base, head], {stdio:'ignore',cwd});
      return 'help';
    }
  } catch { /* Missing objects, malformed HTML input and unknown histories use full coverage. */ }
  return 'full';
}
