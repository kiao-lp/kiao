import type { TerminalEvent } from './terminal-types';
import type { HarnessCapabilities, HarnessProfileOffer, HarnessTurnExecution, HarnessQueuedMessage } from './harness-profile-types';

/**
 * Wire protocol for `/hybridflow-runner/usage` and `/ws/hybridflow-runner`; see docs/solution-design/protocol.md.
 * Field names are wire contracts; do not rename them.
 */

export interface HarnessUsageWindow {
    /** Rolling-window length in minutes; 0 means the harness did not report a length. */
    windowMinutes: number;
    /** Rolling-window utilisation, 0-100. */
    percentUsed: number;
    /** Unix epoch seconds at which the window resets. */
    resetAtEpochSeconds: number;
}

/**
 * GET /hybridflow-runner/usage?harness=…; omitted harness selects the default.
 * Windows are tightest first; an empty list means unavailable quota, not failure.
 */
export interface HarnessUsage {
    windows: HarnessUsageWindow[];
}

/**
 * GET /hybridflow-runner/auth/status?harness=…: host CLI sign-in status (Claude by default).
 * `loginEnabled` reports whether this deployment exposes that harness's sign-in endpoints.
 */
export interface HarnessAuthStatus {
    loggedIn: boolean;
    /** "claude.ai", "none", … */
    authMethod?: string;
    email?: string;
    orgName?: string;
    subscriptionType?: string;
    loginEnabled: boolean;
}

/**
 * GET /hybridflow-runner/runner. `env` (KIAO_WORKER_RUNNER_ID) overrides `file`
 * (runner.json beside dashboard.json) for the process lifetime; `none` has an empty runnerId.
 */
export interface RunnerIdentity {
    runnerId: string;
    source: 'env' | 'file' | 'none';
}

/**
 * Login results: /hybridflow-runner/auth/login/{start,code,cancel},
 * POST /hybridflow-runner/auth/{harness}/key, or
 * POST /hybridflow-runner/auth/{harness}/login/{start,cancel}.
 * CLI refusal returns HTTP 200 with ok: false and a displayable message.
 * Only start sets url; device start also sets userCode for confirmation on that page.
 */
export interface HarnessLoginResult {
    ok: boolean;
    url?: string;
    userCode?: string;
    message?: string;
}

/**
 * GET /hybridflow-runner/auth/{harness}/login/status. Pending until CLI approval exits.
 * Reading a finished result consumes it; subsequent reads return 409.
 */
export interface HarnessDeviceLoginStatus {
    pending: boolean;
    ok: boolean;
    message?: string;
}

export type HarnessLoginMethod = 'code' | 'device' | 'api-key';

/** Absent when the panel cannot sign this harness in. Clients ignore unsupported methods. */
export interface HarnessLoginOffer {
    /** Preferred method first, alternatives after it. */
    methods: HarnessLoginMethod[];
    /** False means show hostCommand instead of a sign-in button. */
    enabled: boolean;
    /** Host-side sign-in command when endpoints are disabled. */
    hostCommand?: string;
}

export interface HarnessOption {
    value: string;
    label: string;
    /** Reasoning levels for this model, when the catalogue reports them separately. */
    efforts?: HarnessOption[];
}

export interface HarnessRetryPreferences {
    retryStalledTurns: boolean;
}

export interface HarnessModelPreferences {
    activeModels: string[];
    defaultModel: string;
}

export interface HarnessModelConfiguration extends HarnessModelPreferences {
    models: HarnessOption[];
}

export interface HarnessOptionsEntry {
    /** The harness can report account quota windows. */
    supportsUsage?: boolean;
    profiles?: HarnessProfileOffer[];
    defaultProfileId?: string;
    capabilities?: HarnessCapabilities;
    /** Wire name sent as harness on create or fork. */
    value: HarnessName;
    label: string;
    models: HarnessOption[];
    activeModels?: string[];
    efforts: HarnessOption[];
    permissionModes: HarnessOption[];
    /**
     * Defaults for new conversations; each must belong to its corresponding list.
     * Either may be absent (e.g. Codex), leaving the client to supply its default.
     */
    defaultModel?: string;
    defaultEffort?: string;
    login?: HarnessLoginOffer;
}

