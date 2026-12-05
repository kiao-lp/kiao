import React, { useState } from 'react';
import { EditOutlined } from '@ant-design/icons';
import { IconButton } from '@kiao-dashboard-core';
import { useHybridflow } from '../Hybridflow-ctx';
import type { BoardSummary } from '../service';
import { BoardRenameDialog } from './BoardRenameDialog';
import { GroupFields } from './GroupFields';
import styles from '../Hybridflow.module.css';

export const BoardSettingsPanel: React.FC = () => {
    const { board, editGroup } = useHybridflow();
    const [renaming, setRenaming] = useState<BoardSummary | null>(null);
    if (!board) return <div className={styles.panelHint}>Open a board to edit its settings.</div>;
    return (
        <div key={board.id} className={styles.panel} data-testid="board-settings-panel">
            <div className={styles.panelHeader}>
                <span className={`${styles.panelTitle} ${styles.boardSettingsTitle}`}>{board.name}</span>
                <IconButton label="Rename board" icon={<EditOutlined />} onClick={() => setRenaming(board)} />
            </div>
            <GroupFields label="Board" group={board} folder={board.boardFolder} save={edit => editGroup(null, edit)} />
            {renaming?.id === board.id && <BoardRenameDialog board={renaming} onClose={() => setRenaming(null)} />}
        </div>
    );
};
