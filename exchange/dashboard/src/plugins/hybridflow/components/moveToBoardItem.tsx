import React from 'react';
import { ExportOutlined, FolderOutlined } from '@ant-design/icons';
import type { MenuProps } from 'antd';
import type { BoardsByFolder, MoveTarget } from '../boardFolders';
import boardIcon from '../hybridflow.svg';

interface MoveToBoardOptions {
    targets?: BoardsByFolder<MoveTarget>;
    onMove?: (target: MoveTarget) => void;
    label?: string;
    emptyLabel?: string;
    disabled?: boolean;
}

export const moveToBoardItem = ({
    targets, onMove, label = 'Move to...', emptyLabel = 'No other boards', disabled,
}: MoveToBoardOptions): NonNullable<MenuProps['items']>[number] => {
    const boardItem = (board: MoveTarget) => ({
        key: `move-board-${board.slug}`,
        icon: <img src={boardIcon} width={14} height={14} alt="" />,
        label: <span data-testid={`move-to-${board.slug}`}>{board.name}</span>,
        onClick: () => onMove?.(board),
    });
    const boards = [
        ...(targets?.folders ?? []).map(({ folder, boards }) => ({
            key: `move-folder-${folder.id}`,
            icon: <FolderOutlined aria-hidden="true" />,
            label: folder.name,
            children: boards.map(boardItem),
        })),
        ...(targets?.topLevel ?? []).map(boardItem),
    ];
    return {
        key: 'move',
        icon: <ExportOutlined aria-hidden="true" />,
        label,
        disabled,
        children: boards.length ? boards : [{ key: 'move-none', label: emptyLabel, disabled: true }],
    };
};
