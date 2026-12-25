import { createContext, useCallback, useContext, useEffect, useEffectEvent, useMemo, useRef, useState, type ReactNode } from 'react';
import { Button } from 'antd';
import type { ContainerProfileEntry, ScriptTerminal, TerminalRegistryEvent } from 'kiao-worker';
import { Tooltip, useDashboardConfig, useGlobalViewState, useToolBars, useWorkerClient } from '@kiao-dashboard-core';
import { useChatSocketContext } from '../conversations/ChatSocket-ctx';
import { TERMINAL_TAB_ID } from '../constants';
import { useVisibleBoard } from '../useVisibleBoard';
import styles from './TerminalPanel.module.css';

interface Selection {
    selected: string;
    board: string;
}

type SelectionPatch = Partial<Selection> | ((previous: Selection) => Partial<Selection>);

interface TerminalSessions {
    sessions: ScriptTerminal[];
    selection: Selection;
    boardId: string | null;
    setSelection: (patch: SelectionPatch) => void;
    open: (session: ScriptTerminal) => void;
    createRootTerminal: () => Promise<void>;
    createProfileTerminal: (entry: ContainerProfileEntry, folder: string) => Promise<void>;
    loading: boolean;
    error: string;
    refresh: () => void;
}

const Context = createContext<TerminalSessions | null>(null);

export function useTerminalSessions() {
    const sessions = useContext(Context);
    if (!sessions) throw new Error('Terminal sessions require TerminalSessionsProvider');
    return sessions;
}

const newestFirst = (a: ScriptTerminal, b: ScriptTerminal) => b.startedAt - a.startedAt || b.id.localeCompare(a.id);

const applyEvent = (current: ScriptTerminal[], event: TerminalRegistryEvent) => {
    if (event.type === 'terminal_deleted') return current.filter(session => session.id !== event.terminalId);
    const update = event.session;
    const held = current.find(session => session.id === update.id);
    if (held && held.revision >= update.revision) return current;
    return [update, ...current.filter(session => session.id !== update.id)].sort(newestFirst);
};

