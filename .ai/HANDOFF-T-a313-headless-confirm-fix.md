# Flow 无头修复确认交接

## 改动与假设

- `src/flow/execution/repair.ts`：仅 `/flow go` 的计划修复确认在 RPC 或无 UI 时自动同意，沿用原修复 prompt 和错误状态；TUI 仍等选择。选择这个业务入口是因为它覆盖该确认的所有调用方，包括 `hasUI=true` 的 RPC，不需要在驱动里匹配文案或修改全局确认。RPC 客户端即便前面有人，也按 RPC 处理；其他确认不变。`print` / `json` 是一次性进程，投递成功后调用命令上下文的 `waitForIdle()`，避免命令返回即关闭活跃回合；RPC 和 TUI 不增加这一等待。
- 自动应答在投递前发 `[pi-flow:auto-confirm-repair]` 通知（RPC 客户端可从通知事件检索），并追加 `pi-flow-auto-confirm-repair` 会话记录（包括 Flow id、模式和校验错误）。无 UI 时不依赖通知；未启用会话持久化时不会有会话文件。
- `tests/flow-smoke.mjs` 用含非法 checkbox 的验收标准和非法 Flow JSON（删 `source`、`goals = {}`），经 `/flow go` 执行真实校验和修复分支；替身覆盖 RPC 与无 UI、中英文留痕、TUI 同意/拒绝、投递次数及仅一次性模式等待修复收口。`docs/runtime-contracts.md` 记录行为。

## 验证

均在 Win/WSL 隔离镜像，Node 22.19.0；完整日志在本次 Flow 的 `evidence/`，不进 Git。

- 修复前，定向运行 `tests/flow-smoke.mjs` 的新增场景退出 1，确认 RPC 和无 UI 都在等待；修复后，新增场景及相邻的 malformed、报告投影失败和 running validation 场景退出 0。完整 flow smoke 在修复前已可于无关 `flowReportPublicationLifecycleScenario` 超时，因此定向运行只选了相关场景，保留原断言和测试锁。见 `red-targeted.log`、`green-targeted.log`。
- `npm run check` 退出 0，包含 lint、类型检查和 dist 构建。`npm test` 退出 1，在无关的 `flowAcceptanceLiveProgressScenario` 提早停止；未修改的 fork 主线 `c5b66fd` 上定向执行 `node tests/goal-review-smoke.mjs` 同样退出 1，失败用例相同。见 `win-check-test.log`、`baseline-goal-review.log`。
- 验收返修：用 Pi `3a45c7800` 真实 CLI 分别执行 `pi -p '/flow go F1'` 和 `pi --mode json '/flow go F1'`（隔离 fixture、仅回环 HTTP 模型替身）。修复前，两模式都退出 0、各有 1 条审计记录，但未发模型请求，再校验退出 1（`cli-red.log`，脚本退出 1）；修复后二者均完成工具写盘及模型回合，各留 1 条审计记录，再校验退出 0（`cli-green-check.log`，`CHECK_RC=0`，脚本退出 0）。复现脚本 `evidence/verify-cli-repair.mjs`。
- 返修后的定向 `tests/flow-smoke.mjs` 确认场景及三项相邻修复场景退出 0（`acceptance-targeted.log`）；没有重跑全量。未运行付费模型或真实交互终端；RPC / TUI 为替身覆盖。

## 交付

[Draft PR #12](https://github.com/leonjean214/pi-flow/pull/12)：`fix/headless-repair-confirm` → `leonjean214/pi-flow:main`。不合并，不部署；合并后由部署任务在本机更新并构建 dist。
