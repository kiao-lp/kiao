import { useEffect, useRef, useState, type ReactNode } from 'react';
import { CodeOutlined, StopOutlined } from '@ant-design/icons';
import { IconButton, useTheme } from '@kiao-dashboard-core';
import { Terminal } from '@xterm/xterm';
import { FitAddon } from '@xterm/addon-fit';
import '@xterm/xterm/css/xterm.css';
import type { ScriptTerminal } from 'kiao-worker';
import { useChatChainRuns } from '../conversations/ChatChainRuns-ctx';
import { useChatSocketContext } from '../conversations/ChatSocket-ctx';
import styles from './TerminalPanel.module.css';

const resultLabel = (session: ScriptTerminal) => {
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

export function TerminalPane({ session, renderSwitcher }: { session: ScriptTerminal; renderSwitcher: (runtime: ReactNode) => ReactNode }) {
    const { socketState, onTerminal, onHello, sendTerminal } = useChatSocketContext();
    const { runs, stop } = useChatChainRuns();
    const run = runs.find(item => item.id === session.runId && item.flowNodeId === session.flowNodeId);
    const { theme } = useTheme();
    const host = useRef<HTMLDivElement>(null);
    const view = useRef<Terminal>(null);
    const [shell, setShell] = useState(false);
    const [ready, setReady] = useState(false);
    const [logOnly, setLogOnly] = useState('');
    const [error, setError] = useState('');
    const terminalId = session.id;

    useEffect(() => {
        if (!host.current) return;
        const term = new Terminal({
            convertEol: true, cursorBlink: true, disableStdin: true, screenReaderMode: true,
            theme: { background: getComputedStyle(host.current).backgroundColor },
        });
        const fit = new FitAddon();
        term.loadAddon(fit);
        term.open(host.current);
        view.current = term;
        let mounted = true;
        let receiving = false;
        let acceptingInput = false;
        let generation = 0;
        function subscribe() {
            receiving = false;
            acceptingInput = false;
            generation++;
            term.options.disableStdin = true;
            setReady(false);
            setError('');
            setLogOnly('');
            setShell(false);
            sendTerminal({ type: 'terminal_subscribe', terminalId });
        }
        const unlisten = onTerminal(event => {
            if (event.type === 'terminal_session' || event.type === 'terminal_deleted' || event.terminalId !== terminalId) return;
            if (event.type === 'terminal_error') {
                setError(event.message);
                return;
            }
            if (event.reset) {
                receiving = true;
                generation++;
                term.write('\x1bc');
                setError('');
            }
            if (!receiving) return;
            if (event.skipped) term.writeln('\r\n[Earlier terminal output is no longer in scrollback]');
            const bytes = event.data ? Uint8Array.from(atob(event.data), ch => ch.charCodeAt(0)) : '';
            const frameGeneration = generation;
            term.write(bytes, () => {
                if (!mounted || generation !== frameGeneration) return;
                acceptingInput = !event.more && event.shell;
                term.options.disableStdin = !acceptingInput;
                setReady(!event.more);
                setShell(event.shell);
                setLogOnly(event.logOnly ?? '');
            });
        });
        const input = term.onData(data => {
            if (acceptingInput) sendTerminal({ type: 'terminal_input', terminalId, data });
        });
        const resize = term.onResize(({ cols, rows }) => sendTerminal({ type: 'terminal_resize', terminalId, cols, rows }));
        const observer = new ResizeObserver(() => {
            if (host.current?.clientWidth && host.current.clientHeight) fit.fit();
        });
        observer.observe(host.current);
        subscribe();
        const reconnect = onHello(subscribe);
        return () => {
            mounted = false;
            unlisten();
            reconnect();
            sendTerminal({ type: 'terminal_unsubscribe', terminalId });
            observer.disconnect();
            resize.dispose();
            input.dispose();
            term.dispose();
            view.current = null;
        };
    }, [terminalId, sendTerminal, onHello, onTerminal]);

    // xterm paints its own surface. Recolour the live terminal without losing scrollback.
    useEffect(() => {
        if (view.current && host.current) {
            view.current.options.theme = { background: getComputedStyle(host.current).backgroundColor };
        }
    }, [theme]);

    return <>
        {renderSwitcher(<div className={styles.controls}>
            {session.result !== 'shell' && <span role="status">{resultLabel(session)}</span>}
            {session.result === 'running' && run && <IconButton label="Stop script" tooltip icon={<StopOutlined />}
                danger loading={run.state === 'stopping'} disabled={run.state === 'stopping'} onClick={() => stop(run.id)} />}
            {session.containerProfile && <span>Profile · {session.containerProfile}</span>}
            {logOnly && <span>Log only · {logOnly}</span>}
            {session.result !== 'running' && !logOnly && (!session.containerProfile || session.profileRevision) && !shell && <IconButton
                label={session.result === 'shell' ? 'Open shell' : 'Continue in shell'} tooltip icon={<CodeOutlined />} disabled={!ready || socketState !== 'open'}
                onClick={() => {
                    const term = view.current;
                    if (!term) return;
                    setError('');
                    sendTerminal({ type: 'terminal_shell', terminalId, cols: term.cols, rows: term.rows });
                    term.focus();
                }} />}
            {shell && <span>Shell open</span>}
            {socketState !== 'open' && <span role="status">{socketState === 'outdated' ? 'Reload to reconnect' : 'Reconnecting…'}</span>}
        </div>)}
        {session.error && <div role="alert">{session.error}</div>}
        {error && <div role="alert">{error}</div>}
        <div className={styles.screen} ref={host} role="region" aria-label="Terminal output" />
    </>;
}
