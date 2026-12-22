import { mkdir } from 'node:fs/promises';
import {
  createOmega,
  DurableRunController,
  DurableRunWorker,
  EchoModelProvider,
  FileDurableRunStore,
} from '@future-agi/omega-core';

await mkdir('runs', { recursive: true });

const store = new FileDurableRunStore('runs/first-workflow.json');
const app = createOmega({ providers: [new EchoModelProvider()] });
const controller = new DurableRunController({ runtime: app.runtime, store });
const agent = {
  id: 'night-greeter',
  name: 'Night Greeter',
  instructions: 'Respond to the provided greeting.',
  model: 'echo',
  tools: [],
};

// Reuse the saved run on subsequent invocations.
const existing = await store.list();
const run = existing[0] ?? await controller.submit(agent, { input: 'Hello from RepoNight!' });
console.log(JSON.stringify({ event: 'run.loaded', id: run.id, status: run.status }));

if (run.status === 'queued' || run.status === 'running') {
  const worker = new DurableRunWorker({ controller, recoverStaleAfterMs: 1000 });
  await worker.runOnce();
}

const saved = await store.get(run.id);
console.log(JSON.stringify({
  event: 'run.saved',
  id: saved.id,
  status: saved.status,
  result: saved.output?.content,
  error: saved.error,
  checkpoints: saved.checkpoints.length,
}));
if (saved.status !== 'succeeded') process.exitCode = 1;
