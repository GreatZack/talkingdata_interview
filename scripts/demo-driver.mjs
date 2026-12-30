// UI 自动化取证：真实任务（API 驱动）+ 界面截图（puppeteer-core + 系统 Chrome）。
import puppeteer from 'puppeteer-core';
import fs from 'node:fs';
import path from 'node:path';

const BASE = process.env.BASE_URL || 'http://127.0.0.1:8080';
const CHROME = process.env.CHROME_PATH || 'C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe';
const EV = path.resolve('docs/evidence');
fs.mkdirSync(EV, { recursive: true });
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

async function api(p, o) {
  const r = await fetch(BASE + p, o);
  if (!r.ok) throw new Error(`${p} -> ${r.status} ${await r.text()}`);
  return r.json();
}
async function waitIdle(id, timeout = 300000) {
  const t0 = Date.now();
  while (Date.now() - t0 < timeout) {
    const s = await api('/api/sessions/' + id);
    if (s.status !== 'running') return s;
    await sleep(3000);
  }
  throw new Error('timeout waiting ' + id);
}
async function send(id, text) {
  await api('/api/sessions/' + id + '/messages', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ text }),
  });
  return waitIdle(id);
}
async function upload(id, files) {
  const fd = new FormData();
  for (const f of files) {
    const buf = fs.readFileSync(f);
    fd.append('files', new Blob([buf]), path.basename(f));
  }
  const r = await fetch(BASE + '/api/sessions/' + id + '/files', { method: 'POST', body: fd });
  return r.json();
}

const browser = await puppeteer.launch({
  executablePath: CHROME,
  headless: 'new',
  args: ['--no-sandbox', '--disable-dev-shm-usage', '--window-size=1440,900', '--lang=zh-CN'],
  defaultViewport: { width: 1440, height: 900 },
});
const page = await browser.newPage();
const shot = async (name) => {
  await sleep(800);
  await page.screenshot({ path: path.join(EV, name + '.png') });
  console.log('shot', name);
};
const summary = { base: BASE, time: new Date().toISOString(), sessions: {} };

try {
  await page.goto(BASE, { waitUntil: 'networkidle0' });
  await shot('01-home');

  // 会话 A：代码开发（首个任务用 UI 发送，证明交互）
  await page.click('#newBtn');
  await sleep(1200);
  const idA = await page.evaluate(() => location.hash.replace('#/s/', ''));
  await page.type('#input', '用 Python 写一个命令行工具 csvstat.py：读取 CSV 文件路径参数，输出每列的类型、缺失率、数值列的 min/max/mean，结果打印为 JSON。附一个 README.md 说明用法。');
  await page.click('#sendBtn');
  const sA1 = await waitIdle(idA);
  await page.goto(BASE + '#/s/' + idA, { waitUntil: 'networkidle0' });
  await shot('02-code-done');
  summary.sessions.A = { id: idA, turn1: sA1.status };

  // 追问（API 驱动）
  const sA2 = await send(idA, '很好。增加 --group-by 列名 和 --top N 两个参数：按该列分组对 units 列求和，取前 N 组，输出 Markdown 表格。更新 README.md，并用 uploads 或示例数据运行验证。');
  await page.goto(BASE + '#/s/' + idA, { waitUntil: 'networkidle0' });
  await shot('03-code-followup');
  summary.sessions.A.turn2 = sA2.status;

  // 会话 B：日常分析
  const sB = await api('/api/sessions', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ title: '销售材料分析' }) });
  const idB = sB.id;
  await upload(idB, ['demo/materials/sales_2025.csv', 'demo/materials/meeting_notes.txt']);
  const sB1 = await send(idB, '分析 uploads/sales_2025.csv 销售数据，并结合 uploads/meeting_notes.txt 会议纪要，写一份分析报告 report.md（含分区域/分产品汇总、毛利分析、结论与建议），并用 python3 生成数据汇总表 summary.xlsx。');
  await page.goto(BASE + '#/s/' + idB, { waitUntil: 'networkidle0' });
  await shot('04-analysis-done');
  summary.sessions.B = { id: idB, turn1: sB1.status };

  // 追问
  const sB2 = await send(idB, '把报告浓缩成 5 条要点，并补充下季度建议，追加到 report.md 末尾。');
  await page.goto(BASE + '#/s/' + idB, { waitUntil: 'networkidle0' });
  await shot('05-analysis-followup');
  summary.sessions.B.turn2 = sB2.status;

  // 预览 report.md
  await page.evaluate(() => {
    const entries = [...document.querySelectorAll('#files .fentry')];
    const e = entries.find((x) => x.textContent.includes('report.md'));
    if (e) e.click();
  });
  await sleep(1500);
  await shot('06-report-preview');
  await page.click('#pvClose').catch(() => {});

  // 会话列表
  await page.goto(BASE, { waitUntil: 'networkidle0' });
  await shot('07-sessions');

  summary.ok = true;
} catch (e) {
  summary.ok = false;
  summary.error = String(e);
  await shot('99-error').catch(() => {});
} finally {
  fs.writeFileSync(path.join(EV, 'demo-summary.json'), JSON.stringify(summary, null, 2));
  console.log(JSON.stringify(summary, null, 2));
  await browser.close();
}
process.exit(summary.ok ? 0 : 1);
