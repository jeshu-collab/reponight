#!/usr/bin/env node
import { parseArgs } from 'node:util';
import { readFile } from 'node:fs/promises';
import { resolve, join } from 'node:path';
import { command } from '../src/integrations/tirion.js';

const { values } = parseArgs({ options: {
  run: { type: 'string' }, workflow: { type: 'string' }, approve: { type: 'boolean' },
  'state-dir': { type: 'string', default: 'runs/reponight' },
} });
try {
  if (!values.approve || !/^[a-zA-Z0-9_-]{1,80}$/.test(values.run ?? '') ||
      !['contribution', 'documentation'].includes(values.workflow)) {
    throw new Error('Usage: node bin/publish.js --run ID --workflow contribution|documentation --approve');
  }
  if (!process.env.GITHUB_TOKEN) throw new Error('GITHUB_TOKEN is required to create a draft pull request');
  const directory = resolve(values['state-dir'], values.run);
  const report = JSON.parse(await readFile(join(directory, 'morning-report.json'), 'utf8'));
  if (report.source.kind !== 'github') throw new Error('Publishing requires a GitHub source');
  const proposal = report.workflows[values.workflow]?.result?.proposal;
  if (!proposal) throw new Error('No local proposal found');
  if (proposal.tests?.status === 'FAILED') throw new Error('Resolve failed tests before publishing');
  const expected = join(directory, 'worktrees', values.workflow);
  if (resolve(proposal.directory) !== expected) throw new Error('Unexpected worktree path');
  const branch = 'reponight/' + values.run + '/' + values.workflow;
  const current = (await command('git', ['branch', '--show-current'], expected)).stdout.trim();
  if (current !== branch) throw new Error('Worktree branch changed');
  const origin = (await command('git', ['remote', 'get-url', 'origin'], expected)).stdout.trim();
  const remoteName = origin.match(/github\.com[/:]([^/]+\/[^/]+?)(?:\.git)?$/i)?.[1];
  if (remoteName?.toLowerCase() !== report.source.name.toLowerCase()) {
    throw new Error('Origin must match the analyzed GitHub repository');
  }
  const status = (await command('git', ['status', '--porcelain'], expected)).stdout.trim();
  if (status) {
    await command('git', ['add', '--all'], expected);
    await command('git', ['commit', '-m', 'RepoNight: ' + values.workflow + ' proposal'], expected);
  }
  const head = (await command('git', ['rev-parse', 'HEAD'], expected)).stdout.trim();
  if (head === report.source.ref) throw new Error('The proposal has no changes to publish');
  await command('git', ['push', 'origin', 'HEAD:refs/heads/' + branch], expected);
  const endpoint = 'https://api.github.com/repos/' + report.source.name + '/pulls';
  const headers = { Authorization: 'Bearer ' + process.env.GITHUB_TOKEN,
    Accept: 'application/vnd.github+json', 'User-Agent': 'RepoNight' };
  const query = new URLSearchParams({ state: 'open', head: report.source.name.split('/')[0] + ':' + branch });
  const existing = await fetch(endpoint + '?' + query, { headers, signal: AbortSignal.timeout(20000) });
  if (!existing.ok) throw new Error('Could not check existing pull requests (' + existing.status + ')');
  const pulls = await existing.json();
  if (pulls.length) {
    console.log(pulls[0].html_url);
  } else {
    const response = await fetch(endpoint, { method: 'POST', headers,
      signal: AbortSignal.timeout(20000), body: JSON.stringify({
        title: 'RepoNight: ' + values.workflow + ' proposal', head: branch, base: report.source.branch,
        draft: true, body: 'Prepared by RepoNight for human review.\n\nRun: ' + values.run +
          '\n\nTest status: ' + (proposal.tests?.status ?? 'NOT_RUN'),
      }) });
    if (!response.ok) throw new Error('Draft pull request creation failed (' + response.status + ')');
    console.log((await response.json()).html_url);
  }
} catch (error) {
  console.error(error.message);
  process.exitCode = 1;
}
