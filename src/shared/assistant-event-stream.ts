export function collectAssistantEvents(onEvent?: (event: unknown) => void) {
	let messageEndText = "";
	let agentEndText = "";
	// 12-23：Codex 用量墙时子进程以 0 退出，assistant 消息 content 为空、
	// stopReason=error、errorMessage 是原话。只收文本会把原话吞掉，
	// 父进程只能报「输出为空」，上层就认不出是额度墙。
	let modelError = "";
	return {
		onLine(line: string) {
			const event = parseEvent(line);
			if (!event) return;
			onEvent?.(event);
			const messageText = assistantMessageEndText(event);
			if (messageText !== undefined) {
				messageEndText = messageText;
				modelError = assistantErrorMessage(recordValue(event.message));
			}
			const fallbackText = agentEndAssistantText(event);
			if (fallbackText !== undefined) agentEndText = fallbackText;
		},
		text() {
			return messageEndText.trim() ? messageEndText : agentEndText;
		},
		/** errorMessage of the last assistant message, when it ended with stopReason=error. */
		modelError() {
			return modelError.trim();
		},
	};
}

function assistantErrorMessage(message: Record<string, unknown> | undefined) {
	return message?.stopReason === "error" &&
		typeof message.errorMessage === "string"
		? message.errorMessage
		: "";
}

function parseEvent(line: string): Record<string, unknown> | undefined {
	try {
		const value: unknown = JSON.parse(line);
		return recordValue(value);
	} catch {
		return undefined;
	}
}

function assistantMessageEndText(event: Record<string, unknown>) {
	if (event.type !== "message_end") return undefined;
	const message = recordValue(event.message);
	return message?.role === "assistant" ? messageText(message) : undefined;
}

function agentEndAssistantText(event: Record<string, unknown>) {
	if (event.type !== "agent_end" || !Array.isArray(event.messages))
		return undefined;
	for (let index = event.messages.length - 1; index >= 0; index -= 1) {
		const message = recordValue(event.messages[index]);
		if (message?.role === "assistant") return messageText(message);
	}
	return undefined;
}

function messageText(message: Record<string, unknown>) {
	if (typeof message.content === "string") return message.content;
	if (!Array.isArray(message.content)) return "";
	return message.content
		.flatMap((part) => {
			const content = recordValue(part);
			return content?.type === "text" && typeof content.text === "string"
				? [content.text]
				: [];
		})
		.join("\n");
}

function recordValue(value: unknown) {
	return typeof value === "object" && value !== null && !Array.isArray(value)
		? (value as Record<string, unknown>)
		: undefined;
}