/**
 * GET /hybridflow-runner/options is authoritative for installed CLI choices; do not hard-code them.
 * permissionModes values are HarnessPermissionMode values. Top-level lists describe the default harness
 * for older clients; harness-aware clients use each harnesses entry.
 */
export interface HarnessOptions {
    models: HarnessOption[];
    efforts: HarnessOption[];
    permissionModes: HarnessOption[];
    /** Default harness's defaults for conversations that omit them. */
    defaultModel?: string;
    defaultEffort?: string;
    /** One entry per harness, the first being the default. Absent on a service that offers only one. */
    harnesses?: HarnessOptionsEntry[];
    /** Harnesses enabled on the runner, including those awaiting installation or setup. */
    enabledHarnesses?: HarnessOption[];
    /** The harness described by the top-level options. */
    defaultHarness?: HarnessName;
}

/**
 * Upload to POST /hybridflow-runner/attachments before referencing its id in a prompt.
 * The CLI receives a host file path and reads it with its Read tool, not inline bytes.
 * GET /hybridflow-runner/attachments/{id} retrieves bytes. name is the stored, path-safe name
 * shown to both model and user. Files expire after a month; transcript metadata persists
 * and expired-file GETs return 404.
 */
export interface HarnessAttachment {
    id: string;
    name: string;
    /** Size in bytes, as stored. */
    size: number;
    /** Derived from the extension, e.g. `image/png`. Never the browser's own claim about it. */
    mediaType?: string;
}

/**
 * Tool permission modes:
 * - manual: relay permission_request and wait for permission_decision.
 * - manualLive: the service allows unanswered requests at decideAt, even without a client.
 * - auto: the harness automatically reviews eligible tool requests.
 * - bypassPermissions: skip approval checks. May be disabled by
 *   KIAO_WORKER_HYBRIDFLOW_RUNNER_BYPASS_ENABLED=false. Then omitted from options and rejected with
 *   HTTP 400 on conversation endpoints or bypass_disabled on the socket.
 */
export type HarnessPermissionMode = 'manual' | 'manualLive' | 'auto' | 'bypassPermissions';

/**
 * Deployment-defined wire name; discover via hello.harnesses and GET /hybridflow-runner/options.
 * Permission modes are per harness. See HarnessOptionsEntry.permissionModes for supported choices.
 */
export type HarnessName = string;

/**
 * Pending request pushed as permission_request and replayed in sync; answer by requestId.
 * input is pretty-printed JSON truncated by the server, not the 80-character tool_use summary.
 */
export interface HarnessWirePermissionRequest {
    type?: 'permission_request';
    requestId: string;
    /** Tool name as the CLI reports it, e.g. "Edit". */
    toolName: string;
    /** Display name for the tool, when the CLI supplies one. */
    displayName?: string;
    /** Short human subtitle, e.g. the file being written. */
    description?: string;
    input?: string;
    /** Id of the `tool_use` block this request is about. */
    toolUseId?: string;
    /**
     * Server auto-allow deadline in epoch milliseconds, manualLive only.
     * Clients may deny before it; a card remaining past it awaits permission_resolved.
     */
    decideAt?: number;
}

/** How a permission request was answered. `cancelled` means the CLI withdrew it. */
export type HarnessPermissionOutcome = 'allow' | 'deny' | 'cancelled';

/** Historical transcript entries retain the original choices and labels. */
export interface HarnessWireQuestion {
    question: string;
    header?: string;
    multiSelect?: boolean;
    options: { label: string; description?: string; preview?: string }[];
}

/**
 * input is a JSON-encoded summary capped at 80 characters; detail is the full input
 * capped at 4000; result is capped at 8192. exitCode is present when the harness reports it.
 */
export interface HarnessWireToolUse {
    name: string;
    input?: string;
    detail?: string;
    /** Harness call id joining invocation, result and permission request. */
    toolUseId?: string;
    result?: string;
    isError?: boolean;
    exitCode?: number;
}

/**
 * Delegation details beneath the parent block’s summary text. Child blocks retain production
 * order and nested delegations; truncated marks capture or on-disk record limits.
 */
