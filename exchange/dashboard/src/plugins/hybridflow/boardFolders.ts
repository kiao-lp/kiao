import type { BoardSummary, FolderDto } from './service';

export type MoveTarget = Pick<BoardSummary, 'id' | 'slug' | 'name'>;

export interface BoardsByFolder<Board = BoardSummary> {
    folders: { folder: FolderDto; boards: Board[] }[];
    topLevel: Board[];
}

export const groupBoardsByFolder = (boards: BoardSummary[], folders: FolderDto[]): BoardsByFolder => {
    const groups: BoardsByFolder['folders'] = folders.map(folder => ({ folder, boards: [] }));
    const boardsByFolder = new Map(groups.map(group => [group.folder.id, group.boards]));
    const topLevel: BoardSummary[] = [];
    for (const board of boards) {
        // The two list requests can race with folder deletion. Keep the board reachable in the list.
        const group = board.folderId ? boardsByFolder.get(board.folderId) : undefined;
        (group ?? topLevel).push(board);
    }
    return { folders: groups, topLevel };
};
