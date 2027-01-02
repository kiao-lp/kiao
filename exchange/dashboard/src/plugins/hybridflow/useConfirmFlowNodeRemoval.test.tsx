import React from 'react';
import { render, screen, fireEvent, waitFor, within } from 'src/test/render';
import { describe, it, expect, beforeEach, vi } from 'vitest';
import type { ScriptTerminal } from 'kiao-worker';

/** Deleting a node — or the several a Ctrl-click picked out — and the question that sometimes goes. */

const board = vi.hoisted(() => ({
    board: { id: 'board-1' }, content: null as any,
    removeFlowNodes: vi.fn().mockResolvedValue(true), archiveFlowNodes: vi.fn().mockResolvedValue(true),
}));
const client = vi.hoisted(() => ({
    deleteHarnessConversation: vi.fn().mockResolvedValue(undefined),
    patchHarnessConversation: vi.fn().mockResolvedValue(undefined),
    listScriptTerminals: vi.fn<() => Promise<ScriptTerminal[]>>().mockResolvedValue([]),
    deleteScriptTerminal: vi.fn().mockResolvedValue(undefined),
    editScriptTerminal: vi.fn().mockResolvedValue(undefined),
}));

vi.mock('./Hybridflow-ctx', () => ({ useHybridflow: () => board }));
vi.mock('@kiao-dashboard-core', async () => ({
    useConfirmation: (await import('src/core/ui-foundation/forms/ConfirmationDialog')).useConfirmation,
    useWorkerClient: () => client,
}));

import { useConfirmFlowNodeRemoval } from './useConfirmFlowNodeRemoval';
import { newFlowNode, FlowNode } from './boardContent';

const Probe: React.FC<{ flowNodeIds: string[] }> = ({ flowNodeIds }) => {
    const remove = useConfirmFlowNodeRemoval();
    return <button onClick={() => remove(flowNodeIds)}>Remove</button>;
};

/** Points the board at flow nodes — a chat is looked for across the whole of it. */
const showing = (left: FlowNode[], right: FlowNode[] = []) => {
    board.content = { flowNodes: [...left, ...right] };
};

const played = (title: string, chat: string): FlowNode => ({ ...newFlowNode(title), chat });

/** The dialog being asked: the last one opened, an answered one lingering while it fades out. */
const dialogs = (): HTMLElement[] => screen.queryAllByRole('dialog');

const openRemoval = () => fireEvent.click(screen.getByRole('button', { name: 'Remove' }));

/** Whether a dialog on screen is asking this. */
const asking = (title: string): boolean =>
    screen.queryByRole('dialog', { name: title }) !== null;

/** Answers the dialog on screen by button label. */
const answer = async (label: string) => {
    fireEvent.click(await screen.findByRole('button', { name: label }));
};

beforeEach(() => {
    vi.clearAllMocks();
    document.body.innerHTML = '';
});

describe('deleting a flow node', () => {
    it('asks first, and does nothing when the answer is no', async () => {
        const flowNode = newFlowNode('Mine');
        showing([flowNode]);
        render(<Probe flowNodeIds={[flowNode.id]} />);

        openRemoval();
        await waitFor(() => expect(asking('Remove “Mine”?')).toBe(true));
        await answer('Cancel');

        expect(board.removeFlowNodes).not.toHaveBeenCalled();
    });

    it('takes the flow node off the board once it is confirmed', async () => {
        const flowNode = newFlowNode('Mine');
        showing([flowNode]);
        render(<Probe flowNodeIds={[flowNode.id]} />);

        openRemoval();
        await answer('Delete');

        await waitFor(() => expect(board.removeFlowNodes).toHaveBeenCalledWith([flowNode.id]));
    });

    it('asks nothing about a chat for a flow node that has none', async () => {
        const flowNode = newFlowNode('Never played');
        showing([flowNode]);
        render(<Probe flowNodeIds={[flowNode.id]} />);

        openRemoval();
        await answer('Delete');

        await waitFor(() => expect(board.removeFlowNodes).toHaveBeenCalled());
        expect(asking('Remove the linked conversation too?')).toBe(false);
    });
});

