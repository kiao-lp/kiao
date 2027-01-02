import React, { useId, useRef, useState } from 'react';
import { Link } from 'react-router-dom';
import { Alert, type MenuProps } from 'antd';
import {
    AppstoreOutlined, CopyOutlined, SnippetsOutlined, DeleteOutlined, DownloadOutlined, DownOutlined, EditOutlined, FolderOpenOutlined,
    FolderOutlined, PlusOutlined, ReloadOutlined, RightOutlined, TableOutlined, UploadOutlined,
} from '@ant-design/icons';
import { AsyncList, CentralPanelControls, ContextMenu, IconButton, NameDialog, dispatchContextMenuAt, useLongPress, writeDraggedLink } from '@kiao-dashboard-core';
import { groupBoardsByFolder } from '../boardFolders';
import { boardUrl } from '../boardRoute';
import { useBoardsCatalog } from '../BoardsCatalog-ctx';
import { useBoardsList } from '../BoardsList-ctx';
import { readStatus, STATUS_LABELS } from '../flowNodeStatus';
import { StatusGlyph } from '../flowNodeStatusGlyph';
import type { BoardSummary, FolderDto } from '../service';
import iconImg from '../hybridflow.svg';
import { BoardRenameDialog } from './BoardRenameDialog';
import styles from './BoardsList.module.css';

/** Shared board list for the Boards tab and the list at /hybridflow/boards. */
export const BoardsList: React.FC<{ compact?: boolean }> = ({ compact }) => {
    const { client, catalog, error, loading, reload } = useBoardsCatalog();
    const { openNameDialog, importFile, importing, pasteBoard, pasting, exportArchivedCsv, exportingCsv } = useBoardsList();
    const [menuOpen, setMenuOpen] = useState(false);
    const listRef = useRef<HTMLDivElement>(null);
    const fileRef = useRef<HTMLInputElement>(null);
    const longPress = useLongPress({
        enabled: !!client,
        onLongPress: event => dispatchContextMenuAt(event.target, event.clientX, event.clientY),
    });
    const createLabel = 'Create board or folder';
    const createItems: MenuProps['items'] = [
        { key: 'board', label: 'New board', icon: <AppstoreOutlined aria-hidden="true" />,
            onClick: () => openNameDialog({ kind: 'board' }) },
        { key: 'folder', label: 'New folder', icon: <FolderOutlined aria-hidden="true" />,
            onClick: () => openNameDialog({ kind: 'folder' }) },
    ];
    const items: MenuProps['items'] = [
        { key: 'paste', label: pasting ? 'Pasting board…' : 'Paste board', icon: <SnippetsOutlined aria-hidden="true" />,
            disabled: pasting, onClick: () => void pasteBoard() },
        { key: 'import', label: importing ? 'Importing board…' : 'Import board', icon: <UploadOutlined aria-hidden="true" />,
            disabled: importing, onClick: () => fileRef.current?.click() },
        { key: 'export', label: exportingCsv ? 'Exporting tasks…' : 'Export tasks', icon: <TableOutlined aria-hidden="true" />,
            disabled: exportingCsv, onClick: () => void exportArchivedCsv() },
        { type: 'divider' },
        { key: 'create', label: createLabel, icon: <PlusOutlined aria-hidden="true" />, children: createItems },
    ];

    return (
        <>
            <CentralPanelControls caption={compact ? undefined : 'Boards'}>
                <IconButton label="Reload the boards" tooltip type="default" icon={<ReloadOutlined />}
                    onClick={reload} disabled={loading || !client} loading={loading} aria-busy={loading} />
                <ContextMenu items={createItems} trigger="click" autoFocus placement="bottomRight" disabled={!client}>
                    <IconButton label={createLabel} tooltip icon={<PlusOutlined />} aria-haspopup="menu" disabled={!client} />
                </ContextMenu>
            </CentralPanelControls>
            <div className={styles.menuHost} onKeyDown={event => {
                if (menuOpen && isMenuEscape(event)) listRef.current?.focus({ preventScroll: true });
            }}>
                <ContextMenu items={items} autoFocus disabled={!client} open={menuOpen} onOpenChange={setMenuOpen}>
                    <div ref={listRef} className={compact ? styles.panel : styles.page}
                        data-testid={compact ? 'boards-panel' : 'boards-page'}
                        role="region" aria-label="Boards list" tabIndex={client ? 0 : undefined}
                        aria-haspopup={client ? 'menu' : undefined} aria-keyshortcuts={client ? 'Shift+F10' : undefined}
                        {...longPress}
                        onContextMenuCapture={event => {
                            if (event.target instanceof Element && event.target.closest('[data-board-list-row]')) {
                                setMenuOpen(false);
                            }
                        }}
                        onPointerDown={event => {
                            setMenuOpen(false);
                            if (event.target instanceof Element && !event.target.closest('[data-board-list-row], button')) {
                                longPress.onPointerDown(event);
                            }
                        }}
                        onKeyDown={event => {
                            if (client && event.target === event.currentTarget) openMenuFromKeyboard(event, 'top');
                        }}>
                        {!client ? (
                            <Alert type="info" showIcon title="No hybridflow-store configured" />
                        ) : (
                            <AsyncList loading={!catalog} error={error} errorTitle="The boards list could not be read"
                                onRetry={reload} retrying={loading}
                                empty={catalog && !catalog.boards.length && !catalog.folders.length && 'No boards yet.'}>
                                {catalog && <BoardTree {...catalog} compact={compact} />}
                            </AsyncList>
                        )}
                    </div>
                </ContextMenu>
            </div>
            <input ref={fileRef} type="file" accept=".json,application/json" hidden data-testid="import-board-input"
                onChange={event => {
                    const file = event.target.files?.[0];
                    event.target.value = '';
                    if (file) void importFile(file);
                }} />
            <BoardNameDialog />
        </>
    );
};

