import React from 'react';
import userEvent from '@testing-library/user-event';
import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import { cleanup, render, screen, fireEvent, act, waitFor, within } from 'src/test/render';
import { existsSync, readFileSync } from 'fs';
import { resolve } from 'path';
import { KIAO_THEMES } from 'kiao-style';
import { createRequire } from 'node:module';
import { boardOf } from '../test/fixtures';
import { FakeHybridflowClient, HybridflowClientProvider } from '../service';
import styles from '../Hybridflow.module.css';

/** A click on a card opens the flow node panel. */

const FLOW_NODE_ID = 'flow-node-1';

const board = await vi.hoisted(async () => {
    const { createBoardMock } = await import('../test/mocks');
    return createBoardMock();
});

const toolBars = vi.hoisted(() => ({
    showTab: vi.fn(),
    placementOf: (id: string) => id === 'hybridflow-ui-board' ? 'center' : 'right',
    activeIn: () => null,
}));

/** Whether this assembly plays flow nodes at all. */
const config = vi.hoisted(() => ({ chatEnabled: false }));

vi.mock('../terminals/TerminalSessions', () => ({ useTerminalSessions: () => ({ sessions: [], open: vi.fn() }), TaskTerminals: () => null }));
const showChat = vi.hoisted(() => vi.fn());
vi.mock('../conversations/ChatShow-ctx', () => ({ useShowChat: () => showChat }));
vi.mock('../conversations/useChatConversations', () => ({
    useConversationRegistry: () => ({ registry: [
        { id: 'secondary', title: 'Follow-up' },
        { id: 'primary', title: 'Planning' },
    ] }),
}));
vi.mock('../Hybridflow-ctx', () => ({ useHybridflow: () => board }));

vi.mock('@kiao-dashboard-kit/capabilities', async importOriginal => ({
    ...(await importOriginal<typeof import('@kiao-dashboard-kit/capabilities')>()),
    useTagsAvailable: () => true,
    useTagsUi: (await import('src/test/mocks')).tagUiMock,
}));

vi.mock('@kiao-dashboard-core', async importOriginal => ({
    ...(await importOriginal<typeof import('@kiao-dashboard-core')>()),
    useToolBars: () => toolBars,
    useDashboardConfig: () => config,
}));

const clipboard = vi.hoisted(() => ({
    copyFlowNodes: vi.fn(), cutFlowNodes: vi.fn(), copyWorkflow: vi.fn(), paste: vi.fn(), instantiateHere: vi.fn(),
}));
vi.mock('../useBoardClipboard', () => ({ useBoardClipboard: () => clipboard }));
const confirmFlowNodeRemoval = vi.hoisted(() => vi.fn());
vi.mock('../useConfirmFlowNodeRemoval', () => ({ useConfirmFlowNodeRemoval: () => confirmFlowNodeRemoval }));
/** What the board asks of the service's runs. */
const runs = vi.hoisted(() => ({ play: vi.fn(), stop: vi.fn(), resumeOn: vi.fn(), isStarting: () => false }));
vi.mock('../usePlayFlowNode', async importOriginal => ({
    ...(await importOriginal<typeof import('../usePlayFlowNode')>()),
    usePlayFlowNode: () => ({ runOn: () => null, ...runs }),
}));

const { Board } = await import('./Board');
const { BoardControlsProvider } = await import('../BoardControls-ctx');
const { BoardsCatalogProvider } = await import('../BoardsCatalog-ctx');
const { BoardFilterStrip } = await import('./BoardFilter');
const { newFlowNode } = await import('../boardContent');
const { FLOW_NODE_TAB_ID, WORKFLOW_TAB_ID } = await import('../constants');
const { CARD_WIDTH, SYMBOL_WIDTH } = await import('@kiao-dashboard-kit/board-drawing');

/** The board with its strip controls, as the boards page renders it. */
const BoardWithStrip: React.FC<{ handle: string }> = ({ handle }) => (
    <BoardControlsProvider>
        <BoardFilterStrip />
        <BoardsCatalogProvider><Board handle={handle} /></BoardsCatalogProvider>
    </BoardControlsProvider>
);

const show = (overrides: Partial<ReturnType<typeof newFlowNode>> = {}) => {
    const flowNode = { ...newFlowNode('Mine'), id: FLOW_NODE_ID, ...overrides };
    board.content = boardOf([flowNode]);
    return render(<BoardWithStrip handle="board" />);
};

describe('a click on a card', () => {
    beforeEach(() => {
        vi.clearAllMocks();
    });

    it('opens the flow node in its panel on a click', () => {
        show();
        fireEvent.click(screen.getByTestId('flow-node-card'));

        expect(board.openNode).toHaveBeenCalledWith(FLOW_NODE_ID);
        expect(toolBars.showTab).toHaveBeenCalledWith(FLOW_NODE_TAB_ID);
    });

    it('opens the panel on a double-click, as two clicks', () => {
        show();
        const card = screen.getByTestId('flow-node-card');
        fireEvent.click(card);
        fireEvent.click(card);
        fireEvent.doubleClick(card);

        expect(board.openNode).toHaveBeenCalledWith(FLOW_NODE_ID);
        expect(toolBars.showTab).toHaveBeenCalledWith(FLOW_NODE_TAB_ID);
    });
});

describe('the task card conversations', () => {
    beforeEach(() => {
        vi.clearAllMocks();
        config.chatEnabled = true;
    });
    afterEach(() => { config.chatEnabled = false; });

    it.each(['ai', 'human'] as const)('offers the primary conversation first on a %s task and opens the choice', async type => {
        const user = userEvent.setup();
        show({ type, chat: 'primary', secondaryChats: ['secondary'] });

        const button = screen.getByRole('button', { name: 'Task conversations' });
        await user.click(button);
        expect(button).toHaveAttribute('aria-expanded', 'true');
        expect(showChat).not.toHaveBeenCalled();

        const choices = await screen.findAllByRole('menuitem');
        expect(choices.map(item => item.textContent)).toEqual(['Planning', 'Follow-up']);
        await user.click(choices[1]);
        expect(showChat).toHaveBeenCalledExactlyOnceWith('secondary');
        expect(board.openNode).not.toHaveBeenCalled();
        expect(button).toHaveAttribute('aria-expanded', 'false');
    });

    it('opens a single secondary conversation directly', () => {
        show({ secondaryChats: ['secondary'] });
        const button = screen.getByRole('button', { name: 'Open the node’s chat' });
        expect(button).not.toHaveAttribute('aria-haspopup');
        fireEvent.click(button);
        expect(showChat).toHaveBeenCalledExactlyOnceWith('secondary');
    });
});

