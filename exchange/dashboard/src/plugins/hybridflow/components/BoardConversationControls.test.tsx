import { beforeEach, describe, expect, it, vi } from 'vitest';
import { act, fireEvent, render, screen, waitFor } from 'src/test/render';
import type { BoardSummary } from '../service';
import { BoardConversationControls } from './BoardConversationControls';

const state = vi.hoisted(() => ({
    show: vi.fn(), remember: vi.fn(), reloadBoard: vi.fn(), preflight: vi.fn(), chatEnabled: true,
}));
vi.mock('@kiao-dashboard-core', async original => ({
    ...await original<typeof import('@kiao-dashboard-core')>(),
    useDashboardConfig: () => state,
    useFileBrowsingPersistenceContext: () => ({ currentPath: 'reviews' }),
}));
vi.mock('../BoardControls-ctx', () => ({ useBoardControls: () => ({ openInteractiveDialog: vi.fn() }) }));
vi.mock('../Hybridflow-ctx', () => ({ useHybridflow: () => state }));
vi.mock('../useHarnessOptions', () => ({ useHarnessOptions: () => ({ harnesses: [] }) }));
vi.mock('../conversations/ChatShow-ctx', () => ({ useShowChat: () => state.show }));
vi.mock('../conversations/useChatPreflight', () => ({ useChatPreflight: () => state.preflight }));
vi.mock('../conversations/useChatConversations', () => ({
    useConversationRegistry: () => ({
        registry: [{ id: 'past', title: 'Earlier work', archived: true }], remember: state.remember,
    }),
}));

const board: BoardSummary = {
    id: 'stable-id', name: 'Project', slug: 'project', createdAt: '', updatedAt: '', revision: 1, archived: false,
    aiDefaults: { agent: 'reviewer', harness: 'pi', profileId: 'local', effort: 'high', permission: 'manual' },
};
const start = () => screen.getByRole('button', { name: 'New board conversation' });

describe('board conversation shortcuts', () => {
    beforeEach(() => {
        vi.clearAllMocks();
        state.chatEnabled = true;
        state.preflight.mockResolvedValue(true);
    });

    it('hides conversation and interactive controls when conversations are disabled', () => {
        state.chatEnabled = false;
        render(<BoardConversationControls board={board} />);
        expect(screen.queryAllByRole('button')).toHaveLength(0);
    });

    it('leaves the shortcut available after a cancelled preflight', async () => {
        state.preflight.mockResolvedValueOnce(false);
        const createHarnessConversation = vi.fn();
        render(<BoardConversationControls board={board} />, { workerClient: { createHarnessConversation } });
        fireEvent.click(start());
        await waitFor(() => expect(start()).toBeEnabled());
        expect(state.preflight).toHaveBeenCalledWith('pi', '');
        expect(createHarnessConversation).not.toHaveBeenCalled();
        expect(state.show).not.toHaveBeenCalled();
    });

    it('waits for the board link and keeps the current panel if the user has since left the board', async () => {
        const created = { id: 'new' };
        const createHarnessConversation = vi.fn().mockResolvedValue(created);
        let finish!: () => void;
        const reload = new Promise<void>(resolve => { finish = resolve; });
        state.reloadBoard.mockReturnValueOnce(reload);
        const view = render(<BoardConversationControls board={board} />, { workerClient: { createHarnessConversation } });
        fireEvent.click(start());
        await waitFor(() => expect(state.reloadBoard).toHaveBeenCalledWith(board.id));
        expect(createHarnessConversation).toHaveBeenCalledWith({
            linkToBoard: board.id, agentId: 'reviewer', harness: 'pi', profileId: 'local',
            effort: 'high', permissionMode: 'manual', folder: 'reviews',
        });
        expect(state.remember).toHaveBeenCalledWith(created);
        expect(start()).toBeDisabled();
        view.unmount();
        await act(async () => { finish(); await reload; });
        expect(state.show).not.toHaveBeenCalled();
    });

    it('previews an archived conversation without selecting it for a new turn', async () => {
        const getHarnessConversation = vi.fn().mockResolvedValue({ messages: [] });
        render(<BoardConversationControls board={{ ...board, chat: 'past' }} />, { workerClient: { getHarnessConversation } });
        fireEvent.click(screen.getByRole('button', { name: 'Open board conversation' }));
        expect(await screen.findByRole('dialog', { name: 'Earlier work' })).toBeVisible();
        expect(getHarnessConversation).toHaveBeenCalledWith('past');
        expect(state.show).not.toHaveBeenCalled();
    });
});