export interface HarnessWireSubagent {
    subagentId?: string;
    /** Child session id usable with muse export --session. */
    childSessionId?: string;
    role?: string;
    objective?: string;
    /** Harness status vocabulary: completed, failed, running. */
    status?: string;
    result?: string;
    durationMs?: number;
    truncated?: boolean;
    blocks?: HarnessWireBlock[];
}

/**
 * Background task lanes:
 * - running: harness still working.
 * - waiting: manualReconciliation; only owner instructions can resume it.
 * - finished: succeeded, failed, or abandoned when the turn ended; no longer counted.
 */
export type HarnessBackgroundState = 'running' | 'waiting' | 'finished';

/**
 * Folded workflow child. status uses host vocabulary; terminal carries the harness’s
 * completed/failed/cancelled verdict and is absent while running.
 */
export interface HarnessWireBackgroundChild {
    childId: string;
    /** Host label, falling back to the id. */
    label?: string;
    status: string;
    state: HarnessBackgroundState;
    terminal?: string;
}

/**
 * Whole turn roster in first-sight order, including finished tasks. status uses host
 * control vocabulary (running, resultReady, manualReconciliation) until settlement, then
 * completed/failed/cancelled; state maps it to a counting lane.
 */
export interface HarnessWireBackgroundTask {
    /** Stable host item id joining updates. */
    id: string;
    /** Host kind: workflow, subagent, or backgrounded toolCall. */
    kind: string;
    label: string;
    status: string;
    state: HarnessBackgroundState;
    /** Workflow-only folded children; replaced whole on each change. */
    children?: HarnessWireBackgroundChild[];
}

/**
 * Reply blocks in production order. thinking text is normally empty (opaque CLI signature),
 * but retained if disclosed. subagent text is the parent’s summary; details are in subagent.
 * at (RFC3339) and durationMs are transcript metadata, absent from live frames.
 */
export type HarnessWireBlock =
    | { kind: 'text'; text: string; at?: string; durationMs?: number }
    | { kind: 'thinking'; text: string; at?: string; durationMs?: number }
    | ({ kind: 'tool_use'; at?: string; durationMs?: number } & HarnessWireToolUse)
    | { kind: 'subagent'; text: string; at?: string; durationMs?: number; subagent?: HarnessWireSubagent };

/** The protocol version this package's types describe. Compare against `hello.protocolVersion`. */
export const HARNESS_PROTOCOL_VERSION = 29;

/**
 * Branch on code, not message text.
 * unknown_conversation: missing/deleted conversation; conversation_busy: turn already running.
 * bad_folder: missing, non-directory, or outside DCMS root.
 * unknown_permission_mode: service cannot drive this mode.
 * too_many_turns: concurrent-turn cap; spawn_failed: CLI could not start.
 * not_permitted: caller does not own the turn; cli_error: mid-turn CLI error event.
 */
export type HarnessErrorCode =
    | 'unknown_conversation'
    | 'conversation_busy'
    | 'bad_folder'
    | 'unknown_permission_mode'
    /** Harness no longer offered. Fork with an agent whose harness is available. */
    | 'unknown_harness'
    | 'agent_package_required'
    | 'agent_package_unavailable'
    | 'profile_unavailable'
    /** Mode unavailable for this harness; see HarnessOptionsEntry.permissionModes. */
    | 'mode_unsupported'
    /** The mode asked for is `bypassPermissions`, which this deployment does not allow. */
    | 'bypass_disabled'
    | 'too_many_turns'
    /** Missing/expired attachment or too many attachments; refuse rather than run without them. */
    | 'bad_attachment'
    | 'bad_response_token_limit'
    | 'spawn_failed'
    | 'resume_failed'
    | 'form_reply_failed'
    | 'browser_unavailable'
    | 'not_permitted'
    /** between reached no running turn; return text to the user so it can be sent as a prompt. */
    | 'no_running_turn'
    | 'cli_error'
    /** Host signed out; turn never ran. Offer harness sign-in, unlike a mid-turn cli_error. */
    | 'not_signed_in';

/** Route by conversationId; fence by turnId. */
export interface HarnessTurnRef {
    conversationId: string;
    /** Server-minted, one per CLI process. A frame from another turn is a straggler — drop it. */
    turnId: string;
}

/** Sent only on the sharing socket. Never include these frames in sync or the offline queue. */
export interface BrowserAction {
    action: 'observe' | 'point' | 'explain' | 'click' | 'type' | 'waitForUser';
    target?: string;
    message?: string;
    text?: string;
}

