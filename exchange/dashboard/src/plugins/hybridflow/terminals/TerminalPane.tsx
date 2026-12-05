import { useEffect, useRef, useState } from 'react';
import { Button } from 'antd';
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

export function TerminalPane({ session }: { session: ScriptTerminal }) {
    const { socketState, onTerminal, onHello, sendTerminal } = useChatSocketContext();
    const { runs, stop } = useChatChainRuns();
    const run = runs.find(item => item.id === session.runId && item.flowNodeId === session.flowNodeId);
    const host = useRef<HTMLDivElement>(null);
    const view = useRef<Terminal>(null);
    const [shell, setShell] = useState(false);
    const [ready, setReady] = useState(false);
    const [error, setError] = useState('');
    const terminalId = session.id;

    useEffect(() => {
        if (!host.current) return;
        const term = new Terminal({
            convertEol: true, cursorBlink: true, disableStdin: true, screenReaderMode: true,
            theme: { background: '#181818' },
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

    return <>
        <div className={styles.controls}>
            {session.result !== 'shell' && <span role="status">{resultLabel(session)}</span>}
            {session.result === 'running' && run && <Button size="small" disabled={run.state === 'stopping'}
                onClick={() => stop(run.id)}>Stop script</Button>}
            {session.result !== 'running' && !shell && <Button size="small" disabled={!ready || socketState !== 'open'}
                onClick={() => {
                    const term = view.current;
                    if (!term) return;
                    setError('');
                    sendTerminal({ type: 'terminal_shell', terminalId, cols: term.cols, rows: term.rows });
                    term.focus();
                }}>{session.result === 'shell' ? 'Open shell' : 'Continue in shell'}</Button>}
            {shell && <span>Shell open</span>}
            {socketState !== 'open' && <span role="status">{socketState === 'outdated' ? 'Reload to reconnect' : 'Reconnecting…'}</span>}
        </div>
        {session.error && <div role="alert">{session.error}</div>}
        {error && <div role="alert">{error}</div>}
        <div className={styles.screen} ref={host} role="region" aria-label="Terminal output" />
    </>;
}
