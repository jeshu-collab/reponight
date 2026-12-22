import { mkdir, writeFile } from 'node:fs/promises';
import { join } from 'node:path';

export async function writeReport(directory, report) {
  await mkdir(directory, { recursive: true });
  const json = join(directory, 'morning-report.json');
  const markdown = join(directory, 'morning-report.md');
  await writeFile(json, JSON.stringify(report, null, 2) + '\n');
  const lines = [
    '# RepoNight morning report', '',
    '- Run ' + report.runId,
    '- Source ' + JSON.stringify(report.source),
    '- Model ' + report.model,
    '- SonarQube quality gate ' + report.qualityGate.status, '',
  ];
  for (const [name, workflow] of Object.entries(report.workflows)) {
    lines.push('## ' + name, '', '- Execution ' + workflow.id, '- Status ' + workflow.status);
    if (workflow.error) lines.push('- Error ' + workflow.error);
    const result = workflow.result;
    if (result?.findings) {
      lines.push('', '### Documentation findings', '');
      for (const finding of result.findings) {
        lines.push('- ' + finding.path + ':' + finding.line + ' ' + finding.type + '. ' + finding.suggestion);
      }
      if (!result.findings.length) lines.push('No supported drift findings.');
    }
    if (result?.investigation?.issue) {
      const issue = result.investigation.issue;
      lines.push('', '### Contribution candidate', '', '- #' + issue.number + ' ' + issue.title,
        '- ' + (issue.url ?? ''), '- Relevant files ' + (issue.relevantFiles.join(', ') || 'none'));
    }
    if (result?.plan) lines.push('', '### Plan', '', result.plan.text);
    if (result?.proposal) {
      lines.push('', '### Local proposal', '', '- Branch ' + result.proposal.branch,
        '- Worktree ' + result.proposal.directory, '- Status ' + result.proposal.status,
        '- Human review required before publishing.');
    }
    lines.push('');
  }
  lines.push('## Review queue', '', 'Review local proposals and test results before opening a pull request. No changes were published.', '');
  await writeFile(markdown, lines.join('\n'));
  return { json, markdown };
}
