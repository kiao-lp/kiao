import React from 'react';
import { ArrowLeftOutlined, SettingOutlined } from '@ant-design/icons';
import { useNavigate } from 'react-router-dom';
import { IconButton, Tooltip, lazyComponent, useToolBars } from '@kiao-dashboard-core';
import { BOARD_SETTINGS_TAB_ID } from '../constants';
import { BOARDS_PREFIX } from '../boardRoute';
import { useHybridflow } from '../Hybridflow-ctx';
import styles from './BoardPanel.module.css';

const Board = lazyComponent(() => import('./Board').then(m => ({ default: m.Board })));
const BoardsPage = lazyComponent(() => import('./BoardsPage').then(m => ({ default: m.BoardsPage })));
const WorkOnTaskHost = lazyComponent(() => import('./WorkOnTask').then(m => ({ default: m.WorkOnTaskHost })));

export const BoardPanel: React.FC = () => {
    const { handle } = useHybridflow();
    const toolBars = useToolBars();
    const navigate = useNavigate();
    return <div className={styles.area} data-testid="board-panel">
        {handle ? <>
            <Board handle={handle} />
            <Tooltip title={<strong>Back to boards</strong>} trigger={['hover', 'focus']}>
                <IconButton
                    label="Back to boards"
                    size="middle"
                    className={`cms-panel-corner-button ${styles.back}`}
                    icon={<ArrowLeftOutlined />}
                    onClick={() => navigate(BOARDS_PREFIX)}
                />
            </Tooltip>
            <Tooltip title={<strong>Board settings</strong>} trigger={['hover', 'focus']}>
                <IconButton
                    label="Board settings"
                    size="middle"
                    className="cms-panel-corner-button"
                    icon={<SettingOutlined />}
                    onClick={() => toolBars.showTab(BOARD_SETTINGS_TAB_ID)}
                />
            </Tooltip>
            <WorkOnTaskHost />
        </> : <BoardsPage />}
    </div>;
};
