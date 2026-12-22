import { mkdir } from 'node:fs/promises';
import { join } from 'node:path';
import {
  createOmega, createProviderFromModel, chatCompletionsModel, EchoModelProvider,
  DurableRunController, DurableRunWorker, FileDurableRunStore,
} from '@future-agi/omega-core';

export function createPlanningProvider(model, env = process.env) {
  if (model === 'echo') return new EchoModelProvider();
  const hosted = {
    nvidia: { name: 'NVIDIA', key: 'NVIDIA_API_KEY', url: 'https://integrate.api.nvidia.com/v1' },
    nebius: { name: 'Nebius', key: 'NEBIUS_API_KEY', url: 'https://api.tokenfactory.nebius.com/v1' },
  };
  const separator = model.indexOf(':');
  const providerName = separator > 0 ? model.slice(0, separator) : '';
  const provider = Object.hasOwn(hosted, providerName) ? hosted[providerName] : null;
  if (provider) {
    const modelId = model.slice(separator + 1);
    if (!modelId) throw new Error(provider.name + ' model ID is required');
    if (!env[provider.key]?.trim()) throw new Error(provider.key + ' is required');
    return chatCompletionsModel({
      id: model, model: modelId, apiKey: env[provider.key],
      baseUrl: provider.url,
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
