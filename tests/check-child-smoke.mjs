// 12-24 a1041：验收/质检子进程超时要说清它在干什么，有进展的不重跑同样输入；
// RPC 宿主（pi-flow-run）看不到进度 widget，要有一条纯文本状态。
import { mkdirSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { prepareTestDist } from "./prepare-dist.mjs";

const root = dirname(dirname(fileURLToPath(import.meta.url)));
const runId = `${process.pid}-${Date.now()}-${Math.random().toString(16).slice(2)}`;
const out = join(tmpdir(), `pi-flow-check-child-test-${runId}`);
const srcOut = join(out, "dist");

rmSync(out, { recursive: true, force: true });
mkdirSync(out, { recursive: true });
symlinkSync(join(root, "node_modules"), join(out, "node_modules"), "dir");
prepareTestDist(root, srcOut);

try {
	const {
		CHECK_LIMIT_MARK,
		checkChildStatusLine,
		describeTimedOutCheckChild,
		trackCheckChild,
	} = await import(`file://${join(srcOut, "shared/check-child.js")}`);
	const { emptyAgentProgress, updateAgentProgress, openProgressScope } =
		await import(`file://${join(srcOut, "shared/agent-progress.js")}`);
	const { CHECK_PROGRESS_STATUS_KEY, mirrorProgressToStatus } = await import(
		`file://${join(srcOut, "shared/progress-status.js")}`
	);
	const { runPiPrompt } = await import(
		`file://${join(srcOut, "shared/pi-process.js")}`
	);

	const limit = 20 * 60_000;
	// 零输出：可能是启动挂起，允许重试。
	const silent = describeTimedOutCheckChild(
		emptyAgentProgress(0),
		limit,
		limit,
		"zh",
	);
	assert(silent.retry === true, JSON.stringify(silent));
	assert(
		silent.detail.includes(CHECK_LIMIT_MARK.zh) &&
			silent.detail.includes("20 分钟") &&
			silent.detail.includes("零输出"),
		silent.detail,
	);

	// pkg7 G3 的真实形态：模型几轮后在 bash 里跑 21–30 分钟的回归，被 20 分钟时限截断。
	let progress = emptyAgentProgress(0);
	for (const [at, event] of [
		[5_000, usage(68_000)],
		[
			60_000,
			toolStart(
				"t1",
				"bash",
				".flow/F4/verify.sh G3-regress abc -- python3 -m unittest",
			),
		],
	])
		progress = updateAgentProgress(progress, { at, event });
	const working = describeTimedOutCheckChild(progress, limit, limit, "zh");
	assert(working.retry === false, JSON.stringify(working));
	assert(
		working.detail.includes(CHECK_LIMIT_MARK.zh) &&
			working.detail.includes("bash 已跑 19m00s") &&
			working.detail.includes("verify.sh G3-regress") &&
			working.detail.includes("68k tokens") &&
			working.detail.includes("未重试"),
		working.detail,
	);
	const workingEn = describeTimedOutCheckChild(progress, limit, limit, "en");
	assert(
		workingEn.retry === false &&
			workingEn.detail.includes(CHECK_LIMIT_MARK.en) &&
			workingEn.detail.includes("running bash for 19m00s"),
		workingEn.detail,
	);

	// 工具已结束、模型还在想：同样不重试，说清最后一次事件。
	progress = updateAgentProgress(progress, {
		at: 120_000,
		event: { type: "tool_execution_end", toolCallId: "t1" },
	});
	const thinking = describeTimedOutCheckChild(progress, limit, limit, "zh");
	assert(
		thinking.retry === false &&
			thinking.detail.includes("共调用工具 1 次") &&
			thinking.detail.includes("最后一次事件距超时 18m00s"),
		thinking.detail,
	);

	assert(
		checkChildStatusLine("M1 opus", emptyAgentProgress(0), 90_000, 0, "zh") ===
			"M1 opus 零输出 1m30s",
		"zero-output status line",
	);

	// 子进程真的在 bash 上被超时截断：runPiPrompt 报「子进程超时。」，
	// 跟踪器能说出它当时在跑什么命令。
	const hang = join(out, "tool-then-hang");
	writeFileSync(
		hang,
		`#!/usr/bin/env node\nprocess.stdin.resume(); process.stdin.on("end", () => {\nprocess.stdout.write(JSON.stringify(${JSON.stringify(
			toolStart("t9", "bash", "sleep 600"),
		)}) + "\\n");\nsetTimeout(() => {}, 60_000);\n});\n`,
		{ mode: 0o755 },
	);
	const child = trackCheckChild();
	const result = await runPiPrompt(
		{
			model: "test/x",
			thinking: "off",
			command: hang,
			extensions: [],
			tools: [],
			excludeTools: [],
			timeoutMs: 1_500,
			openaiFast: false,
		},
		"prompt",
		out,
		undefined,
		child.onEvent,
	);
	assert(
		!result.ok && result.feedback === "子进程超时。",
		JSON.stringify(result),
	);
	const hung = describeTimedOutCheckChild(
		child.progress(),
		1_500,
		Date.now(),
		"zh",
	);
	assert(
		hung.retry === false && hung.detail.includes("「sleep 600」"),
		hung.detail,
	);

	// RPC 宿主：进度以纯文本 setStatus 发出，范围关闭时清掉。
	const statuses = [];
	const ctx = {
		ui: { setStatus: (key, text) => statuses.push([key, text]) },
	};
	const scope = openProgressScope("acceptance", "第 3 轮验收");
	scope.register("M1", "claude-opus-5-5");
	mirrorProgressToStatus(ctx, scope.id, "zh");
	scope.feed("M1", toolStart("t2", "bash", ".flow/F4/verify.sh G3-regress"));
	const last = statuses.at(-1);
	assert(
		last?.[0] === CHECK_PROGRESS_STATUS_KEY &&
			last[1].startsWith("第 3 轮验收 · M1 claude-opus-5-5 bash ") &&
			last[1].includes("「.flow/F4/verify.sh G3-regress」") &&
			last[1].includes("工具 1 次"),
		JSON.stringify(statuses),
	);
	const count = statuses.length;
	scope.feed("M1", { type: "message_update" });
	assert(statuses.length === count, "unchanged progress re-published status");
	scope.close();
	assert(
		statuses.at(-1)?.[0] === CHECK_PROGRESS_STATUS_KEY &&
			statuses.at(-1)[1] === undefined,
		JSON.stringify(statuses.at(-1)),
	);
	console.log("check-child smoke ok");
} finally {
	rmSync(out, { recursive: true, force: true });
}

function toolStart(toolCallId, toolName, command) {
	return {
		type: "tool_execution_start",
		toolCallId,
		toolName,
		args: { command },
	};
}

function usage(totalTokens) {
	return {
		type: "message_end",
		message: { role: "assistant", content: [], usage: { totalTokens } },
	};
}

function assert(condition, message) {
	if (!condition) throw new Error(message);
}
