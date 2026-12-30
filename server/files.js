import fs from 'node:fs';
import path from 'node:path';

export function safeResolve(ws, rel) {
  const target = path.resolve(ws, rel || '.');
  const real = fs.existsSync(target) ? fs.realpathSync(target) : target;
  if (real !== ws && !real.startsWith(ws + path.sep)) {
    const e = new Error('path outside workspace');
    e.code = 403;
    throw e;
  }
  return target;
}

export function listDir(ws, rel) {
  const dir = safeResolve(ws, rel);
  if (!fs.existsSync(dir) || !fs.statSync(dir).isDirectory()) return [];
  return fs
    .readdirSync(dir, { withFileTypes: true })
    .map((ent) => {
      const full = path.join(dir, ent.name);
      let size = 0;
      try {
        size = ent.isFile() ? fs.statSync(full).size : 0;
      } catch {}
      return {
        name: ent.name,
        path: path.relative(ws, full).split(path.sep).join('/'),
        isDir: ent.isDirectory(),
        size,
      };
    })
    .sort((a, b) => (a.isDir === b.isDir ? a.name.localeCompare(b.name) : a.isDir ? -1 : 1));
}

const MIME = {
  '.md': 'text/markdown; charset=utf-8',
  '.txt': 'text/plain; charset=utf-8',
  '.csv': 'text/csv; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.py': 'text/x-python; charset=utf-8',
  '.html': 'text/html; charset=utf-8',
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.gif': 'image/gif',
  '.svg': 'image/svg+xml',
  '.pdf': 'application/pdf',
  '.xlsx': 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
};
export function mimeOf(file) {
  return MIME[path.extname(file).toLowerCase()] || 'application/octet-stream';
}
