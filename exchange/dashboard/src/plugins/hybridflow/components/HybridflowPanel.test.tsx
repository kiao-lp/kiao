import { describe, it, expect, vi, beforeEach } from 'vitest';
import { fireEvent, render, screen } from '@testing-library/react';
import type { HarnessChainRun } from 'kiao-worker';

/** The panel that lists the runs. */

const runner = vi.hoisted(() => ({
    runs: [] as HarnessChainRun[],
    play: vi.fn(),
    stop: vi.fn(),
    resume: vi.fn(),
    restart: vi.fn(),
    forget: vi.fn(),
}));
const showChat = vi.hoisted(() => vi.fn());
const nav = vi.hoisted(() => ({ open: vi.fn(), openInNewTab: vi.fn(), openInNewWindow: vi.fn() }));
const boardCatalog = vi.hoisted(() => ({ catalog: { boards: [{ id: 'board-id', slug: 'release' }] }, subscribe: vi.fn() }));

vi.mock('../conversations/ChatChainRuns-ctx', () => ({ useChatChainRuns: () => runner }));
vi.mock('../terminals/TerminalSessions', () => ({ useTerminalSessions: () => ({ sessions: [], open: vi.fn() }), TaskTerminals: () => null }));
vi.mock('../conversations/ChatShow-ctx', () => ({ useShowChat: () => showChat }));
vi.mock('../Runners-ctx', () => ({ useRunners: () => ({ runners: [{ id: 'B', name: 'Server' }] }) }));
vi.mock('../BoardsCatalog-ctx', () => ({ useBoardsCatalog: () => boardCatalog }));

vi.mock('@kiao-dashboard-core', async () => ({
    IconButton: (await import('src/core/ui-foundation/toolbar/IconButton')).IconButton,
    useNavigation: () => nav,
}));

const { HybridflowPanel } = await import('./HybridflowPanel');

const run = (over: Partial<HarnessChainRun> = {}): HarnessChainRun => ({
    id: 'run-1',
    name: 'Nightly',
    path: 'major',
    rootFlowNodeId: 'flow-node-1',
    flowNodeId: 'flow-node-1',
    chat: 'conv-1',
    state: 'playing',
    startedAt: 1_000,
    flowNodes: [
        { id: 'flow-node-1', title: 'Write the plan', status: 'running', current: true },
        { id: 'flow-node-2', title: 'Do it', status: 'ready' },
    ],
    ...over,
});

beforeEach(() => {
    vi.clearAllMocks();
    runner.runs = [];
});

