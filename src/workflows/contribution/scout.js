const stopWords = new Set(['this', 'that', 'with', 'from', 'when', 'should', 'does', 'issue', 'file', 'code', 'the', 'and']);

export function rankIssues(issues, files) {
  return issues.slice(0, 10).map(issue => {
    const text = (issue.title + ' ' + (issue.body ?? '')).toLowerCase();
    const words = new Set((text.match(/[a-z0-9_]{4,}/g) ?? []).filter(w => !stopWords.has(w)));
    const relevantFiles = files.map(path => {
      const lower = path.toLowerCase();
      const stem = lower.split('/').at(-1).replace(/\.[^.]+$/, '');
      const score = (text.includes(lower) ? 10 : 0) + (stem.length >= 4 && words.has(stem) ? 3 : 0);
      return { path, score };
    }).filter(f => f.score > 0).sort((a, b) => b.score - a.score).slice(0, 4).map(f => f.path);
    return { number: issue.number, title: issue.title, body: (issue.body ?? '').slice(0, 5000),
      url: issue.url, labels: issue.labels ?? [], relevantFiles };
  }).sort((a, b) => b.relevantFiles.length - a.relevantFiles.length);
}

export async function investigate(repo, candidate) {
  if (!candidate) return { issue: null, excerpts: [], warnings: [] };
  const excerpts = [];
  const warnings = [];
  for (const path of candidate.relevantFiles) {
    try { excerpts.push({ path, content: (await repo.read(path)).slice(0, 12000) }); }
    catch (error) { warnings.push(path + ': ' + error.message); }
  }
  return { issue: candidate, excerpts, warnings };
}
