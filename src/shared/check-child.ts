import {
	type AgentProgress,
	emptyAgentProgress,
	updateAgentProgress,
} from "./agent-progress.js";
import type { Language } from "./config.js";

/**
 * Phrase both languages put in a timed-out check child's reason. pi-flow-run
 * keys on it (result card text) to tell "the child ran out of its own time
 * limit" apart from a hung session, so keep it stable.
 */
export const CHECK_LIMIT_MARK = { zh: "检查时限", en: "check limit" } as const;

/** Fold one check child's event stream into progress the parent can explain. */
export function trackCheckChild(onEvent?: (event: unknown) => void) {
	let progress = emptyAgentProgress(Date.now());
	return {
		onEvent(event: unknown) {
			progress = updateAgentProgress(progress, { at: Date.now(), event });
			onEvent?.(event);
		},
		progress: () => progress,
	};
}

export interface TimedOutCheckChild {
	/** Only a child that never produced a single event is worth retrying. */
	retry: boolean;
	detail: string;
}

/**
 * 12-24 a1041: pkg7 G3 acceptance spent three 20-minute attempts because the
 * reviewer ran a 21–30 minute regression through bash each time; the retry
 * reran identical input into the identical limit. A child that was working
 * (tool running, turns finished) will time out again, so say what it was doing
 * and do not retry. A child with zero events may be a hung start: retry.
 */
export function describeTimedOutCheckChild(
	progress: AgentProgress,
	timeoutMs: number,
	nowMs: number,
	language: Language,
): TimedOutCheckChild {
	const limit = minutesLabel(timeoutMs);
	const tokens = tokenLabel(progress.tokens);
	if (!progress.hasReceivedEvent)
		return {
			retry: true,
			detail:
				language === "en"
					? `the child produced no output at all within its ${CHECK_LIMIT_MARK.en} of ${limit} min (no events); it may have hung on start.`
					: `子进程在${CHECK_LIMIT_MARK.zh} ${limit} 分钟内零输出（没收到任何事件），疑似启动后挂起。`,
		};
	const noRetry =
		language === "en"
			? "Rerunning the same input would hit the same limit, so it was not retried."
			: "同样输入重跑仍会超时，未重试。";
	if (progress.currentTool && progress.currentToolStartMs !== null) {
		const running = durationLabel(nowMs - progress.currentToolStartMs);
		const args = progress.currentToolArgs
			? language === "en"
				? ` "${progress.currentToolArgs}"`
				: `「${progress.currentToolArgs}」`
			: "";
		return {
			retry: false,
			detail:
				language === "en"
					? `no verdict within the ${CHECK_LIMIT_MARK.en} of ${limit} min; at the limit it was still running ${progress.currentTool} for ${running}${args} (${progress.toolCallCount} tool calls, ${tokens} tokens). ${noRetry}`
					: `子进程在${CHECK_LIMIT_MARK.zh} ${limit} 分钟内没交回结论：超时时 ${progress.currentTool} 已跑 ${running}${args}（共调用工具 ${progress.toolCallCount} 次，${tokens} tokens）。${noRetry}`,
		};
	}
	const silent = durationLabel(nowMs - progress.lastEventAt);
	return {
		retry: false,
		detail:
			language === "en"
				? `no verdict within the ${CHECK_LIMIT_MARK.en} of ${limit} min (${progress.toolCallCount} tool calls, ${tokens} tokens; last event ${silent} before the limit). ${noRetry}`
				: `子进程在${CHECK_LIMIT_MARK.zh} ${limit} 分钟内没交回结论（共调用工具 ${progress.toolCallCount} 次，${tokens} tokens，最后一次事件距超时 ${silent}）。${noRetry}`,
	};
}

/** One status line per check child, for RPC hosts that cannot render widgets. */
export function checkChildStatusLine(
	label: string,
	progress: AgentProgress,
	nowMs: number,
	startedAt: number,
	language: Language,
) {
	if (progress.status === "complete")
		return `${label} ${language === "en" ? "done" : "已交回"}`;
	if (progress.status === "error")
		return `${label} ${language === "en" ? "error" : "出错"}`;
	if (!progress.hasReceivedEvent)
		return language === "en"
			? `${label} no output for ${durationLabel(nowMs - startedAt)}`
			: `${label} 零输出 ${durationLabel(nowMs - startedAt)}`;
	const counts =
		language === "en"
			? `${progress.toolCallCount} tools · ${tokenLabel(progress.tokens)} tok`
			: `工具 ${progress.toolCallCount} 次 · ${tokenLabel(progress.tokens)} tok`;
	if (progress.currentTool && progress.currentToolStartMs !== null) {
		const args = progress.currentToolArgs
			? language === "en"
				? ` "${progress.currentToolArgs}"`
				: `「${progress.currentToolArgs}」`
			: "";
		return `${label} ${progress.currentTool} ${durationLabel(nowMs - progress.currentToolStartMs)}${args} · ${counts}`;
	}
	return language === "en"
		? `${label} generating · ${counts} · last event ${durationLabel(nowMs - progress.lastEventAt)} ago`
		: `${label} 生成中 · ${counts} · 距上次事件 ${durationLabel(nowMs - progress.lastEventAt)}`;
}

function minutesLabel(ms: number) {
	const minutes = ms / 60_000;
	return Number.isInteger(minutes) ? String(minutes) : minutes.toFixed(1);
}

export function durationLabel(ms: number) {
	const seconds = Math.max(0, Math.floor(ms / 1000));
	const minutes = Math.floor(seconds / 60);
	return minutes > 0
		? `${minutes}m${String(seconds % 60).padStart(2, "0")}s`
		: `${seconds}s`;
}

function tokenLabel(tokens: number) {
	return tokens >= 1000 ? `${Math.round(tokens / 1000)}k` : String(tokens);
}