describe('the chat of the last flow node naming it', () => {
    it('is deleted when the user says so', async () => {
        const flowNode = played('Played', 'chat-1');
        showing([flowNode]);
        render(<Probe flowNodeIds={[flowNode.id]} />);

        openRemoval();
        await answer('Delete');
        await waitFor(() => expect(asking('Remove the linked conversation too?')).toBe(true));
        await answer('Delete');

        await waitFor(() => expect(client.deleteHarnessConversation).toHaveBeenCalledWith('chat-1'));
    });

    it('is left where it is when the user says no, and the flow node goes either way', async () => {
        const flowNode = played('Played', 'chat-1');
        showing([flowNode]);
        render(<Probe flowNodeIds={[flowNode.id]} />);

        openRemoval();
        await answer('Delete');
        await answer('Cancel');

        await waitFor(() => expect(board.removeFlowNodes).toHaveBeenCalledWith([flowNode.id]));
        expect(client.deleteHarnessConversation).not.toHaveBeenCalled();
    });

    it('is not asked about while another flow node is still played in it', async () => {
        const flowNode = played('First', 'chat-1');
        showing([flowNode], [played('Second', 'chat-1')]);
        render(<Probe flowNodeIds={[flowNode.id]} />);

        openRemoval();
        await answer('Delete');

        await waitFor(() => expect(board.removeFlowNodes).toHaveBeenCalled());
        expect(asking('Remove the linked conversation too?')).toBe(false);
        expect(client.deleteHarnessConversation).not.toHaveBeenCalled();
    });
});

/** The nodes marked with Ctrl-click, deleted together: one question, one edit to the document,. */
describe('deleting several marked nodes', () => {
    it('asks once, naming them, and takes them off in one edit', async () => {
        const first = newFlowNode('One');
        const second = newFlowNode('Two');
        const third = newFlowNode('Three');
        showing([first, second], [third]);
        render(<Probe flowNodeIds={[first.id, second.id, third.id]} />);

        openRemoval();
        await waitFor(() => expect(asking('Remove these 3 nodes?')).toBe(true));
        expect(dialogs().pop()!.textContent).toContain('“One”, “Two”, “Three”');
        await answer('Delete');

        await waitFor(() => expect(board.removeFlowNodes)
            .toHaveBeenCalledWith([first.id, second.id, third.id]));
        expect(board.removeFlowNodes).toHaveBeenCalledTimes(1);
    });

    it('leaves the board alone when the answer is no', async () => {
        const first = newFlowNode('One');
        const second = newFlowNode('Two');
        showing([first, second]);
        render(<Probe flowNodeIds={[first.id, second.id]} />);

        openRemoval();
        await waitFor(() => expect(asking('Remove these 2 nodes?')).toBe(true));
        await answer('Cancel');

        expect(board.removeFlowNodes).not.toHaveBeenCalled();
    });

    it('asks once about every conversation the pair leaves orphaned', async () => {
        const first = played('One', 'chat-1');
        const second = played('Two', 'chat-2');
        showing([first, second]);
        render(<Probe flowNodeIds={[first.id, second.id]} />);

        openRemoval();
        await answer('Delete');
        await waitFor(() => expect(asking('Remove 2 linked conversations too?')).toBe(true));
        await answer('Delete');

        await waitFor(() => expect(client.deleteHarnessConversation).toHaveBeenCalledTimes(2));
        expect(client.deleteHarnessConversation).toHaveBeenCalledWith('chat-1');
        expect(client.deleteHarnessConversation).toHaveBeenCalledWith('chat-2');
    });

    it('asks once about the one chat a whole chain shared', async () => {
        const first = played('One', 'chat-1');
        const second = played('Two', 'chat-1');
        showing([first, second]);
        render(<Probe flowNodeIds={[first.id, second.id]} />);

        openRemoval();
        await answer('Delete');
        await waitFor(() => expect(asking('Remove the linked conversation too?')).toBe(true));
        await answer('Delete');

        await waitFor(() => expect(client.deleteHarnessConversation).toHaveBeenCalledTimes(1));
        expect(client.deleteHarnessConversation).toHaveBeenCalledWith('chat-1');
    });

    it('says nothing about a chat one of the nodes left behind still names', async () => {
        const first = played('One', 'chat-1');
        showing([first, newFlowNode('Plain')], [played('Kept', 'chat-1')]);
        render(<Probe flowNodeIds={[first.id]} />);

        openRemoval();
        await answer('Delete');

        await waitFor(() => expect(board.removeFlowNodes).toHaveBeenCalled());
        expect(asking('Remove the linked conversation too?')).toBe(false);
        expect(client.deleteHarnessConversation).not.toHaveBeenCalled();
    });
});

