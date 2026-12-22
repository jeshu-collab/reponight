import { appendFile, mkdir } from 'node:fs/promises';
import {
  createOmega,
  DurableRunController,
  DurableRunWorker,
  EchoModelProvider,
  FileDurableRunStore,
} from '@future-agi/omega-core';

await mkdir('runs', { recursive: true });
const store = new FileDurableRunStore('runs/two-step-workflow.json');
const app = createOmega({ providers: [new EchoModelProvider()] });
const controller = new DurableRunController({ runtime: app.runtime, store });
const worker = new DurableRunWorker({ controller, recoverStaleAfterMs: 1000 });

async function log(event, details = {}) {
  const line = JSON.stringify({ time: new Date().toISOString(), event, ...details });
  await appendFile('runs/two-step-workflow.log', `${line}\n`);
  console.log(line);
}

async function executeStep(step, input) {
  let run = (await store.list()).find((record) => record.metadata?.step === step);
  if (!run) {
    const agent = {
      id: step,
      name: step,
      instructions: 'Respond to the provided message.',
      model: 'echo',
      tools: [],
    };
    run = await controller.submit(agent, { input }, { metadata: { step } });
    await log('step.queued', { step, id: run.id });
  }
  if (run.status === 'succeeded') {
    await log('step.reused', { step, id: run.id });
    return run.output.content;
  }
  if (run.status !== 'queued' && run.status !== 'running') {
    throw new Error(`${step} has status ${run.status}: ${run.error ?? ''}`);
  }
  await worker.runOnce();
  const saved = await store.get(run.id);
  if (saved.status !== 'succeeded') {
    throw new Error(`${step} has status ${saved.status}: ${saved.error ?? 'retry after 1 second if still running'}`);
  }
  await log('step.completed', { step, id: saved.id });
  return saved.output.content;
}

const first = await executeStep('prepare', 'RepoNight morning report');
if (process.argv.includes('--stop-after-first')) {
  await log('process.interrupted');
  process.kill(process.pid, 'SIGKILL');
}
const second = await executeStep('summarize', `Summary input: ${first}`);
await log('workflow.finished', { result: second });
