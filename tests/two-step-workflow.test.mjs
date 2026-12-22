import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, mkdirSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { spawnSync } from 'node:child_process';

test('resumes after interruption without repeating the first step', () => {
  const directory = mkdtempSync(join(tmpdir(), 'reponight-test-'));
  const home = join(directory, 'omega-home');
  const script = fileURLToPath(new URL('../examples/two-step-workflow.mjs', import.meta.url));
  mkdirSync(home);
  const run = (...args) => spawnSync(process.execPath, [script, ...args], {
    cwd: directory,
    env: { ...process.env, OMEGA_HOME: home },
    encoding: 'utf8',
  });
  try {
    const interrupted = run('--stop-after-first');
    assert.equal(interrupted.signal, 'SIGKILL', interrupted.stderr);
    const resumed = run();
    assert.equal(resumed.status, 0, resumed.stderr);
    const events = readFileSync(join(directory, 'runs/two-step-workflow.log'), 'utf8')
      .trim().split('\n').map((line) => JSON.parse(line));
    assert.equal(events.filter((e) => e.event === 'step.completed' && e.step === 'prepare').length, 1);
    assert.ok(events.some((e) => e.event === 'step.reused' && e.step === 'prepare'));
    assert.ok(events.some((e) => e.event === 'workflow.finished'));
  } finally {
    rmSync(directory, { recursive: true, force: true });
  }
});