export function TerminalSessionsProvider({ children }: { children?: ReactNode }) {
    const worker = useWorkerClient();
    const { chatEnabled } = useDashboardConfig();
    const { onTerminal, onHello } = useChatSocketContext();
    const { showTab } = useToolBars();
    const visibleBoard = useVisibleBoard();
    const [selection, setView] = useGlobalViewState<Selection>('scriptTerminals', {
        selected: '', board: 'current',
    });
    // Older selections stored a board ID when board filtering was enabled.
    const boardId = selection.board ? visibleBoard : null;
    const [sessions, setSessions] = useState<ScriptTerminal[]>([]);
    const [loading, setLoading] = useState(true);
    const [error, setError] = useState('');
    const [attempt, setAttempt] = useState(0);
    const refresh = useCallback(() => setAttempt(n => n + 1), []);
    const setSelection = useCallback((patch: SelectionPatch) =>
        setView(prev => ({ ...prev, ...(typeof patch === 'function' ? patch(prev) : patch) })), [setView]);

    const open = useCallback((session: ScriptTerminal) => {
        setSelection({
            selected: session.id,
            ...(boardId && boardId !== session.boardId ? { board: '' } : {}),
        });
        showTab(TERMINAL_TAB_ID);
    }, [boardId, setSelection, showTab]);

    const openNew = useCallback((session: ScriptTerminal) => {
        setSessions(list => applyEvent(list, { type: 'terminal_session', session }));
        open(session);
        refresh();
    }, [open, refresh]);
    const createRootTerminal = useCallback(async () => {
        openNew(await worker.createRootTerminal());
    }, [worker, openNew]);
    const createProfileTerminal = useCallback(async ({ profile, revision }: ContainerProfileEntry, folder: string) => {
        openNew(await worker.createProfileTerminal(profile.id, revision, folder));
    }, [worker, openNew]);

    const announced = useRef(new Set<string>());
    const deleted = useRef(new Set<string>());
    const revealNew = useEffectEvent((session: ScriptTerminal) => {
        if (announced.current.has(session.id) || session.archived) return;
        announced.current.add(session.id);
        if (!boardId || boardId === session.boardId) open(session);
    });

    useEffect(() => {
        if (chatEnabled) return onHello(refresh);
    }, [chatEnabled, onHello, refresh]);

    useEffect(() => {
        if (!chatEnabled) return;
        const request = new AbortController();
        // Apply changes received during the list request to its snapshot as well.
        let pending: TerminalRegistryEvent[] | null = [];
        const unlisten = onTerminal(event => {
            if (event.type !== 'terminal_session' && event.type !== 'terminal_deleted') return;
            if (event.type === 'terminal_deleted') deleted.current.add(event.terminalId);
            else if (deleted.current.has(event.session.id)) return;
            pending?.push(event);
            setSessions(list => applyEvent(list, event));
            if (event.type === 'terminal_session' && event.created && event.session.flowNodeId) revealNew(event.session);
        });
        setLoading(true);
        void worker.listScriptTerminals(request.signal).then(list => {
            if (request.signal.aborted) return;
            const restored = (pending ?? []).reduce(applyEvent, list.filter(session => !deleted.current.has(session.id)));
            setSessions(restored);
            setError('');
            // A connection can return after the start notification for a live script.
            for (const session of [...restored].reverse()) {
                if (session.result === 'running') revealNew(session);
            }
        }).catch(cause => {
            if (!request.signal.aborted) setError(String(cause));
        }).finally(() => {
            pending = null;
            if (!request.signal.aborted) setLoading(false);
        });
        return () => {
            request.abort();
            unlisten();
        };
    }, [chatEnabled, worker, onTerminal, attempt]);

    const value = useMemo(() => ({ sessions, loading, error, refresh, selection, boardId, setSelection, open, createRootTerminal, createProfileTerminal }),
        [sessions, loading, error, refresh, selection, boardId, setSelection, open, createRootTerminal, createProfileTerminal]);
    return <Context.Provider value={value}>{children}</Context.Provider>;
}

export const terminalLabel = (session: ScriptTerminal) =>
    [session.title || 'Script', session.runName, new Date(session.startedAt).toLocaleString()].filter(Boolean).join(' · ');

export const terminalResultLabel = (session: ScriptTerminal) => {
    switch (session.result) {
        case 'shell': return null;
        case 'running': return 'Script running';
        case 'exited': return `Exit code ${session.exitCode}`;
        case 'failed': return 'Script failed';
        case 'timed-out': return 'Script timed out';
        case 'cancelled': return 'Script cancelled';
        case 'interrupted': return 'Script interrupted';
    }
};

export function TaskTerminals({ boardId, nodeId, fallback }: { boardId: string; nodeId: string; fallback: ReactNode }) {
    const { sessions, open, loading, error, refresh } = useTerminalSessions();
    const attempts = sessions.filter(session => session.boardId === boardId && session.flowNodeId === nodeId);
    return <>
        {error && <div role="alert">Could not load the script terminals. <Button size="small" type="link"
            loading={loading} onClick={refresh}>Retry</Button></div>}
        {attempts.length ? (
            <section aria-label="Terminals" className="kiao-form-stack" aria-busy={loading}>
                {attempts.map(session => (
                    <div key={session.id} className={styles.attempt}>
                        <strong>{terminalResultLabel(session)}</strong>
                        {session.error && <div>{session.error}</div>}
                        <Tooltip title={<strong>Open terminal</strong>} trigger={['hover', 'focus']}>
                            <Button size="small" type="link" onClick={() => open(session)}>
                                {terminalLabel(session)}{session.archived && ' (archived)'}
                            </Button>
                        </Tooltip>
                    </div>
                ))}
            </section>
        ) : loading ? <div role="status">Loading terminals…</div> : fallback}
    </>;
}
