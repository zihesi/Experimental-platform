import { existsSync, mkdirSync, readFileSync, readdirSync, renameSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';

const idPattern = /^[a-zA-Z0-9][a-zA-Z0-9_-]{0,199}$/;

function safeId(id) {
  if (typeof id !== 'string' || !idPattern.test(id)) throw Error('模型调用编号无效');
  return id;
}

export function openModelResultStore(directory) {
  mkdirSync(directory, { recursive: true });
  const file = id => join(directory, `${safeId(id)}.json`);
  function load(id) {
    const target = file(id);
    if (!existsSync(target)) return undefined;
    return JSON.parse(readFileSync(target, 'utf8')).result;
  }
  function save(id, result) {
    const target = file(id);
    if (existsSync(target)) {
      const current = load(id);
      if (JSON.stringify(current) !== JSON.stringify(result)) throw Error('模型调用结果已经存在且内容不同');
      return current;
    }
    const temporary = `${target}.${process.pid}.tmp`;
    writeFileSync(temporary, JSON.stringify({ id, savedAt: new Date().toISOString(), result }), { encoding: 'utf8', flag: 'wx' });
    try { renameSync(temporary, target); }
    catch (error) {
      if (existsSync(target) && JSON.stringify(load(id)) === JSON.stringify(result)) return result;
      throw error;
    }
    return result;
  }
  function list() {
    return readdirSync(directory).filter(name => name.endsWith('.json'))
      .map(name => name.slice(0, -5)).filter(id => idPattern.test(id));
  }
  return { load, save, list };
}
