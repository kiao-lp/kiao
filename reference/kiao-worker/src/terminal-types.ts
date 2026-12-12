export interface ScriptTerminal {
    id: string;
    boardId: string;
    boardName: string;
    flowNodeId: string;
    runId: string;
    runName: string;
    title: string;
    startedAt: number;
    revision: number;
    archived?: boolean;
    containerProfile?: string;
    profileRevision?: string;
    result: 'shell' | 'running' | 'exited' | 'failed' | 'timed-out' | 'cancelled' | 'interrupted';
    exitCode?: number;
    error?: string;
}

export type TerminalCommand =
    | { type: 'terminal_subscribe' | 'terminal_unsubscribe'; terminalId: string }
    | { type: 'terminal_shell' | 'terminal_resize'; terminalId: string; cols: number; rows: number }
    | { type: 'terminal_input'; terminalId: string; data: string };

export type TerminalRegistryEvent =
    | { type: 'terminal_session'; session: ScriptTerminal; created?: boolean }
    | { type: 'terminal_deleted'; terminalId: string };

export type TerminalEvent = TerminalRegistryEvent
    | { type: 'terminal_error'; terminalId: string; message: string }
    | { type: 'terminal_output'; terminalId: string; data: string | null; reset: boolean; skipped: boolean; more: boolean; shell: boolean; logOnly?: string };
