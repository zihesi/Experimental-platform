import { createHash } from 'node:crypto';

export class ModelBudgetStop extends Error {
  constructor(message) {
    super(message);
    this.name = 'ModelBudgetStop';
    this.code = 'BUDGET_STOP';
  }
}

export class ModelGatewayError extends Error {
  constructor(code, message, { retryable = false, cause } = {}) {
    super(message, { cause });
    this.name = 'ModelGatewayError';
    this.code = code;
    this.retryable = retryable;
  }
}

const positiveInteger = value => Number.isSafeInteger(value) && value >= 0;
const asText = value => typeof value === 'string' ? value : JSON.stringify(value);
const estimateTokens = value => Math.max(1, Math.ceil(asText(value).length / 3));
const hash = value => createHash('sha256').update(asText(value)).digest('hex');

function budgetOf(run) {
  const limit = run.config?.budget ?? run.budget;
  if (!positiveInteger(limit)) throw new ModelGatewayError('INVALID_RUN', '运行缺少有效的 Token 预算');
  if (!positiveInteger(run.used ?? 0) || !positiveInteger(run.reserved ?? 0) || !Array.isArray(run.calls)) {
    throw new ModelGatewayError('INVALID_RUN', '运行用量或调用记录格式无效');
  }
  run.used ??= 0;
  run.reserved ??= 0;
  return limit;
}

function nextCallId(run) {
  let number = run.calls.length + 1;
  let id = `${run.id}-model-${number}`;
  const ids = new Set(run.calls.map(call => call.id));
  while (ids.has(id)) id = `${run.id}-model-${++number}`;
  return id;
}

function normalizeUsage(usage, request, output) {
  const input = usage?.inputTokens ?? usage?.prompt_tokens;
  const outputTokens = usage?.outputTokens ?? usage?.completion_tokens;
  if (positiveInteger(input) && positiveInteger(outputTokens)) {
    return { input, output: outputTokens, total: input + outputTokens, estimated: false };
  }
  const estimatedInput = request.estimatedInputTokens;
  const estimatedOutput = estimateTokens(output);
  return { input: estimatedInput, output: estimatedOutput, total: estimatedInput + estimatedOutput, estimated: true };
}

export function createMemoryModelResultStore() {
  const values = new Map();
  return {
    load: id => values.get(id),
    save: (id, value) => values.set(id, structuredClone(value)),
  };
}

