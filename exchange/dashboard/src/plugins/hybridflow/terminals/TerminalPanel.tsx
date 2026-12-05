import { useState } from 'react';
import { Link } from 'react-router-dom';
import { Button, Select } from 'antd';
import { DeleteOutlined, EditOutlined, ExportOutlined, InboxOutlined, PlusOutlined, UndoOutlined } from '@ant-design/icons';
import { CommitInput, IconButton, Tooltip, message, useConfirmation, useWorkerClient } from '@kiao-dashboard-core';
import type { ScriptTerminal } from 'kiao-worker';
import { taskUrl } from '../boardRoute';
import { SessionBoardFilter, SessionPanelHeader } from '../components/SessionPanelHeader';
import panelStyles from '../components/SessionPanel.module.css';
import { terminalLabel, useTerminalSessions } from './TerminalSessions';
import { TerminalPane } from './TerminalPane';
import styles from './TerminalPanel.module.css';

export default function TerminalPanel() {
    const worker = useWorkerClient();
    const confirm = useConfirmation();
    const { sessions, selection, boardId, setSelection, createRootTerminal, loading, error, refresh } = useTerminalSessions();
    const [renaming, setRenaming] = useState<string>();
    const [creating, setCreating] = useState(false);
    const attempts = sessions.filter(session => !boardId || session.boardId === boardId);
    const active = attempts.find(session => session.id === selection.selected) ?? attempts.find(session => !session.archived);
    const option = (session: ScriptTerminal) => ({ value: session.id, label: terminalLabel(session) });
    const archived = attempts.filter(session => session.archived).map(option);
    const options = [
        ...attempts.filter(session => !session.archived).map(option),
        ...(archived.length ? [{ label: 'Archived', options: archived }] : []),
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
        try {
            await worker.editScriptTerminal(session.id, patch);
            refresh();
        } catch (cause) {
            message.error(String(cause));
        }
    };
    return <section className={styles.panel} aria-label="Script terminals">
        <SessionPanelHeader title="Terminals">
            <SessionBoardFilter label="Filter terminals by board" tooltip="Show only terminals for the current board"
                checked={!!selection.board} onChange={checked => setSelection({ board: checked ? 'current' : '' })} />
            <IconButton label="New terminal" tooltip="Open a terminal in the DCMS root" icon={<PlusOutlined />}
                loading={creating} onClick={() => void create()} />
        </SessionPanelHeader>
        {error && <div role="alert">{error} <Button type="link" onClick={refresh}>Retry</Button></div>}
        <div className={panelStyles.switcher}>
            {active && active.id === renaming ? <CommitInput
                autoFocus aria-label="Terminal name" value={active.title} onCancel={() => setRenaming(undefined)}
                onCommit={title => {
                    setRenaming(undefined);
                    if (title.trim() && title.trim() !== active.title) void edit(active, { title: title.trim() });
                }} /> : <Select className={panelStyles.select} size="small" aria-label="Terminal session" showSearch
                optionFilterProp="label" loading={loading} value={active?.id}
                placeholder={loading ? 'Loading terminals…' : attempts.length ? 'Select a terminal' : 'No terminals'}
                options={options} onChange={selected => setSelection({ selected })} />}
            {active && <>
                <IconButton label="Rename terminal" icon={<EditOutlined />} onClick={() => setRenaming(active.id)} />
                <IconButton label={active.archived ? 'Restore terminal' : 'Archive terminal'} icon={active.archived ? <UndoOutlined /> : <InboxOutlined />}
                    onClick={() => void edit(active, { archived: !active.archived })} />
                <IconButton label="Delete terminal" icon={<DeleteOutlined />} disabled={active.result === 'running'}
                    onClick={() => confirm({
                        title: `Delete “${active.title || active.runName}”?`,
                        description: 'This deletes the terminal and its scrollback.',
                        confirmText: 'Delete',
                        onConfirm: async () => {
                            try {
                                await worker.deleteScriptTerminal(active.id);
                                refresh();
                            } catch (cause) {
                                message.error(String(cause));
                            }
                        },
                    })} />
                {active.flowNodeId && <Tooltip title="Open task">
                    <Link className={styles.taskLink} to={taskUrl(active.flowNodeId, active.boardId)} aria-label="Open task">
                        <ExportOutlined />
                    </Link>
                </Tooltip>}
            </>}
        </div>
        {active && <TerminalPane key={active.id} session={active} />}
    </section>;
}
