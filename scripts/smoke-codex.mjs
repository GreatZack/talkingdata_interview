// 真实 Codex CLI 冒烟：新任务 + resume 追问。需要 .env 中的密钥/端点。
import { spawn } from 'node:child_process';
import readline from 'node:readline';
import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';

const baseUrl = process.env.OPENAI_BASE_URL || 'https://api.openai.com/v1';
const model = process.env.AGENT_MODEL || 'gpt-4o';
const wire = process.env.WIRE_API || 'responses';
if (!process.env.OPENAI_API_KEY) {
  console.error('缺少 OPENAI_API_KEY');
  process.exit(2);
}
const root = fs.mkdtempSync(path.join(os.tmpdir(), 'wb-smoke-'));
const ws = path.join(root, 'ws');
const home = path.join(root, 'home');
fs.mkdirSync(ws, { recursive: true });
fs.mkdirSync(home, { recursive: true });
fs.writeFileSync(
  path.join(home, 'config.toml'),
  `model = "${model}"\nmodel_provider = "workbench"\n\n[model_providers.workbench]\nname = "workbench"\nbase_url = "${baseUrl}"\nenv_key = "OPENAI_API_KEY"\nwire_api = "${wire}"\n`
);

function run(args, label) {
  return new Promise((resolve, reject) => {
    const events = [];
    const codexJs = path.resolve('node_modules/@openai/codex/bin/codex.js');
    const child = spawn(process.execPath, [codexJs, ...args], {
      cwd: ws,
      env: { ...process.env, CODEX_HOME: home },
      stdio: ['ignore', 'pipe', 'pipe'],
    });
    let stderr = '';
    child.stderr.on('data', (d) => (stderr += d));
    const rl = readline.createInterface({ input: child.stdout });
    rl.on('line', (l) => {
      l = l.trim();
      if (!l) return;
      try {
        events.push(JSON.parse(l));
      } catch {}
    });
    const timer = setTimeout(() => child.kill('SIGKILL'), 180000);
    child.on('close', (code) => {
      clearTimeout(timer);
      resolve({ label, code, events, stderr });
    });
    child.on('error', reject);
  });
}

const base = ['--json', '--skip-git-repo-check', '-C', ws, '--sandbox', 'danger-full-access', '-m', model];
const r1 = await run(['exec', ...base, '创建文件 hello.txt，内容为 hello workbench，然后只回复 DONE'], 'new');
const thread = r1.events.find((e) => e.type === 'thread.started')?.thread_id;
const msg1 = r1.events.filter((e) => e.type === 'item.completed' && e.item?.type === 'agent_message');
const done1 = r1.events.some((e) => e.type === 'turn.completed');
let r2 = null;
if (thread) {
  r2 = await run(['exec', ...base, 'resume', thread, '--all', '再创建 hi.txt，内容为 hi，然后只回复 DONE2'], 'resume');
}
const done2 = r2?.events.some((e) => e.type === 'turn.completed');
const ok = r1.code === 0 && thread && msg1.length && done1 && done2 && fs.existsSync(path.join(ws, 'hello.txt')) && fs.existsSync(path.join(ws, 'hi.txt'));

const evidenceDir = path.resolve('docs/evidence');
fs.mkdirSync(evidenceDir, { recursive: true });
const out = { time: new Date().toISOString(), model, baseUrl, ok, thread, r1, r2 };
const file = path.join(evidenceDir, `smoke-${Date.now()}.json`);
fs.writeFileSync(file, JSON.stringify(out, null, 2));
console.log(JSON.stringify({ ok, thread, newTurnCompleted: done1, resumeTurnCompleted: done2, helloExists: fs.existsSync(path.join(ws, 'hello.txt')), hiExists: fs.existsSync(path.join(ws, 'hi.txt')), evidence: file }, null, 2));
process.exit(ok ? 0 : 1);
