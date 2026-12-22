#!/usr/bin/env node
import { parseArgs } from 'node:util';
import { resolve, join } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { mkdirSync } from 'node:fs';
import { runNight } from '../src/orchestrator/night-manager.js';

const { values } = parseArgs({ options: {
  repo: { type: 'string' }, local: { type: 'string' },
  workflow: { type: 'string', default: 'both' }, model: { type: 'string', default: 'echo' },
  issue: { type: 'string' }, tirion: { type: 'boolean', default: false },
  checkout: { type: 'string' }, test: { type: 'boolean', default: false },
  'sonar-project': { type: 'string' }, resume: { type: 'string' },
  'state-dir': { type: 'string', default: 'runs/reponight' }, help: { type: 'boolean' },
} });
if (values.help) {
  console.log('Usage: npm start -- [--repo owner/name | --local path] [--workflow both|contribution|documentation] [--model provider:model] [--issue number --tirion --checkout path --test] [--sonar-project key] [--resume id] [--state-dir path]');
  process.exit(0);
}

try {
  const root = resolve(values['state-dir']);
  mkdirSync(root, { recursive: true });
  process.env.OMEGA_HOME ??= join(root, 'omega-home');
  let config;
  if (values.resume) {
    if (!/^[a-zA-Z0-9_-]{1,80}$/.test(values.resume)) throw new Error('Invalid run ID');
    const db = new DatabaseSync(join(root, 'state.sqlite'));
    const row = db.prepare('SELECT config FROM runs WHERE id = ?').get(values.resume);
    db.close();
    if (!row) throw new Error('Run ID not found');
    config = JSON.parse(row.config);
  } else {
    if (values.repo && values.local) throw new Error('Choose either --repo or --local');
    if (!['both', 'contribution', 'documentation'].includes(values.workflow)) throw new Error('Invalid workflow');
    if (values.issue && !/^[1-9]\d*$/.test(values.issue)) throw new Error('Invalid issue number');
    if (values.tirion && !values.checkout) throw new Error('--tirion requires --checkout');
    if (values.test && !values.tirion) throw new Error('--test requires --tirion');
    config = {
      source: values.repo ? { kind: 'github', name: values.repo }
        : { kind: 'local', root: resolve(values.local ?? 'fixtures/demo-repo') },
      workflow: values.workflow, model: values.model,
      issue: values.issue ? Number(values.issue) : null,
      tirion: values.tirion, checkout: values.checkout ? resolve(values.checkout) : null,
      test: values.test, sonarProject: values['sonar-project'] ?? null,
    };
  }
  const result = await runNight({ root, config, runId: values.resume });
  console.log(JSON.stringify({ runId: result.report.runId, reports: result.paths,
    workflows: Object.fromEntries(Object.entries(result.report.workflows).map(([name, w]) => [name, w.status])),
  }, null, 2));
  if (Object.values(result.report.workflows).some(w => w.status === 'failed')) process.exitCode = 1;
} catch (error) {
  console.error(error.message);
  process.exitCode = 1;
}