/** What a card offers a Play for. */
describe('the Play a card offers', () => {
    const PLAYABLE = {
        agent: 'claude', model: 'opus', effort: 'high', permission: 'manualLive', folder: '/',
    };

    const showing = (over: Partial<ReturnType<typeof newFlowNode>>) => {
        const flowNode = {
            ...newFlowNode('Mine', 'Do the thing.', PLAYABLE), id: FLOW_NODE_ID, ...over,
        };
        board.content = boardOf([flowNode]);
        return render(<BoardWithStrip handle="board" />);
    };

    beforeEach(() => {
        vi.clearAllMocks();
        runs.resumeOn.mockReturnValue(undefined);
        config.chatEnabled = true;
    });
    afterEach(() => { config.chatEnabled = false; });

    it.each(['ready', 'done', 'interrupted'] as const)('offers Play for a configured %s AI task', status => {
        showing({ status });
        expect(screen.getByTestId('play-flow-node')).toBeInTheDocument();
    });

    it('checks both branches against a single schema catalogue from another board', async () => {
        const schema = {
            ...newFlowNode('Sources'), type: 'value' as const, valueType: 'json-schema',
            value: { type: 'object', required: ['pub'] },
        };
        const client = new FakeHybridflowClient(boardOf([schema]), 'definitions');
        const load = vi.spyOn(client, 'schemaValues');
        const tasks = ['Review', 'Report'].map(title => ({
            ...newFlowNode(title, 'Read {{input.pub}}', PLAYABLE), inputType: schema.id,
        }));
        const gateway = newFlowNode('Analyse');
        board.content = boardOf([{
            ...gateway, type: 'gateway', inputType: schema.id, outputType: schema.id,
            onSuccess: { ...gateway.onSuccess, flowNodes: tasks.map(task => task.id) },
        }, ...tasks]);
        render(<HybridflowClientProvider client={client.asClient()}><BoardWithStrip handle="board" /></HybridflowClientProvider>);

        await waitFor(() => expect(screen.queryAllByTestId('flow-node-card-invalid')).toHaveLength(0));
        expect(load).toHaveBeenCalledOnce();
        expect(screen.queryByTestId('play-flow-node')).toBeNull();
    });

    it('resumes a suspended run from its interrupted flow node', () => {
        const resume = vi.fn();
        runs.resumeOn.mockReturnValue(resume);
        showing({ status: 'interrupted', chat: 'conversation-1' });

        fireEvent.click(screen.getByRole('button', { name: 'Resume this task in its conversation' }));
        expect(runs.resumeOn).toHaveBeenCalledWith(FLOW_NODE_ID, 'conversation-1');
        expect(resume).toHaveBeenCalledOnce();
        expect(screen.queryByTestId('chain-run-name')).toBeNull();
    });

    it('offers Work again for a completed human task', () => {
        showing({ type: 'human', status: 'done', settings: {} });
        expect(screen.getByRole('button', { name: 'Work on this task' })).toBeInTheDocument();
    });

    it.each(['draft', 'ready', 'todo', 'blocked', 'running', 'waiting-refresh', 'interrupted', 'done', 'error'] as const)(
        'offers outgoing links alongside the conversation for an AI task that is %s', status => {
            showing({ status, chat: 'conversation-1' });
            expect(screen.getByTestId('flow-node-card-chain')).toBeInTheDocument();
            expect(screen.getByTestId('flow-node-card-chat')).toBeInTheDocument();
        },
    );

    it('offers one for a flow node with no description but a title', () => {
        showing({ body: '' });
        expect(screen.getByTestId('play-flow-node')).toBeInTheDocument();
    });

    it('offers one for a description of nothing but blank lines where the title stands', () => {
        showing({ body: '  \n\n  ' });
        expect(screen.getByTestId('play-flow-node')).toBeInTheDocument();
    });

    it('offers none for a flow node with none of the three', () => {
        showing({ title: '', body: '' });
        expect(screen.queryByTestId('play-flow-node')).toBeNull();
    });

    it('offers one for a flow node with only a success criterion', () => {
        showing({ title: '', body: '', criteria: [{ id: 'c1', text: 'It holds' }] });
        expect(screen.getByTestId('play-flow-node')).toBeInTheDocument();
    });

    it('offers none where the settings name no model', () => {
        showing({ type: 'human', settings: {} });
        expect(screen.queryByTestId('play-flow-node')).toBeNull();
    });

    it('offers Play for a configured Scheduler and hides it on incomplete Schedulers, Shutdown and parallel gateways', () => {
        showing({ type: 'shutdown', body: '', settings: {} });
        expect(screen.queryByTestId('play-flow-node')).toBeNull();

        cleanup();
        showing({ type: 'scheduler', status: 'done', body: '', settings: {}, at: '2026-09-03T22:00' });
        expect(screen.getByTestId('play-flow-node')).toBeInTheDocument();

        cleanup();
        showing({ type: 'scheduler', body: '', settings: {}, at: '' });
        expect(screen.queryByTestId('play-flow-node')).toBeNull();

        cleanup();
        showing({ type: 'gateway', body: '', settings: {} });
        expect(screen.queryByTestId('play-flow-node')).toBeNull();
    });

    it.each([false, true])('shows the Kiao Ready state and allows play only when enabled (%s)', enabled => {
        showing({ type: 'kiao-ready', enabled, title: '', body: '', settings: {} });
        expect(screen.getByText('Kiao Ready')).toBeInTheDocument();
        const glyph = screen.getByRole('img', { name: enabled ? 'Kiao Ready, enabled' : 'Kiao Ready, disabled' });
        expect(glyph.querySelectorAll('path')).toHaveLength(enabled ? 1 : 2);
        expect(screen.getByTestId('flow-node-card')).toHaveAttribute('data-shape', 'circle');
        expect(screen.getByTestId('flow-node-card-chain')).toBeInTheDocument();
        expect(!!screen.queryByTestId('play-flow-node')).toBe(enabled);
    });

    it('offers Play and an outgoing link on an untitled Start event', async () => {
        showing({ type: 'start', title: '', body: '', settings: {} });
        expect(screen.getByRole('img', { name: 'Start event' })).toBeInTheDocument();
        expect(screen.getByTestId('flow-node-card')).toHaveAttribute('data-shape', 'circle');
        expect(screen.getByTestId('flow-node-card-chain')).toBeInTheDocument();
        fireEvent.click(screen.getByTestId('play-flow-node'));
        const box = await screen.findByTestId('chain-run-name');
        fireEvent.change(box, { target: { value: 'From Start' } });
        await act(async () => { fireEvent.click(screen.getByRole('button', { name: 'Start' })); });
        expect(runs.play).toHaveBeenCalledWith(FLOW_NODE_ID, 'From Start');
    });

    it.each(['Nightly', ''])('asks for a run name before replaying a completed task (%j)', async name => {
        showing({ status: 'done', chat: 'previous-conversation' });
        fireEvent.click(screen.getByTestId('play-flow-node'));
        expect(runs.play).not.toHaveBeenCalled();

        const box = await screen.findByTestId('chain-run-name');
        expect((box as HTMLInputElement).value).toMatch(/^Started /);

        fireEvent.change(box, { target: { value: name } });
        await act(async () => { fireEvent.click(screen.getByText('Start')); });
        expect(runs.play).toHaveBeenCalledWith(FLOW_NODE_ID, name);
    });

    it('starts nothing when the naming is cancelled', async () => {
        showing({});
        fireEvent.click(screen.getByTestId('play-flow-node'));
        await screen.findByTestId('chain-run-name');

        fireEvent.click(screen.getByText('Cancel'));
        expect(runs.play).not.toHaveBeenCalled();
    });
});

