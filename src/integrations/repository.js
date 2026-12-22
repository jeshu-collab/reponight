import { readdir, readFile, stat } from 'node:fs/promises';
import { resolve, relative, join, posix } from 'node:path';

const maxBytes = 250_000;

export function cleanPath(path = '') {
  const normalized = posix.normalize(path.replaceAll('\\', '/'));
  if (normalized.startsWith('/') || normalized === '..' || normalized.startsWith('../')) {
    throw new Error('Repository path must remain inside the repository');
  }
  return normalized === '.' ? '' : normalized;
}

export class LocalRepository {
  constructor(root) { this.root = resolve(root); }
  location(path) {
    const target = resolve(this.root, cleanPath(path));
    const rel = relative(this.root, target);
    if (rel.startsWith('..') || rel.startsWith('/')) throw new Error('Invalid repository path');
    return target;
  }
  async snapshot() { return { kind: 'local', root: this.root }; }
  async list(path = '') {
    const entries = await readdir(this.location(path), { withFileTypes: true });
    return entries.filter(e => !e.name.startsWith('.') && e.name !== 'node_modules')
      .filter(e => e.isFile() || e.isDirectory())
      .map(e => ({ path: posix.join(path, e.name), type: e.isDirectory() ? 'dir' : 'file' }));
  }
  async read(path) {
    const file = this.location(path);
    if ((await stat(file)).size > maxBytes) throw new Error('File exceeds size limit: ' + path);
    return readFile(file, 'utf8');
  }
  async issues() {
    try { return JSON.parse(await this.read('reponight-issues.json')); }
    catch (error) { if (error.code === 'ENOENT') return []; throw error; }
  }
}

export class GitHubRepository {
  constructor(name) {
    if (!/^[\w.-]+\/[\w.-]+$/.test(name)) throw new Error('Expected GitHub owner/repository');
    this.name = name;
    this.ref = null;
  }
  async request(path) {
    const headers = { Accept: 'application/vnd.github+json', 'User-Agent': 'RepoNight' };
    if (process.env.GITHUB_TOKEN) headers.Authorization = 'Bearer ' + process.env.GITHUB_TOKEN;
    const response = await fetch('https://api.github.com/repos/' + this.name + path, {
      headers, signal: AbortSignal.timeout(20000),
    });
    if (!response.ok) throw new Error('GitHub request failed (' + response.status + ')');
    return response.json();
  }
  async snapshot() {
    const repo = await this.request('');
    const commit = await this.request('/commits/' + encodeURIComponent(repo.default_branch));
    this.ref = commit.sha;
    return { kind: 'github', name: this.name, ref: this.ref, branch: repo.default_branch };
  }
  useSnapshot(snapshot) { this.ref = snapshot.ref; }
  contents(path) {
    const encoded = cleanPath(path).split('/').map(encodeURIComponent).join('/');
    return '/contents/' + encoded + (this.ref ? '?ref=' + encodeURIComponent(this.ref) : '');
  }
  async list(path = '') {
    const data = await this.request(this.contents(path));
    if (!Array.isArray(data)) throw new Error('Expected a directory: ' + path);
    return data.filter(e => ['file', 'dir'].includes(e.type))
      .map(e => ({ path: e.path, type: e.type }));
  }
  async read(path) {
    const data = await this.request(this.contents(path));
    if (data.type !== 'file' || data.size > maxBytes || data.encoding !== 'base64') {
      throw new Error('Unsupported or oversized file: ' + path);
    }
    return Buffer.from(data.content, 'base64').toString('utf8');
  }
  async issues() {
    const items = await this.request('/issues?state=open&per_page=20');
    return items.filter(i => !i.pull_request).map(i => ({
      number: i.number, title: i.title, body: (i.body ?? '').slice(0, 5000),
      labels: i.labels.map(l => l.name), url: i.html_url,
    }));
  }
}

export async function collectFiles(repo) {
  const root = await repo.list();
  const files = root.filter(e => e.type === 'file').map(e => e.path);
  const dirs = root.filter(e => e.type === 'dir' && /^(src|docs|lib|examples|api|test|tests)$/i.test(e.path));
  for (const dir of dirs) {
    const entries = await repo.list(dir.path);
    files.push(...entries.filter(e => e.type === 'file').map(e => e.path));
    for (const sub of entries.filter(e => e.type === 'dir').slice(0, 8)) {
      const children = await repo.list(sub.path);
      files.push(...children.filter(e => e.type === 'file').map(e => e.path));
    }
    if (files.length >= 120) break;
  }
  return files.sort().slice(0, 120);
}
