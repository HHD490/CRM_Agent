# CRM 商机获取 Agent PoC

这是一个可本地演示的 CRM 商机获取 Agent：把销售与客户的录音文件或实时普通话对话转换为稳定文本，从客户原话中创建、更新和收口商机，并保留字段证据、变更历史、人工纠错和本地模拟 CRM 同步。

本仓库是演示级 PoC，不是生产系统。稳定主演示使用完全离线的黄金回放；`AI_MODE=live` 是可选适配器验证路径，需要有效的 OpenAI API key、外部网络和合适的音频或麦克风输入。

## 环境要求

- 推荐并以项目契约要求：Node.js 22 LTS、pnpm 10。
- `package.json` 接受 Node.js `>=22`。本轮自动验收实际运行在 Node.js `v24.2.0`、pnpm `10.12.1`；这不等于 Node 22 已在本轮实测，详见 [`docs/acceptance-results.md`](docs/acceptance-results.md)。
- SQLite 为本地数据库，不需要另装数据库服务。

## 安装与初始化

```bash
corepack enable
pnpm install
cp .env.example .env
mkdir -p data
pnpm db:migrate
```

默认数据库是 `./data/crm-agent.db`。`pnpm db:migrate` 由 Drizzle Kit CLI 通过 `drizzle.config.ts` 读取 `DATABASE_URL`；它不读取 `MIGRATIONS_FOLDER`。应用首次初始化 runtime 时也会自动迁移，此时才使用 `MIGRATIONS_FOLDER` 覆盖迁移目录，未设置则使用仓库的 `./drizzle`。`.env` 已被 Git 忽略，不要把真实 API key 写入或提交到其他文件。

## 环境变量

| 变量 | 默认示例 | 用途 |
| --- | --- | --- |
| `AI_MODE` | `replay` | `replay` 使用冻结场景且不调用外部模型；`live` 使用 OpenAI 适配器。其他值会被拒绝。 |
| `OPENAI_API_KEY` | 空 | 仅 `live` 必需，服务端使用；`replay` 不需要。 |
| `OPPORTUNITY_MODEL` | `gpt-5-mini` | live 结构化商机提取模型。 |
| `STT_MODEL` | `gpt-4o-transcribe-diarize` | live 文件导入的带说话人转写模型；与实时转写模型分开。 |
| `REALTIME_TRANSCRIPTION_MODEL` | `gpt-4o-transcribe` | live WebRTC 会话的实时转写模型；实时角色仍由人工选择。 |
| `REPLAY_SCENARIO` | `enterprise_budget_change` | replay 默认场景；接受任一内置 `REPLAY_CATALOG` ID。当前目录包含六个验收黄金场景和兼容场景 `sales_only_introduction`；界面“黄金演示数据集”按钮仍只通过公开导入链路载入企业软件和设备采购场景。 |
| `DATABASE_URL` | `./data/crm-agent.db` | SQLite 文件路径。相对路径以当前工作目录为基准。 |
| `MIGRATIONS_FOLDER` | 空 | 仅用于应用 runtime 自动迁移的可选目录覆盖；Drizzle Kit CLI 不读取它。为空时 runtime 使用仓库的 `./drizzle`。 |

Playwright 会自行设置 `E2E_LOOPBACK_ONLY`、`CRM_E2E_DATABASE_DIRECTORY` 和 `NODE_OPTIONS` 来隔离网络与数据库；日常启动不需要手工配置这些测试变量。

## 稳定离线演示：replay

```bash
AI_MODE=replay OPENAI_API_KEY= pnpm dev
```

打开 `http://127.0.0.1:3000`，依次操作：

1. 点击“开始商机识别”。
2. 点击“载入黄金演示数据集”。页面会明确显示“演示回放”，不会把冻结结果说成现场识别。
3. 查看“华东 CRM 升级项目”的 `30 万 → 50 万`、原文证据和收口补全的下一步行动。
4. 进入“商机库”查看独立的“边缘服务器采购”。
5. 进入“模拟 CRM 同步”，生成 `CRM-OPP-` 本地编号。它不会写入真实 CRM。

