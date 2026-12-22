import { mkdir } from 'node:fs/promises';
import { join } from 'node:path';
import {
  createOmega, createProviderFromModel, EchoModelProvider,
  DurableRunController, DurableRunWorker, FileDurableRunStore,
} from '@future-agi/omega-core';

export class OmegaAgents {
  constructor(directory, model = 'echo') {
    this.directory = directory;
    this.model = model;
  }
  async run(role, instructions, input) {
    await mkdir(this.directory, { recursive: true });
    const provider = this.model === 'echo' ? new EchoModelProvider() : createProviderFromModel(this.model);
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
