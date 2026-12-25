
import type {
    HarnessAttachment, HarnessQueuedMessage, HarnessTranscriptMessage, HarnessTurnExecution, HarnessTurnUsage,
    HarnessWireBlock, HarnessWireSubagent, HarnessWireToolUse,
} from 'kiao-worker';

/** `notice` is service-authored text the CLI never saw, not model output. */
export type MessageRole = 'user' | 'assistant' | 'notice';

export interface ToolUse {
    name: string;
    summary: string;

    detail?: string;
}

/** Service lanes: waiting on its owner; finished includes failure and abandonment at turn end. */
export type BackgroundState = 'running' | 'waiting' | 'finished';

/** `terminal` uses the turn's vocabulary; absent while the child is running. */
export interface BackgroundChild {
    childId: string;
    label: string;
    status: string;
    state: BackgroundState;
    terminal?: string;
}

/** `status` is the host's word; `state` is its counting lane. Only workflows have children. */
export interface BackgroundTask {
    id: string;
    kind: string;
    label: string;
    status: string;
    state: BackgroundState;
    children: BackgroundChild[];
}

/** Child blocks retain production order, including nested delegations; `truncated` marks an incomplete. */
export interface SubagentDetail {
    subagentId?: string;
    childSessionId?: string;
    role?: string;
    objective?: string;
    status?: string;
    result?: string;
    truncated?: boolean;
    blocks: MessageBlock[];
}

/** Blocks preserve production order across text, reasoning and tool calls. */
export type MessageBlock =
    | { kind: 'text'; text: string }
    | { kind: 'thinking'; text: string }
    | ({ kind: 'tool_use' } & ToolUse)
    | { kind: 'subagent'; text: string; subagent: SubagentDetail };

export interface ChatMessage {
    execution?: HarnessTurnExecution;
    usage?: HarnessTurnUsage;
    queue?: HarnessQueuedMessage[];
    id: string;
    role: MessageRole;
    content: string;
    /** The complete prompt stays available to copy and fork. */
    answerText?: string;

    between?: boolean;
    /** User bubbles only; sourced from the stored transcript, not the sending composer. */
    attachments?: HarnessAttachment[];

    blocks?: MessageBlock[];
    toolUses?: ToolUse[];
    isStreaming?: boolean;

    pending?: boolean;

    interrupted?: boolean;

    failureReason?: string;
    truncated?: boolean;
}

const summariseTool = (name: string, input?: string): string =>
    name + (input ? `(${input})` : '');

export const toToolUse = (wire: HarnessWireToolUse): ToolUse => ({
    name: wire.name,
    summary: summariseTool(wire.name, wire.input),
    detail: wire.detail,
});

/** Shared block conversion for live frames and REST history, including nested delegations. */
export const toMessageBlock = (wire: HarnessWireBlock): MessageBlock => {
    if (wire.kind === 'tool_use') return { kind: 'tool_use', ...toToolUse(wire) };
    if (wire.kind === 'subagent') {
        // A delegation without child details still renders the parent's text.
        if (!wire.subagent) return { kind: 'text', text: wire.text };
        return { kind: 'subagent', text: wire.text, subagent: toSubagentDetail(wire.subagent) };
    }
    return { kind: wire.kind, text: wire.text };
};

const toSubagentDetail = (wire: HarnessWireSubagent): SubagentDetail => ({
    subagentId: wire.subagentId,
    childSessionId: wire.childSessionId,
    role: wire.role,
    objective: wire.objective,
    status: wire.status,
    result: wire.result,
    truncated: wire.truncated,
    blocks: (wire.blocks ?? []).map(toMessageBlock),
});

function answerText(record: HarnessTranscriptMessage): string | undefined {
    if (!record.formReplyTo || record.role !== 'user') return;
    try {
        const response = JSON.parse(record.text.slice(record.text.indexOf('\n') + 1));
        if (response.status === 'dismissed') return 'Form dismissed.';
        if (response.status === 'submitted') {
            return typeof response.value === 'string' && response.value.trim()
                ? response.value : JSON.stringify(response.value, null, 2);
        }
    } catch {
        // A capped transcript can end partway through a value. Keep its original text.
    }
}

export const chatMessageFromTranscript = (record: HarnessTranscriptMessage): ChatMessage => ({
    id: record.id,
    role: record.role,
    content: record.text,
    answerText: answerText(record),
    between: record.between,
    blocks: record.blocks?.map(toMessageBlock),
    attachments: record.attachments,
    queue: record.queue,
    execution: record.execution, usage: record.usage,
    toolUses: record.blocks
        ? undefined
        : record.tools?.map(tool => ({ name: tool.name, summary: summariseTool(tool.name, tool.input) })),
    interrupted: record.interrupted,
    failureReason: record.role === 'assistant' && !record.interrupted &&
        (record.terminal === 'failed' || (record.exitCode !== undefined && record.exitCode !== 0))
        ? record.endReason : undefined,
    truncated: record.truncated,
});

/** From permission_request: toolName already uses displayName when available; input is preformatted. */
export interface PermissionRequest {
    requestId: string;
    toolName: string;
    description?: string;
    input?: string;
    /** Epoch milliseconds for worker auto-approval (manualLive only); UI counts down and offers Deny. */
    decideAt?: number;
}