export function createModelGateway({ transport, resultStore = createMemoryModelResultStore(), onChange = () => {} }) {
  if (!transport || typeof transport.invoke !== 'function') {
    throw new ModelGatewayError('INVALID_TRANSPORT', '模型传输器必须提供 invoke 方法');
  }

  return async function callModel(run, input) {
    const limit = budgetOf(run);
    if (!input || typeof input !== 'object' || !input.role || !input.stage || !input.taskId || !input.instructions) {
      throw new ModelGatewayError('INVALID_REQUEST', '模型请求缺少角色、阶段、任务或角色指令');
    }
    const callId = input.callId || nextCallId(run);
    const previous = run.calls.find(call => call.id === callId);
    if (previous?.status === 'succeeded') {
      const cached = await resultStore.load(callId);
      if (cached === undefined) throw new ModelGatewayError('RESULT_MISSING', '调用已经完成，但缓存结果不可用');
      return structuredClone(cached);
    }
    if (previous) throw new ModelGatewayError('CALL_ID_REUSED', '调用编号已被使用');

    const context = input.context ?? {};
    const estimatedInputTokens = input.estimatedInputTokens ??
      estimateTokens(input.instructions) + estimateTokens(context);
    const maxOutputTokens = input.maxOutputTokens ?? 1000;
    if (!positiveInteger(estimatedInputTokens) || !positiveInteger(maxOutputTokens) || maxOutputTokens < 1) {
      throw new ModelGatewayError('INVALID_REQUEST', '模型请求的预估用量无效');
    }
    const reservation = estimatedInputTokens + maxOutputTokens;
    if (run.used + run.reserved + reservation > limit) {
      throw new ModelBudgetStop('剩余预算不足以预留本次模型调用');
    }

    const record = {
      id: callId,
      role: input.role,
      stage: input.stage,
      taskId: input.taskId,
      status: 'running',
      source: transport.source ?? '模型',
      model: transport.model ?? 'unknown',
      inputHash: hash({ instructions: input.instructions, context }),
      estimatedInputTokens,
      reservedTokens: reservation,
      startedAt: new Date().toISOString(),
    };
    run.calls.push(record);
    run.reserved += reservation;
    try {
      await onChange(run);
    } catch (cause) {
      run.reserved -= reservation;
      run.calls.splice(run.calls.indexOf(record), 1);
      throw new ModelGatewayError('CHECKPOINT_ERROR', '模型调用前无法保存运行检查点', { cause });
    }

    const controller = new AbortController();
    const timeoutMs = input.timeoutMs ?? transport.timeoutMs ?? 60000;
    let timer;
    const timeout = new Promise((_, reject) => {
      timer = setTimeout(() => {
        controller.abort();
        const error = new Error('timeout');
        error.name = 'AbortError';
        reject(error);
      }, timeoutMs);
    });
    let response;
    try {
      response = await Promise.race([transport.invoke({
        callId,
        role: input.role,
        stage: input.stage,
        taskId: input.taskId,
        instructions: input.instructions,
        context,
        outputSchema: input.outputSchema,
        maxOutputTokens,
        estimatedInputTokens,
      }, { signal: controller.signal }), timeout]);
      if (!response || !Object.hasOwn(response, 'output')) {
        throw new ModelGatewayError('INVALID_RESPONSE', '模型传输器没有返回输出', { retryable: true });
      }
    } catch (error) {
      record.status = 'failed';
      record.finishedAt = new Date().toISOString();
      record.error = error?.name === 'AbortError' ? '模型调用超时' : '模型调用失败';
      record.errorCode = error?.name === 'AbortError' ? 'TIMEOUT' : error?.code ?? 'TRANSPORT_ERROR';
      throw error?.name === 'AbortError'
        ? new ModelGatewayError('TIMEOUT', '模型调用超时', { retryable: true, cause: error })
        : error instanceof ModelGatewayError ? error
          : new ModelGatewayError('TRANSPORT_ERROR', '模型调用失败', { retryable: true, cause: error });
    } finally {
      clearTimeout(timer);
      run.reserved -= reservation;
      if (record.status === 'failed') await onChange(run);
    }

    const usage = normalizeUsage(response?.usage, { estimatedInputTokens }, response?.output);
    run.used += usage.total;
    Object.assign(record, {
      status: 'succeeded',
      model: response.model ?? record.model,
      providerCallId: response.id ?? null,
      input: usage.input,
      output: usage.output,
      total: usage.total,
      usageEstimated: usage.estimated,
      finishedAt: new Date().toISOString(),
    });

    try {
      if (typeof input.validateOutput === 'function') input.validateOutput(response.output);
    } catch (error) {
      record.status = 'failed';
      record.error = '模型输出未通过结构校验';
      record.errorCode = 'INVALID_OUTPUT';
      await onChange(run);
      throw new ModelGatewayError('INVALID_OUTPUT', '模型输出未通过结构校验', { retryable: true, cause: error });
    }

    const result = { callId, output: response.output, usage, model: record.model };
    await resultStore.save(callId, result);
    await onChange(run);
    return structuredClone(result);
  };
}

export function createMockModelTransport({ responder, model = 'mock-v2', usage = { inputTokens: 100, outputTokens: 50 } } = {}) {
  return {
    source: '模拟',
    model,
    async invoke(request) {
      const output = responder ? await responder(request) : { ok: true };
      return { id: `${request.callId}-provider`, model, output, usage };
    },
  };
}