const BoardTree: React.FC<{ boards: BoardSummary[]; folders: FolderDto[]; compact?: boolean }> = ({
    boards, folders, compact,
}) => {
    const { folders: groups, topLevel } = groupBoardsByFolder(boards, folders);
    const rows = (list: BoardSummary[]) => list.map(board =>
        <BoardRow key={board.id} board={board} folders={folders} compact={compact} />);

    return <div className={styles.list}>
        {groups.map(({ folder, boards }) => (
            <FolderBranch key={folder.id} folder={folder}>
                {rows(boards)}
            </FolderBranch>
        ))}
        {rows(topLevel)}
    </div>;
};

const openMenuFromKeyboard = (event: React.KeyboardEvent, edge: 'top' | 'bottom' = 'bottom') => {
    if (event.key !== 'ContextMenu' && !(event.key === 'F10' && event.shiftKey)) return;
    event.preventDefault();
    const rect = event.currentTarget.getBoundingClientRect();
    dispatchContextMenuAt(event.currentTarget, rect.left, rect[edge]);
};

const isMenuEscape = (event: React.KeyboardEvent) =>
    event.key === 'Escape' && event.target instanceof Element && !!event.target.closest('[role="menu"]');

const restoreRowFocus = (event: React.KeyboardEvent<HTMLDivElement>) => {
    if (isMenuEscape(event)) event.currentTarget.querySelector<HTMLElement>(`.${styles.rowTarget}`)?.focus({ preventScroll: true });
};

const useRowMenuTrigger = () => {
    const suppressTouchClick = useRef(false);
    const longPress = useLongPress({
        onLongPress: event => {
            suppressTouchClick.current = true;
            dispatchContextMenuAt(event.target, event.clientX, event.clientY);
        },
    });

    return {
        ...longPress,
        'aria-haspopup': 'menu' as const,
        'aria-keyshortcuts': 'Shift+F10',
        onPointerDown: (event: React.PointerEvent) => {
            suppressTouchClick.current = false;
            longPress.onPointerDown(event);
        },
        onClickCapture: (event: React.MouseEvent) => {
            // Releasing a long press can also click the link or folder toggle.
            if (!suppressTouchClick.current || event.detail === 0) return;
            suppressTouchClick.current = false;
            event.preventDefault();
            event.stopPropagation();
        },
        onKeyDown: openMenuFromKeyboard,
    };
};

const FolderBranch: React.FC<{ folder: FolderDto; children: React.ReactNode }> = ({ folder, children }) => {
    const branchId = useId();
    const { expandedFolders, toggleFolder } = useBoardsCatalog();
    const { askDeleteFolder, openNameDialog, pasteBoard, pasting } = useBoardsList();
    const expanded = expandedFolders.has(folder.id);
    const trigger = useRowMenuTrigger();
    const items: MenuProps['items'] = [
        { key: 'create', label: 'New board', icon: <AppstoreOutlined aria-hidden="true" />,
            onClick: () => openNameDialog({ kind: 'board', folder }) },
        { key: 'paste', label: 'Paste board', icon: <SnippetsOutlined aria-hidden="true" />,
            disabled: pasting, onClick: () => void pasteBoard(folder.id) },
        { type: 'divider' },
        { key: 'rename', label: 'Rename', icon: <EditOutlined aria-hidden="true" />,
            onClick: () => openNameDialog({ kind: 'folder', item: folder }) },
        { key: 'delete', label: 'Delete', icon: <DeleteOutlined aria-hidden="true" />, danger: true,
            onClick: () => askDeleteFolder(folder) },
    ];

    return <div>
        <div className={styles.row} data-board-list-row onKeyDown={restoreRowFocus}>
            <ContextMenu items={items} autoFocus>
                <button type="button" className={`${styles.rowTarget} ${styles.folderToggle}`} aria-expanded={expanded}
                    aria-controls={branchId} onClick={() => toggleFolder(folder.id)} {...trigger}>
                    <span className={styles.switcher} aria-hidden="true">
                        {expanded ? <DownOutlined /> : <RightOutlined />}
                    </span>
                    {expanded ? <FolderOpenOutlined aria-hidden="true" /> : <FolderOutlined aria-hidden="true" />}
                    <span className={styles.name}>{folder.name}</span>
                </button>
            </ContextMenu>
        </div>
        <div id={branchId} className={styles.folderContents} role="group" aria-label={folder.name} hidden={!expanded}>
            {expanded && children}
        </div>
    </div>;
};