/** The filter in the document tab strip: the words its cards wear, each a chip that can be pressed. */
describe('the filter in the tab strip', () => {

    const titles = new Map<string, string>();
    const node = (title: string, ...tags: string[]) => {
        const made = { ...newFlowNode(title), tags };
        titles.set(made.id, title);
        return made;
    };

    const tagged = () => {
        board.content = boardOf([
            node('Bugged', 'bug'), node('Bare'), node('Drawn', 'ui'), node('Both', 'bug', 'ui'),
        ]);
        return render(<BoardWithStrip handle="board" />);
    };

    const shownCards = () => screen.getAllByTestId('flow-node-card')
        .map(one => titles.get(one.getAttribute('data-flow-node-id') ?? ''));
    const chip = (label: string) => screen.getByRole('button', { name: `Show only ${label}` });

    beforeEach(() => vi.clearAllMocks());

    it('offers the words the board wears, and no filter until one is pressed', () => {
        tagged();
        expect(screen.getAllByTestId('board-filter-tag').map(one => one.dataset.tag)).toEqual(['bug', 'ui']);
        expect(screen.getAllByTestId('flow-node-card')).toHaveLength(4);
        expect(screen.queryByTestId('board-filter-count')).toBeNull();
    });

    it('wears no chip where no card wears a word', () => {
        show();
        expect(screen.queryAllByTestId('board-filter-tag')).toHaveLength(0);
        expect(screen.queryByTestId('board-filter-count')).toBeNull();
    });

    it('leaves only the cards carrying the word pressed', () => {
        tagged();
        fireEvent.click(chip('bug'));

        expect(shownCards()).toEqual(['Bugged', 'Both']);
        expect(screen.getByTestId('board-filter-count').textContent).toBe('2 of 4 shown');
    });

    it('adds a second word to the question rather than narrowing it', () => {
        tagged();
        fireEvent.click(chip('bug'));
        fireEvent.click(chip('ui'));

        expect(shownCards()).toEqual(['Bugged', 'Drawn', 'Both']);
    });

    it('gives every card back when the word is pressed again', () => {
        tagged();
        fireEvent.click(chip('bug'));
        fireEvent.click(chip('bug'));

        expect(screen.getAllByTestId('flow-node-card')).toHaveLength(4);
    });

    it('gives every card back at one press on Clear', () => {
        tagged();
        fireEvent.click(chip('bug'));
        fireEvent.click(chip('ui'));
        fireEvent.click(screen.getByTestId('board-filter-clear'));

        expect(screen.getAllByTestId('flow-node-card')).toHaveLength(4);
        expect(screen.queryByTestId('board-filter-count')).toBeNull();
    });
});

/** Several cards picked out with <kbd>Ctrl</kbd>-click, and what the gestures aimed at one of them. */
describe('cards marked with Ctrl-click', () => {

    const showBoard = () => {
        const flowNodes = ['One', 'Two', 'Three'].map((title, rank) => ({ ...newFlowNode(title), id: `flow-node-${rank}` }));
        board.content = boardOf(flowNodes);
        return render(<BoardWithStrip handle="board" />);
    };

    const card = (title: string) =>
        screen.getAllByTestId('flow-node-card').find(element => element.textContent?.includes(title))!;

    beforeEach(() => {
        vi.clearAllMocks();
        board.marked = [];
    });
    afterEach(() => { board.marked = []; });

    it('marks the card rather than opening it', () => {
        showBoard();
        fireEvent.click(card('One'), { ctrlKey: true });

        expect(board.toggleMark).toHaveBeenCalledWith('flow-node-0');
        // Picking out five cards must not be five flow nodes opened in the panel on the way.
        expect(board.openNode).not.toHaveBeenCalled();
        expect(toolBars.showTab).not.toHaveBeenCalled();
    });

    it('marks it on Cmd-click too, which is the same gesture on a Mac', () => {
        showBoard();
        fireEvent.click(card('Two'), { metaKey: true });

        expect(board.toggleMark).toHaveBeenCalledWith('flow-node-1');
        expect(board.openNode).not.toHaveBeenCalled();
    });

    it('opens the removal confirmation for every marked node at one press of Delete', () => {
        board.marked = ['flow-node-0', 'flow-node-1'];
        showBoard();

        fireEvent.keyDown(card('One'), { key: 'Delete' });

        expect(confirmFlowNodeRemoval).toHaveBeenCalledWith(['flow-node-0', 'flow-node-1']);
    });

    it('takes the card the key came from where none is marked', () => {
        showBoard();

        fireEvent.keyDown(card('Two'), { key: 'Delete' });

        expect(confirmFlowNodeRemoval).toHaveBeenCalledWith(['flow-node-1']);
    });

    it('takes the card the key came from where it is not one of the marked', () => {
        board.marked = ['flow-node-0', 'flow-node-1'];
        showBoard();

        fireEvent.keyDown(card('Three'), { key: 'Delete' });

        expect(confirmFlowNodeRemoval).toHaveBeenCalledWith(['flow-node-2']);
    });

    // The way out of a selection made by mistake, without finding the cards again to click them off.
    it('gives the marks back on Escape', () => {
        board.marked = ['flow-node-0', 'flow-node-1'];
        showBoard();

        fireEvent.keyDown(card('One'), { key: 'Escape' });

        expect(board.clearMarks).toHaveBeenCalled();
    });

    // The copy goes under the card the menu was opened on, marks or no marks: the board files it by that card's id, so nothing here.
    it('clones the card the menu was opened on', async () => {
        board.marked = ['flow-node-0', 'flow-node-1'];
        showBoard();

        fireEvent.contextMenu(card('Two'));
        await act(async () => { await Promise.resolve(); });
        fireEvent.click(screen.getByText('Clone node'));

        expect(board.cloneFlowNode).toHaveBeenCalledWith('flow-node-1');
    });

    it('says in the menu how many nodes it targets for removal', async () => {
        board.marked = ['flow-node-0', 'flow-node-1'];
        showBoard();

        fireEvent.contextMenu(card('One'));
        await act(async () => { await Promise.resolve(); });

        expect(screen.getByText('Remove 2 nodes…')).toBeTruthy();
    });

    it('offers to remove every marked node from the menu', async () => {
        board.marked = ['flow-node-0', 'flow-node-1'];
        showBoard();

        fireEvent.contextMenu(card('One'));
        await act(async () => { await Promise.resolve(); });
        fireEvent.click(screen.getByText('Remove 2 nodes…'));

        expect(confirmFlowNodeRemoval).toHaveBeenCalledWith(['flow-node-0', 'flow-node-1']);
    });

    it('offers to remove only the clicked node when it is outside the selection', async () => {
        board.marked = ['flow-node-0', 'flow-node-1'];
        showBoard();

        fireEvent.contextMenu(card('Three'));
        await act(async () => { await Promise.resolve(); });
        fireEvent.click(screen.getByText('Remove node…'));

        expect(confirmFlowNodeRemoval).toHaveBeenCalledWith(['flow-node-2']);
    });

    // The clipboard is written out of sight, so the count in the item is the only thing that says what was taken before it is pasted in.
    it('copies every marked node, and says in the menu how many', async () => {
        board.marked = ['flow-node-0', 'flow-node-1'];
        showBoard();

        fireEvent.contextMenu(card('One'));
        await act(async () => { await Promise.resolve(); });
        fireEvent.click(screen.getByText('Copy 2 nodes'));

        expect(clipboard.copyFlowNodes).toHaveBeenCalledWith(['flow-node-0', 'flow-node-1']);
    });

    it('copies the card the menu was opened on where it is not one of the marked', async () => {
        board.marked = ['flow-node-0', 'flow-node-1'];
        showBoard();

        fireEvent.contextMenu(card('Three'));
        await act(async () => { await Promise.resolve(); });
        fireEvent.click(screen.getByText('Copy node'));

        expect(clipboard.copyFlowNodes).toHaveBeenCalledWith(['flow-node-2']);
    });

    it('cuts every marked node, and says in the menu how many', async () => {
        board.marked = ['flow-node-0', 'flow-node-1'];
        showBoard();

        fireEvent.contextMenu(card('One'));
        await act(async () => { await Promise.resolve(); });
        fireEvent.click(screen.getByText('Cut 2 nodes'));

        expect(clipboard.cutFlowNodes).toHaveBeenCalledWith(['flow-node-0', 'flow-node-1']);
    });
});

