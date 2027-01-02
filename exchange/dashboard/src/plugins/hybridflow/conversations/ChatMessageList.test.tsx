import { formatLocalDateTime } from '@kiao-dashboard-kit/date-time';
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { render, screen, fireEvent, waitFor, within, act } from 'src/test/render';

import { ChatMessageList } from './ChatMessageList';
import { chatMessageFromTranscript, type ChatMessage } from './chatMessages';


const stick = {
    ref: () => { },
    onScroll: () => { },
    follow: () => { },
};

const workerClient = { getDownloadUrl: (path: string) => `/api/files/download/${path}` };

const show = (
    messages: ChatMessage[],
    folder = 'units',
    onFork?: (message: ChatMessage) => void,
) =>
    render(
        <ChatMessageList
            messages={messages} stick={stick} folder={folder}
            conversationId={null} onFork={onFork}
        />,
        { workerClient: workerClient as any },
    );

/** The bubble's blocks, one per element, in the order they are laid out — which is the thing under. */
const bubbleBlocks = (container: HTMLElement) =>
    [...(container.querySelector('.chat-message-bubble')?.children ?? [])]
        .map(child => (child.textContent ?? '').replace(/\s+/g, ' ').trim())
        .join(' | ');

const ordered: ChatMessage = {
    id: 'm1',
    role: 'assistant',
    content: '',
    blocks: [
        { kind: 'text', text: 'Looking.' },
        { kind: 'thinking', text: 'the file is probably under units/' },
        { kind: 'tool_use', name: 'Read', summary: 'Read(units/a.md)', detail: '{\n  "file_path": "units/a.md"\n}' },
        { kind: 'text', text: 'Found it.' },
    ],
};

