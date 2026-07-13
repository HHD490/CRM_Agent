# CRM 商机获取 Agent PoC 验收结果

验收日期：2026-07-13（Asia/Shanghai）

本报告严格区分自动化验证、离线 replay E2E、live 静态/模拟配置验证和真实 live API/浏览器观察。`PASS` 只用于实际执行并退出为 0 的命令或实际通过的离线 E2E；没有凭据或输入的项目统一标为 `NOT RUN`。

## 1. 执行环境与证据边界

| 项目 | 本轮事实 |
| --- | --- |
| 源码基线 | `codex/crm-agent-poc`，Task 12 guard commit `d5a43ce` 后执行 Task 13 |
| 操作系统时区 | Asia/Shanghai |
| Node.js | `v24.2.0`（本轮实际自动验证运行时） |
| pnpm | `10.12.1` |
| README 目标运行时 | Node 22 LTS、pnpm 10；本轮没有在 Node 22 上另跑一遍，不能写成 Node 22 实测通过 |
| `OPENAI_API_KEY` | 未设置；仅检查 presence，未读取或输出值 |
| 真实双人普通话音频 | 不可用 |
| 可操作麦克风与 live 浏览器 | 本轮未提供，且本任务明确不调用 in-app browser |
| 外部 live API | 本轮不调用 |

最终自动门禁执行窗口：2026-07-13 21:01:35–21:03:35（`+0800`）。下列耗时取自命令的 `/usr/bin/time -p` `real` 值；live static/mock 使用 Vitest 自报时长。

## 2. 自动化单元、静态、构建与数据库层

| 命令 | 结果 | 实际证据 |
| --- | --- | --- |
| `AI_MODE=replay pnpm lint` | **PASS** | exit 0；0 error / 0 warning；`real 2.05s` |
| `AI_MODE=replay pnpm test` | **PASS** | 30 files / 302 tests；0 failed；Vitest 2.76s，命令 `real 3.11s` |
| `pnpm exec tsc --noEmit` | **PASS** | exit 0；无诊断；`real 0.93s` |
| `AI_MODE=replay OPENAI_API_KEY= pnpm build` | **PASS** | 编译、TypeScript、10/10 page-data generation 与 route 生成完成；`real 4.89s` |
| `DATABASE_URL=/tmp/crm-agent-task13-acceptance.db pnpm db:migrate` | **PASS** | 临时 SQLite 文件迁移成功；`real 0.43s` |
| `pnpm db:generate` | **PASS** | 6 tables；`No schema changes, nothing to migrate`；`real 1.01s` |

数据库 CLI 验证通过 `drizzle.config.ts` 使用 `DATABASE_URL`；`MIGRATIONS_FOLDER` 只覆盖应用 runtime 自动迁移目录，不属于 `pnpm db:migrate` 的 CLI 配置。

Build 保留一个既有的 Turbopack NFT trace warning：本地音频路径的动态文件系统操作导致项目范围 trace。它没有使编译、类型检查或页面生成失败；本轮未把 warning 隐藏或写成 0 warning。

## 3. 离线 replay E2E 与降级路径

| 命令或检查 | 结果 | 证据范围 |
| --- | --- | --- |
| `AI_MODE=replay OPENAI_API_KEY= pnpm test:e2e` | **PASS** | 1/1 Playwright；测试 3.1s，命令 `real 3.56s`；随机数据库目录已删除 |
| 六个黄金场景 exact projection | **PASS** | 完整 302 项套件中的 6 个 deterministic projection 均通过 |
| 无 key 的主演示降级 | **PASS** | E2E 实际显示“演示回放”、`30 万 → 50 万`、设备商机和本地 `CRM-OPP-` ID |
| 导出 | **PASS（自动测试）** | export route 在完整套件中通过；本轮没有把它写成浏览器实操 |

离线 E2E 的网络安全契约是：Next server 只绑定 `127.0.0.1`，Node preload 只允许 loopback，浏览器拦截非本地 HTTP(S) 与 WebSocket，并在结束后删除随机 SQLite 目录。此层不证明 live 模型质量。

## 4. live 静态/配置与 mock 层

