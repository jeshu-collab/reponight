import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, cp, readFile, writeFile, rm, mkdir, chmod } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { runNight } from '../src/orchestrator/night-manager.js';
import { runShift } from '../src/orchestrator/night-shift.js';
import { command } from '../src/integrations/tirion.js';

const fixture = resolve('fixtures/demo-repo');
function config(root) {
  return { source: { kind: 'local', root }, workflow: 'both', model: 'echo', issue: null,
    tirion: false, checkout: null, test: false, sonarProject: null };
}
async function setup(t) {
  const directory = await mkdtemp(join(tmpdir(), 'reponight-app-'));
  const oldHome = process.env.OMEGA_HOME;
  process.env.OMEGA_HOME = join(directory, 'omega-home');
  t.after(async () => {
    if (oldHome === undefined) delete process.env.OMEGA_HOME;
    else process.env.OMEGA_HOME = oldHome;
    await rm(directory, { recursive: true, force: true });
  });
  const source = join(directory, 'project');
  await cp(fixture, source, { recursive: true });
  return { directory, source, root: join(directory, 'state') };
}

test('independent workflows recover from a failed contribution stage', async t => {
  const { source, root } = await setup(t);
  const issues = join(source, 'reponight-issues.json');
  const original = await readFile(issues, 'utf8');
  await writeFile(issues, '{invalid');
  const first = await runNight({ root, config: config(source), runId: 'recovery-test' });
  assert.equal(first.report.workflows.contribution.status, 'failed');
  assert.equal(first.report.workflows.documentation.status, 'succeeded');
  assert.deepEqual(first.report.workflows.documentation.result.findings.map(f => f.type),
    ['missing-export', 'signature-mismatch']);
  await writeFile(issues, original);
  const resumed = await runNight({ root, config: config(source), runId: 'recovery-test' });
  assert.equal(resumed.report.workflows.contribution.status, 'succeeded');
  const log = await readFile(join(root, 'recovery-test', 'documentation.jsonl'), 'utf8');
  assert.ok(log.includes('"event":"stage.reused"'));
});

test('Tirion adapter confines a simulated change to a separate worktree', async t => {
  const { directory, source, root } = await setup(t);
  await command('git', ['init', '-b', 'main'], source);
  await command('git', ['add', '.'], source);
  await command('git', ['-c', 'user.name=Fixture', '-c', 'user.email=fixture@example.invalid', 'commit', '-m', 'Fixture'], source);
  const tools = join(directory, 'bin');
  await mkdir(tools);
  const fake = join(tools, 'tirion');
  await writeFile(fake, [
    '#!/usr/bin/python3',
    'import json',
    'from pathlib import Path',
    "path = Path('README.md')",
    "text = path.read_text().replace('add, subtract', 'add').replace('add(a, b, c)', 'add(a, b)')",
    'path.write_text(text)',
    "print(json.dumps({'outcome': {'status': 'completed'}, 'final_text': 'Updated documentation'}))",
  ].join('\n'));
  await chmod(fake, 0o755);
  const oldPath = process.env.PATH;
  process.env.PATH = tools + ':' + oldPath;
  try {
    const options = { ...config(source), workflow: 'documentation', tirion: true, checkout: source };
    const result = await runNight({ root, config: options, runId: 'worktree-test' });
    const workflow = result.report.workflows.documentation;
    assert.equal(workflow.status, 'succeeded', workflow.error);
    assert.equal(workflow.result.validation.findings.length, 0);
    assert.ok((await readFile(join(source, 'README.md'), 'utf8')).includes('subtract'));
    assert.ok(!(await readFile(join(workflow.result.proposal.directory, 'README.md'), 'utf8')).includes('subtract'));
  } finally { process.env.PATH = oldPath; }
});

test('short shift records real elapsed time and completes', async t => {
  const { source, root } = await setup(t);
  const state = await runShift({ root, config: config(source), shiftId: 'short-test', hours: 0.0001, interval: 0.1 });
  assert.equal(state.status, 'completed');
  assert.equal(state.completedRuns, 1);
  assert.ok(state.elapsedMs >= 360);
});

test('contribution proposals run tests in an isolated worktree', async t => {
  const { directory, source, root } = await setup(t);
  await writeFile(join(source, 'package.json'), JSON.stringify({
    private: true, type: 'module', scripts: { test: 'node --test' },
  }));
  await mkdir(join(source, 'tests'));
  await writeFile(join(source, 'tests', 'clamp.test.js'), [
    "import test from 'node:test';",
    "import assert from 'node:assert/strict';",
    "import { clamp } from '../src/math.js';",
    "test('clamp bounds a value', () => assert.equal(clamp(8, 1, 5), 5));",
  ].join('\n'));
  await writeFile(join(source, 'reponight-issues.json'), JSON.stringify([{
    number: 1, title: 'Add clamp to src/math.js', body: 'Export clamp from src/math.js.',
  }]));
  await command('git', ['init', '-b', 'main'], source);
  await command('git', ['add', '.'], source);
  await command('git', ['-c', 'user.name=Fixture', '-c', 'user.email=fixture@example.invalid', 'commit', '-m', 'Fixture'], source);
  const tools = join(directory, 'bin');
  await mkdir(tools);
  const fake = join(tools, 'tirion');
  await writeFile(fake, [
    '#!/usr/bin/python3',
    'import json',
    'from pathlib import Path',
    "path = Path('src/math.js')",
    "path.write_text(path.read_text() + '\\nexport function clamp(value, min, max) { return Math.min(Math.max(value, min), max); }\\n')",
    "print(json.dumps({'outcome': {'status': 'completed'}, 'final_text': 'Added clamp'}))",
  ].join('\n'));
  await chmod(fake, 0o755);
  const oldPath = process.env.PATH;
  process.env.PATH = tools + ':' + oldPath;
  try {
    const options = { ...config(source), workflow: 'contribution', issue: 1, tirion: true, checkout: source, test: true };
    const result = await runNight({ root, config: options, runId: 'contribution-test' });
    const workflow = result.report.workflows.contribution;
    assert.equal(workflow.status, 'succeeded', workflow.error);
    assert.equal(workflow.result.proposal.tests.status, 'PASSED');
    assert.ok(!(await readFile(join(source, 'src', 'math.js'), 'utf8')).includes('function clamp'));
    assert.ok((await readFile(join(workflow.result.proposal.directory, 'src', 'math.js'), 'utf8')).includes('function clamp'));
  } finally { process.env.PATH = oldPath; }
});
