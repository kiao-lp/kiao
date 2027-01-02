import { useState, type ReactNode } from 'react';
import { Link } from 'react-router-dom';
import { Alert, Select, theme } from 'antd';
import { DeleteOutlined, EditOutlined, ExportOutlined, PlusOutlined, ReloadOutlined, UndoOutlined } from '@ant-design/icons';
import { CommitInput, IconButton, Tooltip, message, useConfirmation, useWorkerClient } from '@kiao-dashboard-core';
import { WorkerError, type ScriptTerminal } from 'kiao-worker';
import { boardUrl } from '../boardRoute';
import { removalActions, terminalRemovalDescription } from '../removalActions';
import { SessionBoardFilter, SessionPanelHeader } from '../components/SessionPanelHeader';
import panelStyles from '../components/SessionPanel.module.css';
import { terminalLabel, useTerminalSessions } from './TerminalSessions';
import { TerminalPane } from './TerminalPane';
import styles from './TerminalPanel.module.css';

export default function TerminalPanel() {
    const worker = useWorkerClient();
    const { token } = theme.useToken();
    const confirm = useConfirmation();
    const { sessions, selection, boardId, setSelection, createRootTerminal, loading, error, refresh } = useTerminalSessions();
    const [renaming, setRenaming] = useState<string>();
    const [creating, setCreating] = useState(false);
    const [edits, setEdits] = useState(() => new Map<string, string>());
    const attempts = sessions.filter(session => !boardId || session.boardId === boardId);
    const active = attempts.find(session => session.id === selection.selected) ?? attempts.find(session => !session.archived);
    const pendingEdit = active && edits.get(active.id);
    const option = (session: ScriptTerminal) => ({ value: session.id, label: terminalLabel(session), title: '' });
    const archived = attempts.filter(session => session.archived).map(option);
    const options = [
        ...attempts.filter(session => !session.archived).map(option),
        ...(archived.length ? [{ label: 'Archived', title: '', options: archived }] : []),
    ];
    const create = async () => {
        setCreating(true);
        try {
            await createRootTerminal();
        } catch (cause) {
            message.error(String(cause));
        } finally {
            setCreating(false);
        }
    };
    const edit = async (session: ScriptTerminal, patch: { title?: string; archived?: boolean }) => {
        if (edits.has(session.id)) return;
        const operation = patch.title !== undefined ? 'Renaming terminal' : 'Restoring terminal';
        setEdits(previous => new Map(previous).set(session.id, operation));
        try {
            await worker.editScriptTerminal(session.id, patch);
            refresh();
        } catch (cause) {
            message.error(String(cause));
        } finally {
            setEdits(previous => {
                const next = new Map(previous);
                next.delete(session.id);
                return next;
            });
        }
    };
    const confirmRemoval = (session: ScriptTerminal, shellOpen: boolean) => {
        const running = session.result === 'running';
        const deleteHelp = running ? ' Wait for the script to finish before deleting the terminal.'
            : shellOpen ? ' Exit the shell before deleting the terminal.' : '';
        const leaveSession = () => {
            setSelection(previous => previous.selected === session.id ? { selected: '' } : {});
            refresh();
        };
        confirm({
            title: `Remove “${session.title || session.runName || 'Terminal'}”?`,
            description: terminalRemovalDescription + deleteHelp,
            ...removalActions({
                archive: session.archived ? undefined : async () => {
                    await worker.editScriptTerminal(session.id, { archived: true });
                    leaveSession();
                },
                remove: running || shellOpen ? undefined : async () => {
                    try {
                        await worker.deleteScriptTerminal(session.id);
                    } catch (cause) {
                        if (!(cause instanceof WorkerError && cause.response.status === 404)) throw cause;
                    }
                    leaveSession();
                },
            }),
        });
    };
    const renderSwitcher = (runtime?: ReactNode, shellOpen = false) => <div className={`${panelStyles.switcher} ${styles.switcher}`}>
            {active && active.id === renaming ? <Tooltip title={<><strong>Terminal name</strong> <span aria-hidden style={{ color: token.colorError }}>*</span></>} trigger={['hover', 'focus']}><CommitInput
                autoFocus required aria-label="Terminal name" placeholder="Terminal name" value={active.title} onCancel={() => setRenaming(undefined)}
                onCommit={title => {
                    setRenaming(undefined);
                    if (title.trim() && title.trim() !== active.title) void edit(active, { title: title.trim() });
                }} /></Tooltip> : <Tooltip title={<><strong>Terminal session</strong>{active && <>: {terminalLabel(active)}</>}</>} trigger={['hover', 'focus']}><Select
                className={panelStyles.select} classNames={{ popup: { root: panelStyles.popup } }} size="small" aria-label="Terminal session"
                showSearch={{ optionFilterProp: 'label' }} loading={loading} value={active?.id}
                placeholder={loading ? 'Loading terminals…' : attempts.length ? 'Select a terminal' : 'No terminals'}
                options={options} onChange={selected => setSelection({ selected })} /></Tooltip>}
            {active && <div className={panelStyles.actions}>
                {active.flowNodeId && <Tooltip title={<strong>Open task</strong>} trigger={['hover', 'focus']}>
                    <Link className={styles.taskLink} to={boardUrl(active.boardId, active.flowNodeId)} aria-label="Open task">
                        <ExportOutlined />
                    </Link>
                </Tooltip>}
                <IconButton label="Rename terminal" tooltip icon={<EditOutlined />}
                    disabled={!!pendingEdit} loading={pendingEdit === 'Renaming terminal'} onClick={() => setRenaming(active.id)} />
                {active.archived && <IconButton label="Restore terminal" tooltip icon={<UndoOutlined />}
                    disabled={!!pendingEdit} loading={pendingEdit === 'Restoring terminal'} onClick={() => void edit(active, { archived: false })} />}
                <IconButton label="Remove terminal" tooltip icon={<DeleteOutlined />} aria-haspopup="dialog"
                    disabled={!!pendingEdit} onClick={() => confirmRemoval(active, shellOpen)} />
            </div>}
            {runtime}
        </div>;

    return <section className={styles.panel} aria-label="Script terminals">
        <SessionPanelHeader title="Terminal">
            <SessionBoardFilter label="Filter terminals by board" tooltip="Show only this board’s terminals while a board is visible"
                checked={!!selection.board} onChange={checked => setSelection({ board: checked ? 'current' : '' })} />
            <IconButton label="New terminal" tooltip={<><strong>New terminal</strong>: Open a shell in the DCMS root.</>} icon={<PlusOutlined />}
                disabled={creating} loading={creating} onClick={() => void create()} />
        </SessionPanelHeader>
        {error && <Alert type="error" role="alert" title={error} action={<IconButton label="Retry" tooltip icon={<ReloadOutlined />} onClick={refresh} />} />}
        {active ? <TerminalPane session={active} renderSwitcher={renderSwitcher} /> : renderSwitcher()}
    </section>;
}