function parseStructuredContent(content) {
  if (typeof content !== 'string') return content;
  const cleaned = content.trim().replace(/^```(?:json)?\s*/i, '').replace(/\s*```$/, '');
  try { return JSON.parse(cleaned); }
  catch (cause) { throw new ModelGatewayError('INVALID_JSON', '模型没有返回有效 JSON', { retryable: true, cause }); }
}

export function createOpenAICompatibleTransport({ endpoint, apiKey, model, fetchImpl = globalThis.fetch, timeoutMs = 60000 }) {
  if (!endpoint || !model || typeof fetchImpl !== 'function') {
    throw new ModelGatewayError('INVALID_CONFIG', '真实模型需要 endpoint、model 和 fetch 实现');
  }
  let url;
  try { url = new URL(endpoint); }
  catch (cause) { throw new ModelGatewayError('INVALID_CONFIG', '模型 endpoint 无效', { cause }); }
  if (!['http:', 'https:'].includes(url.protocol)) throw new ModelGatewayError('INVALID_CONFIG', '模型 endpoint 只支持 HTTP 或 HTTPS');
  const local = ['localhost','127.0.0.1','[::1]'].includes(url.hostname);
  if (apiKey && url.protocol !== 'https:' && !local) {
    throw new ModelGatewayError('INVALID_CONFIG', '带密钥的远程模型 endpoint 必须使用 HTTPS');
  }

  return {
    source: '真实',
    model,
    timeoutMs,
    async invoke(request, { signal }) {
      const body = {
        model,
        messages: [
          { role: 'system', content: request.instructions },
          { role: 'user', content: JSON.stringify(request.context) },
        ],
        max_completion_tokens: request.maxOutputTokens,
      };
      if (request.outputSchema) {
        body.response_format = {
          type: 'json_schema',
          json_schema: { name: request.outputSchema.name, strict: true, schema: request.outputSchema.schema },
        };
      }
      const headers = { 'Content-Type': 'application/json' };
      if (apiKey) headers.Authorization = `Bearer ${apiKey}`;
      let response;
      try {
        response = await fetchImpl(url, { method: 'POST', headers, body: JSON.stringify(body), signal });
      } catch (error) {
        if (error?.name === 'AbortError') throw error;
        throw new ModelGatewayError('NETWORK_ERROR', '无法连接模型服务', { retryable: true, cause: error });
      }
      if (!response.ok) {
        const retryable = response.status === 408 || response.status === 429 || response.status >= 500;
        throw new ModelGatewayError('HTTP_ERROR', `模型服务返回 HTTP ${response.status}`, { retryable });
      }
      let data;
      try { data = await response.json(); }
      catch (cause) { throw new ModelGatewayError('INVALID_RESPONSE', '模型服务返回内容不是 JSON', { retryable: true, cause }); }
      const choice = data.choices?.[0]?.message?.content;
      if (choice === undefined) throw new ModelGatewayError('INVALID_RESPONSE', '模型响应缺少输出内容', { retryable: true });
      return {
        id: data.id,
        model: data.model ?? model,
        output: request.outputSchema ? parseStructuredContent(choice) : choice,
        usage: {
          inputTokens: data.usage?.prompt_tokens,
          outputTokens: data.usage?.completion_tokens,
        },
      };
    },
  };
}

export function modelConfigFromEnv(env = process.env) {
  const mode = env.MODEL_MODE || 'mock';
  if (!['mock', 'live'].includes(mode)) throw new ModelGatewayError('INVALID_CONFIG', 'MODEL_MODE 只能是 mock 或 live');
  if (mode === 'mock') return { mode };
  const timeoutMs = Number(env.MODEL_TIMEOUT_MS || 60000);
  if (!env.MODEL_API_URL || !env.MODEL_NAME || !Number.isSafeInteger(timeoutMs) || timeoutMs < 1000) {
    throw new ModelGatewayError('INVALID_CONFIG', '真实模型配置缺少有效的 URL、模型名称或超时时间');
  }
  return {
    mode,
    endpoint: env.MODEL_API_URL,
    apiKey: env.MODEL_API_KEY || '',
    model: env.MODEL_NAME,
    timeoutMs,
  };
}
