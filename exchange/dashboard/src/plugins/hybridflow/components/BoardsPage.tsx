import React from 'react';
import { BoardsListProvider } from '../BoardsList-ctx';
import { BoardsList } from './BoardsList';

/** The full boards list shown in the Board panel at `/hybridflow/boards`. */
export const BoardsPage: React.FC = () => (
    <BoardsListProvider>
        <BoardsList />
    </BoardsListProvider>
);