export interface BrowserShareRef {
    conversationId: string;
    browserShareId: string;
}

export type BrowserRequestRef = BrowserShareRef & HarnessTurnRef & { requestId: string };
export type BrowserEvent = BrowserRequestRef & (
    | { type: 'browser_request'; command: BrowserAction }
    | { type: 'browser_cancel' }
);
export type BrowserCommand =
    | (BrowserShareRef & { type: 'browser_revoke' })
    | (BrowserRequestRef & { type: 'browser_reply'; result?: string; error?: string });

/** Messages the client sends to the `/ws/hybridflow-runner` socket. */
export type HarnessClientMessage =
    /**
     * Additive, idempotent subscription, valid while idle. Each id gets sync or not_running.
     * Resend after reconnect to force resync.
     */
    | { type: 'subscribe'; conversationIds: string[] }
    /** Stop receiving these conversations' frames. Their turns keep running. */
    | { type: 'unsubscribe'; conversationIds: string[] }
    /** The request ID is the completed assistant turn. Explicit null is a submitted value. */
    | ({ type: 'form_reply'; conversationId: string; requestId: string } & (
          | { status: 'submitted'; value: unknown }
          | { status: 'dismissed' }
      ))
    /**
     * Starts a turn and subscribes the sending socket. Folder and resume session come only
     * from the conversation record. Settings override stored defaults and become new defaults;
     * omitted settings reuse them. An active turn causes conversation_busy, never replacement.
     */
    | {
          type: 'prompt';
          conversationId: string;
          prompt: string;
          /** Grants this socket's Dashboard controls to this one manual turn. */
          browserShareId?: string;
          /** Legacy field. Published agents supply the model. */
          model?: string;
          effort?: string;
          /** `false` disables extended thinking (`CLAUDE_CODE_DISABLE_THINKING=1`) for the turn. */
          thinking?: boolean;
          permissionMode?: HarnessPermissionMode;
          /** Decimal token budget for the agent's visible replies in this turn. */
          responseTokenLimit?: string;
          /**
           * Already-uploaded attachment ids, in attachment order; never host paths.
           * At most ten, all still available, otherwise bad_attachment.
           */
          attachments?: string[];
          /** Reclaims this suspended run and uses this prompt as the task's next turn. */
          resumeRunId?: string;
      }
    /**
     * Send text into the running turn’s stdin; folded in at its next tool boundary.
     * No process or start frame, settings changes, or attachments. Idle conversations return
     * no_running_turn; never promoted to prompt. Echoed as between to every subscriber.
     */
    | { type: 'between'; conversationId: string; text: string }
    | { type: 'follow_up'; conversationId: string; text: string }
    | { type: 'clear_queue'; conversationId: string }
    /** Kill the conversation's running turn. An unknown or idle conversation is a no-op. */
    | { type: 'stop'; conversationId: string }
    /**
     * Answer permission_request with allow/deny; cancelled is server-only.
     * Duplicate, unknown, or ended-turn answers are dropped without reaching the CLI.
     */
    | {
          type: 'permission_decision';
          conversationId: string;
          requestId: string;
          behavior: 'allow' | 'deny';
          message?: string;
      };

