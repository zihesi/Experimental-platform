import test from 'node:test';
import assert from 'node:assert/strict';
import {
  ModelBudgetStop, ModelGatewayError, createMockModelTransport, createModelGateway,
  createOpenAICompatibleTransport, modelConfigFromEnv,
} from '../core/model-gateway-v2.js';

const makeRun = (budget = 3000) => ({ id: 'run-1', config: { budget }, used: 0, reserved: 0, calls: [] });
const request = {
  callId: 'call-1', role: 'planner', stage: 'plan', taskId: 'PRD',
  instructions: '返回结构化规划', context: { requirement: '制作书签页面' },
  estimatedInputTokens: 100, maxOutputTokens: 200,
};

test('模型网关按真实 usage 记账并保存脱敏调用记录', async () => {
  const run = makeRun();
  const gateway = createModelGateway({
    transport: createMockModelTransport({ responder: () => ({ planVersion: 'plan-1' }) }),
  });
  const result = await gateway(run, request);
  assert.deepEqual(result.usage, { input: 100, output: 50, total: 150, estimated: false });
  assert.equal(run.used, 150);
  assert.equal(run.reserved, 0);
  assert.equal(run.calls[0].status, 'succeeded');
  assert.equal(run.calls[0].inputHash.length, 64);
  assert.equal(Object.hasOwn(run.calls[0], 'instructions'), false);
  assert.equal(Object.hasOwn(run.calls[0], 'context'), false);
});

test('预算不足时在传输器调用前停止', async () => {
  let invoked = 0;
  const gateway = createModelGateway({
    transport: createMockModelTransport({ responder: () => { invoked++; return {}; } }),
  });
  await assert.rejects(() => gateway(makeRun(299), request), ModelBudgetStop);
  assert.equal(invoked, 0);
});

test('相同已完成调用编号命中缓存且不重复记账', async () => {
  let invoked = 0;
  const run = makeRun();
  const gateway = createModelGateway({
    transport: createMockModelTransport({ responder: () => { invoked++; return { ok: true }; } }),
  });
  const first = await gateway(run, request);
  const second = await gateway(run, request);
  assert.deepEqual(second, first);
  assert.equal(invoked, 1);
  assert.equal(run.used, 150);
  assert.equal(run.calls.length, 1);
});

test('输出校验失败仍记录已产生的用量并释放预留', async () => {
  const run = makeRun();
  const gateway = createModelGateway({ transport: createMockModelTransport() });
  await assert.rejects(() => gateway(run, {
    ...request,
    validateOutput: output => assert.equal(output.ok, false),
  }), error => error instanceof ModelGatewayError && error.code === 'INVALID_OUTPUT');
  assert.equal(run.used, 150);
  assert.equal(run.reserved, 0);
  assert.equal(run.calls[0].status, 'failed');
  assert.equal(run.calls[0].errorCode, 'INVALID_OUTPUT');
});

test('传输器忽略取消信号时网关仍强制超时', async () => {
  const run = makeRun();
  const gateway = createModelGateway({
    transport: { model: 'slow', invoke: () => new Promise(() => {}) },
  });
  await assert.rejects(() => gateway(run, { ...request, timeoutMs: 10 }),
    error => error instanceof ModelGatewayError && error.code === 'TIMEOUT' && error.retryable);
  assert.equal(run.reserved, 0);
  assert.equal(run.calls[0].status, 'failed');
});

test('调用前检查点保存失败时回滚调用和预算预留', async () => {
  const run = makeRun();
  const gateway = createModelGateway({
    transport: createMockModelTransport(),
    onChange: () => { throw Error('disk unavailable'); },
  });
  await assert.rejects(() => gateway(run, request),
    error => error instanceof ModelGatewayError && error.code === 'CHECKPOINT_ERROR');
  assert.equal(run.reserved, 0);
  assert.equal(run.calls.length, 0);
});

test('OpenAI 兼容传输器发送结构化请求并解析响应用量', async () => {
  let sent;
  const transport = createOpenAICompatibleTransport({
    endpoint: 'https://model.example/v1/chat/completions', apiKey: 'secret', model: 'example-model',
    fetchImpl: async (url, options) => {
      sent = { url: String(url), options, body: JSON.parse(options.body) };
      return new Response(JSON.stringify({
        id: 'provider-1', model: 'example-model-2026',
        choices: [{ message: { content: '{"answer":"ok"}' } }],
        usage: { prompt_tokens: 12, completion_tokens: 4 },
      }), { status: 200, headers: { 'Content-Type': 'application/json' } });
    },
  });
  const response = await transport.invoke({
    ...request, outputSchema: { name: 'answer', schema: { type: 'object' } },
  }, { signal: new AbortController().signal });
  assert.deepEqual(response.output, { answer: 'ok' });
  assert.deepEqual(response.usage, { inputTokens: 12, outputTokens: 4 });
  assert.equal(sent.options.headers.Authorization, 'Bearer secret');
  assert.equal(sent.body.response_format.type, 'json_schema');
});

test('环境配置默认使用模拟模式并拒绝不完整真实配置', () => {
  assert.deepEqual(modelConfigFromEnv({}), { mode: 'mock' });
  assert.throws(() => modelConfigFromEnv({ MODEL_MODE: 'live' }), /配置缺少/);
  assert.deepEqual(modelConfigFromEnv({
    MODEL_MODE: 'live', MODEL_API_URL: 'http://127.0.0.1:9999/v1/chat/completions',
    MODEL_NAME: 'local-model', MODEL_TIMEOUT_MS: '5000',
  }), {
    mode: 'live', endpoint: 'http://127.0.0.1:9999/v1/chat/completions', apiKey: '',
    model: 'local-model', timeoutMs: 5000,
  });
});

test('带密钥的远程模型地址拒绝使用明文 HTTP', () => {
  assert.throws(() => createOpenAICompatibleTransport({
    endpoint: 'http://model.example/v1/chat/completions', apiKey: 'secret', model: 'example',
  }), error => error instanceof ModelGatewayError && error.code === 'INVALID_CONFIG');
  assert.doesNotThrow(() => createOpenAICompatibleTransport({
    endpoint: 'http://127.0.0.1:11434/v1/chat/completions', apiKey: 'local', model: 'example',
  }));
});