describe('ChatMessageList — a reply recorded in order', () => {
    it.each([
        { exitCode: 1, terminal: undefined },
        { exitCode: 0, terminal: 'failed' },
    ])('shows the failure after progress on replay with exit $exitCode', ({ exitCode, terminal }) => {
        show([chatMessageFromTranscript({
            id: 'turn', at: '', role: 'assistant', text: '', exitCode, terminal,
            endReason: 'The request was declined.', blocks: [{ kind: 'text', text: 'Checking the files.' }],
        })]);
        expect(screen.getByText('Checking the files.')).toBeVisible();
        expect(screen.getByRole('status')).toHaveTextContent('The request was declined.');
    });

    it('omits transient diagnostics on successful and interrupted turns', () => {
        const reply = {
            id: 'turn', at: '', role: 'assistant' as const, text: 'Working.', endReason: 'Reconnecting...',
        };
        expect(chatMessageFromTranscript({ ...reply, exitCode: 0 }).failureReason).toBeUndefined();
        expect(chatMessageFromTranscript({ ...reply, exitCode: -1, interrupted: true }).failureReason).toBeUndefined();
    });

    it('shows the persisted failure reason alongside an incomplete reply', () => {
        show([{ ...ordered, failureReason: "Claude's tool approval channel closed. Start a new turn to retry." }]);
        expect(screen.getByRole('status')).toHaveTextContent("Claude's tool approval channel closed");
        expect(screen.getByText('Looking.')).toBeVisible();
    });

    it('localizes quota notices in both stored replies and service notices', () => {
        const text = 'Your usage window resets at 2026-10-23T09:59:32Z';
        const { container } = show([
            { id: 'notice', role: 'notice', content: 'Resuming at 2026-10-23T10:00:32Z.' },
            { id: 'legacy', role: 'assistant', content: text },
            { id: 'ordered', role: 'assistant', content: '', blocks: [{ kind: 'text', text }] },
        ]);
        const localReset = formatLocalDateTime(Date.parse('2026-10-23T09:59:32Z'));
        expect(screen.getAllByText(`Your usage window resets at ${localReset}`)).toHaveLength(2);
        expect(container.querySelector('.chat-notice')).toHaveTextContent(
            `Resuming at ${formatLocalDateTime(Date.parse('2026-10-23T10:00:32Z'))}.`,
        );
        expect(container.textContent).not.toContain('2026-10-23T');
    });

    it('preserves timestamps in model answers and user prompts', () => {
        const text = 'The fixture uses `2026-10-23T09:59:32Z`.';
        const { container } = show([
            { id: 'user', role: 'user', content: text },
            { id: 'answer', role: 'assistant', content: text },
        ]);
        expect(container.querySelectorAll('.chat-message')).toHaveLength(2);
        expect(container.textContent?.match(/2026-10-23T09:59:32Z/g)).toHaveLength(2);
    });

    it('shows every block where it happened', () => {
        const { container } = show([ordered]);

        expect(bubbleBlocks(container)).toBe(
            'Looking. | 💭 Thought · 33 characters | 🔧 Read(units/a.md) | Found it.');
    });

    it('keeps thinking collapsed until it is asked for', () => {
        show([ordered]);
        const toggle = screen.getByRole('button', { name: /Thought/ });

        expect(toggle).toHaveAttribute('aria-expanded', 'false');
        expect(screen.queryByText(/probably under units/)).toBeNull();

        fireEvent.click(toggle);

        expect(toggle).toHaveAttribute('aria-expanded', 'true');
        expect(screen.getByText(/probably under units/)).toBeTruthy();
    });

    it('opens a tool chip onto the whole input the summary cuts short', () => {
        show([ordered]);
        const chip = screen.getByRole('button', { name: /Read/ });

        expect(screen.queryByText(/"file_path"/)).toBeNull();

        fireEvent.click(chip);

        expect(screen.getByText(/"file_path": "units\/a.md"/)).toBeTruthy();
    });

    it('marks where the model thought even though the CLI sends no reasoning', () => {
        vi.useFakeTimers();
        try {
            show([{ id: 'm2', role: 'assistant', content: '', blocks: [{ kind: 'thinking', text: '' }] }]);

            // The normal case, not an edge one: a `thinking` block comes back carrying only a signature.
            const toggle = screen.getByRole('button', { name: /Thought/ });
            expect(toggle).toBeDisabled();
            fireEvent.mouseOver(toggle);
            act(() => { vi.advanceTimersByTime(1000); });
            expect(document.querySelector('.ant-tooltip:not(.ant-tooltip-hidden)')?.textContent)
                .toMatch(/does not disclose/);
        } finally {
            vi.useRealTimers();
        }
    });
});

describe('ChatMessageList — a message recorded before blocks existed', () => {
    it('renders as it always did, chips above the text', () => {
        const { container } = show([{
            id: 'old',
            role: 'assistant',
            content: 'the whole reply',
            toolUses: [{ name: 'Bash', summary: 'Bash(git status)' }],
        }]);

        // Its order was never captured, so drawing one would assert something untrue about a conversation the user can still read.
        expect(bubbleBlocks(container)).toBe('🔧 Bash(git status) | the whole reply');
        expect(screen.queryByRole('button', { name: /Bash/ })).toBeNull();
    });

    it('leaves a user prompt and a notice alone', () => {
        const { container } = show([
            { id: 'u', role: 'user', content: 'read CLAUDE.md' },
            { id: 'n', role: 'notice', content: 'The session for this conversation could not be resumed.' },
        ]);

        expect(within(container).getByText('read CLAUDE.md')).toBeTruthy();
        expect(container.querySelector('.chat-message--notice')?.textContent)
            .toContain('The session for this conversation could not be resumed.');
    });
});


