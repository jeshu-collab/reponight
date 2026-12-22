#!/usr/bin/env node
import { parseArgs } from 'node:util';
import { resolve, join } from 'node:path';
import { runShift } from '../src/orchestrator/night-shift.js';

const { values } = parseArgs({ options: {
  repo: { type: 'string' }, local: { type: 'string' }, model: { type: 'string', default: 'echo' },
  hours: { type: 'string', default: '6' }, interval: { type: 'string', default: '300' },
  'shift-id': { type: 'string' }, 'state-dir': { type: 'string', default: 'runs/reponight' },
  help: { type: 'boolean' },
} });
if (values.help) {
  console.log('Usage: node bin/night-shift.js [--repo owner/name | --local path] [--model provider:model] [--hours 6] [--interval 300] [--shift-id id] [--state-dir path]');
  process.exit(0);
}
try {
  if (values.repo && values.local) throw new Error('Choose either --repo or --local');
  const root = resolve(values['state-dir']);
  process.env.OMEGA_HOME ??= join(root, 'omega-home');
  const hours = Number(values.hours);
  const interval = Number(values.interval);
  if (!Number.isFinite(hours) || !Number.isFinite(interval)) throw new Error('Invalid timing');
  const config = {
    source: values.repo ? { kind: 'github', name: values.repo }
      : { kind: 'local', root: resolve(values.local ?? 'fixtures/demo-repo') },
    workflow: 'both', model: values.model, issue: null, tirion: false, checkout: null,
    test: false, sonarProject: null,
  };
  await runShift({ root, config, shiftId: values['shift-id'], hours, interval });
} catch (error) {
  console.error(error.message);
  process.exitCode = 1;
}
