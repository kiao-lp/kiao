import React from 'react';
import { render, screen, fireEvent, waitFor } from 'src/test/render';
import { describe, it, expect, beforeEach, vi } from 'vitest';
import { WorkerError } from 'kiao-worker';

/** Archiving a node — or the several a Ctrl-click picked out — behind one question,. */

const board = vi.hoisted(() => ({ board: { id: 'board', secondaryChats: [] as string[] }, content: null as any, archiveFlowNodes: vi.fn().mockResolvedValue(true) }));
const client = vi.hoisted(() => ({ deleteHarnessConversation: vi.fn().mockResolvedValue(undefined) }));

vi.mock('./Hybridflow-ctx', () => ({ useHybridflow: () => board }));
vi.mock('@kiao-dashboard-core', async () => ({
    message: (await import('src/core/ui-foundation/feedback/message')).message,
    useConfirmation: (await import('src/core/ui-foundation/forms/ConfirmationDialog')).useConfirmation,
    useWorkerClient: () => client,
}));

import { useFlowNodeArchive } from './useFlowNodeArchive';
import { newFlowNode, FlowNode } from './boardContent';

const Probe: React.FC<{ flowNodeIds: string[] }> = ({ flowNodeIds }) => {
    const archive = useFlowNodeArchive();
    return <button data-testid="archive" onClick={() => archive(flowNodeIds)}>archive</button>;
};

/** Points the board at flow nodes. */
const showing = (flowNodes: FlowNode[]) => {
    board.content = { flowNodes };
};

const played = (title: string, chat: string): FlowNode => ({ ...newFlowNode(title), chat });

/** The dialog being asked: the last one opened, an answered one lingering while it fades out. */
const dialogs = (): HTMLElement[] => screen.queryAllByRole('dialog');

/** Whether a dialog on screen is asking this. */
const asking = (title: string): boolean =>
    screen.queryByRole('dialog', { name: title }) !== null;

/** Answers the dialog on screen by the label of one of its two buttons. */
const answer = async (label: string) => {
    await waitFor(() => expect(dialogs().length).toBeGreaterThan(0));
    const buttons = [...dialogs().pop()!.querySelectorAll('button')];
    fireEvent.click(buttons.find(button => button.textContent === label)!);
};

beforeEach(() => {
    vi.clearAllMocks();
    board.board.secondaryChats = [];
    document.body.innerHTML = '';
});

describe('archiving a flow node', () => {
    it('asks first, and does nothing when the answer is no', async () => {
        const flowNode = newFlowNode('Mine');
        showing([flowNode]);
        render(<Probe flowNodeIds={[flowNode.id]} />);

        fireEvent.click(screen.getByTestId('archive'));
        await waitFor(() => expect(asking('Archive “Mine”?')).toBe(true));
        await answer('Cancel');

        expect(board.archiveFlowNodes).not.toHaveBeenCalled();
    });

    it('archives the flow node once it is confirmed', async () => {
        const flowNode = newFlowNode('Mine');
        showing([flowNode]);
        render(<Probe flowNodeIds={[flowNode.id]} />);

        fireEvent.click(screen.getByTestId('archive'));
        await answer('Archive');

        await waitFor(() => expect(board.archiveFlowNodes).toHaveBeenCalledWith([flowNode.id]));
    });

    it('asks nothing about a chat for a flow node that has none', async () => {
        const flowNode = newFlowNode('Never played');
        showing([flowNode]);
        render(<Probe flowNodeIds={[flowNode.id]} />);

        fireEvent.click(screen.getByTestId('archive'));
        await answer('Archive');

        await waitFor(() => expect(board.archiveFlowNodes).toHaveBeenCalled());
        expect(asking('Remove the linked conversation too?')).toBe(false);
    });

    it('asks nothing where the node is already archived', async () => {
        const flowNode = { ...newFlowNode('Gone'), archived: true };
        showing([flowNode]);
        render(<Probe flowNodeIds={[flowNode.id]} />);

        fireEvent.click(screen.getByTestId('archive'));

        await waitFor(() => expect(dialogs().length).toBe(0));
        expect(board.archiveFlowNodes).not.toHaveBeenCalled();
    });
});