完整的 2–3 分钟讲解与提供方失败切换见 [`docs/demo-script.md`](docs/demo-script.md)。如果 live 提供方失败，保留错误提示，返回开始页并切换到“载入黄金演示数据集”；不要把回放描述为刚才的现场对话。

## 可选 live 模式

在被 Git 忽略的 `.env` 中至少设置：

```dotenv
AI_MODE=live
OPENAI_API_KEY=your-server-side-key
STT_MODEL=gpt-4o-transcribe-diarize
REALTIME_TRANSCRIPTION_MODEL=gpt-4o-transcribe
OPPORTUNITY_MODEL=gpt-5-mini
```

然后启动：

```bash
pnpm dev
```

### 录音文件导入

- 支持 MP3、WAV、M4A；文件必须使用匹配的扩展名与 MIME 类型。
- 文件上限为 25 MB（实现字节上限为 `25 * 1024 * 1024`），演示材料限制在 10 分钟以内。
- 当前服务端可直接解析并拒绝超过 10 分钟的 WAV；MP3/M4A 仍需演示人员预先核对时长，不能宣称所有格式都已自动验证时长。
- live 文件适配器请求 diarized transcript，保留提供方 speaker 与时间戳；导入后再把 speaker 映射为销售或客户。自动说话人分离只适用于支持的文件导入路径。

### 实时对话

1. 在浏览器站点权限中允许麦克风，并确认系统输入设备可用。
2. 创建实时会话后，每次换人前显式选择“当前说话人：销售 / 客户”。
3. 临时字幕仅用于显示；只有 completed transcription item 才进入商机分析。
4. 结束时上传本地证据音频并执行 reconciliation。断线或音频上传失败时保留已完成文本和商机，并显示降级状态。

实时转写不承诺自动 diarization。界面中的 `manual_sales` / `manual_customer` 是人工选择映射的合成标签，不是提供方自动识别出的真实说话人。

## 验证命令

```bash
AI_MODE=replay pnpm lint
AI_MODE=replay pnpm test
pnpm exec tsc --noEmit
AI_MODE=replay OPENAI_API_KEY= pnpm build
AI_MODE=replay OPENAI_API_KEY= pnpm test:e2e
pnpm db:generate
```

`test:e2e` 使用随机临时 SQLite 目录、仅 loopback 的 Node preload 和浏览器 HTTP/WebSocket 拦截器，不依赖 API key。实际验收结果、未运行的 live 项目和未认领指标见 [`docs/acceptance-results.md`](docs/acceptance-results.md)。

## PoC 边界

- 没有真实 Dynamics 365、Salesforce 或客户自建 CRM 连接；同步、外部 ID 和失败重试都只保存在本地 PoC 数据库。
- 没有登录、租户、角色权限、生产级加密/审计/合规、数据保留、高可用或灾难恢复。
- 不承诺任意录音、多人复杂会议、频繁抢话、方言、强口音或强噪声下的生产级准确率。
- 不包含移动端、电话/会议平台插件、销售预测、自动外呼、自动邮件或自动执行跟进任务。
- 六个黄金场景是确定性验收 fixture，不是准确率基准；生成 WAV 只用于通过真实导入校验链路，转写与商机结果来自冻结 replay 数据。
- live 延迟、准确率和 diarization 指标只有在真实 API、真实音频/麦克风和带时间戳的人工观察完成后才能认领。

## 相关文档

- [产品设计](docs/superpowers/specs/2026-07-12-crm-opportunity-agent-poc-design.md)
- [演示脚本](docs/demo-script.md)
- [验收结果](docs/acceptance-results.md)
- [黄金演示数据说明](public/demo/README.md)
