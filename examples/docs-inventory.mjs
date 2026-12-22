import { appendFile, mkdir, readdir, readFile, writeFile } from 'node:fs/promises';
import { resolve, join, relative } from 'node:path';
import { fileURLToPath } from 'node:url';
import {
  createOmega, DurableRunController, DurableRunWorker,
  EchoModelProvider, FileDurableRunStore,
} from '@future-agi/omega-core';

const source = resolve(process.argv[2] ?? fileURLToPath(new URL('../fixtures/docs-project/', import.meta.url)));
await mkdir('runs', { recursive: true });

async function log(event, details = {}) {
  const line = JSON.stringify({ time: new Date().toISOString(), event, ...details });
  await appendFile('runs/docs-inventory.log', `${line}\n`);
  console.log(line);
}

async function inventory(directory, depth = 0) {
  const documents = [];
  if (depth > 4) return documents;
  const entries = await readdir(directory, { withFileTypes: true });
  for (const entry of entries.sort((a, b) => a.name.localeCompare(b.name))) {
    if (entry.name.startsWith('.') || entry.name === 'node_modules') continue;
    const path = join(directory, entry.name);
    if (entry.isDirectory()) documents.push(...await inventory(path, depth + 1));
    if (entry.isFile() && entry.name.toLowerCase().endsWith('.md')) {
      const content = await readFile(path, 'utf8');
      const title = content.match(/^#\s+(.+)$/m)?.[1] ?? null;
      documents.push({ path: relative(source, path), title });
    }
    if (documents.length > 200) throw new Error('Inventory exceeds 200 documents');
  }
  return documents;
}

// The optional delay lets the test stop the process during a provider call.
class TestableEchoProvider extends EchoModelProvider {
  async generate(request) {
    await log('provider.started');
    const delay = Number(process.env.REPONIGHT_TEST_PAUSE_MS ?? 0);
    if (delay > 0) await new Promise((done) => setTimeout(done, delay));
    return super.generate(request);
  }
}

const store = new FileDurableRunStore('runs/docs-inventory.json');
const app = createOmega({ providers: [new TestableEchoProvider()] });
const controller = new DurableRunController({ runtime: app.runtime, store });
let [run] = await store.list();
if (run && run.metadata?.source !== source) {
  throw new Error('This run directory already belongs to a different source. Use a separate working directory.');
}
if (!run) {
  const documents = await inventory(source);
  run = await controller.submit({
    id: 'docs-inventory', name: 'Documentation inventory', model: 'echo',
    instructions: 'Summarize the documentation inventory.', tools: [],
  }, { input: `Summarize these Markdown documents: ${JSON.stringify(documents)}` }, {
    metadata: { source, documents },
  });
  await log('inventory.queued', { id: run.id, count: documents.length });
}
if (run.status === 'queued' || run.status === 'running') {
  if (run.status === 'running') {
    // Allow the previous claim to become stale before asking the worker to recover it.
    await new Promise((done) => setTimeout(done, 1100));
  }
  const worker = new DurableRunWorker({ controller, recoverStaleAfterMs: 1000 });
  await worker.runOnce();
}
const saved = await store.get(run.id);
if (saved.status !== 'succeeded') {
  throw new Error(`Inventory task ended with ${saved.status}: ${saved.error ?? ''}`);
}
await writeFile('runs/docs-report.json', JSON.stringify({
  runId: saved.id, source, documents: saved.metadata.documents,
  summary: saved.output.content,
}, null, 2));
await log('inventory.finished', { id: saved.id, count: saved.metadata.documents.length });