describe('the chat of an archived node', () => {
    it('is deleted when the user says so, after the node is archived', async () => {
        const flowNode = played('Played', 'chat-1');
        showing([flowNode]);
        render(<Probe flowNodeIds={[flowNode.id]} />);

        fireEvent.click(screen.getByTestId('archive'));
        await answer('Archive');
        await waitFor(() => expect(asking('Remove the linked conversation too?')).toBe(true));
        await answer('Delete');

        await waitFor(() => expect(board.archiveFlowNodes).toHaveBeenCalledWith([flowNode.id]));
        await waitFor(() => expect(client.deleteHarnessConversation).toHaveBeenCalledWith('chat-1'));
    });

    it('is left where it is when the user says no, and the node goes either way', async () => {
        const flowNode = played('Played', 'chat-1');
        showing([flowNode]);
        render(<Probe flowNodeIds={[flowNode.id]} />);

        fireEvent.click(screen.getByTestId('archive'));
        await answer('Archive');
        await waitFor(() => expect(asking('Remove the linked conversation too?')).toBe(true));
        await answer('Cancel');

        await waitFor(() => expect(board.archiveFlowNodes).toHaveBeenCalledWith([flowNode.id]));
        expect(client.deleteHarnessConversation).not.toHaveBeenCalled();
    });

    it('keeps conversations linked directly to the board when their last task leaves', async () => {
        const flowNode = played('First', 'chat-1');
        board.board.secondaryChats = ['chat-1'];
        showing([flowNode]);
        render(<Probe flowNodeIds={[flowNode.id]} />);

        fireEvent.click(screen.getByTestId('archive'));
        await answer('Archive');

        await waitFor(() => expect(board.archiveFlowNodes).toHaveBeenCalled());
        expect(asking('Remove the linked conversation too?')).toBe(false);
    });

    it('is not asked about while another live node is still played in it', async () => {
        const flowNode = played('First', 'chat-1');
        showing([flowNode, played('Second', 'chat-1')]);
        render(<Probe flowNodeIds={[flowNode.id]} />);

        fireEvent.click(screen.getByTestId('archive'));
        await answer('Archive');

        await waitFor(() => expect(board.archiveFlowNodes).toHaveBeenCalled());
        expect(asking('Remove the linked conversation too?')).toBe(false);
        expect(client.deleteHarnessConversation).not.toHaveBeenCalled();
    });

    it('is no failure when the conversation is already gone', async () => {
        const flowNode = played('Played', 'chat-1');
        showing([flowNode]);
        client.deleteHarnessConversation.mockRejectedValueOnce(
            new WorkerError('Delete agent conversation failed: Not Found', 404, 'Not Found'));
        render(<Probe flowNodeIds={[flowNode.id]} />);

        fireEvent.click(screen.getByTestId('archive'));
        await answer('Archive');
        await waitFor(() => expect(asking('Remove the linked conversation too?')).toBe(true));
        await answer('Delete');

        await waitFor(() => expect(client.deleteHarnessConversation).toHaveBeenCalledWith('chat-1'));
        await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
    });

    it('is reported when the conversation could not be deleted', async () => {
        const flowNode = played('Played', 'chat-1');
        showing([flowNode]);
        client.deleteHarnessConversation.mockRejectedValueOnce(new Error('boom'));
        render(<Probe flowNodeIds={[flowNode.id]} />);

        fireEvent.click(screen.getByTestId('archive'));
        await answer('Archive');
        await waitFor(() => expect(asking('Remove the linked conversation too?')).toBe(true));
        await answer('Delete');

        expect(await screen.findByRole('alert')).toHaveTextContent('boom');
    });
});

describe('archiving several marked nodes', () => {
    it('asks once, naming them, and archives them in one edit', async () => {
        const first = newFlowNode('One');
        const second = newFlowNode('Two');
        const third = newFlowNode('Three');
        showing([first, second, third]);
        render(<Probe flowNodeIds={[first.id, second.id, third.id]} />);

        fireEvent.click(screen.getByTestId('archive'));
        await waitFor(() => expect(asking('Archive 3 nodes?')).toBe(true));
        expect(dialogs().pop()!.textContent).toContain('“One”, “Two”, “Three”');
        await answer('Archive');

        await waitFor(() => expect(board.archiveFlowNodes)
            .toHaveBeenCalledWith([first.id, second.id, third.id]));
        expect(board.archiveFlowNodes).toHaveBeenCalledTimes(1);
    });

    it('leaves the board alone when the answer is no', async () => {
        const first = newFlowNode('One');
        const second = newFlowNode('Two');
        showing([first, second]);
        render(<Probe flowNodeIds={[first.id, second.id]} />);

        fireEvent.click(screen.getByTestId('archive'));
        await waitFor(() => expect(asking('Archive 2 nodes?')).toBe(true));
        await answer('Cancel');

        expect(board.archiveFlowNodes).not.toHaveBeenCalled();
    });

    it('asks once about every conversation no live node still names', async () => {
        const first = played('One', 'chat-1');
        const second = played('Two', 'chat-2');
        showing([first, second]);
        render(<Probe flowNodeIds={[first.id, second.id]} />);

        fireEvent.click(screen.getByTestId('archive'));
        await answer('Archive');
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

        fireEvent.click(screen.getByTestId('archive'));
        await answer('Archive');
        await waitFor(() => expect(asking('Remove the linked conversation too?')).toBe(true));
        await answer('Delete');

        await waitFor(() => expect(client.deleteHarnessConversation).toHaveBeenCalledTimes(1));
        expect(client.deleteHarnessConversation).toHaveBeenCalledWith('chat-1');
    });
});