describe('HybridflowPanel', () => {
    it('says how to start one when nothing has been played', () => {
        render(<HybridflowPanel />);
        expect(screen.getByTestId('chain-runs-panel')).toHaveTextContent('No chain run has been played yet');
    });

    it('names each run and says what it is doing', () => {
        runner.runs = [run(), run({ id: 'run-2', name: 'Cleanup', state: 'waiting', retryAt: 5_000 })];
        render(<HybridflowPanel />);

        expect(screen.getByTestId('chain-run-run-1')).toHaveTextContent('Nightly');
        expect(screen.getByTestId('chain-run-run-1')).toHaveTextContent('Playing');
        const second = screen.getByTestId('chain-run-run-2');
        expect(second).toHaveTextContent('Cleanup');
        expect(second).toHaveTextContent('Waiting to try again');
    });

    it('shows the active runner and controls the original run across transfers', () => {
        runner.runs = [run({ runnerId: 'B', remoteRunId: 'other-run' })];
        const view = render(<HybridflowPanel />);
        const row = screen.getByTestId('chain-run-run-1');
        expect(row).toHaveTextContent('Runner · Server');
        expect(screen.queryByTestId('chain-run-chat-run-1')).toBeNull();
        fireEvent.click(screen.getByTestId('chain-run-stop-run-1'));
        expect(runner.stop).toHaveBeenCalledWith('run-1');
        runner.runs = [run({ runnerId: 'A' })];
        view.rerender(<HybridflowPanel />);
        expect(row).toHaveTextContent('Runner · A');
    });

    it('shows the next scheduled trigger', () => {
        runner.runs = [run({ state: 'scheduled', retryAt: Date.UTC(2030, 6, 2, 12, 37) })];
        render(<HybridflowPanel />);
        expect(screen.getByTestId('chain-run-run-1')).toHaveTextContent(/Next trigger · .+37/);
    });

    // The chain travels with the run, so the flow nodes are drawn for a board this panel never opened.
    it('opens into the nodes of the chain, with where each of them stands', () => {
        runner.runs = [run()];
        render(<HybridflowPanel />);

        expect(screen.getByTestId('chain-run-flow-node-flow-node-1')).toHaveTextContent('Write the plan');
        expect(screen.getByTestId('chain-run-flow-node-status-flow-node-1')).toHaveTextContent('In progress');
        expect(screen.getByTestId('chain-run-flow-node-status-flow-node-2')).toHaveTextContent('Ready');
        expect(screen.getByTestId('chain-run-flow-node-flow-node-1')).toHaveAttribute('data-current', 'true');
        expect(screen.getByTestId('chain-run-flow-node-flow-node-2')).not.toHaveAttribute('data-current');
    });

    it('folds a run away and back', () => {
        runner.runs = [run()];
        render(<HybridflowPanel />);

        fireEvent.click(screen.getByTestId('chain-run-toggle-run-1'));
        expect(screen.queryByTestId('chain-run-flow-node-flow-node-1')).toBeNull();

        fireEvent.click(screen.getByTestId('chain-run-toggle-run-1'));
        expect(screen.getByTestId('chain-run-flow-node-flow-node-1')).toBeInTheDocument();
    });

    it('starts an ended run folded', () => {
        runner.runs = [run({ state: 'ended', endedAt: 2_000, ending: 'The chain ends here.' })];
        render(<HybridflowPanel />);

        expect(screen.queryByTestId('chain-run-flow-node-flow-node-1')).toBeNull();
        expect(screen.getByTestId('chain-run-run-1')).toHaveTextContent('The chain ends here.');
    });

    it('stops a live run, and offers no restart on one', () => {
        runner.runs = [run()];
        render(<HybridflowPanel />);

        fireEvent.click(screen.getByTestId('chain-run-stop-run-1'));
        expect(runner.stop).toHaveBeenCalledWith('run-1');
        expect(screen.queryByTestId('chain-run-restart-run-1')).toBeNull();
    });

    it('restarts and forgets an ended run, and offers no stop on one', () => {
        runner.runs = [run({ state: 'ended', endedAt: 2_000 })];
        render(<HybridflowPanel />);

        expect(screen.queryByTestId('chain-run-stop-run-1')).toBeNull();
        fireEvent.click(screen.getByTestId('chain-run-restart-run-1'));
        expect(runner.restart).toHaveBeenCalledWith('run-1');
        fireEvent.click(screen.getByTestId('chain-run-forget-run-1'));
        expect(runner.forget).toHaveBeenCalledWith('run-1');
    });

    it('picks a suspended run back up', () => {
        runner.runs = [run({ state: 'suspended' })];
        render(<HybridflowPanel />);

        fireEvent.click(screen.getByTestId('chain-run-resume-run-1'));
        expect(runner.resume).toHaveBeenCalledWith('run-1');
    });

    it('opens the board a run plays, and the chat it plays it in', () => {
        runner.runs = [run()];
        render(<HybridflowPanel />);

        fireEvent.click(screen.getByTestId('chain-run-open-run-1'));
        expect(nav.open).toHaveBeenCalledWith('/hybridflow/boards/major');

        fireEvent.click(screen.getByTestId('chain-run-chat-run-1'));
        expect(showChat).toHaveBeenCalledWith('conv-1');
    });

    it('opens the current address of a renamed board', () => {
        runner.runs = [run({ boardId: 'board-id', path: 'major' })];
        render(<HybridflowPanel />);

        fireEvent.click(screen.getByTestId('chain-run-open-run-1'));
        expect(nav.open).toHaveBeenCalledWith('/hybridflow/boards/release');
    });

    it('puts the newest run at the top', () => {
        runner.runs = [run({ id: 'run-1', name: 'First' }), run({ id: 'run-2', name: 'Second' })];
        const { container } = render(<HybridflowPanel />);

        const rows = container.querySelectorAll('[role="treeitem"][aria-level="1"]');
        expect(rows[0]).toHaveTextContent('Second');
    });
});
