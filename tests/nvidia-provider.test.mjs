import test from 'node:test';
import assert from 'node:assert/strict';
import { createPlanningProvider } from '../src/integrations/omega.js';

test('NVIDIA planning requires an explicit model and local credential', () => {
  assert.throws(() => createPlanningProvider('nvidia:', {}), /model ID/);
  assert.throws(() => createPlanningProvider('nvidia:example', {}), /NVIDIA_API_KEY/);
  const provider = createPlanningProvider('nvidia:example', { NVIDIA_API_KEY: 'test-only' });
  assert.equal(provider.id, 'nvidia:example');
  assert.equal(createPlanningProvider('echo', {}).id, 'echo');
});

test('Nebius planning requires its own credential and model ID', () => {
  assert.throws(() => createPlanningProvider('nebius:', {}), /model ID/);
  assert.throws(() => createPlanningProvider('nebius:example', { NVIDIA_API_KEY: 'test-only' }), /NEBIUS_API_KEY/);
  const provider = createPlanningProvider('nebius:zai-org/GLM-5.3-Flash', { NEBIUS_API_KEY: 'test-only' });
  assert.equal(provider.id, 'nebius:zai-org/GLM-5.3-Flash');
});
