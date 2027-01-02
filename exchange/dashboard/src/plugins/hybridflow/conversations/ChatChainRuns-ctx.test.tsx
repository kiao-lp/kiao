import React from 'react';
import { formatLocalDateTime } from '@kiao-dashboard-kit/date-time';
import { render, screen, waitFor, act } from '@testing-library/react';
import { vi, describe, it, expect, beforeEach } from 'vitest';
import type { HarnessSocketMessage, HarnessChainRunMessage, HarnessChainRun } from 'kiao-worker';


const state = vi.hoisted(() => ({
    chatEnabled: true,
    chainRunListeners: new Set<(msg: HarnessChainRunMessage) => void>(),
    helloListeners: new Set<(hello: HarnessSocketMessage) => void>(),
    getChainRuns: vi.fn(async () => [] as HarnessChainRun[]),
    playChainRun: vi.fn(async (): Promise<HarnessChainRun | null> => null),
    stopChainRun: vi.fn(async () => undefined),
    resumeChainRun: vi.fn(async (): Promise<HarnessChainRun | null> => null),
    restartChainRun: vi.fn(async () => null),
    forgetChainRun: vi.fn(async () => undefined),
    prepare: vi.fn(async () => true),
    said: [] as string[],
    notify: vi.fn(),
    resources: { preparePublication: vi.fn() },
}));

vi.mock('../agentic-resources/Client-ctx', () => ({ useResourceClient: () => state.resources }));
vi.mock('@kiao-dashboard-core', () => ({
    message: {
        info: (text: string) => state.said.push(`info:${text}`),
        warning: (text: string) => state.said.push(`warning:${text}`),
        error: (text: string) => state.said.push(`error:${text}`),
    },
    notification: { error: state.notify },
    useDashboardConfig: () => ({ chatEnabled: state.chatEnabled }),
    useWorkerClient: () => state,
}));

vi.mock('./ChatSocket-ctx', () => ({
    useChatSocketContext: () => ({
        onChainRun: (listener: (msg: HarnessChainRunMessage) => void) => {
            state.chainRunListeners.add(listener);
            return () => state.chainRunListeners.delete(listener);
        },
        onHello: (listener: (hello: HarnessSocketMessage) => void) => {
            state.helloListeners.add(listener);
            return () => state.helloListeners.delete(listener);
        },
    }),
}));

import { ChatChainRunsProvider, useChatChainRuns } from './ChatChainRuns-ctx';

const RUN: HarnessChainRun = {
    id: 'run-1',
    name: 'Nightly',
    path: 'major',
    rootFlowNodeId: 'flow-node-1',
    flowNodeId: 'flow-node-1',
    chat: 'conv-1',
    state: 'playing',
    startedAt: 1_000,
};

const PLAY_REQUEST = { path: 'major', flowNodeId: 'flow-node-2', name: 'Nightly' };

/** Shows what the provider holds, and offers the five calls as buttons. */
const Probe: React.FC = () => {
    const { runs, isStarting, play, stop, resume, restart, forget } = useChatChainRuns();
    return (
        <div>
            <span data-testid="state">
                {runs.length ? runs.map(run => `${run.name}/${run.state}:${run.flowNodeId}`).join(' ') : 'idle'}
            </span>
            <span data-testid="launch">{isStarting(PLAY_REQUEST) ? 'starting' : 'idle'}</span>
            <button onClick={() => play(PLAY_REQUEST, state.prepare)}>play</button>
            <button onClick={() => stop('run-1')}>stop</button>
            <button onClick={() => { void resume('run-1'); }}>resume</button>
            <button onClick={() => restart('run-1')}>restart</button>
            <button onClick={() => forget('run-1')}>forget</button>
        </div>
    );
};

const show = () => render(<ChatChainRunsProvider><Probe /></ChatChainRunsProvider>);

const frame = (msg: HarnessChainRunMessage) => {
    act(() => { state.chainRunListeners.forEach(listener => listener(msg)); });
};

beforeEach(() => {
    vi.clearAllMocks();
    state.chatEnabled = true;
    state.chainRunListeners.clear();
    state.helloListeners.clear();
    state.getChainRuns.mockResolvedValue([]);
    state.said = [];
});