it('archives the whole selection through the same confirmation', async () => {
    const nodes = [newFlowNode('One'), newFlowNode('Two')];
    const ids = nodes.map(node => node.id);
    showing(nodes);
    render(<Probe flowNodeIds={ids} />);

    openRemoval();
    const dialog = within(await screen.findByRole('dialog', { name: 'Remove these 2 nodes?' }));
    expect(dialog.getByRole('button', { name: 'Delete' })).toBeEnabled();
    fireEvent.click(dialog.getByRole('button', { name: 'Archive' }));

    await waitFor(() => expect(board.archiveFlowNodes).toHaveBeenCalledExactlyOnceWith(ids));
    expect(board.removeFlowNodes).not.toHaveBeenCalled();
});

it('archives the linked conversation after the task has been deleted', async () => {
    const node = played('Task', 'chat-1');
    showing([node]);
    render(<Probe flowNodeIds={[node.id]} />);

    openRemoval();
    await answer('Delete');
    const dialog = within(await screen.findByRole('dialog', { name: 'Remove the linked conversation too?' }));
    fireEvent.click(dialog.getByRole('button', { name: 'Archive' }));

    await waitFor(() => expect(client.patchHarnessConversation).toHaveBeenCalledWith('chat-1', { archived: true }));
    expect(client.deleteHarnessConversation).not.toHaveBeenCalled();
});

it('keeps linked sessions when the board write fails', async () => {
    const node = played('Task', 'chat-1');
    showing([node]);
    board.removeFlowNodes.mockResolvedValueOnce(false);
    render(<Probe flowNodeIds={[node.id]} />);

    openRemoval();
    await answer('Delete');
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
    expect(client.patchHarnessConversation).not.toHaveBeenCalled();
    expect(client.deleteHarnessConversation).not.toHaveBeenCalled();
});

it('offers to remove all attempts for the selected script nodes on this board', async () => {
    const first = { ...newFlowNode('First'), type: 'system-script' } satisfies FlowNode;
    const second = { ...newFlowNode('Second'), type: 'system-script' } satisfies FlowNode;
    const session = (id: string, flowNodeId: string, overrides: Partial<ScriptTerminal> = {}): ScriptTerminal => ({
        id, boardId: 'board-1', boardName: 'Board', flowNodeId, runId: id, runName: id, title: id,
        startedAt: 0, revision: 1, result: 'exited', ...overrides,
    });
    showing([first, second]);
    client.listScriptTerminals.mockResolvedValueOnce([
        session('attempt-1', first.id), session('attempt-2', first.id, { archived: true }),
        session('attempt-3', second.id), session('other-board', first.id, { boardId: 'board-2' }),
        session('other-node', 'kept'),
    ]);
    render(<Probe flowNodeIds={[first.id, second.id]} />);

    openRemoval();
    await answer('Delete');
    const dialog = within(await screen.findByRole('dialog', { name: 'Remove 3 linked terminals too?' }));
    fireEvent.click(dialog.getByRole('button', { name: 'Delete' }));

    await waitFor(() => expect(client.deleteScriptTerminal.mock.calls).toEqual([['attempt-1'], ['attempt-2'], ['attempt-3']]));
    expect(client.editScriptTerminal).not.toHaveBeenCalled();
});