describe('ChatMessageList — a message said into a running turn', () => {
    const prompt: ChatMessage = { id: 'm1', role: 'user', content: 'count to a hundred' };
    const between: ChatMessage = { id: 'm2', role: 'user', content: 'stop at ten', between: true };

    it('is the user speaking, and says that it landed inside the turn', () => {
        const { container } = show([prompt, between]);

        const bubbles = container.querySelectorAll('.chat-message');
        expect(bubbles[1].className).toContain('chat-message--user');
        expect(bubbles[1].className).toContain('chat-message--between');
        expect(screen.getByText('stop at ten')).toBeInTheDocument();
        expect(within(bubbles[1] as HTMLElement).getByText(/said mid-turn/i)).toBeInTheDocument();
    });

    it('leaves an ordinary prompt unmarked', () => {
        const { container } = show([prompt]);

        expect(container.querySelector('.chat-message--between')).toBeNull();
        expect(screen.queryByText(/said mid-turn/i)).not.toBeInTheDocument();
    });
});

describe('ChatMessageList — what a Ctrl-click magnifies', () => {
    const targets = (container: HTMLElement) =>
        [...container.querySelectorAll('[data-zoomable]')]
            .map(element => (element.textContent ?? '').replace(/\s+/g, ' ').trim());

    it('offers each run of prose on its own, not the turn around it', () => {
        const { container } = show([ordered]);

        // Two runs either side of a tool call, and neither the bubble nor the chips join them: a reader magnifying "Found it." must not.
        expect(targets(container)).toEqual(['Looking.', 'Found it.']);
        expect(container.querySelector('.chat-message-bubble')!.hasAttribute('data-zoomable')).toBe(false);
    });

    it('offers a prompt and an old flat reply whole, each being one block already', () => {
        const { container } = show([
            { id: 'u', role: 'user', content: 'read CLAUDE.md' },
            { id: 'old', role: 'assistant', content: 'the whole reply' },
        ]);

        expect(targets(container)).toEqual(['read CLAUDE.md', 'the whole reply']);
    });
});

// What the CMS renderer adds to a reply.