describe('ChatChainRunsProvider', () => {
    it('reads the runs once at start-up', async () => {
        state.getChainRuns.mockResolvedValue([RUN]);
        show();
        await waitFor(() => expect(screen.getByTestId('state')).toHaveTextContent('Nightly/playing:flow-node-1'));
    });

    it('follows the runs as the service reports them', async () => {
        show();
        await waitFor(() => expect(state.getChainRuns).toHaveBeenCalled());

        frame({
            type: 'chainRun',
            runs: [
                { ...RUN, state: 'compacting', flowNodeId: 'flow-node-2' },
                { ...RUN, id: 'run-2', name: 'Second', flowNodeId: 'flow-node-9', state: 'waiting' },
            ],
        });
        expect(screen.getByTestId('state'))
            .toHaveTextContent('Nightly/compacting:flow-node-2 Second/waiting:flow-node-9');

        frame({ type: 'chainRun', runs: [] });
        expect(screen.getByTestId('state')).toHaveTextContent('idle');
    });

    it.each([
        ['warning', 'The chain ends here.'],
        ['error', 'The flow node failed.'],
        ['info', '“Wait” is waiting until 2 Jan 15:04.'],
        ['info', '“Choose” fired one branch: Next.'],
    ] as const)('reports a %s notice from the runner', (level, text) => {
        show();
        frame({
            type: 'chainRun',
            runs: [RUN],
            notice: { level, text, at: 2_000 },
        });
        expect(state.said).toEqual([`${level}:${text}`]);
    });

    it('reports package failures and offers preparation only for a recoverable release', async () => {
        show();
        await waitFor(() => expect(state.getChainRuns).toHaveBeenCalled());
        const notice = { code: 'agent_package_unavailable', level: 'error', at: 2000, text: 'The lock is incomplete.' } as const;
        frame({ type: 'chainRun', runs: [RUN], notice });
        expect(state.notify).toHaveBeenLastCalledWith(expect.objectContaining({ actions: undefined,
            description: 'The lock is incomplete.' }));
        const publication = { agentId: 'agent', commit: 'a'.repeat(40), label: 'Example v1.2.6' };
        frame({ type: 'chainRun', runs: [RUN], notice: { ...notice, text: 'Git could not reach the repository.', package: publication } });
        const options = state.notify.mock.lastCall?.[0];
        expect(options.title).toContain(publication.label);
        expect(options.actions.props.target).toEqual(publication);
    });

    it('shows a reset wait in the reader’s local datetime', async () => {
        show();
        frame({
            type: 'chainRun', runs: [RUN],
            notice: { level: 'warning', text: 'Resuming at 2026-10-23T10:00:32Z.', at: 2_000 },
        });
        expect(state.said).toEqual([
            `warning:Resuming at ${formatLocalDateTime(Date.parse('2026-10-23T10:00:32Z'))}.`,
        ]);
    });

    it('says which chain run a notice came from', async () => {
        show();
        frame({
            type: 'chainRun',
            runs: [RUN],
            notice: { level: 'warning', text: 'The chain ends here.', at: 2_000, chainRun: 'Nightly' },
        });
        expect(state.said).toEqual(['warning:Nightly — The chain ends here.']);
    });

    it('takes the runs from the frame the service opens with', async () => {
        show();
        act(() => {
            state.helloListeners.forEach(listener => listener({
                type: 'hello', protocolVersion: 8, socketId: 's1', harnesses: ['claude'],
                runningConversations: [], maxConcurrentTurns: 4, chainRuns: [RUN],
            }));
        });
        expect(screen.getByTestId('state')).toHaveTextContent('Nightly/playing:flow-node-1');
    });

    it('asks the service to play, stop, resume, restart and forget — each naming its run', async () => {
        show();
        await act(async () => { screen.getByText('play').click(); });
        expect(state.playChainRun)
            .toHaveBeenCalledWith('major', 'flow-node-2', 'Nightly', undefined, undefined, undefined);

        await act(async () => { screen.getByText('stop').click(); });
        expect(state.stopChainRun).toHaveBeenCalledWith('run-1');

        await act(async () => { screen.getByText('resume').click(); });
        expect(state.resumeChainRun).toHaveBeenCalledWith('run-1', true);

        await act(async () => { screen.getByText('restart').click(); });
        expect(state.restartChainRun).toHaveBeenCalledWith('run-1');

        await act(async () => { screen.getByText('forget').click(); });
        expect(state.forgetChainRun).toHaveBeenCalledWith('run-1');
    });

    it('allows one launch while edits save and the runner prepares the node', async () => {
        const initial = Promise.withResolvers<HarnessChainRun[]>();
        const saved = Promise.withResolvers<boolean>();
        const accepted = Promise.withResolvers<HarnessChainRun>();
        state.getChainRuns.mockReturnValueOnce(initial.promise);
        state.prepare.mockReturnValueOnce(saved.promise);
        state.playChainRun.mockReturnValueOnce(accepted.promise);
        show();

        await act(async () => {
            screen.getByText('play').click();
            screen.getByText('play').click();
        });
        expect(state.prepare).toHaveBeenCalledOnce();
        expect(state.playChainRun).not.toHaveBeenCalled();
        expect(screen.getByTestId('launch')).toHaveTextContent('starting');

        await act(async () => { saved.resolve(true); });
        await act(async () => { screen.getByText('play').click(); });
        expect(state.playChainRun).toHaveBeenCalledOnce();
        expect(screen.getByTestId('launch')).toHaveTextContent('starting');

        await act(async () => { accepted.resolve({ ...RUN, flowNodeId: PLAY_REQUEST.flowNodeId }); });
        expect(screen.getByTestId('state')).toHaveTextContent('Nightly/playing:flow-node-2');
        expect(screen.getByTestId('launch')).toHaveTextContent('idle');

        await act(async () => { initial.resolve([]); });
        expect(screen.getByTestId('state')).toHaveTextContent('Nightly/playing:flow-node-2');
    });

    it('keeps a fast completion when the earlier HTTP reply arrives', async () => {
        const accepted = Promise.withResolvers<HarnessChainRun>();
        state.playChainRun.mockReturnValueOnce(accepted.promise);
        show();
        await act(async () => { screen.getByText('play').click(); });

        frame({ type: 'chainRun', runs: [{ ...RUN, state: 'ended' }] });
        await act(async () => { accepted.resolve(RUN); });
        expect(screen.getByTestId('state')).toHaveTextContent('Nightly/ended:flow-node-1');
        expect(screen.getByTestId('launch')).toHaveTextContent('idle');
    });

    it('releases the launch when edits could not be saved', async () => {
        state.prepare.mockResolvedValueOnce(false);
        show();
        await act(async () => { screen.getByText('play').click(); });

        expect(state.playChainRun).not.toHaveBeenCalled();
        expect(screen.getByTestId('launch')).toHaveTextContent('idle');

        await act(async () => { screen.getByText('play').click(); });
        expect(state.playChainRun).toHaveBeenCalledOnce();
    });

    it('holds the same card while a suspended run resumes', async () => {
        const suspended = { ...RUN, flowNodeId: PLAY_REQUEST.flowNodeId, state: 'suspended' } as const;
        const accepted = Promise.withResolvers<HarnessChainRun>();
        state.getChainRuns.mockResolvedValue([suspended]);
        state.resumeChainRun.mockReturnValueOnce(accepted.promise);
        show();
        await waitFor(() => expect(screen.getByTestId('state')).toHaveTextContent('Nightly/suspended:flow-node-2'));

        await act(async () => {
            screen.getByText('resume').click();
            screen.getByText('play').click();
        });
        expect(state.resumeChainRun).toHaveBeenCalledOnce();
        expect(state.playChainRun).not.toHaveBeenCalled();
        expect(screen.getByTestId('launch')).toHaveTextContent('starting');

        await act(async () => { accepted.resolve({ ...suspended, state: 'playing' }); });
        expect(screen.getByTestId('state')).toHaveTextContent('Nightly/playing:flow-node-2');
        expect(screen.getByTestId('launch')).toHaveTextContent('idle');
    });

    // The provider is mounted whatever the configuration says, like every plugin provider — so on a deployment without Claude Code it.
    it('asks nothing where the build has no Claude Code', async () => {
        state.chatEnabled = false;
        show();

        await waitFor(() => expect(screen.getByTestId('state')).toHaveTextContent('idle'));
        expect(state.getChainRuns).not.toHaveBeenCalled();
        expect(state.chainRunListeners.size).toBe(0);
        expect(state.helloListeners.size).toBe(0);
    });

    it('says why a play could not be started', async () => {
        state.playChainRun.mockRejectedValueOnce(new Error('no such flow node'));
        show();

        await act(async () => { screen.getByText('play').click(); });
        await waitFor(() => expect(state.said).toEqual(['error:The flow node could not be played: no such flow node']));
        expect(screen.getByTestId('launch')).toHaveTextContent('idle');
    });
});
