import { mkdir } from 'node:fs/promises';
import { join } from 'node:path';
import {
  createOmega, createProviderFromModel, chatCompletionsModel, EchoModelProvider,
  DurableRunController, DurableRunWorker, FileDurableRunStore,
} from '@future-agi/omega-core';

export function createPlanningProvider(model, env = process.env) {
  if (model === 'echo') return new EchoModelProvider();
  if (model.startsWith('nvidia:')) {
    const modelId = model.slice('nvidia:'.length);
    if (!modelId) throw new Error('NVIDIA model ID is required');
    if (!env.NVIDIA_API_KEY?.trim()) throw new Error('NVIDIA_API_KEY is required');
    return chatCompletionsModel({
      id: 'nvidia', model: modelId, apiKey: env.NVIDIA_API_KEY,
      baseUrl: 'https://integrate.api.nvidia.com/v1',
      retry: false, totalTimeoutMs: 120000,
    });
  }
  return createProviderFromModel(model);
}

export class OmegaAgents {
  constructor(directory, model = 'echo') {
    this.directory = directory;
    this.model = model;
  }
  async run(role, instructions, input) {
    await mkdir(this.directory, { recursive: true });
    const provider = createPlanningProvider(this.model);
    const app = createOmega({ providers: [provider] });
    const store = new FileDurableRunStore(join(this.directory, 'omega.json'));
    const controller = new DurableRunController({ runtime: app.runtime, store });
    const records = (await store.list()).filter(r => r.metadata?.role === role);
    let run = records.find(r => r.status === 'succeeded') ??
      records.find(r => ['queued', 'running'].includes(r.status));
    if (!run) {
      run = await controller.submit({
        id: role, name: role, instructions, model: this.model, tools: [],
      }, { input }, { metadata: { role } });
    }
    if (run.status === 'running') await new Promise(done => setTimeout(done, 1100));
    if (run.status !== 'succeeded') {
      await new DurableRunWorker({ controller, recoverStaleAfterMs: 1000 }).runOnce();
    }
    const saved = await store.get(run.id);
    if (saved.status !== 'succeeded') throw new Error('Omega task failed: ' + (saved.error || saved.status));
    return { id: saved.id, text: saved.output?.content ?? '' };
  }
}
