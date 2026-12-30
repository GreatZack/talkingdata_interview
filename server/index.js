import express from 'express';
import multer from 'multer';
import archiver from 'archiver';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import * as store from './store.js';
import * as runner from './runner.js';
import * as files from './files.js';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(__dirname, '..');
const PORT = parseInt(process.env.PORT || '8080', 10);

runner.ensureCodexConfig();
store.markInterrupted();

let codexVersion = 'unknown';
try {
  codexVersion = JSON.parse(
    fs.readFileSync(path.join(ROOT, 'node_modules/@openai/codex/package.json'), 'utf8')
  ).version;
} catch {}

const app = express();
app.use(express.json({ limit: '2mb' }));
app.use(express.static(path.join(ROOT, 'public')));

// ---- SSE ----
const subscribers = new Map();
function broadcast(id, event) {
  const set = subscribers.get(id);
  if (!set) return;
  const line = `data: ${JSON.stringify(event)}\n\n`;
  for (const res of set) {
    try {
      res.write(line);
    } catch {}
  }
}
runner.setBroadcast(broadcast);

function err(res, e) {
  const candidate = Number(e.statusCode ?? e.status ?? e.code);
  const status = Number.isInteger(candidate) && candidate >= 400 && candidate < 600 ? candidate : 500;
  res.status(status).json({ error: e.message });
}

// ---- health ----
app.get('/api/health', (req, res) => {
  res.json({
    ok: true,
    codexVersion,
    model: process.env.AGENT_MODEL || null,
    provider: process.env.OPENAI_BASE_URL || 'https://api.openai.com/v1',
    wireApi: process.env.WIRE_API || 'chat',
    keyPresent: !!process.env.OPENAI_API_KEY,
    dataDir: store.DATA_DIR,
  });
});

// ---- sessions ----
app.get('/api/sessions', (req, res) => res.json(store.listSessions()));
app.post('/api/sessions', (req, res) => {
  const s = store.createSession(req.body?.title);
  res.status(201).json(s);
});
app.get('/api/sessions/:id', (req, res) => {
  const s = store.getSession(req.params.id);
  if (!s) return res.status(404).json({ error: 'not found' });
  res.json(s);
});
app.patch('/api/sessions/:id', (req, res) => {
  const s = store.renameSession(req.params.id, req.body?.title || '未命名');
  if (!s) return res.status(404).json({ error: 'not found' });
  res.json(s);
});
app.delete('/api/sessions/:id', (req, res) => {
  const id = req.params.id;
  if (!store.getSession(id)) return res.status(404).json({ error: 'not found' });
  runner.stop(id);
  store.deleteSession(id);
  res.json({ ok: true });
});

app.post('/api/sessions/:id/messages', (req, res) => {
  try {
    const text = (req.body?.text || '').trim();
    if (!text) return res.status(400).json({ error: '消息不能为空' });
    const turn = runner.startTurn(req.params.id, text);
    res.status(202).json({ turnId: turn.id });
  } catch (e) {
    err(res, e);
  }
});

app.post('/api/sessions/:id/stop', (req, res) => {
  res.json({ stopped: runner.stop(req.params.id) });
});

app.get('/api/sessions/:id/events', (req, res) => {
  const id = req.params.id;
  if (!store.getSession(id)) return res.status(404).end();
  res.writeHead(200, {
    'Content-Type': 'text/event-stream',
    'Cache-Control': 'no-cache',
    Connection: 'keep-alive',
    'X-Accel-Buffering': 'no',
  });
  res.write(': connected\n\n');
  if (!subscribers.has(id)) subscribers.set(id, new Set());
  subscribers.get(id).add(res);
  const hb = setInterval(() => {
    try {
      res.write(': hb\n\n');
    } catch {}
  }, 15000);
  req.on('close', () => {
    clearInterval(hb);
    subscribers.get(id)?.delete(res);
  });
});

// ---- files ----
function wsOf(req, res) {
  const s = store.getSession(req.params.id);
  if (!s) {
    res.status(404).json({ error: 'not found' });
    return null;
  }
  return store.workspaceDir(req.params.id);
}

app.get('/api/sessions/:id/files', (req, res) => {
  const ws = wsOf(req, res);
  if (!ws) return;
  try {
    res.json(files.listDir(ws, req.query.path || ''));
  } catch (e) {
    err(res, e);
  }
});

app.get('/api/sessions/:id/file', (req, res) => {
  const ws = wsOf(req, res);
  if (!ws) return;
  try {
    const target = files.safeResolve(ws, req.query.path || '');
    if (!fs.existsSync(target) || !fs.statSync(target).isFile())
      return res.status(404).json({ error: 'file not found' });
    res.setHeader('Content-Type', files.mimeOf(target));
    if (req.query.download === '1') {
      const basename = path.basename(target);
      const fallback = basename.replace(/[^\w.\-]/g, '_');
      const encoded = encodeURIComponent(basename).replace(
        /['()*]/g,
        (c) => '%' + c.charCodeAt(0).toString(16).toUpperCase()
      );
      res.setHeader('Content-Disposition', `attachment; filename="${fallback}"; filename*=UTF-8''${encoded}`);
    }
    fs.createReadStream(target).pipe(res);
  } catch (e) {
    err(res, e);
  }
});

const upload = multer({
  defParamCharset: 'utf8',
  limits: { fileSize: 20 * 1024 * 1024 },
  storage: multer.diskStorage({
    destination(req, file, cb) {
      const s = store.getSession(req.params.id);
      if (!s) return cb(new Error('not found'));
      const dir = path.join(store.workspaceDir(req.params.id), 'uploads');
      fs.mkdirSync(dir, { recursive: true });
      cb(null, dir);
    },
    filename(req, file, cb) {
      const safe = file.originalname.replace(/[^\w.\-一-龥]/g, '_');
      const dir = path.join(store.workspaceDir(req.params.id), 'uploads');
      let name = safe;
      let i = 1;
      while (fs.existsSync(path.join(dir, name))) {
        const ext = path.extname(safe);
        name = `${path.basename(safe, ext)}_${i++}${ext}`;
      }
      cb(null, name);
    },
  }),
});
app.post('/api/sessions/:id/files', upload.array('files', 10), (req, res) => {
  const ws = wsOf(req, res);
  if (!ws) return;
  res.json({
    uploaded: (req.files || []).map((f) => ({
      name: f.filename,
      path: path.relative(ws, f.path).split(path.sep).join('/'),
      size: f.size,
    })),
  });
});

app.get('/api/sessions/:id/archive', (req, res) => {
  const ws = wsOf(req, res);
  if (!ws) return;
  res.setHeader('Content-Type', 'application/zip');
  res.setHeader('Content-Disposition', 'attachment; filename="workspace.zip"');
  const archive = archiver('zip', { zlib: { level: 6 } });
  archive.on('error', (e) => res.status(500).end(e.message));
  archive.pipe(res);
  archive.directory(ws, false);
  archive.finalize();
});

app.listen(PORT, '0.0.0.0', () => {
  console.log(`[workbench] listening on :${PORT} data=${store.DATA_DIR} codex=${codexVersion}`);
});
