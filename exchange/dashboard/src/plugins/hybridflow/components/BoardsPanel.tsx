import React from 'react';
import { BoardsListProvider } from '../BoardsList-ctx';
import { BoardsList } from './BoardsList';

export const BoardsPanel: React.FC = () => (
    <BoardsListProvider>
        <BoardsList compact />
    </BoardsListProvider>
);
