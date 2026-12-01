import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { openArtifactStore } from '../core/artifacts-v2.js';

const fixture = JSON.parse(readFileSync(new URL('../fixtures/handoff-v2.json', import.meta.url)));
const v1 = {
  schemaVersion: 2, version: 1, parentVersion: null, taskId: 'T-1', entryFile: 'index.html',
  changedFiles: ['index.html'], files: [{
    path: 'index.html', mediaType: 'text/html', content: '<!doctype html><title>v1</title>',
  }],
};

test('源码产物按运行和版本不可变保存并通过哈希读取', () => {
  const root = mkdtempSync(join(tmpdir(), 'artifacts-v2-'));
  const store = openArtifactStore(root);
  const first = store.save('run-1', v1);
  const second = store.save('run-1', fixture.artifact);
  assert.equal(first.version, 1);
  assert.equal(second.parentVersion, 1);
  assert.deepEqual(store.load('run-1', 1), v1);
  assert.deepEqual(store.load('run-1', 2), fixture.artifact);
  assert.deepEqual(store.list('run-1').map(item => item.version), [1, 2]);
  assert.equal(store.read('run-1', 2).path, 'index.html');
  assert.equal(store.read('run-1', 2, 'app.js').mediaType, 'text/javascript');
  assert.throws(() => store.save('run-1', fixture.artifact), /已经存在/);
});

test('源码产物拒绝缺失父版本和非法运行编号', () => {
  const store = openArtifactStore(mkdtempSync(join(tmpdir(), 'artifacts-v2-')));
  assert.throws(() => store.save('run-2', fixture.artifact), /父版本不存在/);
  assert.throws(() => store.save('../outside', v1), /运行编号/);
});

test('源码文件被外部修改后读取失败', () => {
  const root = mkdtempSync(join(tmpdir(), 'artifacts-v2-'));
  const store = openArtifactStore(root);
  store.save('run-3', v1);
  writeFileSync(join(root, 'run-3', 'artifacts', 'v1', 'index.html'), 'tampered');
  assert.throws(() => store.load('run-3', 1), /校验失败/);
  assert.throws(() => store.read('run-3', 1), /校验失败/);
});
