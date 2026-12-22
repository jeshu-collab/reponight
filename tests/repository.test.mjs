import test from 'node:test';
import assert from 'node:assert/strict';
import { GitHubRepository, cleanPath } from '../src/integrations/repository.js';
import { exportedNames, signatures } from '../src/workflows/documentation/drift-detector.js';

test('GitHub adapter pins content reads and excludes pull requests from issues', async () => {
  const original = globalThis.fetch;
  const calls = [];
  globalThis.fetch = async url => {
    calls.push(String(url));
    const path = new URL(url).pathname;
    let data;
    if (path.endsWith('/commits/main')) data = { sha: 'abc123' };
    else if (path.endsWith('/contents/src/math.js')) {
      data = { type: 'file', size: 10, encoding: 'base64', content: Buffer.from('export const x = 1;').toString('base64') };
    } else if (path.endsWith('/issues')) {
      data = [{ number: 1, title: 'Example', labels: [], html_url: 'https://example.com/1' }, { number: 2, pull_request: {} }];
    } else data = { default_branch: 'main' };
    return { ok: true, json: async () => data };
  };
  try {
    const repo = new GitHubRepository('example/project');
    assert.equal((await repo.snapshot()).ref, 'abc123');
    assert.equal(await repo.read('src/math.js'), 'export const x = 1;');
    assert.ok(calls.some(url => url.includes('ref=abc123')));
    assert.equal((await repo.issues()).length, 1);
  } finally { globalThis.fetch = original; }
});

test('static checks recognize exported names and simple signatures', () => {
  const code = 'export function add(a, b) { return a + b; }\nexport const total = 2;';
  assert.deepEqual([...exportedNames(code)], ['add', 'total']);
  assert.equal(signatures(code).get('add'), 'add(a, b)');
  assert.throws(() => cleanPath('../outside.js'));
});
