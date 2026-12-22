import { mkdir } from 'node:fs/promises';
import { join, resolve } from 'node:path';
import { Checkpoints } from '../storage/checkpoints.js';
import { LocalRepository, GitHubRepository, collectFiles } from '../integrations/repository.js';
import { OmegaAgents } from '../integrations/omega.js';
import { qualityGate } from '../integrations/sonar.js';
import { command } from '../integrations/tirion.js';
import { contributionWorkflow } from '../workflows/contribution/workflow.js';
import { documentationWorkflow } from '../workflows/documentation/workflow.js';
import { writeReport } from '../reports/morning-report.js';

export const workflows = {
  contribution: contributionWorkflow,
  documentation: documentationWorkflow,
};

export async function runNight({ root, config, runId }) {
  const state = new Checkpoints(root);
  try {
    runId = state.openRun(runId, config);
    const directory = join(resolve(root), runId);
    await mkdir(directory, { recursive: true });
    const repo = config.source.kind === 'github'
      ? new GitHubRepository(config.source.name) : new LocalRepository(config.source.root);
    const managerId = state.workflow(runId, 'manager');
    const snapshot = await state.stage(managerId, 'snapshot', () => repo.snapshot());
    if (repo.useSnapshot) repo.useSnapshot(snapshot);

    if (config.tirion) {
      if (!config.checkout) throw new Error('Tirion requires a local checkout');
      const head = (await command('git', ['rev-parse', 'HEAD'], config.checkout)).stdout.trim();
      if (snapshot.kind === 'github' && head !== snapshot.ref) {
        throw new Error('Checkout HEAD must match the analyzed GitHub snapshot');
      }
      if (snapshot.kind === 'local' && resolve(config.checkout) !== snapshot.root) {
        throw new Error('For a local source, checkout must be the source directory');
      }
    }

    const names = config.workflow === 'both' ? Object.keys(workflows) : [config.workflow];
    const results = await Promise.all(names.map(async name => {
      const id = state.workflow(runId, name);
      state.status(id, 'running');
      try {
        const stage = (stageName, task) => state.stage(id, stageName, task);
        const files = await stage('files', () => collectFiles(repo));
        const agents = new OmegaAgents(join(directory, name), config.model);
        const result = await workflows[name]({
          repo, files, stage, agents, options: config, directory, runId,
        });
        state.status(id, 'succeeded');
        return [name, { id, status: 'succeeded', result }];
      } catch (error) {
        state.status(id, 'failed', error.message);
        return [name, { id, status: 'failed', error: error.message }];
      }
    }));

    let gate;
    try { gate = await qualityGate(config.sonarProject); }
    catch (error) { gate = { status: 'UNAVAILABLE', error: error.message }; }
    const report = { runId, source: snapshot, model: config.model, qualityGate: gate,
      workflows: Object.fromEntries(results), generatedAt: new Date().toISOString() };
    const paths = await writeReport(directory, report);
    return { report, paths };
  } finally {
    state.close();
  }
}
