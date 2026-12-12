import { useRef, useState, type ReactNode } from 'react';
import { Link } from 'react-router-dom';
import { Alert, Select, theme, type MenuProps } from 'antd';
import { DeleteOutlined, EditOutlined, ExportOutlined, InboxOutlined, MoreOutlined, PlusOutlined, ReloadOutlined, UndoOutlined } from '@ant-design/icons';
import { CommitInput, ContextMenu, IconButton, Tooltip, message, useConfirmation, useWorkerClient } from '@kiao-dashboard-core';
import type { ScriptTerminal } from 'kiao-worker';
import { taskUrl } from '../boardRoute';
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
    const [choosing, setChoosing] = useState(false);
    const [edits, setEdits] = useState(() => new Map<string, string>());
    const more = useRef<HTMLButtonElement>(null);
    const [menu, setMenu] = useState<{ id: string; x: number; y: number; fromButton: boolean } | null>(null);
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
        const operation = patch.title !== undefined ? 'Renaming terminal' : patch.archived ? 'Archiving terminal' : 'Restoring terminal';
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
    const openAtButton = () => {
        if (!active || !more.current) return;
        const { right, bottom } = more.current.getBoundingClientRect();
        setChoosing(false);
        setMenu({ id: active.id, x: right, y: bottom, fromButton: true });
    };
    const items: MenuProps['items'] = active ? [
        { key: 'rename', label: 'Rename terminal', icon: <EditOutlined aria-hidden />, onClick: () => setRenaming(active.id) },
        { key: 'archive', label: active.archived ? 'Restore terminal' : 'Archive terminal',
            icon: active.archived ? <UndoOutlined aria-hidden /> : <InboxOutlined aria-hidden />,
            onClick: () => void edit(active, { archived: !active.archived }) },
        { key: 'delete', label: 'Delete terminal', danger: true, disabled: active.result === 'running', icon: <DeleteOutlined aria-hidden />,
            onClick: () => confirm({ title: `Delete “${active.title || active.runName}”?`,
                description: 'This deletes the terminal and its scrollback.', confirmText: 'Delete',
                onConfirm: async () => { await worker.deleteScriptTerminal(active.id); refresh(); } }) },
    ] : [];
    const renderSwitcher = (runtime?: ReactNode) => <div className={`${panelStyles.switcher} ${styles.switcher}`} onContextMenu={event => {
            if (!active || active.id === renaming || pendingEdit) return;
            if (event.target instanceof HTMLInputElement && event.target.value) return;
            event.preventDefault();
            setChoosing(false);
            setMenu({ id: active.id, x: event.clientX, y: event.clientY, fromButton: false });
        }} onKeyDown={event => {
            if (!active || active.id === renaming || pendingEdit) return;
            if (event.key === 'ContextMenu' || (event.shiftKey && event.key === 'F10')) { event.preventDefault(); openAtButton(); }
        }} onKeyDownCapture={event => {
            if (menu && event.key === 'Escape') {
                event.preventDefault(); event.stopPropagation(); setMenu(null); more.current?.focus();
            }
        }}>
            {active && active.id === renaming ? <Tooltip title={<><strong>Terminal name</strong> <span aria-hidden style={{ color: token.colorError }}>*</span></>} trigger={['hover', 'focus']}><CommitInput
                autoFocus required aria-label="Terminal name" placeholder="Terminal name" value={active.title} onCancel={() => setRenaming(undefined)}
                onCommit={title => {
                    setRenaming(undefined);
                    if (title.trim() && title.trim() !== active.title) void edit(active, { title: title.trim() });
                }} /></Tooltip> : <Tooltip title={<><strong>Terminal session</strong>{active && <>: {terminalLabel(active)}</>}</>} trigger={['hover', 'focus']}><Select
                className={panelStyles.select} classNames={{ popup: { root: panelStyles.popup } }} size="small" aria-label="Terminal session"
                showSearch={{ optionFilterProp: 'label' }} open={choosing} onOpenChange={setChoosing} loading={loading} value={active?.id}
                placeholder={loading ? 'Loading terminals…' : attempts.length ? 'Select a terminal' : 'No terminals'}
                options={options} onChange={selected => { setMenu(null); setSelection({ selected }); }} /></Tooltip>}
            {runtime}
            {active && <>
                {active.flowNodeId && <Tooltip title={<strong>Open task</strong>} trigger={['hover', 'focus']}>
                    <Link className={styles.taskLink} to={taskUrl(active.flowNodeId, active.boardId)} aria-label="Open task">
                        <ExportOutlined />
                    </Link>
                </Tooltip>}
                <IconButton label={pendingEdit ?? 'Terminal actions'} tooltip ref={more} icon={<MoreOutlined />} aria-haspopup="menu" aria-expanded={menu?.id === active.id}
                    disabled={!!pendingEdit} loading={!!pendingEdit} onClick={openAtButton} />
                <ContextMenu autoFocus items={items} anchor={menu?.id === active.id ? menu : null}
                    placement={menu?.fromButton ? 'bottomRight' : 'bottomLeft'} onClose={() => setMenu(null)} />
            </>}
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
