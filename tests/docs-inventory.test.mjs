import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, mkdirSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { spawn, spawnSync } from 'node:child_process';
import { once } from 'node:events';
import { setTimeout as delay } from 'node:timers/promises';

test('recovers an interrupted active inventory task', { timeout: 30000 }, async () => {
  const directory = mkdtempSync(join(tmpdir(), 'reponight-inventory-'));
  const home = join(directory, 'omega-home');
  const script = fileURLToPath(new URL('../examples/docs-inventory.mjs', import.meta.url));
  mkdirSync(home);
  const env = { ...process.env, OMEGA_HOME: home, REPONIGHT_TEST_PAUSE_MS: '30000' };
  const child = spawn(process.execPath, [script], {
    cwd: directory, env, stdio: ['ignore', 'pipe', 'pipe'],
  });
  const closed = once(child, 'close');
  let errors = '';
  child.stderr.on('data', (chunk) => { errors += chunk; });
  child.stdout.resume();
  try {
    const logPath = join(directory, 'runs/docs-inventory.log');
    let started = false;
    for (let attempt = 0; attempt < 150 && !started; attempt++) {
      try { started = readFileSync(logPath, 'utf8').includes('provider.started'); }
      catch (error) { if (error.code !== 'ENOENT') throw error; }
      if (!started) await delay(100);
    }
    assert.ok(started, `Provider did not start: ${errors}`);
    child.kill('SIGKILL');
    const [, signal] = await closed;
    assert.equal(signal, 'SIGKILL');
    await delay(1200);
    const resumed = spawnSync(process.execPath, [script], {
      cwd: directory, env: { ...env, REPONIGHT_TEST_PAUSE_MS: '0' }, encoding: 'utf8', timeout: 15000,
    });
    assert.equal(resumed.status, 0, resumed.stderr);
    const events = readFileSync(join(directory, 'runs/docs-inventory.log'), 'utf8')
      .trim().split('\n').map((line) => JSON.parse(line));
    const report = JSON.parse(readFileSync(join(directory, 'runs/docs-report.json'), 'utf8'));
    assert.equal(events.filter((e) => e.event === 'inventory.queued').length, 1);
    assert.equal(events.filter((e) => e.event === 'provider.started').length, 2);
    assert.equal(report.runId, events.find((e) => e.event === 'inventory.queued').id);
    assert.equal(report.documents.length, 2);
  } finally {
    if (child.exitCode === null && child.signalCode === null) child.kill('SIGKILL');
    await closed.catch(() => {});
    rmSync(directory, { recursive: true, force: true });
  }
});
