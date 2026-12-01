import { randomUUID } from 'node:crypto';
import { mkdirSync, realpathSync } from 'node:fs';
import { join } from 'node:path';

function safeLabel(value) {
  if (typeof value !== 'string') return 'project';
  const label = value.normalize('NFKC').trim()
    .replace(/[<>:"/\\|?*\u0000-\u001f]/g, '')
    .replace(/[. ]+$/g, '').slice(0, 40);
  return label || 'project';
}

// 系统文件夹选择器在不同 Windows 桌面环境中可能被遮挡或挂起。
// 默认在平台数据目录下准备隔离文件夹，同时仍允许用户填写任意已有绝对路径。
export async function pickFolder({ root, name } = {}) {
  if (typeof root !== 'string' || !root.trim()) {
    return { folder: '', manual: true, error: '默认项目目录不可用' };
  }
  try {
    const base = join(root, 'workspaces');
    mkdirSync(base, { recursive: true });
    const folder = join(base, `${safeLabel(name)}-${randomUUID().slice(0, 8)}`);
    mkdirSync(folder);
    return { folder: realpathSync(folder), suggested: true };
  } catch {
    return { folder: '', manual: true, error: '无法创建默认项目目录' };
  }
}
