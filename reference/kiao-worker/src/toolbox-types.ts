// Toolbox wire types; field names must match internal/toolbox/install/dto.go. Requests name only compiled catalogue ids.

/** Runtimes include harness CLIs and service tools; only MCP servers and harness CLIs can be registered. */
export type ToolboxKind = 'runtime' | 'mcp';

/**
 * installed: service-owned, removable; present: externally owned, not removable.
 * available: installable; blocked: unmet precondition in reason; unavailable: no recipe.
 * missing: ledger install absent from disk; reinstall repairs it.
 * unresponsive: installed but fails the MCP handshake; reason holds diagnostics, reinstall probes again.
 */
export type ToolboxState =
    'installed' | 'present' | 'available' | 'blocked' | 'unavailable' | 'missing' | 'unresponsive';

/** Result of the worker's Docker launch and bind-mount probe, independent of client ownership. */
export type ToolboxDockerStatus = 'unsupported' | 'client-missing' | 'daemon-unavailable' | 'access-denied'
    | 'image-missing' | 'workspace-failed' | 'control-failed' | 'probe-failed' | 'ready';

export interface ToolboxRuntime {
    origin: 'image' | 'toolbox' | 'system' | 'external' | 'renderer';
    /** Executable selected by the worker or explicitly configured for local rendering. */
    path?: string;
    /** Installed package name and revision, when reported by the system package manager. */
    package?: string;
}

export interface ToolboxComponent {
    id: string;
    kind: ToolboxKind;
    /** Harness ID, when the runtime has an enable switch in the toolbox. */
    harness?: string;
    title: string;
    role: string;

    /** Resolved platform channel (e.g. "uv", "npm"); absent when unavailable. */
    channel?: string;

    state: ToolboxState;
    /** The install endpoint can install, repair or update this row (including a private JDK beside a host JDK). */
    canInstall?: boolean;
    /** Show a versioned update instead of a generic reinstall action on an installed row. */
    checksUpdates?: boolean;
    /** State explanation, displayed verbatim. */
    reason?: string;
    dockerStatus?: ToolboxDockerStatus;
    /** Runtime provenance. On the Docker Engine row this describes the worker's client. */
    runtime?: ToolboxRuntime;

    requires?: string[];
    /** Uninstalled dependencies to name in the install confirmation. */
    missingRequires?: string[];

    version?: string;
    installedAt?: string;

    /** MCP registration or harness enablement in the toolbox, independently of installation. */
    registered: boolean;
    /** Number of declared tools; toolBytes measures definition bytes sent with every request. */
    tools?: number;
    toolBytes?: number;
    /** Last successful or failed probe; absent if never probed. */
    probedAt?: string;
}

/** GET /toolbox and POST /toolbox/registration response. */
export interface Toolbox {
    /** False without an install prefix; catalogue is then read-only. */
    enabled: boolean;
    /** Recipe platform: "debian", "alpine" or "generic". */
    platform: string;
    prefix?: string;
    /** A registered server restricts turns to these servers, overriding the CLI configuration; disclose in the panel. */
    strict: boolean;

    components: ToolboxComponent[];
    /** Current or last finished job; at most one runs at a time. */
    job?: ToolboxJob;
}

export type ToolboxJobState = 'running' | 'done' | 'failed';

/** GET /toolbox/updates, keyed by catalogue ID. Up-to-date rows are absent. */
export type ToolboxUpdates = Record<string, { version?: string; checkFailed?: boolean }>;

/** Install, update and uninstall return 202; poll GET /toolbox/jobs/{id} while running for the growing log. */
export interface ToolboxJob {
    id: string;
    op: 'install' | 'update' | 'uninstall';
    ids: string[];
    state: ToolboxJobState;
    log: string;
    error?: string;
    startedAt: string;
    endedAt?: string;
}

/** Install/uninstall/registration body; only registration reads enabled. */
export interface ToolboxRequest {
    ids: string[];
    enabled?: boolean;
}
