import { collectAssistantEvents } from "./assistant-event-stream.js";
import { childExtensionArgs } from "./child-extensions.js";
import { childPrompt } from "./child-prompt.js";
import type { ReviewerConfig } from "./config.js";
import { openaiFastArgs } from "./openai-fast.js";
import { runSpawnProcess, type SpawnRunnerResult } from "./spawn-runner.js";

export type ReviewProcessResult =
	| { kind: "output"; text: string }
	| { kind: "empty_output"; stderr: string }
	| { kind: "timeout" }
	| { kind: "aborted" };

export async function runReviewProcess(
	config: ReviewerConfig,
	prompt: string,
	cwd: string,
	signal?: AbortSignal,
	onEvent?: (event: unknown) => void,
	parent?: string,
): Promise<string | null> {
	const result = await runReviewProcessResult(
		config,
		prompt,
		cwd,
		signal,
		onEvent,
		parent,
	);
	if (result.kind === "output") return result.text;
	if (result.kind === "empty_output") return "";
	return null;
}

export async function runReviewProcessResult(
	config: ReviewerConfig,
	prompt: string,
	cwd: string,
	signal?: AbortSignal,
	onEvent?: (event: unknown) => void,
	parent?: string,
): Promise<ReviewProcessResult> {
	const events = collectAssistantEvents(onEvent);
	const result = await runSpawnProcess({
		command: config.command,
		args: reviewProcessArgs(config),
		stdin: childPrompt(prompt),
		cwd,
		env: {
			...process.env,
			PI_USAGE_ROLE: "reviewer",
			PI_USAGE_PARENT: parent ?? String(process.pid),
		},
		timeoutMs: config.timeoutMs,
		signal,
		onLine: events.onLine,
	});
	if (result.kind === "aborted") return { kind: "aborted" };
	if (result.kind === "timeout") return { kind: "timeout" };
	if (result.kind === "error") {
		return {
			kind: "output",
			text: `Review failed to start: ${result.error.message}`,
		};
	}
	const text = events.text();
	if (result.code === 0) {
		return text.trim()
			? { kind: "output", text }
			: {
					kind: "empty_output",
					// The model's own error (e.g. a Codex usage limit) is the only
					// evidence of why there is no output; keep it next to stderr.
					stderr: [result.stderr.trim(), events.modelError()]
						.filter(Boolean)
						.join("\n"),
				};
	}
	const output = result.stderr.trim() || text.trim();
	const reason = reviewFailureReason(result);
	return {
		kind: "output",
		text: output ? `${reason}\n${output}` : reason,
	};
}

function reviewFailureReason(
	result: Extract<SpawnRunnerResult, { kind: "close" }>,
) {
	if (result.code !== null) return `Review failed with exit ${result.code}.`;
	return `Review terminated by signal ${result.signal ?? "unknown"}.`;
}

export function reviewProcessArgs(config: ReviewerConfig) {
	return [
		"--no-session",
		"--mode",
		"json",
		...childExtensionArgs(config.extensions),
		"--model",
		config.model,
		"--thinking",
		config.thinking,
		"--tools",
		config.tools.join(","),
		"--exclude-tools",
		config.excludeTools.join(","),
		...openaiFastArgs(config.openaiFast),
		"-p",
	];
}
