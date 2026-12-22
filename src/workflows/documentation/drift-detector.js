import { posix } from 'node:path';
import { cleanPath } from '../../integrations/repository.js';

// Static checks cover named JavaScript imports and explicit signature annotations.
// Repository code is never executed by this detector.
export function exportedNames(source) {
  const names = new Set();
  for (const match of source.matchAll(/\bexport\s+(?:async\s+)?(?:function|class|const|let|var)\s+([\w$]+)/g)) names.add(match[1]);
  for (const match of source.matchAll(/\bexport\s*\{([^}]+)\}/g)) {
    for (const item of match[1].split(',')) {
      const parts = item.trim().split(/\s+as\s+/);
      if (parts[0]) names.add(parts.at(-1));
    }
  }
  return names;
}

export function signatures(source) {
  return new Map([...source.matchAll(/\bexport\s+(?:async\s+)?function\s+([\w$]+)\s*\(([^)]*)\)/g)]
    .map(m => [m[1], m[1] + '(' + m[2].split(',').map(p => p.trim()).filter(Boolean).join(', ') + ')']));
}

export async function detectDrift(repo, files) {
  const findings = [];
  const warnings = [];
  const cache = new Map();
  async function source(path) {
    if (!cache.has(path)) cache.set(path, await repo.read(path));
    return cache.get(path);
  }
  for (const path of files.filter(f => /\.md$/i.test(f)).slice(0, 25)) {
    let text;
    try { text = await repo.read(path); }
    catch (error) { warnings.push(path + ': ' + error.message); continue; }
    const lines = text.split('\n');
    for (let index = 0; index < lines.length; index++) {
      const line = lines[index];
      const imports = line.match(/^\s*import\s*\{([^}]+)\}\s*from\s*['"](\.[^'"]+)['"]/);
      const annotation = line.match(/<!--\s*reponight:signature\s+([^#\s]+)#([\w$]+\([^)]*\))\s*-->/);
      if (!imports && !annotation) continue;
      try {
        const target = imports
          ? cleanPath(posix.join(posix.dirname(path), imports[2]))
          : cleanPath(annotation[1]);
        const code = await source(target);
        if (imports) {
          const names = exportedNames(code);
          for (const item of imports[1].split(',')) {
            const name = item.trim().split(/\s+as\s+/)[0];
            if (name && !names.has(name)) findings.push({
              type: 'missing-export', path, line: index + 1, target, documented: name,
              suggestion: 'Update the example to use an exported name from ' + target,
            });
          }
        } else {
          const name = annotation[2].split('(')[0];
          const actual = signatures(code).get(name);
          const documented = annotation[2].replace(/,\s*/g, ', ').replace(/\(\s*/g, '(').replace(/\s*\)/g, ')');
          if (actual !== documented) findings.push({
            type: 'signature-mismatch', path, line: index + 1, target, documented,
            actual: actual ?? null, suggestion: actual ? 'Update the signature to ' + actual : 'Remove or correct the missing function reference',
          });
        }
      } catch (error) {
        warnings.push(path + ':' + (index + 1) + ': ' + error.message);
      }
    }
  }
  return { findings, warnings };
}