/** Frames scoped to one conversation. Route on `conversationId`; fence on `turnId`. */
export type HarnessConversationMessage =
    | (HarnessTurnRef & { type: 'queue'; messages: HarnessQueuedMessage[] })
    /** A CLI process spawned, with the settings the turn actually runs with. */
    | (HarnessTurnRef & {
          type: 'start';
          model: string;
          effort: string;
          thinking: boolean;
          permissionMode: HarnessPermissionMode;
          /** Conversation’s harness, never overridden by the prompt. */
          harness: HarnessName;
          /** Conversation folder relative to the DCMS root. An empty string selects the root. */
          folder: string;
          /** Unix epoch millis. */
          startedAt: number;
      })
    /** The CLI reported its session id. Recorded server-side; a client needs it only to display. */
    | (HarnessTurnRef & { type: 'session'; sessionId: string })
    /** Append data to block index. Empty deltas still open blocks (e.g. redacted thinking). */
    | (HarnessTurnRef & { type: 'output'; index: number; kind: 'text' | 'thinking'; data: string })
    /** Set tool call at index. Late results update only the transcript copy. */
    | (HarnessTurnRef & { type: 'tool_use'; index: number } & HarnessWireToolUse)
    /** Set delegation at index, replacing rather than appending; text is the parent summary. */
    | (HarnessTurnRef & {
          type: 'subagent';
          index: number;
          kind: 'subagent';
          text: string;
          subagent?: HarnessWireSubagent;
      })
    /**
     * Replace the whole roster, including finished tasks in first-sight order.
     * Harnesses without background tracking send none.
     */
    | (HarnessTurnRef & {
          type: 'background';
          tasks: HarnessWireBackgroundTask[];
      })
    /**
     * Echo to all subscribers after transcript recording and CLI delivery.
     * User interruption text, never part of reply blocks.
     */
    | (HarnessTurnRef & { type: 'between'; text: string })
    /** Ephemeral display notice; supersedes the previous one, never recorded or terminal. */
    | (HarnessTurnRef & { type: 'notice'; text: string })
    /** The process exited. Never sent for a turn that was stopped — that settles on `stopped`. */
    | (HarnessTurnRef & { type: 'done'; exitCode?: number })
    /** Acknowledges `stop`. The turn's transcript record is written before this arrives. */
    | (HarnessTurnRef & { type: 'stopped' })
    /** Waits for an answer; manualLive may auto-allow at decideAt. */
    | (HarnessTurnRef & { type: 'permission_request' } & HarnessWirePermissionRequest)
    /**
     * Removes a pending request: answered on any socket or withdrawn.
     */
    | (HarnessTurnRef & {
          type: 'permission_resolved';
          requestId: string;
          outcome: HarnessPermissionOutcome;
      })
    /**
     * Current or last held turn in response to subscribe. Replace blocks whole.
     * Completed history comes from GET /hybridflow-runner/conversations/{id}; a turn finishing
     * between that GET and subscribe is still reported here to close the race.
     */
    | (HarnessTurnRef & {
          type: 'sync';
          running: boolean;
          /** The prompt this turn was started with, so a reattaching tab can show what was asked. */
          userText: string;
          /** All between texts in order; replace, do not append. */
          betweens?: string[];
          queue?: HarnessQueuedMessage[];
          blocks: HarnessWireBlock[];
          /** Actual turn mode, as in start; stored conversation settings catch up only at settlement. */
          permissionMode: HarnessPermissionMode;
          harness: HarnessName;
          sessionId?: string;
          pendingPermissions?: HarnessWirePermissionRequest[];
          /** Whole background roster; replace, do not append. Absent when nothing was handed off. */
          background?: HarnessWireBackgroundTask[];
          startedAt: number;
          finishedAt?: number;
          exitCode?: number;
      })
    /** Subscribed, but no turn is held for this conversation. The normal state of an idle one. */
    | { type: 'not_running'; conversationId: string }
    /** A turn was refused or failed. */
    | {
          type: 'error';
          conversationId: string;
          turnId?: string;
          code: HarnessErrorCode;
          message: string;
          package?: PublicationPackage;
      };

/** Broadcast to every open socket, regardless of subscriptions. */
export type HarnessRegistryMessage =
    /** A conversation was created, renamed, archived, started or settled. */
    | { type: 'conversation'; conversationId: string; conversation: HarnessConversation }
    | { type: 'conversation_deleted'; conversationId: string };

/**
 * Run states:
 * - playing: turn for flowNodeId running or about to start.
 * - compacting: the AI task requests compaction of its conversation after completion.
 * - waiting: transient error; resend the flow node at retryAt (20 minutes).
 * - refreshing: quota exhausted; at the limit’s retryAt, resume the cut-off turn instead of
 *   resending the node. The flow node status is waiting-refresh.
 * - scheduled: a Scheduler flow node is waiting for its configured duration or datetime.
 * - stopping: stop requested; running node is the last played.
 * - suspended: a stopped turn can resume via a prompt naming the run or via POST /hybridflow-runner/chain-runs/resume.
 */
export type HarnessChainRunState =
    | 'playing'
    | 'compacting'
    | 'queued'
    | 'waiting'
    | 'refreshing'
    | 'scheduled'
    | 'polling'
    | 'stopping'
    | 'suspended'
    | 'ended';