| 检查 | 结果 | 能证明什么 | 不能证明什么 |
| --- | --- | --- | --- |
| `STT_MODEL` 与 `REALTIME_TRANSCRIPTION_MODEL` 分离 | **PASS（静态）** | `.env.example` 与实际读取点分别配置文件和实时转写；未保留代码不读取的 `REALTIME_MODEL` | 模型在当前账户真实可用 |
| live provider factory / STT adapter mock 测试 | **PASS（mock）** | 缺 key 拒绝、文件 diarized request contract、结构化模型配置 | 真实文件准确率、延迟、speaker 质量 |
| Realtime call route / hook mock 测试 | **PASS（mock）** | 实时转写配置、completed-only 分析、人工 speaker 标签、断线与收口行为 | 真实 WebRTC 连接、麦克风、网络延迟 |
| 文件导入 route 自动测试 | **PASS（mock/route）** | MIME/大小/WAV 时长、speaker/timestamp 持久化与收口逻辑 | 真实 MP3/M4A 时长解析或真实音频 diarization |

专门的 live static/mock 命令如下，实际结果为 5 files / 53 tests，0 failed，Vitest duration 860ms：

```bash
AI_MODE=live pnpm exec vitest run \
  src/server/services/provider-factory.test.ts \
  src/server/providers/stt/openai-stt.test.ts \
  src/app/api/realtime/call/route.test.ts \
  src/features/realtime/useRealtimeTranscription.test.tsx \
  src/app/api/sessions/import/route.test.ts
```

文件 diarization 在本报告中只作为实现和自动测试证据，不冒充真实双人录音实测。实时模式也不声称自动 diarization：它通过“当前说话人：销售 / 客户”选择器生成 `manual_sales` / `manual_customer` 映射。

## 5. 真实 live API / 文件 / 实时浏览器层

| 验收项 | 状态 | 具体阻塞 |
| --- | --- | --- |
| `AI_MODE=live` 真实文件上传 | **NOT RUN** | `OPENAI_API_KEY` 未设置，且没有经许可的真实双人普通话 MP3/WAV/M4A |
| 真实文件 speaker/timestamp diarization | **NOT RUN** | 同上；不从 fixture 或 mock 推导 live 指标 |
| `AI_MODE=live` Realtime API/WebRTC | **NOT RUN** | `OPENAI_API_KEY` 未设置，本轮不调用 live API |
| 2–3 分钟双人普通话实时会话 | **NOT RUN** | 没有可操作麦克风、真实双人输入和 live 浏览器 |
| live 证据跳转、预算 30 万→50 万、结束收口 | **NOT RUN** | 没有真实 live 会话可供带时间戳观察 |

### 未认领的 live 指标

| 指标 | 文件上传 | 实时对话 |
| --- | --- | --- |
| 转写/字幕延迟 | —（NOT RUN） | —（NOT RUN） |
| 商机创建或更新延迟 | —（NOT RUN） | —（NOT RUN） |
| 转写准确率 | —（NOT RUN） | —（NOT RUN） |
| diarization / speaker 准确率 | —（NOT RUN） | 不适用为自动指标；人工选择也未实操 |
| 预算更新观察时间 | —（NOT RUN） | —（NOT RUN） |
| 证据导航观察时间 | —（NOT RUN） | —（NOT RUN） |
| reconciliation 完成时间 | —（NOT RUN） | —（NOT RUN） |

目标“实时字幕 1–2 秒、稳定语句后商机约 5 秒可见”来自产品设计，不是本轮测量结果。

## 6. 最终验收清单

| 验收点 | 本轮结论 | 证据层级 |
| --- | --- | --- |
| lint/test/tsc/build/db | **PASS** | 自动化 |
| 无 key 的安全 replay E2E | **PASS** | 离线 replay E2E |
| 六个黄金场景 exact projection | **PASS** | 自动化 fixture |
| 文件导入保留 diarized speaker/timestamp | AUTOMATED ONLY / LIVE NOT RUN | mock + route 自动测试 |
| 实时只提交 completed item，并用显式 speaker 选择 | AUTOMATED ONLY / LIVE NOT RUN | hook/route 自动测试 |
| 人工字段锁阻止 AI 静默覆盖 | **PASS（自动化）** | 状态管理与 API 自动测试 |
| 结束收口补齐 intentional missed field | **PASS（自动化）** | 黄金场景自动测试 |
| UI 区分 live、disconnected、待核对与 replay | **PASS（自动化）/ LIVE BROWSER NOT RUN** | 组件自动测试；live 浏览器未运行 |
| 模拟同步不冒充真实 CRM 写入 | **PASS** | 文案自动测试 + replay E2E |

### 结论

离线主演示和自动化实现契约达到本轮验收门槛。真实 live 文件与 realtime 层仍为 `NOT RUN`，不能据此宣称 live 可用、达到延迟目标或具备真实 diarization 准确率；需在具备 key、授权输入和可记录人工观察后单独补验。