/** Copy, cut and paste from the keyboard: Ctrl+C, Ctrl+X and Ctrl+V on the keys every program puts. */
describe('copying, cutting and pasting from the keyboard', () => {

    const showBoard = () => {
        const flowNodes = ['One', 'Two', 'Three'].map((title, rank) => ({ ...newFlowNode(title), id: `flow-node-${rank}` }));
        board.content = boardOf(flowNodes);
        return render(<BoardWithStrip handle="board" />);
    };

    const card = (title: string) =>
        screen.getAllByTestId('flow-node-card').find(element => element.textContent?.includes(title))!;

    beforeEach(() => {
        vi.clearAllMocks();
        board.marked = [];
    });
    afterEach(() => { board.marked = []; });

    it('copies every marked node on Ctrl+C', () => {
        board.marked = ['flow-node-0', 'flow-node-1'];
        showBoard();

        fireEvent.keyDown(card('One'), { key: 'c', ctrlKey: true });

        expect(clipboard.copyFlowNodes).toHaveBeenCalledWith(['flow-node-0', 'flow-node-1']);
    });

    it('copies the card the press came from where it is not one of the marked', () => {
        board.marked = ['flow-node-0', 'flow-node-1'];
        showBoard();

        fireEvent.keyDown(card('Three'), { key: 'c', ctrlKey: true });

        expect(clipboard.copyFlowNodes).toHaveBeenCalledWith(['flow-node-2']);
    });

    it('cuts every marked node on Ctrl+X', () => {
        board.marked = ['flow-node-0', 'flow-node-1'];
        showBoard();

        fireEvent.keyDown(card('Two'), { key: 'x', ctrlKey: true });

        expect(clipboard.cutFlowNodes).toHaveBeenCalledWith(['flow-node-0', 'flow-node-1']);
    });

    it('cuts the card the press came from where none is marked', () => {
        showBoard();

        fireEvent.keyDown(card('Two'), { key: 'x', ctrlKey: true });

        expect(clipboard.cutFlowNodes).toHaveBeenCalledWith(['flow-node-1']);
    });

    it('copies on Cmd+C too', () => {
        showBoard();

        fireEvent.keyDown(card('One'), { key: 'c', metaKey: true });

        expect(clipboard.copyFlowNodes).toHaveBeenCalledWith(['flow-node-0']);
    });

    it('lets a press with words selected through to the browser', () => {
        const selected = vi.spyOn(window, 'getSelection').mockReturnValue({ isCollapsed: false } as Selection);
        try {
            showBoard();

            fireEvent.keyDown(card('One'), { key: 'c', ctrlKey: true });

            expect(clipboard.copyFlowNodes).not.toHaveBeenCalled();
        } finally {
            selected.mockRestore();
        }
    });

    it('pastes with no point on Ctrl+V', () => {
        showBoard();

        fireEvent.keyDown(card('One'), { key: 'v', ctrlKey: true });

        expect(clipboard.paste).toHaveBeenCalledWith();
    });

    it('pastes with the focus nowhere at all', () => {
        showBoard();

        fireEvent.keyDown(document.body, { key: 'v', ctrlKey: true });

        expect(clipboard.paste).toHaveBeenCalledWith();
    });

    it('leaves a press in a box being typed in to the box', () => {
        showBoard();
        const box = document.createElement('input');
        document.body.appendChild(box);
        try {
            fireEvent.keyDown(box, { key: 'v', ctrlKey: true });

            expect(clipboard.paste).not.toHaveBeenCalled();
        } finally {
            box.remove();
        }
    });

    it('leaves a press aimed outside the board to whatever it was aimed at', () => {
        showBoard();
        const elsewhere = document.createElement('div');
        elsewhere.tabIndex = 0;
        document.body.appendChild(elsewhere);
        try {
            fireEvent.keyDown(elsewhere, { key: 'v', ctrlKey: true });

            expect(clipboard.paste).not.toHaveBeenCalled();
        } finally {
            elsewhere.remove();
        }
    });
});

