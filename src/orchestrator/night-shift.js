import { createHash, randomUUID } from 'node:crypto';
import { mkdir, readFile, writeFile, appendFile, rename } from 'node:fs/promises';
import { join } from 'node:path';
import { setTimeout as delay } from 'node:timers/promises';
import { GitHubRepository, LocalRepository, collectFiles } from '../integrations/repository.js';
import { runNight } from './night-manager.js';

async function fingerprint(source) {
  const repo = source.kind === 'github' ? new GitHubRepository(source.name) : new LocalRepository(source.root);
  const snapshot = await repo.snapshot();
  const hash = createHash('sha256').update(JSON.stringify(snapshot));
  hash.update(JSON.stringify(await repo.issues()));
  if (source.kind === 'local') {
    for (const path of await collectFiles(repo)) {
      if (!/\.(?:md|[cm]?[jt]s|json)$/i.test(path)) continue;
      try { hash.update(path).update(await repo.read(path)); }
      catch { hash.update(path + ':unavailable'); }
    }
  }
  return hash.digest('hex');
}

// A resumed shift starts a new uninterrupted measurement period.
export async function runShift({ root, config, shiftId = randomUUID(), hours = 6, interval = 300 }) {
  if (!/^[a-zA-Z0-9_-]{1,80}$/.test(shiftId)) throw new Error('Invalid shift ID');
  if (!(hours > 0) || !(interval > 0)) throw new Error('Hours and interval must be positive');
  const directory = join(root, 'shifts', shiftId);
  await mkdir(directory, { recursive: true });
  const stateFile = join(directory, 'state.json');
  let state;
  try { state = JSON.parse(await readFile(stateFile, 'utf8')); }
  catch (error) { if (error.code !== 'ENOENT') throw error; }
  if (state && JSON.stringify(state.config) !== JSON.stringify(config)) throw new Error('Shift configuration differs');
  async function save() {
    await writeFile(stateFile + '.tmp', JSON.stringify(state, null, 2));
    await rename(stateFile + '.tmp', stateFile);
  }
  async function log(event, details = {}) {
    const line = JSON.stringify({ time: new Date().toISOString(), shiftId, event, ...details });
    await appendFile(join(directory, 'shift.jsonl'), line + '\n');
    console.log(line);
  }
  if (state?.status === 'completed') return state;
  const previous = state;
  state = {
    config, status: 'running', startedAt: new Date().toISOString(),
    activeRunId: previous?.activeRunId ?? null, fingerprint: previous?.fingerprint ?? null,
    completedRuns: previous?.completedRuns ?? 0,
  };
  await save();
  await log(previous ? 'shift.resumed' : 'shift.started', { hours, interval });
  const started = Date.now();
  const duration = hours * 3600000;
  while (true) {
    const current = await fingerprint(config.source);
    if (state.activeRunId || current !== state.fingerprint) {
      state.activeRunId ??= randomUUID();
      await save();
      await log('run.started', { runId: state.activeRunId });
      const result = await runNight({ root, config, runId: state.activeRunId });
      if (Object.values(result.report.workflows).some(w => w.status === 'failed')) {
        throw new Error('A workflow failed; resume this shift after correcting the cause');
      }
      await log('run.completed', { runId: state.activeRunId });
      state.activeRunId = null;
      state.fingerprint = current;
      state.completedRuns++;
      await save();
    } else {
      await log('source.unchanged');
    }
    const remaining = duration - (Date.now() - started);
    if (remaining <= 0) break;
    await delay(Math.min(interval * 1000, remaining));
  }
  state.status = 'completed';
  state.endedAt = new Date().toISOString();
  state.elapsedMs = Date.now() - started;
  await save();
  await log('shift.completed', { elapsedMs: state.elapsedMs, completedRuns: state.completedRuns });
  return state;
}
