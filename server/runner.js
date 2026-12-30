import { spawn } from 'node:child_process';
import readline from 'node:readline';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import * as store from './store.js';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const CODEX_JS = path.resolve(__dirname, '..', 'node_modules/@openai/codex/bin/codex.js');

const TIMEOUT = parseInt(process.env.TURN_TIMEOUT_MS || '600000', 10);
const running = new Map();
let broadcast = () => {};
export function setBroadcast(fn) {
  broadcast = fn;
}
export function isRunning(id) {
  return running.has(id);
}

function codexHome() {
  return process.env.CODEX_HOME || path.join(store.DATA_DIR, 'codex-home');
}

export function ensureCodexConfig() {
  const home = codexHome();
  process.env.CODEX_HOME = home;
  fs.mkdirSync(home, { recursive: true });
  const baseUrl = process.env.OPENAI_BASE_URL || 'https://api.openai.com/v1';
  const model = process.env.AGENT_MODEL || 'gpt-4o';
  const wire = process.env.WIRE_API || 'responses';
  const toml = [
    `model = "${model}"`,
    `model_provider = "workbench"`,
    ``,
    `[model_providers.workbench]`,
    `name = "workbench"`,
    `base_url = "${baseUrl}"`,
    `env_key = "OPENAI_API_KEY"`,
    `wire_api = "${wire}"`,
    ``,
  ].join('\n');
  fs.writeFileSync(path.join(home, 'config.toml'), toml);
}

function buildArgs(session) {
  const ws = store.workspaceDir(session.id);
  const base = ['--json', '--skip-git-repo-check', '-C', ws, '--sandbox', 'danger-full-access'];
  const model = process.env.AGENT_MODEL;
  if (model) base.push('-m', model);
  if (session.codexThreadId) {
    return ['exec', ...base, 'resume', session.codexThreadId, '--all', '-'];
  }
  return ['exec', ...base, '-'];
}

function normalize(item) {
  const t = item.type;
  if (t === 'agent_message') return { type: 'agent_message', text: item.text || '' };
  if (t === 'reasoning') return { type: 'reasoning', text: item.text || '' };
  if (t === 'command_execution')
    return {
      type: 'command',
      command: item.command,
      output: item.aggregated_output || '',
      exitCode: item.exit_code,
      status: item.status,
    };
  if (t === 'file_change')
    return { type: 'file_change', changes: item.changes || [], status: item.status };
  if (t === 'todo_list') return { type: 'todo', items: item.items || [] };
  if (t === 'error') return { type: 'error', message: item.message };
  return { type: 'tool', tool: t, raw: item };
}

function handleEvent(id, turnId, ev) {
  switch (ev.type) {
    case 'thread.started':
      store.setThreadId(id, ev.thread_id);
      break;
    case 'turn.completed':
      store.updateTurn(id, turnId, {
        status: 'completed',
        endedAt: Date.now(),
        usage: ev.usage || null,
      });
      broadcast(id, { type: 'turn', turnId, status: 'completed', usage: ev.usage });
      break;
    case 'turn.failed':
      store.updateTurn(id, turnId, {
        status: 'failed',
        endedAt: Date.now(),
        error: ev.error?.message || 'turn failed',
      });
      broadcast(id, { type: 'turn', turnId, status: 'failed', error: ev.error?.message });
      break;
    case 'error':
      store.appendItem(id, turnId, { type: 'error', message: ev.message });
      broadcast(id, { type: 'item', turnId, item: { type: 'error', message: ev.message } });
      break;
    case 'item.completed':
    case 'item.updated': {
      const n = normalize(ev.item);
      const saved = store.appendItem(id, turnId, n);
      broadcast(id, { type: 'item', turnId, item: saved });
      break;
    }
    default:
      break;
  }
}

export function startTurn(id, prompt) {
  const s = store.getSession(id);
  if (!s) {
    const e = new Error('session not found');
    e.code = 404;
    throw e;
  }
  if (running.has(id)) {
    const e = new Error('会话正在运行，请等待或停止');
    e.code = 409;
    throw e;
  }
  const turn = store.addTurn(id, prompt);
  store.updateTurn(id, turn.id, { status: 'running', startedAt: Date.now() });
  store.setStatus(id, 'running');

  const child = spawn(process.execPath, [CODEX_JS, ...buildArgs(s)], {
    cwd: store.workspaceDir(id),
    env: { ...process.env, CODEX_HOME: codexHome() },
    detached: true,
    stdio: ['pipe', 'pipe', 'pipe'],
  });
  child.stdin.on('error', () => {});
  child.stdin.end(prompt);
  let stderr = '';
  child.stderr.on('data', (d) => (stderr += d.toString()));
  const rl = readline.createInterface({ input: child.stdout });
  rl.on('line', (line) => {
    line = line.trim();
    if (!line) return;
    store.appendJournal(id, line);
    let ev;
    try {
      ev = JSON.parse(line);
    } catch {
      return;
    }
    handleEvent(id, turn.id, ev);
  });

  const timer = setTimeout(() => stop(id, 'timeout'), TIMEOUT);
  running.set(id, { child, turnId: turn.id, timer });
  broadcast(id, { type: 'turn', turnId: turn.id, status: 'running' });

  child.on('error', (err) => {
    clearTimeout(timer);
    running.delete(id);
    store.updateTurn(id, turn.id, {
      status: 'failed',
      endedAt: Date.now(),
      error: '无法启动 codex：' + err.message,
    });
    store.setStatus(id, 'idle');
    broadcast(id, { type: 'turn', turnId: turn.id, status: 'failed', error: err.message });
  });

  child.on('close', (code, signal) => {
    clearTimeout(timer);
    running.delete(id);
    const t = store.getTurn(id, turn.id);
    if (t && t.status === 'running') {
      store.updateTurn(id, turn.id, {
        status: signal ? 'cancelled' : code === 0 ? 'completed' : 'failed',
        endedAt: Date.now(),
        error: !signal && code !== 0 ? stderr.slice(-2000) || `exit ${code}` : null,
      });
    }
    store.setStatus(id, 'idle');
    const status = store.getTurn(id, turn.id)?.status;
    if (status) broadcast(id, { type: 'turn', turnId: turn.id, status });
  });
  return turn;
}

export function stop(id, reason = 'cancelled') {
  const r = running.get(id);
  if (!r) return false;
  const status = reason === 'timeout' ? 'failed' : 'cancelled';
  store.updateTurn(id, r.turnId, {
    status,
    endedAt: Date.now(),
    error: reason === 'timeout' ? '执行超时' : '用户停止',
  });
  try {
    process.kill(-r.child.pid, 'SIGTERM');
  } catch {
    try {
      r.child.kill('SIGTERM');
    } catch {}
  }
  setTimeout(() => {
    try {
      process.kill(-r.child.pid, 'SIGKILL');
    } catch {}
  }, 5000);
  broadcast(id, { type: 'turn', turnId: r.turnId, status });
  return true;
}
