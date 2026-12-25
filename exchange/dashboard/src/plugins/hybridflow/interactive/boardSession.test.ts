import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { HarnessConversation, HarnessRegistryMessage } from 'kiao-worker';
import { createChatRuntimeStore } from '../conversations/chatRuntimeStore';
import type { ChatSocketState } from '../conversations/chatSocketClient';
import { newFlowNode } from '../boardContent';
import type { BoardDetailDto } from '../service';
import { startBoardSession } from './boardSession';

const snapshot: BoardDetailDto = {
    board: { id: 'board-id', slug: 'review', name: 'Review', chat: 'primary', archived: false, revision: 3, createdAt: '', updatedAt: '' },
    flowNodes: [], workflows: [], cursor: 9,
};
const chat: HarnessConversation = {
    id: 'primary', title: 'Notes', folder: '', harness: 'codex', model: 'example', effort: 'high', permissionMode: 'auto',
    running: false, thinking: true, archived: false, pinned: false, messageCount: 0, createdAt: '', updatedAt: '',
};

function transport() {
    const registry = new Set<(frame: HarnessRegistryMessage) => void>();
    const states = new Set<(state: ChatSocketState) => void>();
    return {
        open: vi.fn(), sendAutomaticPrompt: vi.fn(() => true), runtimes: createChatRuntimeStore(),
        uploadHarnessAttachment: vi.fn(async (file: Blob, name?: string) => ({ id: 'attachment', name: name!, size: file.size })),
        onRegistry(listener: (frame: HarnessRegistryMessage) => void) {
            registry.add(listener);
            return () => registry.delete(listener);
        },
        onState(listener: (state: ChatSocketState) => void) {
            states.add(listener);
            listener('open');
            return () => states.delete(listener);
        },
        publish(conversation: HarnessConversation) {
            registry.forEach(listener => listener({ type: 'conversation', conversationId: conversation.id, conversation }));
        },
        disconnect: () => states.forEach(listener => listener('closed')),
        listenerCount: () => registry.size + states.size,
    };
}

