import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { once } from 'node:events';
import fs from 'node:fs';
import http from 'node:http';
import net from 'node:net';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const root = fs.mkdtempSync(path.join(os.tmpdir(), 'workbench-delete-test-'));
const dataDir = path.join(root, 'data');
const victim = path.join(root, 'victim');
fs.mkdirSync(victim, { recursive: true });
fs.writeFileSync(path.join(victim, 'keep.txt'), 'must survive');

const serverPath = fileURLToPath(new URL('../server/index.js', import.meta.url));
const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
let app;
let dummy;
let failure;

async function freePort() {
  const server = net.createServer();
  server.listen(0, '127.0.0.1');
  await once(server, 'listening');
  const port = server.address().port;
  server.close();
  await once(server, 'close');
  return port;
}

try {
  dummy = http.createServer(() => {});
  dummy.listen(0, '127.0.0.1');
  await once(dummy, 'listening');
  const dummyPort = dummy.address().port;
  const port = await freePort();
  const base = `http://127.0.0.1:${port}`;
  let output = '';

  app = spawn(process.execPath, [serverPath], {
    env: {
      ...process.env,
      PORT: String(port),
      DATA_DIR: dataDir,
      CODEX_HOME: path.join(root, 'codex-home'),
      OPENAI_API_KEY: 'test-key',
      OPENAI_BASE_URL: `http://127.0.0.1:${dummyPort}/v1`,
      AGENT_MODEL: 'test-model',
      WIRE_API: 'responses',
      TURN_TIMEOUT_MS: '30000',
    },
    stdio: ['ignore', 'pipe', 'pipe'],
  });
  app.stdout.on('data', (chunk) => (output += chunk));
  app.stderr.on('data', (chunk) => (output += chunk));

  let healthy = false;
  for (let i = 0; i < 100; i++) {
    if (app.exitCode !== null) throw new Error(`测试服务提前退出：\n${output}`);
    try {
      const response = await fetch(base + '/api/health');
      if (response.ok) {
        healthy = true;
        break;
      }
    } catch {}
    await sleep(100);
  }
  assert.ok(healthy, `测试服务未启动：\n${output}`);

  const traversal = await fetch(base + '/api/sessions/..%2F..%2Fvictim', { method: 'DELETE' });
  assert.equal(traversal.status, 404);
  assert.equal(fs.readFileSync(path.join(victim, 'keep.txt'), 'utf8'), 'must survive');

  const missing = await fetch(base + '/api/sessions/00000000-0000-0000-0000-000000000000', {
    method: 'DELETE',
  });
  assert.equal(missing.status, 404);

  async function createSession() {
    const response = await fetch(base + '/api/sessions', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: '{}',
    });
    assert.equal(response.status, 201);
    return response.json();
  }

  const idle = await createSession();
  const form = new FormData();
  form.append('files', new Blob(['region,units\neast,2\n']), '销售数据.csv');
  const uploadResponse = await fetch(base + `/api/sessions/${idle.id}/files`, {
    method: 'POST',
    body: form,
  });
  assert.equal(uploadResponse.status, 200);
  const uploaded = await uploadResponse.json();
  assert.equal(uploaded.uploaded[0].name, '销售数据.csv');
  const download = await fetch(
    base +
      `/api/sessions/${idle.id}/file?path=${encodeURIComponent(uploaded.uploaded[0].path)}&download=1`
  );
  assert.equal(download.status, 200);
  assert.match(download.headers.get('content-disposition') || '', /filename\*=UTF-8''/);
  assert.equal(await download.text(), 'region,units\neast,2\n');
  const idleDelete = await fetch(base + '/api/sessions/' + idle.id, { method: 'DELETE' });
  assert.equal(idleDelete.status, 200);

  const running = await createSession();
  const message = await fetch(base + `/api/sessions/${running.id}/messages`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ text: '- 总结这份数据' }),
  });
  assert.equal(message.status, 202);
  await sleep(500);
  const runningState = await (await fetch(base + '/api/sessions/' + running.id)).json();
  const dashPromptChecked = process.platform !== 'win32';
  if (dashPromptChecked) {
    assert.equal(
      runningState.status,
      'running',
      `以短横线开头的任务应正常等待模型响应：${JSON.stringify(runningState.turns.at(-1))}\n${output}`
    );
  }
  const runningDelete = await fetch(base + '/api/sessions/' + running.id, { method: 'DELETE' });
  assert.equal(runningDelete.status, 200);

  await sleep(1500);
  const health = await fetch(base + '/api/health');
  assert.equal(health.status, 200, `运行中删除后服务异常：\n${output}`);
  const sessions = await (await fetch(base + '/api/sessions')).json();
  assert.deepEqual(sessions, []);
  assert.ok(!output.includes('TypeError'), output);

  console.log(
    JSON.stringify(
      { ok: true, traversalStatus: traversal.status, runningDeleteHealthy: true, chineseFileDownload: true, dashPromptChecked },
      null,
      2
    )
  );
} catch (error) {
  failure = error;
  console.error(error);
} finally {
  if (app && app.exitCode === null) {
    app.kill();
    await Promise.race([once(app, 'exit'), sleep(3000)]);
  }
  if (dummy) {
    dummy.closeAllConnections();
    dummy.close();
  }
  fs.rmSync(root, { recursive: true, force: true });
}

if (failure) process.exitCode = 1;