describe('ChatMessageList — a reply rendered by the CMS renderer', () => {
    beforeEach(() => { vi.stubEnv('BASE_URL', '/dashboard/'); });
    afterEach(() => { vi.unstubAllEnvs(); });

    const reply = (markdown: string) =>
        show([{ id: 'r', role: 'assistant', content: '', blocks: [{ kind: 'text', text: markdown }] }]);

    it('draws a mermaid fence as a diagram rather than printing its source', async () => {
        const { container } = reply('```mermaid\ngraph TD;\n  A-->B;\n```');

        await waitFor(() => expect(container.querySelector('.mermaid')?.getAttribute('data-mermaid-source'))
            .toContain('A-->B'));
    });

    it('draws a plantuml fence as a diagram rather than printing its source', async () => {
        const { container } = reply('```plantuml\n@startuml\nA -> B\n@enduml\n```');

        await waitFor(() => expect(container.querySelector('img[data-plantuml-source]')?.getAttribute('src'))
            .toMatch(/\/svg\//));
    });

    it('resolves a relative image against the conversation folder, not the browsed one', async () => {
        const { container } = reply('![a shot](pictures/shot.png)');

        await waitFor(() => expect(container.querySelector('img')?.getAttribute('src'))
            .toBe('/api/files/download/units/pictures/shot.png'));
    });

    it('resolves a link to a store file onto the app mount point', () => {
        const { container } = reply('See [cadre.md](/units/abc/cadre.md).');

        expect(container.querySelector('a')?.getAttribute('href'))
            .toBe('/dashboard/units/abc/cadre.md');
    });
});

// What a reader takes away from a message.

describe('ChatMessageList — copying a message as markdown', () => {
    const writeText = vi.fn();
    const copyButtons = () => screen.queryAllByLabelText('Copy message as markdown');

    beforeEach(() => {
        writeText.mockReset().mockResolvedValue(undefined);
        Object.defineProperty(navigator, 'clipboard', { value: { writeText }, configurable: true });
    });
    afterEach(() => { Reflect.deleteProperty(navigator, 'clipboard'); });

    const copy = async (index = 0) => {
        await act(async () => { fireEvent.click(copyButtons()[index]); });
        return writeText.mock.calls[0][0];
    };

    it('puts a prompt on the clipboard with the markdown it was typed in', async () => {
        const typed = 'Rewrite ## the README\n\n```md\n# Title\n```';
        show([{ id: 'm-user', role: 'user', content: typed }]);

        expect(await copy()).toBe(typed);
        expect(screen.getByText('Copied')).toHaveAttribute('aria-live', 'polite');
    });

    it('puts a reply on the clipboard as its prose in order, without the reasoning and tool calls between', async () => {
        show([ordered]);

        expect(copyButtons()).toHaveLength(1);
        expect(await copy()).toBe('Looking.\n\nFound it.');
    });

    it('copies a reply recorded before blocks as its flat text', async () => {
        show([{ id: 'old', role: 'assistant', content: 'the whole reply' }]);

        expect(await copy()).toBe('the whole reply');
    });

    it('offers nothing to copy on a notice or on an empty message', () => {
        show([
            { id: 'n', role: 'notice', content: 'The session for this conversation could not be resumed.' },
            { id: 'm', role: 'assistant', content: '', blocks: [{ kind: 'thinking', text: '' }] },
        ]);

        expect(copyButtons()).toHaveLength(0);
    });
});

describe('ChatMessageList — transcript limits', () => {
    const prompt = {
        id: 'user', at: '', role: 'user', text: 'Review the changes.', truncated: true,
    } as const;

    it('leaves a shortened prompt record unmarked, since the conversation details report it', () => {
        show([chatMessageFromTranscript({
            ...prompt, systemPrompt: 'An excerpt from the system briefing',
        })]);

        expect(screen.getByText(prompt.text)).toBeVisible();
        expect(screen.queryByText('truncated')).toBeNull();
    });

    it('preserves the inline marker when the recorded user text itself was shortened', () => {
        const marker = '…[reply truncated by worker]';
        show([chatMessageFromTranscript({ ...prompt, text: `${prompt.text}\n\n${marker}` })]);

        expect(screen.getByText(marker, { exact: false })).toBeVisible();
    });

    it('labels a shortened reply transcript and says what was dropped', async () => {
        show([chatMessageFromTranscript({
            id: 'assistant', at: '', role: 'assistant', text: 'Done.', truncated: true,
        })]);

        const badge = screen.getByText('truncated');
        expect(badge).toBeVisible();
        fireEvent.focus(badge);
        expect(await screen.findByRole('tooltip')).toHaveTextContent(
            'Transcript shortened: Part of the reply history exceeded the storage limit.',
        );
    });
});

// Where the conversation branches.

describe('ChatMessageList — forking from a message', () => {
    const prompt = (over: Partial<ChatMessage> = {}): ChatMessage =>
        ({ id: 'm-user', role: 'user', content: 'Rewrite the README', ...over });

    const forkButtons = () => screen.queryAllByLabelText('Fork conversation from here');

    it('offers the fork on a prompt, and hands the message back to whoever asked', () => {
        const onFork = vi.fn();
        show([prompt()], 'units', onFork);

        const buttons = forkButtons();
        expect(buttons).toHaveLength(1);
        fireEvent.click(buttons[0]);
        // The message and not just its id: the panel puts the text back in the box, because forking a prompt is asking it again.
        expect(onFork).toHaveBeenCalledWith(expect.objectContaining({ id: 'm-user', content: 'Rewrite the README' }));
    });

    it('offers it on nothing a fork could not branch at', () => {
        const onFork = vi.fn();
        show([
            { id: 'm-reply', role: 'assistant', content: 'Done.' },
            { id: 'm-notice', role: 'notice', content: 'Forked from “Alpha”.' },
            prompt({ id: 'm-between', between: true }),
            prompt({ id: 'm-pending', pending: true }),
            prompt({ id: 'm-live', isStreaming: true }),
        ], 'units', onFork);

        expect(forkButtons()).toHaveLength(0);
    });

    it('offers it nowhere at all when the panel is not taking forks', () => {
        show([prompt()]);

        expect(forkButtons()).toHaveLength(0);
    });
});

describe('ChatMessageList — a delegation', () => {
    const delegated: ChatMessage = {
        id: 'm3',
        role: 'assistant',
        content: '',
        blocks: [
            { kind: 'text', text: 'Looking.' },
            {
                kind: 'subagent',
                text: 'child did things',
                subagent: {
                    role: 'researcher',
                    objective: 'find the bug',
                    status: 'completed',
                    result: 'it was the cache',
                    blocks: [
                        { kind: 'thinking', text: 'where would I hide' },
                        { kind: 'tool_use', name: 'Read', summary: 'Read(x)' },
                        { kind: 'text', text: 'Found it.' },
                    ],
                },
            },
        ],
    };

    it('says who was asked and to do what, with the transcript collapsed', () => {
        show([delegated]);
        const toggle = screen.getByRole('button', { name: /Subagent/ });

        expect(toggle).toHaveTextContent('researcher');
        expect(toggle).toHaveTextContent('completed');
        expect(toggle).toHaveTextContent('1 thought');
        expect(toggle).toHaveTextContent('1 tool');
        expect(screen.getByText('find the bug')).toBeTruthy();
        expect(screen.queryByText(/where would I hide/)).toBeNull();
        expect(screen.queryByText('Found it.')).toBeNull();
    });

    it('opens onto what the child thought and did, in the order it did it', () => {
        const { container } = show([delegated]);
        fireEvent.click(screen.getByRole('button', { name: /Subagent/ }));

        expect(screen.getByText('it was the cache')).toBeTruthy();
        const body = container.querySelector('.chat-subagent-body')!;
        const order = [...body.children]
            .map(child => (child.textContent ?? '').replace(/\s+/g, ' ').trim())
            .join(' | ');
        expect(order).toBe('it was the cache | 💭 Thought · 18 characters | 🔧 Read(x) | Found it.');
    });

    it('says where the transcript was cut short', () => {
        const cut: ChatMessage = {
            ...delegated,
            blocks: [{
                kind: 'subagent',
                text: 'child did things',
                subagent: { truncated: true, blocks: [{ kind: 'text', text: 'the end' }] },
            }],
        };
        show([cut]);
        fireEvent.click(screen.getByRole('button', { name: /Subagent/ }));

        expect(screen.getByText(/most recent of a longer transcript/)).toBeTruthy();
    });

    it('offers nothing to open where the delegation holds nothing', () => {
        const bare: ChatMessage = {
            ...delegated,
            blocks: [{
                kind: 'subagent',
                text: 'child did things',
                subagent: { status: 'running', blocks: [] },
            }],
        };
        show([bare]);

        expect(screen.getByRole('button', { name: /Subagent/ })).toBeDisabled();
        expect(screen.getByText('child did things')).toBeTruthy();
    });
});

it('keeps deferred inputs and actual model usage readable in settled history', () => {
    show([{
        id: 'pi-turn', role: 'assistant', content: 'Complete.',
        execution: { profileId: 'shared', profileRevision: 2, version: '1.7.0', provider: 'gateway', model: 'gpt-test', effort: 'high' },
        usage: { inputTokens: 20, outputTokens: 10, totalCostUSD: 0.002, scope: 'turn' },
        queue: [{ id: 'later', text: 'Try another approach', state: 'cancelled' }],
    }]);
    expect(screen.getByTestId('chat-queue')).toHaveTextContent('cancelled · Try another approach');
    expect(screen.getByTestId('chat-turn-details')).toHaveTextContent('gateway/gpt-test · high');
    expect(screen.getByTestId('chat-turn-details')).toHaveTextContent('$0.002000');
});