describe('interactive conversation', () => {
    beforeEach(() => { vi.useFakeTimers(); });
    afterEach(() => { vi.useRealTimers(); });

    it('delivers the snapshot first, then groups events across an occupied turn and a pending form', () => {
        const socket = transport();
        const failure = vi.fn();
        const session = startBoardSession({
            snapshot, conversation: { ...chat, running: true }, instructions: ' Check links. ', socket, worker: socket, onProblem: failure,
        })!;
        expect(socket.open).toHaveBeenCalledWith('primary');
        session.events.removed('a', 'node.deleted');
        vi.advanceTimersByTime(1000);
        socket.publish({ ...chat, id: 'other' });
        expect(socket.sendAutomaticPrompt).not.toHaveBeenCalled();
        socket.publish(chat);
        expect(socket.sendAutomaticPrompt).toHaveBeenCalledExactlyOnceWith({
            type: 'prompt', conversationId: 'primary', prompt: expect.stringContaining('Check links.\n\nInteractive mode for /hybridflow/boards/review'),
        });
        socket.publish({ ...chat, running: true });
        session.events.removed('b', 'node.archived');
        vi.advanceTimersByTime(1000);
        socket.publish({ ...chat, pendingFormId: 'form' });
        expect(socket.sendAutomaticPrompt).toHaveBeenCalledTimes(1);
        socket.publish(chat);
        expect(socket.sendAutomaticPrompt).toHaveBeenLastCalledWith({
            type: 'prompt', conversationId: 'primary',
            prompt: JSON.stringify({ protocol: 'hybridflow.interactive/v1', type: 'events', boardId: 'board-id',
                events: [{ type: 'node.deleted', nodeId: 'a' }, { type: 'node.archived', nodeId: 'b' }] }),
        });
        expect(failure).not.toHaveBeenCalled();
        session.stop();
    });

    it('stops sending when the board is closed, including changes waiting for the current turn', () => {
        const socket = transport();
        const failure = vi.fn();
        const session = startBoardSession({
            snapshot, conversation: chat, instructions: 'Review', socket, worker: socket, onProblem: failure,
        })!;
        session.events.created(newFlowNode('First'));
        vi.advanceTimersByTime(1000);
        session.events.removed('second', 'node.deleted');
        session.stop();
        socket.publish(chat);
        socket.disconnect();
        vi.advanceTimersByTime(1500);
        expect(socket.listenerCount()).toBe(0);
        expect(socket.sendAutomaticPrompt).toHaveBeenCalledTimes(1);
        expect(failure).not.toHaveBeenCalled();
    });

    it.each(['archived', 'disconnected', 'refused'])('stops and explains a conversation that is %s', reason => {
        const socket = transport();
        const failure = vi.fn();
        const session = startBoardSession({
            snapshot, conversation: chat, instructions: 'Review', socket, worker: socket, onProblem: failure,
        })!;
        if (reason === 'archived') socket.publish({ ...chat, archived: true });
        if (reason === 'disconnected') socket.disconnect();
        if (reason === 'refused') socket.runtimes.receive({
            type: 'error', conversationId: chat.id, code: 'spawn_failed', message: 'Turn failed',
        });
        session.events.created(newFlowNode('Late'));
        socket.publish(chat);
        vi.advanceTimersByTime(2000);
        expect(socket.sendAutomaticPrompt).toHaveBeenCalledTimes(1);
        expect(failure).toHaveBeenCalledTimes(1);
        expect(socket.listenerCount()).toBe(0);
    });

    it('attaches large JSON without losing edits or starting a prompt during a manual turn', async () => {
        const socket = transport();
        const failure = vi.fn();
        const large = { ...snapshot, board: { ...snapshot.board, description: 'é'.repeat(524288) } };
        const session = startBoardSession({
            snapshot: large, conversation: chat, instructions: 'Review', socket, worker: socket, onProblem: failure,
        })!;
        expect(socket.uploadHarnessAttachment).toHaveBeenCalledExactlyOnceWith(expect.any(Blob), 'hybridflow-board.json');
        const [attachment] = socket.uploadHarnessAttachment.mock.calls[0];
        expect(attachment.type).toBe('application/json');
        expect(attachment.size).toBeGreaterThan(1 << 20);
        session.events.removed('next', 'node.deleted');
        socket.publish({ ...chat, running: true });
        await vi.advanceTimersByTimeAsync(1000);
        expect(socket.sendAutomaticPrompt).not.toHaveBeenCalled();
        socket.publish(chat);
        expect(socket.sendAutomaticPrompt).toHaveBeenCalledExactlyOnceWith({
            type: 'prompt', conversationId: chat.id, attachments: ['attachment'],
            prompt: expect.stringContaining('Read the attached hybridflow-board.json'),
        });
        socket.publish(chat);
        expect(socket.sendAutomaticPrompt).toHaveBeenLastCalledWith({
            type: 'prompt', conversationId: chat.id, prompt: expect.stringContaining('"nodeId":"next"'),
        });
        expect(failure).not.toHaveBeenCalled();
        session.stop();
    });

    it('never sends a large event batch after the session has stopped during its upload', async () => {
        const socket = transport();
        const session = startBoardSession({
            snapshot, conversation: chat, instructions: 'Review', socket, worker: socket, onProblem: vi.fn(),
        })!;
        socket.publish(chat);
        session.events.created(newFlowNode('Large', 'x'.repeat(1 << 20)));
        vi.advanceTimersByTime(1000);
        expect(socket.uploadHarnessAttachment).toHaveBeenCalledExactlyOnceWith(expect.any(Blob), 'hybridflow-events.json');
        session.stop();
        await vi.advanceTimersByTimeAsync(1);
        expect(socket.sendAutomaticPrompt).toHaveBeenCalledTimes(1);
    });

    it('explains an attachment failure and stops without sending incomplete data', async () => {
        const socket = transport();
        socket.uploadHarnessAttachment.mockRejectedValueOnce(new Error('Upload failed'));
        const failure = vi.fn();
        startBoardSession({
            snapshot: { ...snapshot, board: { ...snapshot.board, description: 'é'.repeat(524288) } },
            conversation: chat, instructions: 'Review', socket, worker: socket, onProblem: failure,
        });
        await vi.advanceTimersByTimeAsync(1);
        expect(failure).toHaveBeenCalledWith(expect.stringContaining('Upload failed'));
        expect(socket.listenerCount()).toBe(0);
        expect(socket.sendAutomaticPrompt).not.toHaveBeenCalled();
    });

    it('reports a socket that closed just before sending and leaves no subscriptions', () => {
        const socket = transport();
        socket.sendAutomaticPrompt.mockReturnValue(false);
        const failure = vi.fn();
        expect(startBoardSession({
            snapshot, conversation: chat, instructions: 'Review', socket, worker: socket, onProblem: failure,
        })).toBeNull();
        expect(failure).toHaveBeenCalledWith(expect.stringContaining('offline'));
        expect(socket.listenerCount()).toBe(0);
    });

    it('refuses oversized instructions before they can disconnect the shared socket', () => {
        const socket = transport();
        const failure = vi.fn();
        expect(startBoardSession({
            snapshot, conversation: chat, instructions: 'é'.repeat(524288), socket, worker: socket, onProblem: failure,
        })).toBeNull();
        expect(failure).toHaveBeenCalledWith(expect.stringContaining('1 MiB'));
        expect(socket.sendAutomaticPrompt).not.toHaveBeenCalled();
        expect(socket.listenerCount()).toBe(0);
    });
});
