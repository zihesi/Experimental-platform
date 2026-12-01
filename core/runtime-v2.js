import { join } from 'node:path';
import { createAcceptanceAgent, createPlaywrightRunner, defaultBrowserExecutable } from '../adapters/acceptance-v2.js';
import { createDevelopmentAgent } from '../adapters/development-v2.js';
import { createPlanningAgent } from '../adapters/planning-v2.js';
import { createTestPlanningAgent } from '../adapters/acceptance-planning-v2.js';
import { openArtifactStore } from './artifacts-v2.js';
import {
  createMockModelTransport, createModelGateway, createOpenAICompatibleTransport, modelConfigFromEnv,
} from './model-gateway-v2.js';
import { startArtifactPreview } from './preview-v2.js';

export function createWorkflowV2DependenciesFactory({
  env = process.env, fetchImpl = globalThis.fetch, browserExecutable = defaultBrowserExecutable(), mockResponder,
} = {}) {
  const config = modelConfigFromEnv(env);
  if (!browserExecutable) throw Error('版本二工作流找不到 Chrome 或 Edge，请设置 BROWSER_EXECUTABLE_PATH');
  if (config.mode === 'mock' && typeof mockResponder !== 'function') {
    throw Error('版本二模拟模式只用于自动测试；实际启动请配置 MODEL_MODE=live');
  }
  const transport = config.mode === 'live'
    ? createOpenAICompatibleTransport({ ...config, fetchImpl })
    : createMockModelTransport({ responder: mockResponder });

  return ({ projectId, workspace, resultStore, runStore }) => {
    const callModel = createModelGateway({
      transport,
      resultStore,
      onChange: run => {
        const current = runStore.get(run.id) || {};
        const cancelling = current.status === 'cancelling';
        runStore.save({ ...current, ...run, status:cancelling ? 'cancelling' : run.status, projectId });
      },
    });
    const testPlanning = createTestPlanningAgent({ callModel });
    const artifactStore = openArtifactStore(join(workspace, 'runs-v2', 'data'));
    return {
      planning: createPlanningAgent({ callModel }),
      development: createDevelopmentAgent({ callModel }),
      acceptance: createAcceptanceAgent({ runner: createPlaywrightRunner({
        executablePath: browserExecutable,
        evidenceDir: join(workspace, 'runs-v2', 'evidence'),
      }) }),
      artifactStore,
      previewFactory: startArtifactPreview,
      suiteFactory: input => testPlanning.create(input),
    };
  };
}
