import type { ExtensionContext } from "@earendil-works/pi-coding-agent";
import {
	type ActiveProgressSnapshot,
	activeProgressSnapshot,
	onProgressChanged,
} from "./agent-progress.js";
import { checkChildStatusLine } from "./check-child.js";
import type { Language } from "./config.js";
import { setStatusText } from "./ui-language.js";

/**
 * Status key carrying check children's progress (acceptance / quality /
 * advisor) as plain text. The progress widget is a TUI component and reaches
 * an RPC host as an empty setWidget; pi-flow-run logs this line instead
 * (12-24 a1041: two 45-minute pkg7 acceptance rounds showed only the stage
 * timer, so nobody could tell a slow test run from a hung child).
 */
export const CHECK_PROGRESS_STATUS_KEY = "check-progress";
const REFRESH_MS = 60_000;

type StatusContext = Pick<ExtensionContext, "ui">;

export function mirrorProgressToStatus(
	ctx: StatusContext,
	scopeId: string,
	language: Language,
) {
	let shape: string | undefined;
	let stopped = false;
	let unsubscribe: (() => void) | undefined;
	let timer: ReturnType<typeof setInterval> | undefined;
	const set = (text: string | undefined) => {
		try {
			setStatusText(ctx, CHECK_PROGRESS_STATUS_KEY, text, language);
		} catch {
			// A replaced session's ctx may be stale; progress text is best effort.
		}
	};
	const stop = () => {
		if (stopped) return;
		stopped = true;
		unsubscribe?.();
		if (timer) clearInterval(timer);
		set(undefined);
	};
	const render = (snapshot: ActiveProgressSnapshot, refresh: boolean) => {
		if (stopped) return;
		const scope = snapshot.scopes.find((item) => item.id === scopeId);
		if (!scope) return stop();
		const next = scope.agents
			.map(({ agentKey, progress }) =>
				[
					agentKey,
					progress.status,
					progress.currentTool ?? "",
					progress.currentToolArgs ?? "",
					progress.toolCallCount,
					progress.tokens,
				].join("\u0001"),
			)
			.join("\u0002");
		// Elapsed time alone changes every second; publish it only on the refresh tick.
		if (!refresh && next === shape) return;
		shape = next;
		const now = Date.now();
		const agents = scope.agents.map(({ agentKey, label, progress }) =>
			checkChildStatusLine(
				`${agentKey} ${label}`,
				progress,
				now,
				scope.startedAt,
				language,
			),
		);
		set(`${scope.label} · ${agents.join(" | ")}`);
	};
	unsubscribe = onProgressChanged((snapshot) => render(snapshot, false));
	if (stopped) {
		unsubscribe();
		return;
	}
	timer = setInterval(() => render(activeProgressSnapshot(), true), REFRESH_MS);
	timer.unref?.();
}
