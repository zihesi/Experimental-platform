import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { openModelResultStore } from '../core/model-results-v2.js';

test('模型调用结果跨存储实例持久化且相同结果幂等', () => {
  const directory = mkdtempSync(join(tmpdir(), 'model-results-v2-'));
  const result = { callId: 'call-1', output: { answer: 'ok' }, usage: { total: 12 } };
  openModelResultStore(directory).save('call-1', result);
  const restored = openModelResultStore(directory);
  assert.deepEqual(restored.load('call-1'), result);
  assert.deepEqual(restored.save('call-1', result), result);
  assert.deepEqual(restored.list(), ['call-1']);
  assert.throws(() => restored.save('call-1', { different: true }), /内容不同/);
  assert.throws(() => restored.load('../secret'), /编号无效/);
});
