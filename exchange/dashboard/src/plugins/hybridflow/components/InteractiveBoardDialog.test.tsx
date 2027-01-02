import { beforeEach, describe, expect, it, vi } from 'vitest';
import { fireEvent, render, screen, waitFor } from 'src/test/render';
import type { BoardSummary } from '../service';
import InteractiveBoardDialog from './InteractiveBoardDialog';

const state = vi.hoisted(() => ({
    board: vi.fn(), patchBoard: vi.fn(), createHarnessConversation: vi.fn(), waitForBoardWrites: vi.fn(),
    updateBoardSummary: vi.fn(), setInteractive: vi.fn(), preflight: vi.fn(), show: vi.fn(), close: vi.fn(),
    start: vi.fn(), socketState: 'open', registry: [] as object[],
}));
vi.mock('@kiao-dashboard-core', async original => ({
    ...await original<typeof import('@kiao-dashboard-core')>(),
    useFileBrowsingPersistenceContext: () => ({ currentPath: 'reviews' }),
}));
vi.mock('../service', () => ({ useHybridflowClient: () => state }));
vi.mock('../Hybridflow-ctx', () => ({ useHybridflow: () => state }));
vi.mock('../Agents-ctx', () => ({ useAgents: () => ({
    agents: [{ id: 'reader', name: 'Reader', published: { harnesses: ['claude'] } }],
}) }));
vi.mock('../useHarnessOptions', async () => {
    const { harnessOptions } = await import('src/test/harnesses');
    const own = harnessOptions({ value: 'claude', label: 'Claude', activeModels: ['haiku'] });
    return { useHarnessOptions: () => ({ harnesses: [own], optionsFor: () => own }) };
});
vi.mock('../conversations/ChatShow-ctx', () => ({ useShowChat: () => state.show }));
vi.mock('../conversations/ChatSocket-ctx', () => ({ useChatSocketContext: () => state }));
vi.mock('../conversations/useChatConversations', () => ({ useConversationRegistry: () => state }));
vi.mock('../conversations/useChatPreflight', () => ({ useChatPreflight: () => state.preflight }));
vi.mock('../interactive/boardSession', () => ({ startBoardSession: state.start }));

const defaults = { agent: 'reader', harness: 'claude', model: 'haiku', effort: 'high', permission: 'manual' };
const board: BoardSummary = {
    id: 'board-id', slug: 'project', name: 'Project', archived: false, createdAt: '', updatedAt: '',
    revision: 1, aiDefaults: defaults,
};
const primary = {
    id: 'main', title: 'Review', harness: 'codex', model: 'existing', effort: 'low', permissionMode: 'auto',
    agentVersion: { name: 'Writer' },
};
const start = () => screen.getByRole('button', { name: 'Start' });
const open = (options: Partial<BoardSummary> = {}) => {
    render(<InteractiveBoardDialog board={{ ...board, ...options }} close={state.close} />,
        { workerClient: { createHarnessConversation: state.createHarnessConversation } });
    fireEvent.change(screen.getByRole('textbox', { name: "Instructions pour l'agent" }), { target: { value: 'Check links.' } });
};

describe('interactive mode setup', () => {
    beforeEach(() => {
        vi.clearAllMocks();
        state.waitForBoardWrites.mockResolvedValue(true);
        state.preflight.mockResolvedValue(true);
        state.createHarnessConversation.mockResolvedValue({ id: 'new' });
        state.board.mockResolvedValue({ board: { ...board, revision: 3, secondaryChats: ['new'] } });
        state.patchBoard.mockResolvedValue({ ...board, chat: 'new', revision: 4 });
        state.start.mockReturnValue({ boardId: board.id });
        state.registry = [primary];
    });

    it.each(['agent', 'model', 'effort', 'permission'])('requires a %s before creating the primary', key => {
        open({ aiDefaults: { ...defaults, [key]: undefined } });
        expect(start()).toBeDisabled();
        expect(state.createHarnessConversation).not.toHaveBeenCalled();
    });

    it('lets the user complete defaults without editing the board, then promotes with the fresh revision', async () => {
        open({ aiDefaults: { ...defaults, model: undefined } });
        fireEvent.click(screen.getByRole('button', { name: 'Agent' }));
        fireEvent.click(await screen.findByRole('button', { name: 'Reader · Claude Code / haiku · Low effort' }));
        fireEvent.click(start());
        await waitFor(() => expect(state.close).toHaveBeenCalledOnce());
        expect(state.createHarnessConversation).toHaveBeenCalledExactlyOnceWith({
            agentId: 'reader', folder: 'reviews', harness: 'claude', model: 'haiku', effort: 'low',
            permissionMode: 'manual', linkToBoard: board.id,
        });
        expect(state.patchBoard).toHaveBeenCalledExactlyOnceWith(board.id, { conversation: { action: 'promote', id: 'new' } }, 3);
        expect(state.show).toHaveBeenCalledWith({ id: 'new' });
    });

    it('keeps a concurrent primary choice and does not send instructions to either conversation', async () => {
        state.board.mockResolvedValue({ board: { ...board, chat: 'other' } });
        open();
        fireEvent.click(start());
        expect(await screen.findByText(/primary conversation changed/)).toBeVisible();
        expect(state.patchBoard).not.toHaveBeenCalled();
        expect(state.start).not.toHaveBeenCalled();
        expect(state.close).not.toHaveBeenCalled();
    });

    it('retains the original conversation settings and waits for preflight and successful local saves', async () => {
        state.board.mockResolvedValue({ board: { ...board, chat: 'main' } });
        state.waitForBoardWrites.mockResolvedValueOnce(false);
        state.preflight.mockResolvedValueOnce(false);
        open({ chat: 'main' });
        expect(screen.getByText(/Writer · existing · low · auto/)).toBeVisible();
        fireEvent.click(start());
        expect(await screen.findByText(/board could not be saved/)).toBeVisible();
        expect(state.preflight).not.toHaveBeenCalled();
        await waitFor(() => expect(start()).toBeEnabled());
        fireEvent.click(start());
        await waitFor(() => expect(state.preflight).toHaveBeenCalledWith('codex', undefined));
        expect(state.start).not.toHaveBeenCalled();
        await waitFor(() => expect(start()).toBeEnabled());
        fireEvent.click(start());
        await waitFor(() => expect(state.show).toHaveBeenCalledWith(primary));
        expect(state.start).toHaveBeenCalledWith(expect.objectContaining({ conversation: primary, instructions: 'Check links.' }));
        expect(state.createHarnessConversation).not.toHaveBeenCalled();
    });

    it('explains how to restore an archived primary and blocks submission', () => {
        state.registry = [{ ...primary, archived: true }];
        open({ chat: 'main' });
        expect(screen.getByRole('alert')).toHaveTextContent(/Restore the primary conversation/);
        expect(start()).toBeDisabled();
    });
});