export interface HarnessChainRunFlowNode {
    id: string;
    title: string;
    type?: string;
    /** Flow node status, including explicit ready. Empty if the node was removed. */
    status: string;
    /** Already played, excluding the current and upcoming flow nodes. */
    played?: boolean;
    /** The current flow node, set for one entry while the run is live. */
    current?: boolean;
}

export interface SystemScriptLog {
    terminalId?: string;
    at: string;
    flowNode: string;
    result: 'exited' | 'cancelled' | 'timed-out' | 'failed';
    exitCode?: number;
    error?: string;
    stdout?: string;
    stderr?: string;
    stdoutTruncated?: boolean;
    stderrTruncated?: boolean;
}

/**
 * Service-owned run; continues independently of connected clients. Concurrent runs are
 * allowed on different flow nodes. Ended runs remain listed with their ending and restart option.
 */
export interface HarnessChainRun {
    id: string;
    name: string;
    /** Board address requested at the start of the run. */
    path: string;
    /** Internal board ID, which survives a change of public address. */
    boardId?: string;
    /** The starting flow node, used again on restart. */
    rootFlowNodeId: string;
    /** Current node, including while its completed chat is compacting. */
    flowNodeId: string;
    /** The conversation that flow node is played in. */
    chat: string;
    state: HarnessChainRunState;
    /** Epoch milliseconds, only while waiting (20-minute retry) or refreshing (quota reset time). */
    retryAt?: number;
    startedAt: number;
    /** When the run stopped, epoch millis, and absent while it has not. */
    endedAt?: number;
    /** Last board write, epoch milliseconds; reload on change to avoid overwriting unseen answers. */
    documentAt?: number;
    /** Played nodes in order, current node, then upcoming onSuccess chain; usable without the board. */
    flowNodes?: HarnessChainRunFlowNode[];
    /** Absent until the run stops. */
    ending?: string;
}

/** Identifies the locked publication that the resource manager can prepare. */
export interface PublicationPackage {
    agentId: string;
    commit: string;
    label: string;
}

/** Displayable notice carried with its state update. */
export interface HarnessChainRunNotice {
    level: 'info' | 'warning' | 'error';
    code?: HarnessErrorCode;
    text: string;
    at: number;
    /** Run name; absent for notices belonging to no run. */
    chainRun?: string;
    package?: PublicationPackage;
}

/** Broadcast whole run list to every open socket; replace, do not merge deltas. */
export type HarnessChainRunMessage = {
    type: 'chainRun';
    /** Every run the service knows, live and lately ended, oldest first. */
    runs: HarnessChainRun[];
    notice?: HarnessChainRunNotice;
};

/** Sent once, unprompted, on connect. */
export type HarnessSocketMessage = {
    type: 'hello';
    browserSharing?: boolean;
    /** Bumped whenever a frame shape changes; a client built against another number must reload. */
    protocolVersion: number;
    socketId: string;
    /** Conversations with a turn running right now — what to subscribe to after a reconnect. */
    runningConversations: string[];
    maxConcurrentTurns: number;
    /** Deployment harness names, nonempty, default first. Choices are in GET /hybridflow-runner/options. */
    harnesses: HarnessName[];
    /** Initial run list; subsequent updates arrive as chainRun frames. */
    chainRuns?: HarnessChainRun[];
};

export type HarnessServerMessage =
    | BrowserEvent
    | HarnessConversationMessage
    | HarnessRegistryMessage
    | HarnessChainRunMessage
    | TerminalEvent
    | HarnessSocketMessage;

export const isHarnessRegistryMessage = (m: HarnessServerMessage): m is HarnessRegistryMessage =>
    m.type === 'conversation' || m.type === 'conversation_deleted';

export const isHarnessChainRunMessage = (m: HarnessServerMessage): m is HarnessChainRunMessage =>
    m.type === 'chainRun';

