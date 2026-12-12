import React, { useRef, useState } from 'react';
import { Button, Dropdown } from 'antd';
import { EditOutlined } from '@ant-design/icons';
import { CentralPanelControls, IconButton, Tooltip } from '@kiao-dashboard-core';
import { useHybridflow } from '../Hybridflow-ctx';
import { useBoardsCatalog } from '../BoardsCatalog-ctx';
import { BOARD_LINK_STYLES, DEFAULT_LINK_STYLE, type BoardLinkStyle } from '../boardLinkStyle';
import { readStatus } from '../flowNodeStatus';
import { StatusMenu } from './StatusMenu';
import type { BoardSummary } from '../service';
import { BoardRenameDialog } from './BoardRenameDialog';
import { GroupFields } from './GroupFields';
import styles from '../Hybridflow.module.css';

const linkPaths: Record<BoardLinkStyle, string> = {
    curves: 'M2 13 C10 13 6 3 14 3',
    lanes: 'M2 13 H6 Q8 13 8 11 V5 Q8 3 10 3 H14',
    straight: 'M2 13 L14 3',
};

function LinkGlyph({ route, className }: { route: BoardLinkStyle; className?: string }) {
    return <svg aria-hidden="true" className={className} width="1em" height="1em" viewBox="0 0 16 16" fill="none">
        <path d={linkPaths[route]} stroke="currentColor" strokeWidth="1.6" />
        <circle cx="2" cy="13" r="1.5" fill="currentColor" /><circle cx="14" cy="3" r="1.5" fill="currentColor" />
    </svg>;
}

export const BoardSettingsPanel: React.FC = () => {
    const { board, editGroup, editBoardSettings } = useHybridflow();
    const { reload } = useBoardsCatalog();
    const [renaming, setRenaming] = useState<BoardSummary | null>(null);
    const renameButton = useRef<HTMLButtonElement>(null);
    const closeRename = () => {
        setRenaming(null);
        requestAnimationFrame(() => renameButton.current?.focus());
    };
    if (!board) return <><CentralPanelControls caption="Board settings" /><div className={styles.panelHint}>Open a board to edit its settings.</div></>;
    const linkStyle = board.linkStyle ?? DEFAULT_LINK_STYLE;
    return (
        <div key={board.id} className={`${styles.panel} ${styles.boardSettings}`} data-testid="board-settings-panel">
            <CentralPanelControls caption="Board settings"><div className={styles.boardSettingsControls} role="toolbar" aria-label="Board settings">
                <StatusMenu status={readStatus(board.status)} label="Board status" testId="board-status" onChange={async status => {
                    if (await editBoardSettings({ status })) reload();
                }} />
                <Dropdown trigger={['click']} placement="bottomRight" autoFocus menu={{
                    selectable: true, selectedKeys: [linkStyle],
                    items: (Object.keys(BOARD_LINK_STYLES) as BoardLinkStyle[]).map(value => ({
                        key: value, label: BOARD_LINK_STYLES[value], icon: <LinkGlyph route={value} />,
                        role: 'menuitemradio', 'aria-checked': value === linkStyle,
                        onClick: () => void editBoardSettings({ linkStyle: value }),
                    })),
                }}>
                    <IconButton label="Tracé des liens" aria-haspopup="menu" aria-description={BOARD_LINK_STYLES[linkStyle]}
                        tooltip={<><strong>Tracé des liens</strong>: {BOARD_LINK_STYLES[linkStyle]}</>}
                        icon={<LinkGlyph route={linkStyle} />} />
                </Dropdown>
            </div></CentralPanelControls>
            <GroupFields label="Board" group={board} folder={board.boardFolder} save={edit => editGroup(null, edit)}>
                {renaming?.id === board.id
                    ? <BoardRenameDialog inline board={renaming} onClose={closeRename} />
                    : <Tooltip title={<><strong>Rename board</strong>: {board.name}</>} trigger={['hover', 'focus']}>
                        <Button ref={renameButton} size="small" className={styles.boardName} icon={<EditOutlined />} aria-label="Rename board" onClick={() => setRenaming(board)}>
                            <span>{board.name}</span>
                        </Button>
                    </Tooltip>}
            </GroupFields>
        </div>
    );
};