/** The board: the cards where somebody put them, and an arrow from each card to the one it hands on to. */
describe('the board', () => {

    const showBoard = (over: Record<string, unknown> = {}) => {
        const one = {
            ...newFlowNode('One'), id: 'flow-node-0',
            onSuccess: { flowNode: 'flow-node-1', flowNodes: [], mode: 'continue' as const, compact: false },
        };
        const two = { ...newFlowNode('Two'), id: 'flow-node-1' };
        const three = { ...newFlowNode('Three'), id: 'flow-node-2' };
        board.content = boardOf([one, two, three]);
        Object.assign(board, over);
        return render(<BoardWithStrip handle="board" />);
    };

    beforeEach(() => {
        vi.clearAllMocks();
        board.marked = [];
        board.selected = null;
    });
    afterEach(cleanup);

    const resizePointer = (type: string, target: Element, clientX: number, clientY: number) => {
        const event = new MouseEvent(type, { bubbles: true, cancelable: true, clientX, clientY, button: 0 });
        Object.defineProperty(event, 'pointerId', { value: 1 });
        Object.defineProperty(event, 'pointerType', { value: 'mouse' });
        fireEvent(target, event);
    };

    it('draws the canvas, with every card on it', () => {
        showBoard();
        expect(screen.getByTestId('content-canvas')).toBeInTheDocument();
        expect(screen.getAllByTestId('content-card')).toHaveLength(3);
    });

    it.each([true, false])('copies display preferences to Markdown with Show agents set to %s', async showAgents => {
        const flowNode = newFlowNode('Review', 'Internal instructions', {
            agent: 'claude', model: 'opus', effort: 'high', permission: 'manualLive', folder: '/',
        });
        const user = userEvent.setup();
        try {
            showBoard({ content: boardOf([flowNode]),
                board: { id: 'board', name: 'Board', showStatuses: false, showAgents, showSchemaLinks: false } });
            fireEvent.contextMenu(screen.getByTestId('content-canvas'));
            await user.click(await screen.findByRole('menuitem', { name: /Copy visible board as Markdown/ }));

            const source = await navigator.clipboard.readText();
            expect(source).toMatch(/^```hybridflow\n/);
            const copy = JSON.parse(source.split('\n').slice(1, -1).join('\n'));
            expect(copy).toMatchObject({ showStatuses: false, showSchemaLinks: false });
            expect(copy.showAgents).toBe(showAgents ? undefined : false);
            expect(copy.flowNodes[0].agentLabel).toBe(showAgents ? 'opus' : undefined);
            expect(source).not.toMatch(/Internal instructions|settings|claude/);
        } finally {
            Object.assign(board, { board: undefined });
        }
    });

    it('creates a flow node of the selected kind, where the canvas was right-clicked', async () => {
        showBoard();
        fireEvent.contextMenu(screen.getByTestId('content-canvas'), { clientX: 140, clientY: 90 });
        await act(async () => { await Promise.resolve(); });

        expect(screen.getAllByTestId('new-flow-node').map(one => one.dataset.type))
            .toEqual([
                'ai', 'human', 'hybrid', 'call', 'system-script', 'start', 'kiao-ready', 'end', 'shutdown', 'scheduler', 'harness-usage',
                'gateway', 'exclusive-gateway', 'limiter', 'note', 'value', 'role',
            ]);

        board.addFlowNode.mockResolvedValueOnce(true);
        await act(async () => {
            fireEvent.click(screen.getAllByTestId('new-flow-node').find(one => one.dataset.type === 'exclusive-gateway')!);
        });

        expect(board.addFlowNode).toHaveBeenCalledWith('exclusive-gateway', { x: 132, y: 82 });
        expect(toolBars.showTab).toHaveBeenCalledWith(FLOW_NODE_TAB_ID);
    });

    it('pastes the clipboard’s flow nodes where the canvas was right-clicked', async () => {
        showBoard();
        fireEvent.contextMenu(screen.getByTestId('content-canvas'), { clientX: 140, clientY: 90 });
        await act(async () => { await Promise.resolve(); });

        fireEvent.click(screen.getByTestId('paste-here'));

        expect(clipboard.paste).toHaveBeenCalledWith({ x: 132, y: 82 }, undefined);
    });

    it('offers the same menu on a canvas with no card on it at all', async () => {
        showBoard({ content: boardOf([]) });
        expect(screen.getByTestId('content-canvas').textContent)
            .toContain('Right-click to add one.');

        fireEvent.contextMenu(screen.getByTestId('content-canvas'));
        await act(async () => { await Promise.resolve(); });
        fireEvent.click(screen.getAllByTestId('new-flow-node').find(one => one.dataset.type === 'ai')!);

        expect(board.addFlowNode).toHaveBeenCalledWith('ai', { x: 0, y: 0 });
    });

    // A board that has never been laid out says no place on any of its cards; the layout follows the chains and is written down at.
    it('places the cards that have never been placed, in one write', () => {
        showBoard();
        expect(board.placeFlowNodes).toHaveBeenCalledTimes(1);
        const spots = board.placeFlowNodes.mock.calls[0][0] as Map<string, { x: number; y: number }>;
        expect([...spots.keys()].sort()).toEqual(['flow-node-0', 'flow-node-1', 'flow-node-2']);
        expect(spots.get('flow-node-0')?.y).toBe(spots.get('flow-node-1')?.y);
        expect(spots.get('flow-node-1')!.x).toBeGreaterThan(spots.get('flow-node-0')!.x);
        expect(spots.get('flow-node-2')!.y).toBeGreaterThan(spots.get('flow-node-0')!.y);
    });

    it('draws an arrow from a card to the one it hands on to, and nowhere else', () => {
        showBoard({
            content: boardOf([
                {
                    ...newFlowNode('One'), id: 'flow-node-0', spot: { x: 0, y: 0 },
                    onSuccess: { flowNode: 'flow-node-1', flowNodes: [], mode: 'continue' as const, compact: false },
                },
                { ...newFlowNode('Two'), id: 'flow-node-1', spot: { x: 400, y: 0 } },
            ]),
        });
        const drawn = screen.getAllByTestId('content-link');
        expect(drawn).toHaveLength(1);
        expect(drawn[0].dataset.from).toBe('flow-node-0');
        const coords = drawn[0].getAttribute('d')!.split(' ').filter(token => !/[MLQC]/.test(token)).map(Number);
        expect(coords[0]).toBeLessThan(coords.at(-2)!);
    });

    it('marks only branches with two different schema IDs, even when schema cards are off the board', () => {
        const choice = newFlowNode('Choose');
        showBoard({ content: boardOf([
            { ...choice, type: 'exclusive-gateway', inputType: 'a', outputType: 'a', spot: { x: 0, y: 160 },
                onSuccess: { ...choice.onSuccess, flowNodes: ['same', 'different', 'open'] } },
            { ...newFlowNode('Same'), id: 'same', inputType: 'a', spot: { x: 380, y: 0 } },
            { ...newFlowNode('Different'), id: 'different', inputType: 'b', spot: { x: 380, y: 160 } },
            { ...newFlowNode('Open'), id: 'open', spot: { x: 380, y: 320 } },
        ]) });
        const arrows = screen.getAllByTestId('content-link');
        expect(arrows.map(arrow => arrow.getAttribute('stroke'))).toEqual([
            'var(--accent)', 'var(--flow-node-error)', 'var(--accent)',
        ]);
        expect(arrows[1]).toHaveAttribute('marker-end', 'url(#board-arrow-head-error)');
        expect(arrows[1]).toHaveAttribute('stroke-dasharray', '6 5');
        expect(screen.getByRole('img', { name: /Choose.*Different.*types differ/ })).toContainElement(arrows[1]);
        expect(arrows[1].querySelector('title')).toBeNull();
    });

    it('connects a visible output schema to each typed arrow independently of chat handoff', () => {
        const schema = { ...newFlowNode('Report'), id: 'report', type: 'value' as const, valueType: 'json-schema',
            spot: { x: 300, y: 20 } };
        const task = (id: string, x: number, next = '') => ({
            ...newFlowNode(id), id, outputType: schema.id, tags: ['tasks'], spot: { x, y: 260 },
            onSuccess: { flowNode: next, flowNodes: [], mode: 'end' as const, compact: false },
        });
        const first = task('Write', 0, 'Check');
        showBoard({ content: boardOf([
            schema, { ...first, type: 'ai', onSuccess: { ...first.onSuccess, mode: 'continue' } },
            task('Check', 320, 'Publish'), task('Publish', 640),
        ]) });
        const links = screen.getAllByTestId('schema-link');
        expect(links.map(link => [link.dataset.schema, link.dataset.from, link.dataset.to])).toEqual([
            ['report', 'Check', 'Publish'], ['report', 'Write', 'Check'],
        ]);
        expect(links.every(link => !link.hasAttribute('marker-end'))).toBe(true);
        expect(screen.getByRole('img', { name: /Write.*Report.*Check/ })).toContainElement(links[1]);
        fireEvent.click(screen.getByTestId('board-filter-tag'));
        expect(screen.queryAllByTestId('schema-link')).toHaveLength(0);
        expect(screen.getAllByTestId('content-link')).toHaveLength(2);
    });

    it('omits remote, missing, archived and ordinary values as well as arrows without visible targets', () => {
        const schema = { ...newFlowNode('Schema'), id: 'schema', type: 'value' as const, valueType: 'json-schema' };
        const producer = (id: string, outputType: string, next: string) => ({
            ...newFlowNode(id), id, outputType,
            onSuccess: { flowNode: next, flowNodes: [], mode: 'end' as const, compact: false },
        });
        showBoard({ content: boardOf([
            schema, { ...schema, id: 'old', archived: true }, { ...schema, id: 'data', valueType: 'schema' },
            producer('one', 'external', 'two'), producer('two', 'old', 'three'), producer('three', 'data', 'four'),
            producer('four', '', 'five'), producer('five', 'schema', 'missing'),
        ]) });
        expect(screen.getAllByTestId('content-link')).toHaveLength(4);
        expect(screen.queryAllByTestId('schema-link')).toHaveLength(0);
    });

    it('attaches only to the typed task’s arrow when its successor has labelled branches', () => {
        const task = newFlowNode('Write');
        const choice = newFlowNode('Approved?');
        showBoard({ content: boardOf([
            { ...newFlowNode('Report'), id: 'report', type: 'value', valueType: 'json-schema', spot: { x: 210, y: 20 } },
            { ...task, outputType: 'report', spot: { x: 0, y: 230 }, onSuccess: { ...task.onSuccess, flowNode: choice.id } },
            { ...choice, type: 'exclusive-gateway', spot: { x: 390, y: 230 }, branchLabels: { publish: 'Yes', revise: 'No' },
                onSuccess: { ...choice.onSuccess, flowNodes: ['publish', 'revise'] } },
            { ...newFlowNode('Publish'), id: 'publish', spot: { x: 700, y: 100 } },
            { ...newFlowNode('Revise'), id: 'revise', spot: { x: 700, y: 360 } },
        ]) });
        expect(screen.getByTestId('schema-link')).toHaveAttribute('data-to', choice.id);
        expect(screen.getAllByTestId('branch-label').map(label => label.textContent)).toEqual(['Yes', 'No']);
    });

    it('draws an event card narrower than a task card and links to its edge', () => {
        showBoard({
            content: boardOf([
                {
                    ...newFlowNode('One'), id: 'flow-node-0', spot: { x: 0, y: 0 },
                    onSuccess: { flowNode: 'flow-node-1', flowNodes: [], mode: 'end' as const, compact: false },
                },
                {
                    ...newFlowNode('Two'), id: 'flow-node-1', type: 'scheduler', spot: { x: 400, y: 0 },
                },
            ]),
        });
        const placed = screen.getAllByTestId('content-card');
        expect(placed).toHaveLength(2);
        expect(placed[0].style.width).toBe(`${CARD_WIDTH}px`);
        expect(placed[1].style.width).toBe(`${SYMBOL_WIDTH}px`);

        const drawn = screen.getAllByTestId('content-link');
        expect(drawn).toHaveLength(1);
        const coords = drawn[0].getAttribute('d')!.split(' ').filter(token => !/[MLQC]/.test(token)).map(Number);
        expect(coords[0]).toBeLessThan(coords.at(-2)!);
        expect(coords.at(-1)).toBeLessThan(50);
    });

    it('draws no arrow to a card the tag filter is holding back', () => {
        showBoard({
            content: boardOf([
                {
                    ...newFlowNode('One'), id: 'flow-node-0', tags: ['bug'], spot: { x: 0, y: 0 },
                    onSuccess: { flowNode: 'flow-node-1', flowNodes: [], mode: 'end' as const, compact: false },
                },
                { ...newFlowNode('Two'), id: 'flow-node-1', spot: { x: 400, y: 0 } },
            ]),
        });
        fireEvent.click(screen.getByTestId('board-filter-tag'));

        expect(screen.getAllByTestId('content-card')).toHaveLength(1);
        expect(screen.queryAllByTestId('content-link')).toHaveLength(0);
    });

    it('opens a flow node from a card on the canvas', () => {
        vi.useFakeTimers({ shouldAdvanceTime: true });
        showBoard();
        fireEvent.click(screen.getAllByTestId('flow-node-card')[0]);
        expect(board.openNode).toHaveBeenCalledWith('flow-node-0');
        vi.useRealTimers();
    });

    it('offers the four edge handles on the selected card alone', () => {
        showBoard({ selected: 'flow-node-0' });
        expect(screen.getAllByTestId('card-resize-edge').map(edge => edge.dataset.edge))
            .toEqual(['top', 'right', 'bottom', 'left']);

        cleanup();
        showBoard({ selected: null });
        expect(screen.queryAllByTestId('card-resize-edge')).toHaveLength(0);
    });

    it('widens a selected card from its right edge, without moving it', () => {
        showBoard({ selected: 'flow-node-0' });
        const right = screen.getAllByTestId('card-resize-edge')
            .find(edge => edge.dataset.edge === 'right')!;

        resizePointer('pointerdown', right, 300, 180);
        resizePointer('pointermove', right, 350, 180);
        resizePointer('pointerup', right, 350, 180);

        expect(board.editFlowNode).toHaveBeenCalledWith('flow-node-0', {
            size: { w: CARD_WIDTH + 50 },
            spot: { x: 0, y: 0 },
        });
    });

    it('gives a resized card the box it was left with, and wraps its text in it', () => {
        const one = {
            ...newFlowNode('A long title that wraps in a narrow box'), id: 'flow-node-0',
            spot: { x: 0, y: 0 }, size: { w: 180, h: 140 },
        };
        showBoard({ content: boardOf([one]) });

        const placed = screen.getByTestId('content-card');
        expect(placed.style.width).toBe('180px');
        expect(placed.style.height).toBe('140px');
    });

    it('clears the selection on a click outside any card', () => {
        showBoard({ selected: 'flow-node-0', marked: ['flow-node-0'] });
        fireEvent.click(screen.getByTestId('content-canvas'));
        expect(board.select).toHaveBeenCalledWith(null);
    });

    it('keeps the selection on a click on a card', () => {
        showBoard({ selected: 'flow-node-0' });
        fireEvent.click(screen.getAllByTestId('flow-node-card')[0]);
        expect(board.select).not.toHaveBeenCalledWith(null);
    });

    describe('the zoom', () => {
        const zoom = () => within(screen.getByTestId('board-filter')).getByRole('button', { name: 'Zoom' });
        const pickZoom = (label: string) => {
            fireEvent.click(zoom());
            fireEvent.click(screen.getByRole('menuitem', { name: label }));
        };

        it('is offered in the strip, at the board’s own size', () => {
            showBoard();

            expect(zoom()).toHaveAttribute('aria-description', '100%');
        });

        it('draws the sheet at the size the strip asks for', () => {
            showBoard();
            const sheet = screen.getByTestId('content-links').parentElement!;
            const width = sheet.style.width;

            pickZoom('50%');

            expect(sheet.style.zoom).toBe('0.5');
            expect(sheet.style.width).toBe(width);
        });

        it('uses the selector presets for successive Ctrl-wheel events, including at the limits', () => {
            showBoard();
            const canvas = screen.getByTestId('content-canvas');
            const sheet = canvas.firstElementChild as HTMLElement;
            const wheel = (deltaY: number) => fireEvent.wheel(canvas, { ctrlKey: true, deltaY });
            pickZoom('50%');
            wheel(-1);
            expect(sheet.style.zoom).toBe('0.7');
            expect(zoom()).toHaveAttribute('aria-description', '70%');
            act(() => {
                for (let step = 0; step < 6; step++) wheel(-1);
            });
            expect(sheet.style.zoom).toBe('1.25');
            expect(wheel(-1)).toBe(false);
            act(() => {
                for (let step = 0; step < 8; step++) wheel(1);
            });
            expect(sheet.style.zoom).toBe('0.25');
            expect(wheel(1)).toBe(false);
            expect(zoom()).toHaveAttribute('aria-description', '25%');
        });

        it('places the new flow node where the pointer is at the size the board is read at', async () => {
            showBoard();
            pickZoom('50%');

            fireEvent.contextMenu(screen.getByTestId('content-canvas'), { clientX: 140, clientY: 90 });
            await act(async () => { await Promise.resolve(); });
            fireEvent.click(screen.getAllByTestId('new-flow-node').find(one => one.dataset.type === 'ai')!);

            expect(board.addFlowNode).toHaveBeenCalledWith('ai', { x: 272, y: 172 });
        });
    });

    it('colours a card by its status', () => {
        const statuses = [
            'draft', 'ready', 'blocked', 'running', 'waiting-refresh', 'interrupted', 'done',
            'error',
        ] as const;
        board.content = boardOf(
            statuses.map((status, slot) => ({ ...newFlowNode(`FlowNode ${status}`), id: `flow-node-${slot}`, status })),
        );
        render(<BoardWithStrip handle="board" />);

        const cards = screen.getAllByTestId('flow-node-card');
        expect(cards).toHaveLength(statuses.length);
        expect(cards.map(card => card.getAttribute('data-status'))).toEqual([...statuses]);
    });

    it.each(KIAO_THEMES)('exposes the board status palette in the $id theme', ({ id }) => {
        const themes = readFileSync(createRequire(import.meta.url).resolve('kiao-style/themes.css'), 'utf8');
        const palette = [...themes.matchAll(/([^{}]+)\{([^{}]*)\}/g)]
            .filter(([, selectors]) => selectors.replaceAll('"', '').includes(`[data-theme=${id}]`))
            .map(([, , body]) => body).join(';');
        for (const status of ['draft', 'ready', 'todo', 'blocked', 'running', 'waiting-refresh', 'interrupted', 'done', 'error']) {
            expect(palette).toContain(`--flow-node-${status}:`);
        }
    });
});

/** The box pulled on the empty canvas to pick cards out: what it covers is the marked set, live as it. */
describe('box selection on the canvas', () => {

    const showBoard = () => {
        const flowNodes = ['One', 'Two', 'Three'].map((title, rank) => ({
            ...newFlowNode(title), id: `flow-node-${rank}`, spot: { x: 10, y: 10 + rank * 160 },
        }));
        board.content = boardOf(flowNodes);
        return render(<BoardWithStrip handle="board" />);
    };

    const canvasEl = () => screen.getByTestId('content-canvas');

    const card = (title: string) =>
        screen.getAllByTestId('flow-node-card').find(element => element.textContent?.includes(title))!;

    const pointer = (
        type: string, target: Element, clientX: number, clientY: number, shiftKey = false,
    ) => {
        const event = new MouseEvent(type, { bubbles: true, cancelable: true, clientX, clientY, button: 0, shiftKey });
        Object.defineProperty(event, 'pointerId', { value: 1 });
        Object.defineProperty(event, 'pointerType', { value: 'mouse' });
        fireEvent(target, event);
    };

    const pullTo = (fromX: number, fromY: number, toX: number, toY: number, shiftKey = false) => {
        pointer('pointerdown', canvasEl(), fromX, fromY, shiftKey);
        pointer('pointermove', canvasEl(), toX, toY, shiftKey);
        pointer('pointerup', canvasEl(), toX, toY, shiftKey);
    };

    beforeEach(() => {
        vi.clearAllMocks();
        board.marked = [];
        board.selected = null;
    });
    afterEach(() => { board.marked = []; board.selected = null; });

    it('picks out what the box covers, live, as it moves', () => {
        showBoard();
        const canvas = canvasEl();

        pointer('pointerdown', canvas, 0, 0);
        pointer('pointermove', canvas, 300, 130);
        expect(screen.getByTestId('box-select-rect')).toBeInTheDocument();
        expect(board.setMarked).toHaveBeenLastCalledWith(['flow-node-0']);

        pointer('pointermove', canvas, 300, 300);
        expect(board.setMarked).toHaveBeenLastCalledWith(['flow-node-0', 'flow-node-1']);

        pointer('pointerup', canvas, 300, 300);
        expect(screen.queryByTestId('box-select-rect')).toBeNull();
        expect(board.setMarked).toHaveBeenLastCalledWith(['flow-node-0', 'flow-node-1']);
    });

    it('starts a new selection on an unmodified drag', () => {
        board.selected = 'flow-node-2';
        board.marked = ['flow-node-2'];
        showBoard();

        pullTo(0, 0, 300, 130);

        expect(board.select).toHaveBeenCalledWith(null);
        expect(board.setMarked).toHaveBeenLastCalledWith(['flow-node-0']);
    });

    // The click after the box belongs to the gesture just ended, not to the canvas under it: it must not clear the set the box has just.
    it('does not clear the set on the click its own release carries', () => {
        showBoard();

        pullTo(0, 0, 300, 130);
        fireEvent.click(canvasEl());

        expect(board.select).not.toHaveBeenCalled();
    });

    it('adds to the set with Shift held and keeps the open card', () => {
        board.selected = 'flow-node-2';
        board.marked = ['flow-node-2'];
        showBoard();

        pullTo(0, 0, 300, 130, true);

        expect(board.select).not.toHaveBeenCalled();
        expect(board.setMarked).toHaveBeenLastCalledWith(['flow-node-2', 'flow-node-0']);
    });

    it('unpicks its own cards again as an adding box shrinks', () => {
        board.marked = ['flow-node-2'];
        showBoard();
        const canvas = canvasEl();

        pointer('pointerdown', canvas, 0, 0, true);
        pointer('pointermove', canvas, 300, 300, true);
        expect(board.setMarked).toHaveBeenLastCalledWith(['flow-node-2', 'flow-node-0', 'flow-node-1']);

        pointer('pointermove', canvas, 300, 130, true);
        expect(board.setMarked).toHaveBeenLastCalledWith(['flow-node-2', 'flow-node-0']);

        pointer('pointerup', canvas, 300, 130, true);
    });

    it('is no box where the press started on a card', () => {
        showBoard();
        const one = card('One');

        pointer('pointerdown', one, 50, 50);
        pointer('pointermove', one, 300, 300);
        pointer('pointerup', one, 300, 300);

        expect(board.setMarked).not.toHaveBeenCalled();
        expect(screen.queryByTestId('box-select-rect')).toBeNull();
    });

    it('still clears on a click that went nowhere', () => {
        board.selected = 'flow-node-0';
        showBoard();
        const canvas = canvasEl();

        pointer('pointerdown', canvas, 400, 400);
        pointer('pointerup', canvas, 400, 400);
        fireEvent.click(canvas);

        expect(board.setMarked).not.toHaveBeenCalled();
        expect(board.select).toHaveBeenCalledWith(null);
    });
});

/** The workflows on the canvas: a rectangle round each group of cards, named by its label — clicked. */
describe('workflows on the canvas', () => {

    const showGrouped = () => {
        const flowNodes = ['One', 'Two', 'Three'].map((title, rank) => ({
            ...newFlowNode(title),
            id: `flow-node-${rank}`,
            spot: { x: rank * 300, y: 0 },
            workflow: rank < 2 ? 'w1' : '',
        }));
        board.content = {
            flowNodes,
            workflows: [{ id: 'w1', name: 'Sprint' }],
        };
        return render(<BoardWithStrip handle="board" />);
    };

    const card = (title: string) =>
        screen.getAllByTestId('flow-node-card').find(element => element.textContent?.includes(title))!;

    beforeEach(() => {
        vi.clearAllMocks();
        board.marked = [];
        board.selected = null;
    });
    afterEach(() => { board.marked = []; board.selected = null; });

    it('draws a rectangle round grouped cards, named by its label', () => {
        showGrouped();

        const rects = screen.getAllByTestId('content-workflow');
        expect(rects).toHaveLength(1);
        expect(screen.getByTestId('content-workflow-label').textContent).toBe('Sprint');
    });

    it('draws the cards over the rectangles', () => {
        const cssPath = [
            'src/plugins/hybridflow/Hybridflow.module.css',
            'exchange/dashboard/src/plugins/hybridflow/Hybridflow.module.css',
        ].map(one => resolve(process.cwd(), one)).find(one => existsSync(one));
        expect(cssPath, 'Hybridflow.module.css is found').toBeDefined();
        const css = readFileSync(cssPath as string, 'utf8').replace(/\/\*[\s\S]*?\*\//g, '');
        const zIndexOf = (selector: string): number | null => {
            const rules = [...css.matchAll(/([^{}]+)\{([^{}]*)\}/g)];
            for (const [, selectors, body] of rules) {
                if (!selectors.split(',').map(one => one.trim()).includes(selector)) continue;
                const found = body.match(/z-index:\s*(\d+)/);
                if (found) return Number.parseInt(found[1], 10);
            }
            return null;
        };
        const cards = zIndexOf('.boardCard');
        const rectangles = zIndexOf('.workflowRect');
        expect(cards, 'cards wear a z-index').not.toBeNull();
        expect(rectangles, 'rectangles wear a z-index').not.toBeNull();
        expect(cards!).toBeGreaterThan(rectangles!);
    });

    it('draws no rectangle where the workflow has no members on screen', () => {
        board.content = {
            flowNodes: [{ ...newFlowNode('One'), id: 'flow-node-0', spot: { x: 0, y: 0 } }],
            workflows: [{ id: 'w1', name: 'Sprint' }],
        };
        render(<BoardWithStrip handle="board" />);

        expect(screen.queryByTestId('content-workflow')).toBeNull();
    });

    it('opens the workflow in its panel on a click inside the rectangle', () => {
        showGrouped();
        fireEvent.click(screen.getByTestId('content-workflow'));

        expect(board.selectWorkflow).toHaveBeenCalledWith('w1');
        expect(toolBars.showTab).toHaveBeenCalledWith(WORKFLOW_TAB_ID);
        expect(board.select).not.toHaveBeenCalled();
    });

    it('groups the marked flow nodes from the card menu', async () => {
        board.marked = ['flow-node-0', 'flow-node-1'];
        const flowNodes = ['One', 'Two', 'Three'].map((title, rank) => ({ ...newFlowNode(title), id: `flow-node-${rank}` }));
        board.content = { flowNodes };
        render(<BoardWithStrip handle="board" />);

        fireEvent.contextMenu(card('One'));
        await act(async () => { await Promise.resolve(); });
        fireEvent.click(screen.getByText('Create workflow (2 nodes)'));

        expect(board.createWorkflow).toHaveBeenCalledWith(['flow-node-0', 'flow-node-1']);
        expect(toolBars.showTab).toHaveBeenCalledWith(WORKFLOW_TAB_ID);
    });

    it('groups a single flow node from the card menu', async () => {
        const flowNodes = ['One', 'Two'].map((title, rank) => ({ ...newFlowNode(title), id: `flow-node-${rank}` }));
        board.content = { flowNodes };
        render(<BoardWithStrip handle="board" />);

        fireEvent.contextMenu(card('One'));
        await act(async () => { await Promise.resolve(); });
        fireEvent.click(screen.getByText('Create workflow (1 node)'));

        expect(board.createWorkflow).toHaveBeenCalledWith(['flow-node-0']);
        expect(toolBars.showTab).toHaveBeenCalledWith(WORKFLOW_TAB_ID);
    });
});

/** The board's one relation layer: above the workflow backgrounds and below the cards — within one. */
describe('the shared relation layer', () => {

    const showLayered = () => {
        board.content = {
            flowNodes: [
                {
                    ...newFlowNode('One'), id: 'flow-node-0', spot: { x: 0, y: 0 }, workflow: 'w1',
                    onSuccess: { flowNode: 'flow-node-1', flowNodes: [], mode: 'continue' as const, compact: false },
                },
                {
                    ...newFlowNode('Two'), id: 'flow-node-1', spot: { x: 400, y: 0 }, workflow: 'w1',
                    onSuccess: { flowNode: 'flow-node-2', flowNodes: [], mode: 'continue' as const, compact: false },
                },
                {
                    ...newFlowNode('Three'), id: 'flow-node-2', spot: { x: 800, y: 0 }, workflow: 'w2',
                    onSuccess: { flowNode: 'flow-node-3', flowNodes: [], mode: 'end' as const, compact: false },
                },
                { ...newFlowNode('Four'), id: 'flow-node-3', spot: { x: 1200, y: 0 } },
            ],
            workflows: [{ id: 'w1', name: 'First' }, { id: 'w2', name: 'Second' }],
        };
        return render(<BoardWithStrip handle="board" />);
    };

    const ruleOf = (selector: string): string | null => {
        const cssPath = [
            'src/plugins/hybridflow/Hybridflow.module.css',
            'exchange/dashboard/src/plugins/hybridflow/Hybridflow.module.css',
        ].map(one => resolve(process.cwd(), one)).find(one => existsSync(one));
        expect(cssPath, 'Hybridflow.module.css is found').toBeDefined();
        const css = readFileSync(cssPath as string, 'utf8').replace(/\/\*[\s\S]*?\*\//g, '');
        for (const [, selectors, body] of css.matchAll(/([^{}]+)\{([^{}]*)\}/g)) {
            if (selectors.split(',').map(one => one.trim()).includes(selector)) return body;
        }
        return null;
    };

    beforeEach(() => {
        vi.clearAllMocks();
        board.marked = [];
        board.selected = null;
    });
    afterEach(() => { board.marked = []; board.selected = null; });

    it('draws every relation in the one layer: within, across and out of workflows', () => {
        showLayered();

        const drawn = screen.getAllByTestId('content-link');
        expect(drawn.map(one => [one.dataset.from, one.dataset.to])).toEqual([
            ['flow-node-0', 'flow-node-1'],
            ['flow-node-1', 'flow-node-2'],
            ['flow-node-2', 'flow-node-3'],
        ]);
        expect(screen.getAllByTestId('content-links')).toHaveLength(1);
    });

    it('draws the rectangles under the relations and the relations under the cards', () => {
        showLayered();

        const rect = screen.getAllByTestId('content-workflow')[0];
        const links = screen.getByTestId('content-links');
        const card = screen.getAllByTestId('content-card')[0];
        expect(rect.compareDocumentPosition(links) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
        expect(links.compareDocumentPosition(card) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();

        const zIndex = (selector: string): number | null => {
            const found = ruleOf(selector)?.match(/z-index:\s*(\d+)/);
            return found ? Number.parseInt(found[1], 10) : null;
        };
        const rectangles = zIndex('.workflowRect');
        const relations = zIndex('.boardLinks');
        const cards = zIndex('.boardCard');
        expect(rectangles, 'rectangles wear a z-index').not.toBeNull();
        expect(relations, 'relations wear a z-index').not.toBeNull();
        expect(cards, 'cards wear a z-index').not.toBeNull();
        expect(rectangles!).toBeLessThan(relations!);
        expect(relations!).toBeLessThan(cards!);
    });

    it('passes the empty sheet through while each stroke takes its own pointer', () => {
        expect(ruleOf('.boardLinks')).toContain('pointer-events: none');
        expect(ruleOf('.boardLink')).toContain('pointer-events: stroke');
        expect(ruleOf('.boardLinkEnds')).toContain('pointer-events: stroke');
    });

    it('keeps the arrowheads and the solid and dashed styles', () => {
        showLayered();

        const drawn = screen.getAllByTestId('content-link');
        expect(drawn).toHaveLength(3);
        for (const one of drawn) {
            expect(one.getAttribute('marker-end')).toBe('url(#board-arrow-head)');
        }
        expect(drawn[0].getAttribute('class')).toContain(styles.boardLink);
        expect(drawn[1].getAttribute('class')).toContain(styles.boardLink);
        expect(drawn[2].getAttribute('class')).toContain(styles.boardLinkEnds);
        expect(drawn[2].querySelector('title')?.textContent).toContain('hands on to');
    });
});
