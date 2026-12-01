import { createHash, randomUUID } from 'node:crypto';
import {
  existsSync, mkdirSync, readFileSync, readdirSync, renameSync, rmSync, writeFileSync,
} from 'node:fs';
import { dirname, join, resolve, sep } from 'node:path';
import { validateArtifactV2, validArtifactPath } from './contracts-v2.js';

const runIdPattern = /^[a-zA-Z0-9][a-zA-Z0-9_-]{0,99}$/;
const sha256 = value => createHash('sha256').update(value).digest('hex');

function safeRunId(runId) {
  if (typeof runId !== 'string' || !runIdPattern.test(runId)) throw Error('运行编号无效');
  return runId;
}

function safeVersion(version) {
  if (!Number.isSafeInteger(version) || version < 1) throw Error('产物版本无效');
  return version;
}

function safeChild(root, relativePath) {
  if (!validArtifactPath(relativePath)) throw Error('源码文件路径无效');
  const target = resolve(root, ...relativePath.split('/'));
  const prefix = resolve(root) + sep;
  if (!target.startsWith(prefix)) throw Error('源码文件超出产物目录');
  return target;
}

function manifestFor(artifact) {
  return {
    schemaVersion: artifact.schemaVersion,
    version: artifact.version,
    parentVersion: artifact.parentVersion,
    taskId: artifact.taskId,
    entryFile: artifact.entryFile,
    changedFiles: artifact.changedFiles,
    created: new Date().toISOString(),
    files: artifact.files.map(file => ({
      path: file.path,
      mediaType: file.mediaType,
      bytes: Buffer.byteLength(file.content),
      sha256: sha256(file.content),
    })),
  };
}

export function openArtifactStore(root) {
  mkdirSync(root, { recursive: true });
  const directory = (runId, version) => join(root, safeRunId(runId), 'artifacts', `v${safeVersion(version)}`);

  function getManifest(runId, version) {
    const file = join(directory(runId, version), 'manifest.json');
    if (!existsSync(file)) return null;
    return JSON.parse(readFileSync(file, 'utf8'));
  }

  function save(runId, artifact) {
    safeRunId(runId);
    validateArtifactV2(artifact, artifact.version === 1 ? {} : { previousVersion: artifact.parentVersion });
    if (artifact.parentVersion !== null && !getManifest(runId, artifact.parentVersion)) {
      throw Error('源码产物的父版本不存在');
    }
    const target = directory(runId, artifact.version);
    if (existsSync(target)) throw Error('源码产物版本已经存在');
    const artifactsRoot = join(root, runId, 'artifacts');
    mkdirSync(artifactsRoot, { recursive: true });
    const staging = join(artifactsRoot, `.v${artifact.version}-${randomUUID()}.tmp`);
    mkdirSync(staging);
    try {
      for (const file of artifact.files) {
        const targetFile = safeChild(staging, file.path);
        mkdirSync(dirname(targetFile), { recursive: true });
        writeFileSync(targetFile, file.content, { encoding: 'utf8', flag: 'wx' });
      }
      writeFileSync(join(staging, 'manifest.json'), JSON.stringify(manifestFor(artifact), null, 2), { flag: 'wx' });
      renameSync(staging, target);
    } catch (error) {
      const resolved = resolve(staging);
      const allowed = resolve(artifactsRoot) + sep;
      if (resolved.startsWith(allowed) && existsSync(resolved)) rmSync(resolved, { recursive: true, force: true });
      throw error;
    }
    return getManifest(runId, artifact.version);
  }

  function load(runId, version) {
    const manifest = getManifest(runId, version);
    if (!manifest) return null;
    const base = directory(runId, version);
    const files = manifest.files.map(expected => {
      const content = readFileSync(safeChild(base, expected.path), 'utf8');
      if (Buffer.byteLength(content) !== expected.bytes || sha256(content) !== expected.sha256) {
        throw Error('源码产物文件校验失败');
      }
      return { path: expected.path, mediaType: expected.mediaType, content };
    });
    const artifact = {
      schemaVersion: manifest.schemaVersion,
      version: manifest.version,
      parentVersion: manifest.parentVersion,
      taskId: manifest.taskId,
      entryFile: manifest.entryFile,
      changedFiles: manifest.changedFiles,
      files,
    };
    validateArtifactV2(artifact, version === 1 ? {} : { previousVersion: artifact.parentVersion });
    return artifact;
  }

  function read(runId, version, path) {
    const manifest = getManifest(runId, version);
    if (!manifest) return null;
    const selected = path || manifest.entryFile;
    const file = manifest.files.find(item => item.path === selected);
    if (!file) return null;
    const content = readFileSync(safeChild(directory(runId, version), selected), 'utf8');
    if (Buffer.byteLength(content) !== file.bytes || sha256(content) !== file.sha256) {
      throw Error('源码产物文件校验失败');
    }
    return { path: selected, mediaType: file.mediaType, content };
  }

  function list(runId) {
    const artifactsRoot = join(root, safeRunId(runId), 'artifacts');
    if (!existsSync(artifactsRoot)) return [];
    return readdirSync(artifactsRoot)
      .map(name => /^v(\d+)$/.exec(name))
      .filter(Boolean)
      .map(match => getManifest(runId, Number(match[1])))
      .filter(Boolean)
      .sort((left, right) => left.version - right.version);
  }

  return { save, load, read, list, getManifest };
}