/** One conversation's summary, as listed by `GET /hybridflow-runner/conversations`. */
export interface ManagedAgentVersion {
 path?: string;
 repository?: string;
 commit?: string;
 draftId?: string;
 tag?: string;
 lockDigest?: string;
 hasBrokerManifest?: boolean;
 resources?: Record<string, string>;
 effort?: string;
 resolvedEffort?: string;
    /** Effective defaults resolved once when the conversation was created. */
    resolvedModel?: string;
    resolvedProfileId?: string;
    agentId: string;
    version?: string;
    name: string;
    harness: string;
    harnesses?: string[];
    supersedes?: string[];
    model: string;
    profileId?: string;
    description?: string;
    instructions?: string;
    publishedAt: string;
}

export interface HybridflowTaskReference {
    board: string;
    flowNodeId: string;
}

export interface LinkedConversationTask extends HybridflowTaskReference {
    title?: string;
    containerProfile?: string;
}

export interface HarnessConversationForm {
    message: string;
    schema: boolean | Record<string, unknown>;
    uiSchema?: Record<string, unknown>;
    initialValue?: unknown;
}

export interface HarnessConversation {
    /** Only this turn's form is actionable. Earlier forms remain in the transcript. */
    pendingFormId?: string;
    containerProfile?: string;
    /** Board the conversation was created for. Consult board membership for current links. */
    board?: string;
    task?: HybridflowTaskReference;
    /** Agent snapshot selected when the conversation was created. */
    agentVersion?: ManagedAgentVersion;
    profileId?: string;
    id: string;
    title: string;
    /** Fixed conversation folder relative to the DCMS root. An empty string selects the root. */
    folder: string;
    /**
     * Resolved harness (default if absent in storage). Immutable because sessions belong to a harness;
     * another agent can be selected when forking the conversation.
     */
    harness: HarnessName;
    model: string;
    effort: string;
    permissionMode: HarnessPermissionMode;
    thinking: boolean;
    /** Native resume reference, an ID or session file depending on the harness. */
    sessionId?: string;
    /** Whether a turn is running right now — the job registry's answer, not the stored state's. */
    running: boolean;
    archived: boolean;
    /** Display-only pin to a separate switcher column; does not affect listing or turns. */
    pinned: boolean;
    messageCount: number;
    /** RFC3339. */
    createdAt: string;
    updatedAt: string;
    lastExitCode?: number;
    /** The CLI refused to resume; the next turn starts a fresh session with no memory of the above. */
    sessionLost?: boolean;
    /** Fork source and branch message; empty message means whole-conversation fork, both absent if not forked. */
    forkedFrom?: string;
    forkedFromMessage?: string;
    /**
     * Capture raw bidirectional protocol stream for future turns only; off by default.
     * Process invocation and stderr are always traced. Raw streams are unbounded.
     */
    traceStream?: boolean;
}

export type HarnessMessageRole = 'user' | 'assistant' | 'notice';

export interface HarnessTranscriptTool {
    name: string;
    input?: string;
}

/** Harness-reported usage: scope is turn; session occurs on older Muse records. */
export interface HarnessTurnUsage {
    /** Full input total, including cache reads/writes and any unclassified remainder. */
    inputTokens?: number;
    outputTokens?: number;
    cacheReadTokens?: number;
    cacheWriteTokens?: number;
    /** Reasoning tokens included in outputTokens, when the harness reports the breakdown. */
    reasoningTokens?: number;
    totalCostUSD?: number;
    scope?: string;
}

/**
 * Recorded permission outcome. Older transcripts can include questions and answers keyed by question text.
 */
export interface HarnessTranscriptAsk {
    id: string;
    tool: string;
    displayName?: string;
    description?: string;
    input?: string;
    questions?: HarnessWireQuestion[];
    answers?: Record<string, string>;
    outcome: HarnessPermissionOutcome;
    decidedBy?: string;
    at?: string;
}

/**
 * notice entries are service-only; the model never saw them. Render blocks when present;
 * text (excluding thinking) and tools are derived fallbacks. Older entries lack blocks
 * because their ordering was never captured.
 */
