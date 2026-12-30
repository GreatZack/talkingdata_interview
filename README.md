# 云端 Agent 助手工作台（Agent Workbench）

把 Agent CLI 的能力带进浏览器：打开工作台、新建会话、交给助手开发代码或分析材料、实时查看执行过程、获取成果、追问继续；多会话并行，关闭页面后再次回来仍可续聊。

真实执行引擎为 **Codex CLI**（`@openai/codex`），与后端、会话工作区一起运行在 **Docker 容器**中；浏览器只是瘦客户端。单用户、本地自托管，无需公网。

## 架构

```
浏览器(单页) ── REST + SSE ──> Node/Express 后端(容器内)
                                  │  spawn 子进程 + 解析 JSONL + 持久化
                                  ▼
                              Codex CLI(容器内, 每会话独立 workspace)
                                  │  HTTPS
                                  ▼
                              OpenAI 兼容模型端点
数据卷 /data: state.json · sessions/<id>/{workspace,events.jsonl} · codex-home/
```

- 后端逐行解析 `codex exec --json` 的 JSONL 事件（命令执行、文件变更、推理摘要、回复、错误），归一化后经 SSE 实时推送，并持久化到 JSON 文件与会话日志。
- 续聊用 `codex exec resume <thread_id>`，线程 id 与 `CODEX_HOME` 落在数据卷，重启容器不丢上下文。
- 容器即沙箱：`--sandbox danger-full-access` + 非 root 用户 + 不挂载宿主目录，agent 的命令与文件操作被限制在容器内。

## 快速开始（Docker）

前置：安装并启动 Docker Desktop（Linux 容器模式）。

```bash
cp .env.example .env
# 编辑 .env：填入 OPENAI_API_KEY / OPENAI_BASE_URL / AGENT_MODEL
docker compose up -d --build
```

浏览器打开 <http://127.0.0.1:8080>。

### .env 配置

| 变量 | 说明 | 示例 |
|---|---|---|
| `OPENAI_API_KEY` | 模型密钥（必填，仅存于容器 env） | `sk-...` |
| `OPENAI_BASE_URL` | OpenAI 兼容端点 | `https://api.deepseek.com/v1` |
| `AGENT_MODEL` | 模型名（需支持 tool calling） | `deepseek-chat` |
| `WIRE_API` | Codex 0.130 仅支持 `responses`；端点需支持 `/v1/responses` | `responses` |
| `PORT` | 服务端口 | `8080` |
| `TURN_TIMEOUT_MS` | 单轮超时 | `600000` |
| `NPM_REGISTRY` | 构建用 npm 镜像 | `https://registry.npmmirror.com` |

官方 OpenAI 示例：`OPENAI_BASE_URL=https://api.openai.com/v1`、`WIRE_API=responses`、`AGENT_MODEL=gpt-5.1-codex`。

## 使用

1. 左栏「＋新建」创建会话；输入任务，Enter 发送。
2. 中栏实时显示助手回复与可折叠执行步骤（命令+退出码+输出、文件变更、推理、任务清单）。
3. 右栏浏览/上传/预览/下载工作区文件，或「下载整包 zip」。
4. 运行中可「停止」；完成后直接追问，助手在同一上下文继续。
5. 多会话切换；刷新、关页重开、`docker compose restart` 后历史与上下文仍在。

演示材料与脚本见 [`demo/`](demo/demo-script.md)：一次代码开发（csvstat.py）+ 一次日常分析（销售报告 report.md / summary.xlsx），含追问与多会话恢复。

## 验证

```bash
# 核心接口回归：删除安全、中文文件名、短横线指令（使用临时目录和模拟端点）
docker compose exec workbench npm test

# 真实 CLI 冒烟（新任务 + resume），证据写入 docs/evidence/
docker compose exec workbench node scripts/smoke-codex.mjs
```

运行截图与日志见 `docs/evidence/`。

## 验证结果（实测）

- **容器内真实冒烟 `ok=true`**：新任务与 resume 追问均 `turn.completed`，`hello.txt`/`hi.txt` 均生成（`docs/evidence/smoke-container.json`）。
- **重启续聊**：`docker compose restart` 后会话保留（2→2），追问凭上下文答出之前生成的 `report.md` / `summary.xlsx`。
- **代码开发演示**：生成 `csvstat.py` + `README.md` 并运行验证（截图 02/03）。
- **日常分析演示**：上传销售 CSV + 会议纪要 → `report.md`（含毛利率 46.03% 等真实计算）+ `summary.xlsx`；追问追加 5 条要点与下季度建议（截图 04/05/06）。
- **多会话**：列表并存、切换、刷新恢复（截图 07）。

![代码开发任务](docs/evidence/02-code-done.png)

![销售分析报告预览](docs/evidence/06-report-preview.png)

## 本地开发（不经 Docker）

```bash
npm install
# 设置环境变量或导出 .env 后
npm start
```

## 已知限制

- 单用户、无多租户/鉴权；默认仅绑定 `127.0.0.1`，请勿直接暴露公网。
- 容器即沙箱，agent 只能操作容器内环境，不能访问宿主桌面/本地应用；请勿挂载宿主敏感目录。
- 持久化为 JSON 文件（单用户简化），非数据库；超大规模会话不适用。
- Codex 0.130 仅支持 Responses 协议（`wire_api=responses`），兼容中继须支持 `/v1/responses`；模型需支持 tool calling。
- 续聊依赖数据卷中的 `CODEX_HOME`；删除数据卷会丢失上下文。
- 单轮有超时（默认 10 分钟）；无 HTTPS、无移动端深度适配。
- 镜像含 python 数据栈（pandas/openpyxl）以支撑日常分析，体积偏大。
- 模型 API 费用由使用者密钥承担。

## 许可

MIT，见 [LICENSE](LICENSE)。
