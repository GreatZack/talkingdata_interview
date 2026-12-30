import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';

export const DATA_DIR = path.resolve(process.env.DATA_DIR || './data');
const SESSIONS_DIR = path.join(DATA_DIR, 'sessions');
const STATE_FILE = path.join(DATA_DIR, 'state.json');

fs.mkdirSync(SESSIONS_DIR, { recursive: true });

function load() {
  try {
    return JSON.parse(fs.readFileSync(STATE_FILE, 'utf8'));
  } catch {
    return { sessions: {} };
  }
}
let state = load();

function save() {
  const tmp = STATE_FILE + '.tmp';
  fs.writeFileSync(tmp, JSON.stringify(state, null, 2));
  fs.renameSync(tmp, STATE_FILE);
}

export function workspaceDir(id) {
  return path.join(SESSIONS_DIR, id, 'workspace');
}
function journalFile(id) {
  return path.join(SESSIONS_DIR, id, 'events.jsonl');
}
export function appendJournal(id, line) {
  try {
    fs.mkdirSync(path.dirname(journalFile(id)), { recursive: true });
    fs.appendFileSync(journalFile(id), line + '\n');
  } catch {}
}

export function createSession(title) {
  const id = crypto.randomUUID();
  const now = Date.now();
  state.sessions[id] = {
    id,
    title: title || '新会话',
    createdAt: now,
    updatedAt: now,
    codexThreadId: null,
    status: 'idle',
    turns: [],
  };
  fs.mkdirSync(workspaceDir(id), { recursive: true });
  save();
  return state.sessions[id];
}

export function listSessions() {
  return Object.values(state.sessions)
    .sort((a, b) => b.updatedAt - a.updatedAt)
    .map((s) => ({
      id: s.id,
      title: s.title,
      updatedAt: s.updatedAt,
      status: s.status,
      turnCount: s.turns.length,
    }));
}

export function getSession(id) {
  return Object.hasOwn(state.sessions, id) ? state.sessions[id] : null;
}

export function deleteSession(id) {
  const validId = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(id);
  if (!validId || !getSession(id)) return false;
  delete state.sessions[id];
  save();
  try {
    fs.rmSync(path.join(SESSIONS_DIR, id), { recursive: true, force: true });
  } catch {}
  return true;
}

export function renameSession(id, title) {
  const s = getSession(id);
  if (s) {
    s.title = title;
    s.updatedAt = Date.now();
    save();
  }
  return s;
}

export function addTurn(id, prompt) {
  const s = getSession(id);
  const turn = {
    id: crypto.randomUUID(),
    prompt,
    status: 'queued',
    startedAt: null,
    endedAt: null,
    usage: null,
    error: null,
    seq: 0,
    items: [],
  };
  s.turns.push(turn);
  s.updatedAt = Date.now();
  if (s.turns.length === 1 && s.title === '新会话') {
    s.title = prompt.slice(0, 30);
  }
  save();
  return turn;
}

export function getTurn(id, turnId) {
  const s = getSession(id);
  return s ? s.turns.find((t) => t.id === turnId) : null;
}

export function updateTurn(id, turnId, patch) {
  const t = getTurn(id, turnId);
  if (t) Object.assign(t, patch);
  const s = getSession(id);
  if (s) s.updatedAt = Date.now();
  save();
  return t;
}

export function appendItem(id, turnId, item) {
  const t = getTurn(id, turnId);
  if (!t) return null;
  const withSeq = { ...item, seq: t.seq++ };
  t.items.push(withSeq);
  save();
  return withSeq;
}

export function setThreadId(id, threadId) {
  const s = getSession(id);
  if (s) {
    s.codexThreadId = threadId;
    save();
  }
}

export function setStatus(id, status) {
  const s = getSession(id);
  if (s) {
    s.status = status;
    save();
  }
}

export function markInterrupted() {
  for (const s of Object.values(state.sessions)) {
    if (s.status === 'running') s.status = 'interrupted';
    for (const t of s.turns) {
      if (t.status === 'running' || t.status === 'queued') {
        t.status = 'interrupted';
        t.endedAt = Date.now();
      }
    }
  }
  save();
}