export interface HarnessTranscriptMessage {
    form?: HarnessConversationForm;
    formReplyTo?: string;
    execution?: HarnessTurnExecution;
    queue?: HarnessQueuedMessage[];
    profileId?: string;
    id: string;
    role: HarnessMessageRole;
    text: string;
    at: string;
    /** Shared by prompt, betweens and reply; absent on unowned messages and older records. */
    turnId?: string;
    /**
     * User message sent into a running turn. Records are ordered prompt, betweens, reply;
     * afterBlocks locates each between within the reply that was already streaming.
     */
    between?: boolean;
    /** Reply block count when this between arrived; 0 before first block, absent on older records. */
    afterBlocks?: number;
    blocks?: HarnessWireBlock[];
    tools?: HarnessTranscriptTool[];
    model?: string;
    effort?: string;
    permissionMode?: HarnessPermissionMode;
    exitCode?: number;
    /** The turn was stopped, or the service restarted while it ran. */
    interrupted?: boolean;
    /** The reply exceeded the per-record cap and was cut. */
    truncated?: boolean;
    /**
     * When the turn ran (RFC3339), how long it ran, and how long its first block took to arrive.
     * Assistant messages only.
     */
    startedAt?: string;
    finishedAt?: string;
    durationMs?: number;
    firstBlockMs?: number;
    /** Why the turn ended, in the sentence it ended in. Assistant messages only. */
    endReason?: string;
    /** Driver verdict. A failed turn can have a zero process exit code. */
    terminal?: string;
    /** What the turn cost, and everything it parked on. Assistant messages only. */
    usage?: HarnessTurnUsage;
    asks?: HarnessTranscriptAsk[];
    /** User prompts only: actual composed message, briefing, and managed-agent standing orders. */
    composedPrompt?: string;
    systemPrompt?: string;
    instructions?: string;
    /** Published harness name, executed harness ID, publication and play identity; on prompt and reply. */
    playedBy?: string;
    agentRef?: string;
    agentVersion?: string;
    runId?: string;
    flowNodeId?: string;
    board?: string;
    /** Fork notice source; empty forkFromMessage means whole-conversation fork. */
    forkFrom?: string;
    forkFromMessage?: string;
    /** User records only; metadata persists after attachment files expire. */
    attachments?: HarnessAttachment[];
}

/** Paths on the worker host. Some files and directories are created on first use. */
export interface HarnessConversationLocations {
    /** Absolute path on the worker, resolved from the conversation folder when available. */
    workingDirectory?: string;
    conversationDirectory: string;
    metadataFile: string;
    transcriptFile: string;
    turnTracesDirectory: string;
    attachmentsDirectory?: string;
}

export interface HarnessConversationDetail extends HarnessConversation {
    locations?: HarnessConversationLocations;
    messages: HarnessTranscriptMessage[];
}

/** POST /hybridflow-runner/conversations/{id}/fork. An empty body forks the whole transcript. */
export interface HarnessConversationFork {
    /** Link to a current task of the source. A primary fork takes over playback. */
    task?: HybridflowTaskReference & { primary?: boolean };
    containerProfile?: string;
    /** Copy ends before this message, leaving its prompt to ask again. Omit to fork the whole conversation. */
    fromMessageId?: string;
    /** Defaults to the source agent. Required for conversations without an agent. */
    agentId?: string;
    harness?: string;
    profileId?: string;
    model?: string;
    /** Overrides the effort inherited from the source or resolved for the target. */
    effort?: string;
}

/** The folder and agent snapshot are fixed for the life of the conversation. */
export interface HarnessConversationCreate {
    containerProfile?: string;
    /** Create a secondary conversation in this task's folder. */
    task?: HybridflowTaskReference;
    /** Link directly to this board without creating a task. */
    linkToBoard?: string;
    /** Create an AI task on this board with the conversation as its primary. */
    board?: string;
    agentId: string;
    harness?: string;
    profileId?: string;
    model?: string;
    useDraft?: boolean;
    /** Folder relative to the DCMS root when creating without an existing task. Defaults to the root. */
    folder?: string;
    title?: string;
    effort?: string;
    permissionMode?: HarnessPermissionMode;
    thinking?: boolean;
}

/**
 * Omitted fields are unchanged.
 * A permissionMode unsupported by the conversation’s harness returns HTTP 400.
 */
export interface HarnessConversationPatch {
    title?: string;
    archived?: boolean;
    pinned?: boolean;
    effort?: string;
    permissionMode?: HarnessPermissionMode;
    thinking?: boolean;
    traceStream?: boolean;
}

export interface AgentMCPDiagnostic {
    server: string;
    available: boolean;
    stage?: string;
    message?: string;
    tools?: number;
}