const BoardRow: React.FC<{ board: BoardSummary; folders: FolderDto[]; compact?: boolean }> = ({
    board, folders, compact,
}) => {
    const { currentHandle, copyBoard, download, downloading, moveBoard, movingBoard, openNameDialog, askDelete } = useBoardsList();
    const selected = currentHandle === board.slug;
    const status = readStatus(board.status);
    const trigger = useRowMenuTrigger();
    const items: NonNullable<MenuProps['items']> = [
        { key: 'copy', label: 'Copy board as JSON', icon: <CopyOutlined aria-hidden="true" />,
            onClick: () => void copyBoard(board) },
        { key: 'download', label: 'Download', icon: <DownloadOutlined aria-hidden="true" />,
            disabled: downloading.has(board.id),
            onClick: () => void download(board) },
        { key: 'rename', label: 'Rename', icon: <EditOutlined aria-hidden="true" />,
            onClick: () => openNameDialog({ kind: 'rename-board', board }) },
    ];
    if (folders.length > 0 || board.folderId) {
        items.push({
            key: 'move', label: 'Move board', icon: <FolderOpenOutlined aria-hidden="true" />, disabled: movingBoard,
            popupClassName: styles.destinations,
            children: [
                { key: 'top-level', label: 'Top level', disabled: !board.folderId,
                    onClick: () => void moveBoard(board, '') },
                ...folders.map(folder => ({ key: folder.id, label: folder.name, disabled: folder.id === board.folderId,
                    onClick: () => void moveBoard(board, folder.id) })),
            ],
        });
    }
    items.push({ key: 'delete', label: 'Delete', icon: <DeleteOutlined aria-hidden="true" />, danger: true,
        onClick: () => askDelete(board) });

    return <div className={`${styles.row} ${selected ? styles.selected : ''}`} data-board-list-row onKeyDown={restoreRowFocus}
        data-testid={`board-row-${board.slug}`}>
        <ContextMenu items={items} autoFocus>
            <Link to={boardUrl(board.slug)} className={`${styles.rowTarget} ${styles.boardLink}`}
                draggable onDragStart={event => writeDraggedLink(event.dataTransfer, board.name, boardUrl(board.slug))}
                aria-current={selected ? 'page' : undefined} aria-description={`Board status: ${STATUS_LABELS[status]}`} {...trigger}>
                <img draggable={false} src={iconImg} className={styles.icon} alt="" />
                <span className={styles.name} title={board.description}>{board.name}</span>
                <StatusGlyph status={status} title={STATUS_LABELS[status]} />
                {!compact && <>
                    <span className={styles.slug}>/{board.slug}</span>
                    <span className={styles.spacer} />
                    <span className={styles.when}>{whenOf(board.updatedAt)}</span>
                </>}
            </Link>
        </ContextMenu>
    </div>;
};

const BoardNameDialog: React.FC = () => {
    const { nameDialog, saveName, closeNameDialog } = useBoardsList();
    if (nameDialog?.kind === 'rename-board') {
        return <BoardRenameDialog board={nameDialog.board} onClose={closeNameDialog} />;
    }
    const kind = nameDialog?.kind ?? 'board';
    const item = nameDialog?.kind === 'folder' ? nameDialog.item : undefined;
    const folder = nameDialog?.kind === 'board' ? nameDialog.folder : undefined;
    const title = item ? `Rename “${item.name}”` : folder ? `New board in “${folder.name}”` : `New ${kind}`;

    return (
        <NameDialog
            open={nameDialog !== null}
            title={title}
            label={kind === 'board' ? 'Board name' : 'Folder name'}
            okText={item ? 'Rename' : 'Create'}
            initialName={item?.name}
            placeholder={kind === 'board' ? 'What the board is about' : 'Folder name'}
            onSubmit={saveName}
            onClose={closeNameDialog}
        />
    );
};

const whenOf = (iso: string): string => {
    const at = new Date(iso);
    if (Number.isNaN(at.getTime())) return '';
    return at.toLocaleString([], { day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' });
};
