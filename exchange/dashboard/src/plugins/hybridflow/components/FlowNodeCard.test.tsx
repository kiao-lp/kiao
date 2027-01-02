import React from 'react';
import userEvent from '@testing-library/user-event';
import { describe, it, expect, beforeEach, vi } from 'vitest';
import { act, render, screen, fireEvent, within } from 'src/test/render';
import {
    CHAIN_HELP, BROKEN_NOTE, FlowNodeCard, FlowNodeChainProps, FlowNodeMenuProps,
    FlowNodeNextProps, FlowNodePlayProps, FlowNodeSessionLink,
} from './FlowNodeCard';
import { newFlowNode } from '../boardContent';
import { FlowNodeSettings } from '../flowNodeSettings';
import { TransitionMode } from '../flowNodeSuccess';
import { retryClock } from '../usePlayFlowNode';
import { scheduleLabel } from '../flowNodeSchedule';
import { existsSync, readFileSync } from 'fs';
import { resolve } from 'path';
import styles from '../Hybridflow.module.css';

vi.mock('@kiao-dashboard-kit/capabilities', async importOriginal => ({
    ...(await importOriginal<typeof import('@kiao-dashboard-kit/capabilities')>()),
    useTagsUi: (await import('src/test/mocks')).tagUiMock,
}));

vi.mock('@kiao-dashboard-core', async importOriginal => ({
    ...(await importOriginal<typeof import('@kiao-dashboard-core')>()),
    ConfiguredMarkdown: ({ children }: { children: string }) => <div>{children}</div>,
}));

vi.mock('../Agents-ctx', () => ({
    useAgents: () => ({
        agents: [{ id: 'agent-1', name: 'Reviewer', harness: 'claude', model: 'opus' }],
        loading: false,
        error: null,
    }),
}));

const onOpen = vi.fn();
const onMark = vi.fn();
const onPlay = vi.fn();
const onStop = vi.fn();

const noop = vi.fn();
const pointerProps = {
    onPointerDown: noop, onPointerMove: noop, onPointerUp: noop, onPointerCancel: noop,
    onLostPointerCapture: noop,
};
const dragProps = pointerProps;
const chainProps: FlowNodeChainProps = { knobProps: pointerProps, source: false, target: false };

const menu: FlowNodeMenuProps = {
    onClone: noop, onCopy: noop, onCut: noop,
    onRemove: noop, copying: 1, cutting: 1, removing: 1,
};

const flowNodeOf = (body = '', settings: FlowNodeSettings = {}, mode: TransitionMode = 'end', compact = false) =>
    newFlowNode('Mine', body, settings, { flowNode: '', flowNodes: [], mode, compact });

const onOpenChat = vi.fn();
const conversationLinks = [{ id: 'conversation-1', title: 'Review', open: onOpenChat }];

const show = (
    flowNode: ReturnType<typeof flowNodeOf>,
    play: FlowNodePlayProps | null,
    next: FlowNodeNextProps | null = null,
    chain: FlowNodeChainProps | null = chainProps,
    sessions: FlowNodeSessionLink[] = [],
    context?: Pick<React.ComponentProps<typeof FlowNodeCard>, 'board' | 'boardGroup' | 'workflow' | 'roles'>,
) => render(
    <FlowNodeCard
        flowNode={flowNode}
        {...context}
        next={next}
        chain={chain}
        sessions={sessions}
        selected={false}
        play={play}
        menu={menu}
        onOpen={onOpen}
        onMark={onMark}
        onKeyDown={noop}
        cardClass={undefined}
        dragProps={dragProps}
    />,
);

const idle: FlowNodePlayProps = { state: 'idle', onPlay, onStop };

/** The bubbles at the foot of the card, in the order they are worn. */
const chips = () => screen.queryAllByTestId('flow-node-card-chip').map(chip => chip.textContent);

beforeEach(() => {
    vi.clearAllMocks();
});

it('shows the selected quota and stops the active Harness usage event', () => {
    show({
        ...flowNodeOf(), type: 'harness-usage',
        harnessUsage: { harness: 'codex', windowMinutes: 300, operator: '>=', percent: 80 },
    }, { state: 'polling', onStop });
    expect(chips()).toEqual(['codex · 5h ≥ 80%']);
    fireEvent.click(screen.getByRole('button', { name: 'Stop waiting for harness usage' }));
    expect(onStop).toHaveBeenCalledOnce();
});

describe('FlowNodeCard — the title', () => {
    it.each(['human', 'gateway', 'value'] as const)('resolves available references in a %s title', type => {
        const title = 'Review {{workflow.revision}} with {{role.reviewers}} ({{workflow.approved}}, {{workflow.missing}})';
        const workflow = { id: 'release', name: 'Release', values: { revision: 'abc123', approved: false } };
        const roles = new Map([['reviewers', 'Sam Lee']]);
        show({ ...newFlowNode(title), type, workflow: workflow.id }, null, null, null, [], { workflow, roles });

        expect(screen.getByText('Review abc123 with Sam Lee (false, {{workflow.missing}})')).toBeVisible();
    });

    it.each([
        ['done', '0'],
        ['ready', '{{input.items.0}}'],
    ] as const)('reads input from a %s predecessor', (status, expected) => {
        const flowNode = newFlowNode('Review {{input.items.0}}');
        const source = newFlowNode('Prepare');
        const predecessor = {
            ...source, status, output: { items: [0] }, onSuccess: { ...source.onSuccess, flowNode: flowNode.id },
        };
        show(flowNode, null, null, null, [], { board: { flowNodes: [predecessor, flowNode] } });

        expect(screen.getByText(`Review ${expected}`)).toBeVisible();
    });
});

describe('AI task input before and after a gateway runs', () => {
    const schema = {
        ...newFlowNode('Sources'), type: 'value' as const, valueType: 'json-schema',
        value: {
            type: 'object', required: ['pub', 'commit'],
            properties: { pub: { type: 'string' }, commit: { type: 'string' }, note: { type: 'string' } },
        },
    };
    const task = {
        ...flowNodeOf('Review {{input.pub}} at {{input.commit}}.', {
            agent: 'agent-1', effort: 'medium', permission: 'manual', folder: '{{input.pub}}',
        }),
        inputType: schema.id, outputType: 'other-schema',
    };
    const gateway = {
        ...newFlowNode('Analyse'), type: 'gateway' as const, inputType: schema.id, outputType: schema.id,
        onSuccess: { ...task.onSuccess, flowNodes: [task.id, 'second-task'] },
    };

    it('accepts required fields without inventing a value or allowing a direct play', () => {
        const node = { ...task, title: '{{input.pub}}', criteria: [{ id: '1', text: 'Check {{input}}.' }] };
        show(node, idle, null, chainProps, [], { board: { flowNodes: [schema, gateway, node] } });

        expect(screen.queryByTestId('flow-node-card-invalid')).toBeNull();
        expect(screen.getByText('{{input.pub}}')).toBeVisible();
        expect(screen.queryByTestId('play-flow-node')).toBeNull();
    });

    it.each(['{{input.typo}}', '{{input.note}}', '{{input.pub.name}}', '{{workflow.missing}}'])(
        'still reports %s after a required input field', reference => {
            const node = { ...task, body: `Review {{input.pub}} with ${reference}.` };
            show(node, idle, null, chainProps, [], { board: { flowNodes: [schema, gateway, node] } });

            expect(screen.getByRole('img', { name: 'Incomplete' })).toHaveAccessibleDescription(
                `Description cannot resolve ${reference}. Define the value or correct the reference.`,
            );
        },
    );

    it('offers Play after the gateway supplies the referenced fields', () => {
        const done = { ...gateway, status: 'done' as const, output: { pub: '/release', commit: 'abc' } };
        show(task, idle, null, chainProps, [], { board: { flowNodes: [schema, done, task] } });
        expect(screen.queryByTestId('flow-node-card-invalid')).toBeNull();
        expect(screen.getByTestId('play-flow-node')).toBeEnabled();
    });

    it('checks the title against the producer contract when the task has no input type', () => {
        const node = { ...task, title: 'Review {{input.pub}}', body: '', inputType: undefined };
        show(node, idle, null, chainProps, [], { board: { flowNodes: [schema, gateway, node] } });
        expect(screen.queryByTestId('flow-node-card-invalid')).toBeNull();
        expect(screen.queryByTestId('play-flow-node')).toBeNull();
    });

    it('still identifies a missing folder after checking the pending prompt', () => {
        const node = { ...task, settings: { ...task.settings, folder: '{{workflowFolder}}/review' } };
        show(node, idle, null, chainProps, [], { board: { flowNodes: [schema, gateway, node] } });
        expect(screen.getByRole('img', { name: 'Incomplete' })).toHaveAccessibleDescription(
            'Task folder cannot resolve {{workflowFolder}}. Define the value or correct the reference.',
        );
    });

    it.each([{ archived: true }, { valueType: '' }])('ignores an unavailable schema %j', edit => {
        show(task, idle, null, chainProps, [], { board: { flowNodes: [{ ...schema, ...edit }, gateway, task] } });
        expect(screen.getByRole('img', { name: 'Incomplete' })).toHaveAccessibleDescription(
            'Description cannot resolve {{input.pub}}. Define the value or correct the reference.',
        );
    });

    it.each([
        { status: 'done' as const, output: { commit: 'abc' } },
        { status: 'done' as const, output: null },
        { status: 'done' as const },
        { archived: true },
        { outputType: undefined },
        { outputType: 'incompatible' },
    ])('does not conceal missing input for %j', edit => {
        show(task, idle, null, chainProps, [], { board: { flowNodes: [schema, { ...gateway, ...edit }, task] } });
        expect(screen.getByRole('img', { name: 'Incomplete' })).toHaveAccessibleDescription(
            'Description cannot resolve {{input.pub}}. Define the value or correct the reference.',
        );
        expect(screen.queryByTestId('play-flow-node')).toBeNull();
    });
});

describe('FlowNodeCard', () => {
    it('offers a Play of its own', () => {
        show(flowNodeOf('body'), idle);
        fireEvent.click(screen.getByTestId('play-flow-node'));
        expect(onPlay).toHaveBeenCalled();
    });

    it('keeps the click to itself', () => {
        show(flowNodeOf('body'), idle);
        fireEvent.click(screen.getByTestId('play-flow-node'));
        expect(onPlay).toHaveBeenCalled();
        expect(onOpen).not.toHaveBeenCalled();
    });

    it('opens the flow node on a double-click, as two clicks', () => {
        show(flowNodeOf('body'), idle);
        const card = screen.getByTestId('flow-node-card');
        fireEvent.click(card);
        fireEvent.click(card);
        fireEvent.doubleClick(card);
        expect(onOpen).toHaveBeenCalledTimes(2);
    });

    it('turns into the play’s Stop on the flow node it is on', () => {
        show(flowNodeOf(), { state: 'playing', onPlay, onStop });

        const button = screen.getByTestId('flow-node-card-playing');
        expect(button).toBeEnabled();
        expect(button).toHaveAccessibleName('Stop after this node');
        fireEvent.click(button);
        expect(onStop).toHaveBeenCalled();
        expect(onPlay).not.toHaveBeenCalled();
        expect(screen.queryByTestId('play-flow-node')).toBeNull();
        expect(screen.queryByTestId('flow-node-card-state')).toBeNull();
        expect(screen.getByTestId('flow-node-card-running-icon')).toHaveAttribute('aria-label', 'In progress');
        expect(chips()).toEqual(['']);
    });

    it('names the agent on the flow node it is on', () => {
        show(flowNodeOf('body', { agent: 'agent-1' }), { state: 'playing', onPlay, onStop });
        expect(screen.queryByTestId('flow-node-card-state')).toBeNull();
        expect(screen.getByTestId('flow-node-card-running-icon')).toHaveAttribute('aria-label', 'In progress');
        expect(chips()).toEqual(['Reviewer']);
    });

    it('applies the board display preferences to a running task', () => {
        const boardGroup = { id: 'board', name: 'Board', showStatuses: false, showAgents: false };
        show(flowNodeOf('body', { agent: 'agent-1' }), { state: 'playing', onStop }, null, chainProps, [], { boardGroup });

        expect(chips()).toEqual([]);
        expect(screen.queryByTestId('flow-node-card-running-icon')).toBeNull();
        expect(screen.getByRole('button', { name: 'Stop after this node' })).toBeEnabled();
    });

    it('has nothing to press while the play is already stopping', () => {
        show(flowNodeOf(), { state: 'stopping', onPlay, onStop });
        expect(screen.getByTestId('flow-node-card-stopping')).toBeDisabled();
        expect(screen.getByTestId('flow-node-card-state')).toHaveTextContent('Stopping after this node…');
    });

    it('shows a flow node waiting to be played again as waiting, and says when', () => {
        const at = new Date('2026-08-24T15:04:00').getTime();
        show(flowNodeOf(), { state: 'waiting', retryAt: at, onPlay, onStop });

        const button = screen.getByTestId('flow-node-card-waiting');
        expect(button.getAttribute('aria-label')).toContain(retryClock(at));
        expect(screen.getByTestId('flow-node-card-state')).toHaveTextContent(retryClock(at));
        expect(screen.queryByTestId('play-flow-node')).toBeNull();
        expect(screen.queryByTestId('flow-node-card-playing')).toBeNull();
        fireEvent.click(button);
        expect(onStop).toHaveBeenCalled();
    });

    it('is offered while another play is under way', () => {
        show(flowNodeOf(), { state: 'idle', onPlay, onStop });
        expect(screen.getByTestId('play-flow-node')).toBeEnabled();
    });

    it('has no Play when it is given none', () => {
        show(flowNodeOf(), null);
        expect(screen.queryByTestId('play-flow-node')).toBeNull();
    });

    it('wears the agent, and nothing else a settled flow node is run with', () => {
        show(flowNodeOf('body', {
            agent: 'agent-1', effort: 'medium', permission: 'bypassPermissions',
            folder: 'exchange',
        }), idle);
        expect(chips()).toEqual(['Reviewer']);
        expect(screen.queryByTestId('flow-node-card-invalid')).toBeNull();
    });

    it('wears the model of an AI node saved before managed agents', () => {
        show(flowNodeOf('body', {
            agent: 'claude', model: 'opus', effort: 'medium', permission: 'bypassPermissions',
            folder: 'exchange',
        }), idle);
        expect(chips()).toEqual(['opus']);
        expect(screen.queryByTestId('flow-node-card-invalid')).toBeNull();
    });

    it('uses inline workflow assignments, including values containing literal reference syntax', () => {
        const node = flowNodeOf(
            '```currentWorkflow.message\n{"words":"{{input.example}}"}\n```\nRead {{workflow.message.words}}.',
            { agent: 'agent-1', effort: 'medium', permission: 'manual', folder: '/' },
        );
        show(node, idle, null, chainProps, [], { workflow: { id: 'review', name: 'Review' } });
        expect(screen.queryByTestId('flow-node-card-invalid')).toBeNull();
        expect(screen.getByTestId('play-flow-node')).toBeEnabled();
    });

    it.each([
        { field: 'Title', reference: '{{board.missing}}', edit: { title: '{{board.missing}}', body: '' } },
        { field: 'Success criteria', reference: '{{role.missing}}', edit: { criteria: [{ id: 'one', text: '{{role.missing}}' }] } },
    ])('hides Play for an unresolved reference in $field', ({ edit, field, reference }) => {
        const node = flowNodeOf('Review.', { agent: 'agent-1', effort: 'medium', permission: 'manual', folder: '/' });
        show({ ...node, ...edit }, idle);
        expect(screen.getByRole('img', { name: 'Incomplete' })).toHaveAccessibleDescription(
            `${field} cannot resolve ${reference}. Define the value or correct the reference.`,
        );
        expect(screen.queryByTestId('play-flow-node')).toBeNull();
    });

    it('lists every missing AI setting in the warning tooltip', async () => {
        show(flowNodeOf('body', { model: 'opus' }), null);
        const mark = screen.getByTestId('flow-node-card-invalid');
        expect(mark).toHaveAccessibleName('Incomplete');
        expect(mark).not.toHaveAttribute('title');
        expect(chips()).toEqual([]);
        expect(screen.queryByTestId('flow-node-card-settings')).toBeNull();

        fireEvent.mouseEnter(mark);
        const tooltip = await screen.findByRole('tooltip');
        expect(tooltip.querySelector('strong')).toHaveTextContent('Incomplete');
        expect(tooltip).toHaveTextContent(
            'Incomplete: Agent is required. Effort is required. Permission mode is required. Task folder is required.',
        );
    });

    it.each([
        ['agent-1', 'Incomplete: Effort is required.'],
        ['agent-gone', 'Incomplete: Selected agent is unavailable. Choose another agent. Effort is required.'],
    ])('explains missing effort and agent availability for %s on keyboard focus', async (agent, explanation) => {
        show(flowNodeOf('body', {
            agent, permission: 'bypassPermissions', folder: 'exchange',
        }), null);
        const mark = screen.getByRole('img', { name: 'Incomplete' });
        expect(screen.queryByTestId('flow-node-card-settings')).toBeNull();
        expect(screen.getByTestId('flow-node-card')).not.toHaveTextContent(/selected agent|effort is required/i);

        act(() => mark.focus());
        expect(mark).toHaveFocus();
        expect(await screen.findByRole('tooltip')).toHaveTextContent(explanation);
        expect(mark).toHaveAccessibleDescription(explanation);
    });

    it('marks a missing agent even when the remaining settings are complete', () => {
        show(flowNodeOf('body', {
            agent: 'agent-gone', effort: 'medium', permission: 'bypassPermissions', folder: 'exchange',
        }), null);
        expect(screen.getByTestId('flow-node-card-invalid')).toBeInTheDocument();
        expect(screen.queryByTestId('flow-node-card-settings')).toBeNull();
    });

    it('says nothing about a flow node that says nothing', () => {
        show(flowNodeOf('body'), idle);
        expect(screen.queryByTestId('flow-node-card-settings')).toBeNull();
        expect(screen.queryByTestId('flow-node-card-invalid')).toBeNull();
    });
});

describe('FlowNodeCard — the tags it is filed under', () => {
    it('hands the words it carries to the chips', () => {
        show({ ...flowNodeOf('body'), tags: ['bug', 'later'] }, idle);
        expect(screen.getAllByTestId('tag-chip').map(chip => chip.textContent)).toEqual(['bug', 'later']);
    });

    it('says nothing for a card wearing none', () => {
        show(flowNodeOf('body'), idle);
        expect(screen.queryByTestId('tag-chip')).toBeNull();
    });
});

// is opened: what a card *is* has to be legible without opening one.
describe('FlowNodeCard — what kind of card it is', () => {

    const glyph = (): string | undefined => Array.from(
        document.querySelectorAll('[data-testid="flow-node-card"] .anticon'),
    ).map(mark => Array.from(mark.classList).find(name => name.startsWith('anticon-')))
        .find(name => name !== undefined);

    it.each([
        [undefined, 'System Script'], ['python', 'Python Script'], ['nodejs', 'Node.js Script'],
    ] as const)('names the interpreter on a %s script card', (scriptType, label) => {
        show({ ...flowNodeOf(), type: 'system-script', scriptType }, null);
        expect(screen.getByTestId('flow-node-card-kind')).toHaveAccessibleName(label);
    });

    it('marks a Human card where a played one carries its button', () => {
        show({ ...flowNodeOf(), type: 'human' }, null);
        const mark = screen.getByTestId('flow-node-card-kind');
        expect(mark).toHaveAttribute('data-type', 'human');
        expect(mark).toHaveClass(styles.cardKind);
        expect(mark.getAttribute('aria-label')).toContain('by hand');
        expect(glyph()).toBe('anticon-user');
    });

    it('marks an AI card like a Human card, with a small icon alone', () => {
        show(flowNodeOf('body', { model: 'opus' }), null);
        const mark = screen.getByTestId('flow-node-card-kind');
        expect(mark).toHaveAttribute('data-type', 'ai');
        expect(mark).toHaveAttribute('aria-label', 'AI task');
        expect(mark).toHaveClass(styles.cardKind);
        expect(mark.textContent).toBe('');
        expect(glyph()).toBe('anticon-robot');
        expect(screen.getByTestId('flow-node-card-invalid')).toBeTruthy();
    });

    // The shape is no button: a Shutdown is never played directly, so it wears its power mark
    it('marks a Shutdown with a power mark of its own, and no Play', () => {
        show({ ...flowNodeOf(), type: 'shutdown' }, null);
        const mark = screen.getByTestId('flow-node-card-kind');
        expect(mark).toHaveAttribute('data-type', 'shutdown');
        expect(mark.getAttribute('aria-label')).toContain('Turns the machine off');
        expect(glyph()).toBe('anticon-poweroff');
        expect(screen.queryByTestId('play-flow-node')).toBeNull();
        fireEvent.click(screen.getByTestId('flow-node-card'));
        expect(onOpen).toHaveBeenCalled();
        expect(onPlay).not.toHaveBeenCalled();
    });

    it('marks a Scheduler with a clock of its own when no play action is supplied', () => {
        show({ ...flowNodeOf(), type: 'scheduler', at: '2026-09-03T22:00' }, null);
        const mark = screen.getByTestId('flow-node-card-kind');
        expect(mark).toHaveAttribute('data-type', 'scheduler');
        expect(mark.getAttribute('aria-label')).toContain('Waits for a duration or datetime');
        expect(glyph()).toBe('anticon-field-time');
        expect(screen.queryByTestId('play-flow-node')).toBeNull();
    });

    it('names a parallel gateway and shows a plus symbol without a Play button', () => {
        show({ ...flowNodeOf(), type: 'gateway' }, null);
        const mark = screen.getByRole('img', { name: /^Parallel gateway\./ });
        expect(mark).toHaveAttribute('data-type', 'gateway');
        expect(mark.querySelector('svg')).not.toBeNull();
        expect(mark.querySelector('rect')).toBeNull();
        expect(screen.queryByTestId('play-flow-node')).toBeNull();
    });

    it('marks the three the board plays to itself while a run holds them, with no Stop', () => {
        show({ ...flowNodeOf(), type: 'scheduler', at: '2026-09-03T22:00' },
            { state: 'scheduled' });
        expect(screen.getByTestId('flow-node-card-kind')).toHaveAttribute('data-type', 'scheduler');
        expect(screen.queryByTestId('play-flow-node')).toBeNull();
        expect(screen.queryByTestId('flow-node-card-playing')).toBeNull();
    });

    it('keeps the ordinary Play on an AI card', () => {
        show(flowNodeOf('body', {
            agent: 'claude', model: 'opus', effort: 'high', permission: 'manual', folder: '/',
        }), idle);
        expect(screen.getByTestId('play-flow-node')).toBeTruthy();
        expect(screen.getByTestId('flow-node-card-kind')).toHaveAttribute('data-type', 'ai');
    });
});

describe('FlowNodeCard — the description', () => {
    it('is nowhere on the card', () => {
        show(flowNodeOf('Read **the** `board.json` and [the notes](/notes.md)'), idle);
        expect(screen.queryByTestId('flow-node-card-lead')).toBeNull();
        expect(screen.getByTestId('flow-node-card').textContent).not.toContain('board.json');
    });
});

describe('FlowNodeCard — where the flow node stands', () => {
    it('says Ready for a flow node waiting to be done', () => {
        show(flowNodeOf('body'), idle);
        expect(screen.getByTestId('flow-node-card-state')).toHaveTextContent('Ready');
        expect(screen.getByTestId('flow-node-card-state')).toHaveClass(styles.cardStateReady);
        expect(within(screen.getByTestId('flow-node-card-state')).getByRole('img', { name: 'play-circle' }))
            .toBeInTheDocument();
    });

    it('shows a flow node held for a usage limit as waiting for the refresh, and says when', () => {
        const at = new Date('2026-08-24T19:11:00').getTime();
        show(flowNodeOf(), { state: 'refreshing', retryAt: at, onPlay, onStop });

        const button = screen.getByTestId('flow-node-card-refreshing');
        expect(button.getAttribute('aria-label')).toContain(retryClock(at));
        expect(button.getAttribute('aria-label')).toContain('usage limit');
        const note = screen.getByTestId('flow-node-card-state');
        expect(note).toHaveTextContent('Waiting refresh');
        expect(note).toHaveTextContent(retryClock(at));
        expect(screen.queryByTestId('play-flow-node')).toBeNull();
        expect(screen.queryByTestId('flow-node-card-waiting')).toBeNull();
        fireEvent.click(button);
        expect(onStop).toHaveBeenCalled();
    });

    it('does not invent a reset time when the run reports none', () => {
        show(flowNodeOf(), { state: 'refreshing', retryAt: null, onPlay, onStop });
        expect(screen.getByTestId('flow-node-card-state')).toHaveTextContent(/^Waiting refresh$/);
        expect(screen.getByTestId('flow-node-card-refreshing')).toHaveAttribute(
            'aria-label', 'The usage limit was reached; waiting for the reset — stop the play',
        );
    });

    it('says so for a flow node that is done, and for one that came back an error', () => {
        show({ ...flowNodeOf('body'), status: 'done' }, idle);
        expect(screen.getByTestId('flow-node-card-state')).toHaveTextContent('Done');
        expect(screen.getByTestId('flow-node-card')).toHaveAttribute('data-status', 'done');
    });

    it('marks one whose turn came back an error', () => {
        show({ ...flowNodeOf('body'), status: 'error' }, idle);
        expect(screen.getByTestId('flow-node-card-state')).toHaveTextContent('Error');
        expect(screen.getByTestId('flow-node-card')).toHaveAttribute('data-status', 'error');
    });

    // holding and can do nothing with, and one it was holding when somebody stopped it.
    it('marks a draft, a flow node under way, one held for a limit and one stopped part-way', () => {
        const draft = show({ ...flowNodeOf('body'), status: 'draft' }, idle);
        expect(screen.getByTestId('flow-node-card-state')).toHaveTextContent('Draft');
        draft.unmount();

        const running = show({ ...flowNodeOf('body'), status: 'running' }, idle);
        expect(screen.getByTestId('flow-node-card-state')).toHaveTextContent('In progress');
        running.unmount();

        const held = show({ ...flowNodeOf('body'), status: 'waiting-refresh' }, idle);
        expect(screen.getByTestId('flow-node-card-state')).toHaveTextContent('Waiting refresh');
        expect(screen.getByTestId('flow-node-card')).toHaveAttribute('data-status', 'waiting-refresh');
        held.unmount();

        show({ ...flowNodeOf('body'), status: 'interrupted' }, idle);
        expect(screen.getByTestId('flow-node-card-state')).toHaveTextContent('Interrupted');
        expect(screen.getByTestId('flow-node-card')).toHaveAttribute('data-status', 'interrupted');
    });

    it('says what the play is doing rather than where the flow node stood', () => {
        show({ ...flowNodeOf('body'), status: 'done' }, { state: 'playing', onPlay, onStop });
        expect(screen.queryByTestId('flow-node-card-state')).toBeNull();
        expect(screen.getByTestId('flow-node-card')).not.toHaveTextContent('Done');
        expect(screen.getByTestId('flow-node-card-running-icon')).toHaveAttribute('aria-label', 'In progress');
        expect(chips()).toEqual(['']);
    });
});

describe('FlowNodeCard — the status border', () => {
    it('colours a card waiting to be done', () => {
        show(flowNodeOf('body'), idle);
        expect(screen.getByTestId('flow-node-card')).toHaveClass(styles.cardReady);
    });

    it('colours a done card, and colours the line that names it', () => {
        show({ ...flowNodeOf('body'), status: 'done' }, idle);
        expect(screen.getByTestId('flow-node-card')).toHaveClass(styles.cardDone);
        expect(screen.getByTestId('flow-node-card-state')).toHaveClass(styles.cardStateDone);
    });

    it('colours a card that came back an error, and colours the line that names it', () => {
        show({ ...flowNodeOf('body'), status: 'error' }, idle);
        expect(screen.getByTestId('flow-node-card')).toHaveClass(styles.cardFailed);
        expect(screen.getByTestId('flow-node-card-state')).toHaveClass(styles.cardStateBad);
    });

    it('colours the whole border of every status, not only the left edge', () => {
        const cssPath = [
            'src/plugins/hybridflow/Hybridflow.module.css',
            'exchange/dashboard/src/plugins/hybridflow/Hybridflow.module.css',
        ].map(one => resolve(process.cwd(), one)).find(one => existsSync(one));
        expect(cssPath, 'Hybridflow.module.css is found').toBeDefined();
        const css = readFileSync(cssPath as string, 'utf8').replace(/\/\*[\s\S]*?\*\//g, '');
        const rules = [...css.matchAll(/([^{}]+)\{([^{}]*)\}/g)];
        const bodyOf = (name: string) => rules.find(([, selectors]) =>
            selectors.split(',').some(one => one.trim() === `.${name}`))?.[2] ?? '';
        for (const [name, variable] of [
            ['cardDraft', '--flow-node-draft'], ['cardReady', '--flow-node-ready'],
            ['cardBlocked', '--flow-node-blocked'], ['cardRunning', '--flow-node-running'],
            ['cardWaitingRefresh', '--flow-node-waiting-refresh'],
            ['cardInterrupted', '--flow-node-interrupted'], ['cardDone', '--flow-node-done'],
            ['cardFailed', '--flow-node-error'],
        ] as const) {
            expect(bodyOf(name), name).toContain(`border-color: var(${variable})`);
            expect(bodyOf(name), name).not.toContain('border-left-color');
        }
        expect(bodyOf('card'), 'card').not.toContain('border-left-width');
    });

    it('gives a draft, a running flow node and an interrupted one a colour of their own', () => {
        const draft = show({ ...flowNodeOf('body'), status: 'draft' }, idle);
        expect(screen.getByTestId('flow-node-card')).toHaveClass(styles.cardDraft);
        expect(screen.getByTestId('flow-node-card-state')).toHaveClass(styles.cardStateDraft);
        draft.unmount();

        const running = show({ ...flowNodeOf('body'), status: 'running' }, idle);
        expect(screen.getByTestId('flow-node-card')).toHaveClass(styles.cardRunning);
        expect(screen.getByTestId('flow-node-card-state')).toHaveClass(styles.cardStateRunning);
        running.unmount();

        show({ ...flowNodeOf('body'), status: 'interrupted' }, idle);
        expect(screen.getByTestId('flow-node-card')).toHaveClass(styles.cardInterrupted);
        expect(screen.getByTestId('flow-node-card-state')).toHaveClass(styles.cardStateInterrupted);
    });

    it('leaves the colour of a running card to the play', () => {
        show({ ...flowNodeOf('body'), status: 'error' }, { state: 'playing', onPlay, onStop });
        expect(screen.getByTestId('flow-node-card')).toHaveClass(styles.cardPlaying);
        expect(screen.queryByTestId('flow-node-card-state')).toBeNull();
        expect(screen.getByTestId('flow-node-card-running-icon')).toBeTruthy();
    });
});

describe('FlowNodeCard — state and interactions', () => {
    it('holds the status on the left and the active controls on the right, in order', () => {
        show({ ...flowNodeOf('body', { model: 'opus' }), tags: ['bug'] }, idle, null, chainProps, conversationLinks);
        const row = screen.getByTestId('flow-node-card-state-and-interactions');
        expect(row).toHaveClass(styles.cardStateAndInteractions);
        expect(row.contains(screen.getByTestId('flow-node-card-state'))).toBe(true);
        expect(screen.getByTestId('flow-node-card-state')).toHaveTextContent('Ready');
        const ordered = [
            screen.getByTestId('play-flow-node'),
            screen.getByTestId('flow-node-card-chain'),
            screen.getByTestId('flow-node-card-invalid'),
            screen.getByTestId('flow-node-card-chat'),
        ];
        ordered.forEach(el => expect(row.contains(el)).toBe(true));
        for (let i = 1; i < ordered.length; i++) {
            expect(ordered[i - 1].compareDocumentPosition(ordered[i]) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
        }
    });

    it('puts the tags alone on the last line, after state and interactions', () => {
        show({ ...flowNodeOf('body'), tags: ['bug', 'later'] }, idle);
        const row = screen.getByTestId('flow-node-card-state-and-interactions');
        const tags = screen.getAllByTestId('tag-chip');
        expect(tags.map(tag => tag.textContent)).toEqual(['bug', 'later']);
        tags.forEach(tag => {
            expect(row.contains(tag)).toBe(false);
            expect(row.compareDocumentPosition(tag) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
        });
        const card = screen.getByTestId('flow-node-card');
        expect(card.lastElementChild).toBe(tags[tags.length - 1]);
    });

    it('puts the AI mark first in the title line', () => {
        show(flowNodeOf('body'), idle);
        const mark = screen.getByTestId('flow-node-card-kind');
        expect(mark.parentElement?.firstElementChild).toBe(mark);
        expect(mark.parentElement).toHaveTextContent('Mine');
    });
});

// A chain is the only order a board has, and an order nothing on the board shows is one nobody can predict.
describe('FlowNodeCard — what comes after the flow node', () => {

    const nextFlowNode = (): FlowNodeNextProps => ({ title: 'Ship it' });

    it('names the flow node it hands on to nowhere on the card itself', () => {
        show(flowNodeOf('', {}, 'continue'), null, nextFlowNode());
        expect(screen.getByTestId('flow-node-card')).not.toHaveTextContent('Ship it');
    });

    it('shows compaction and transition state on the knob', () => {
        show(flowNodeOf('', {}, 'continue', true), null, nextFlowNode());
        const knob = screen.getByTestId('flow-node-card-chain');
        expect(knob).toHaveAttribute('data-compact', 'true');
        expect(knob).toHaveAttribute('data-mode', 'continue');
    });

    it('explains the connection gesture even for a long successor title', async () => {
        show(flowNodeOf('', {}, 'end'), null, { title: 'A successor with a very long title '.repeat(10) });
        const knob = screen.getByTestId('flow-node-card-chain');
        expect(knob).not.toHaveAttribute('title');
        fireEvent.mouseEnter(knob);
        const tooltip = await screen.findByRole('tooltip');
        expect(tooltip).toHaveTextContent(CHAIN_HELP);
        expect(tooltip).not.toHaveTextContent('A successor with a very long title');
    });

    it('carries an empty knob for a flow node that hands on to nothing', () => {
        show(flowNodeOf(), null);
        const knob = screen.getByTestId('flow-node-card-chain');
        expect(knob).not.toHaveAttribute('data-mode');
        expect(knob.querySelector('svg')).toBeNull();
    });

    it('shows the transition mode inside the knob', () => {
        show(flowNodeOf('', {}, 'continue'), null, nextFlowNode());
        const knob = screen.getByTestId('flow-node-card-chain');
        expect(knob).toHaveAttribute('data-mode', 'continue');
        expect(knob.querySelector('svg')).not.toBeNull();
    });

    describe('event settings', () => {
        it('says a Shutdown is one, in a word', () => {
            show({ ...flowNodeOf(), type: 'shutdown' }, null);
            expect(chips()).toEqual(['shutdown']);
            expect(screen.queryByTestId('flow-node-card-invalid')).toBeNull();
        });

        // The datetime is the one thing about a Scheduler worth finding without opening the card.
        it('reads a Scheduler’s datetime out on the card', () => {
            show({ ...flowNodeOf(), type: 'scheduler', at: '2026-09-03T22:00' }, null);
            expect(chips()).toEqual([scheduleLabel('2026-09-03T22:00')]);
            expect(screen.queryByTestId('flow-node-card-invalid')).toBeNull();
        });

        it('explains when a Scheduler has no valid timing', async () => {
            show({ ...flowNodeOf(), type: 'scheduler' }, null);
            expect(chips()).toEqual([]);
            fireEvent.mouseEnter(screen.getByTestId('flow-node-card-invalid'));
            expect(await screen.findByRole('tooltip')).toHaveTextContent('Schedule needs a duration, date and time or recurring schedule.');
        });
    });

    describe('a mode the card cannot honour', () => {
        it('marks the knob and says why', async () => {
            show(flowNodeOf('', { model: 'opus' }, 'continue'), null);
            const knob = screen.getByTestId('flow-node-card-chain');
            expect(knob).toHaveAttribute('data-broken', 'true');
            expect(knob.className).toContain(styles.chainKnobBroken);
            fireEvent.mouseEnter(knob);
            expect(await screen.findByRole('tooltip')).toHaveTextContent(BROKEN_NOTE);
        });

        it('leaves the knob alone for the mode that claims nothing', () => {
            show(flowNodeOf('', {}, 'end'), null);
            expect(screen.getByTestId('flow-node-card-chain')).not.toHaveAttribute('data-broken');
        });
    });

    it('keeps the knob’s click off the card', () => {
        show(flowNodeOf(), null);
        fireEvent.click(screen.getByTestId('flow-node-card-chain'));
        expect(onOpen).not.toHaveBeenCalled();
    });

    it('has no knob where it is given none', () => {
        show(flowNodeOf(), null, null, null);
        expect(screen.queryByTestId('flow-node-card-chain')).toBeNull();
    });

    it('tells a chat being shortened from the flow node being worked on', () => {
        show(flowNodeOf(), { state: 'compacting', onPlay: noop, onStop });
        expect(screen.getByTestId('flow-node-card-state')).toHaveTextContent('Shortening its chat…');
        expect(screen.getByTestId('flow-node-card-compacting')).toBeEnabled();
    });
});

describe('FlowNodeCard — the chat it was played in', () => {
    it('opens the conversation from the card', () => {
        show(flowNodeOf('body'), idle, null, chainProps, conversationLinks);
        fireEvent.click(screen.getByTestId('flow-node-card-chat'));
        expect(onOpenChat).toHaveBeenCalled();
    });

    it('keeps the click to itself', () => {
        show(flowNodeOf('body'), idle, null, chainProps, conversationLinks);
        fireEvent.click(screen.getByTestId('flow-node-card-chat'));
        expect(onOpen).not.toHaveBeenCalled();
    });

    it('is absent where the flow node has no chat to open', () => {
        show(flowNodeOf('body'), idle);
        expect(screen.queryByTestId('flow-node-card-chat')).toBeNull();
    });
});

describe('FlowNodeCard — moving to another board', () => {
    const showWithMove = (move: Partial<FlowNodeMenuProps> = {}) => render(
        <FlowNodeCard
            flowNode={flowNodeOf('body')}
            next={null}
            chain={chainProps}
            sessions={[]}
            selected={false}
            play={idle}
            menu={{ ...menu, ...move }}
            onOpen={onOpen}
            onMark={onMark}
            onKeyDown={noop}
            cardClass={undefined}
            dragProps={dragProps}
        />,
    );

    it('offers the other boards under Move to..., and moves to the one picked', async () => {
        const user = userEvent.setup();
        const onMove = vi.fn();
        const target = { id: 'id-other', slug: 'other', name: 'Other board' };
        showWithMove({ moveTargets: { topLevel: [target], folders: [] }, onMove, moving: 1 });

        await user.pointer({ keys: '[MouseRight]', target: screen.getByTestId('flow-node-card') });
        await user.hover(await screen.findByText('Move to...'));
        await user.click(await screen.findByTestId('move-to-other'));

        expect(onMove).toHaveBeenCalledWith(target);
    });

    it('says how many flow nodes the move takes, and where there is nowhere to move to', async () => {
        const user = userEvent.setup();
        showWithMove({ moveTargets: { topLevel: [], folders: [] }, moving: 3 });

        await user.pointer({ keys: '[MouseRight]', target: screen.getByTestId('flow-node-card') });

        const move = await screen.findByText('Move 3 nodes to...');
        expect(move).toBeTruthy();
        await user.hover(move);
        expect(await screen.findByText('No other boards')).toBeTruthy();
    });
});

describe('FlowNodeCard — dragging from anywhere', () => {
    const dragDown = vi.fn();
    const knobDown = vi.fn();
    const dragSpies = {
        onPointerDown: dragDown, onPointerMove: noop, onPointerUp: noop, onPointerCancel: noop,
        onLostPointerCapture: noop,
    };

    const showDraggable = () => render(
        <FlowNodeCard
            flowNode={flowNodeOf('body')}
            next={null}
            chain={{ knobProps: { ...dragSpies, onPointerDown: knobDown }, source: false, target: false }}
            sessions={conversationLinks}
            selected={false}
            play={idle}
            menu={menu}
            onOpen={onOpen}
            onMark={onMark}
            onKeyDown={noop}
            cardClass={undefined}
            dragProps={dragSpies}
        />,
    );


    const press = (target: Element) => {
        const event = new MouseEvent('pointerdown', {
            bubbles: true, cancelable: true, clientX: 10, clientY: 10, button: 0,
        });
        Object.defineProperty(event, 'pointerId', { value: 1 });
        Object.defineProperty(event, 'pointerType', { value: 'mouse' });
        fireEvent(target, event);
    };

    it('starts a drag from a press anywhere on the card', () => {
        showDraggable();
        press(screen.getByTestId('flow-node-card'));
        expect(dragDown).toHaveBeenCalledTimes(1);
    });

    it('carries no grip anymore', () => {
        showDraggable();
        expect(screen.queryByTestId('flow-node-card-grip')).toBeNull();
    });

    it('keeps the Play’s press off the drag', () => {
        showDraggable();
        press(screen.getByTestId('play-flow-node'));
        expect(dragDown).not.toHaveBeenCalled();
    });

    it('keeps the chat mark’s press off the drag', () => {
        showDraggable();
        press(screen.getByTestId('flow-node-card-chat'));
        expect(dragDown).not.toHaveBeenCalled();
    });

    it('draws a chain from the knob rather than moving the card', () => {
        showDraggable();
        press(screen.getByTestId('flow-node-card-chain'));
        expect(knobDown).toHaveBeenCalledTimes(1);
        expect(dragDown).not.toHaveBeenCalled();
    });
});

describe('FlowNodeCard — BPMN symbols', () => {
    it.each([
        ['gateway', '   '],
        ['exclusive-gateway', ''],
        ['limiter', ''],
        ['shutdown', '   '],
        ['scheduler', ''],
    ] as const)('omits the title and status on an unnamed %s', (type, title) => {
        show({ ...flowNodeOf(), type, title }, idle);
        expect(screen.getByTestId('flow-node-card')).not.toHaveTextContent('Untitled');
        expect(screen.queryByTestId('flow-node-card-state')).toBeNull();
    });

    it.each([
        { flowNodes: [] },
        { flowNodes: ['b', 'a'] },
    ])('draws a parallel gateway as a diamond with successors $flowNodes', ({ flowNodes }) => {
        show({
            ...flowNodeOf(), type: 'gateway',
            onSuccess: { flowNode: '', flowNodes, mode: 'end', compact: false },
        }, idle);
        const node = screen.getByTestId('flow-node-card');
        expect(node).toHaveAttribute('data-shape', 'diamond');
        expect(node).toHaveTextContent('Mine');
        expect(chips()).toEqual([]);
        expect(screen.queryByTestId('flow-node-card-invalid')).toBeNull();
        expect(screen.queryByTestId('play-flow-node')).toBeNull();
    });

    it('shows the remaining passes inside a running Limiter’s diamond', () => {
        show({ ...flowNodeOf(), type: 'limiter', maxPasses: 3, remainingPasses: 1 }, { state: 'playing', onStop });
        const diamond = screen.getByRole('img', { name: 'Limiter, 1 pass left' });
        expect(diamond).toHaveTextContent(/^1$/);
        expect(diamond.querySelector('svg')).toBeNull();
        expect(chips()).toEqual([]);
    });

    it('treats a Limiter branch to an archive as empty', async () => {
        const target = { ...flowNodeOf(), archived: true };
        const limiter = {
            ...flowNodeOf(),
            type: 'limiter' as const,
            onSuccess: { flowNode: '', flowNodes: [target.id], mode: 'end' as const, compact: false },
        };
        show(limiter, null, null, null, [], { board: { flowNodes: [limiter, target] } });

        fireEvent.mouseEnter(screen.getByTestId('flow-node-card-invalid'));
        expect(await screen.findByRole('tooltip')).toHaveTextContent(
            'Incomplete: Passes left branch needs a successor.',
        );
    });

    it('draws a Scheduler as a circle with its datetime under it', () => {
        show({ ...flowNodeOf(), type: 'scheduler', at: '2026-09-03T22:00' }, idle);
        const node = screen.getByTestId('flow-node-card');
        expect(node).toHaveAttribute('data-shape', 'circle');
        expect(node).not.toHaveTextContent('Mine');
        expect(chips()).toEqual([scheduleLabel('2026-09-03T22:00')]);
    });

    it('draws a Shutdown as a circle saying what it is', () => {
        show({ ...flowNodeOf(), type: 'shutdown' }, idle);
        expect(screen.getByTestId('flow-node-card')).toHaveAttribute('data-shape', 'circle');
        expect(chips()).toEqual(['shutdown']);
    });

    it('leaves the two kinds of work as cards', () => {
        const ai = show({ ...flowNodeOf('body'), type: 'ai' }, idle);
        expect(screen.getByTestId('flow-node-card')).not.toHaveAttribute('data-shape');
        ai.unmount();

        show({ ...flowNodeOf(), type: 'human' }, null);
        expect(screen.getByTestId('flow-node-card')).not.toHaveAttribute('data-shape');
    });


    const pressAt = (target: Element, clientX: number, clientY: number) => {
        const event = new MouseEvent('pointerdown', {
            bubbles: true, cancelable: true, clientX, clientY, button: 0,
        });
        Object.defineProperty(event, 'pointerId', { value: 1 });
        Object.defineProperty(event, 'pointerType', { value: 'mouse' });
        fireEvent(target, event);
    };

    it('opens on a click on the shape', () => {
        show({ ...flowNodeOf(), type: 'scheduler', at: '2026-09-03T22:00' }, idle);
        fireEvent.click(screen.getByTestId('flow-node-card-kind'));
        expect(onOpen).toHaveBeenCalled();
        expect(onPlay).not.toHaveBeenCalled();
    });

    it('opens the node from the shape with the keyboard', () => {
        show({ ...flowNodeOf(), type: 'scheduler', at: '2026-09-03T22:00' }, idle);
        fireEvent.keyDown(screen.getByTestId('flow-node-card'), { key: 'Enter' });
        expect(onOpen).toHaveBeenCalled();
        expect(onPlay).not.toHaveBeenCalled();
    });

    it('starts a move from a press on the shape, and opens on its release', () => {
        const dragDown = vi.fn();
        render(
            <FlowNodeCard
                flowNode={{ ...flowNodeOf(), type: 'scheduler', at: '2026-09-03T22:00' }}
                next={null}
                chain={chainProps}
                sessions={[]}
                selected={false}
                play={idle}
                menu={menu}
                onOpen={onOpen}
                onMark={onMark}
                onKeyDown={noop}
                cardClass={undefined}
                dragProps={{ ...dragProps, onPointerDown: dragDown }}
            />,
        );
        pressAt(screen.getByTestId('flow-node-card-kind'), 100, 100);
        expect(dragDown).toHaveBeenCalledTimes(1);
        fireEvent.click(screen.getByTestId('flow-node-card'), { clientX: 160, clientY: 140 });
        expect(onPlay).not.toHaveBeenCalled();
        expect(onOpen).toHaveBeenCalled();
    });

    it('opens on a double-click on the shape, as two clicks', () => {
        show({ ...flowNodeOf(), type: 'scheduler', at: '2026-09-03T22:00' }, idle);
        pressAt(screen.getByTestId('flow-node-card-kind'), 100, 100);
        const card = screen.getByTestId('flow-node-card');
        fireEvent.click(card);
        fireEvent.click(card);
        fireEvent.doubleClick(card);
        expect(onOpen).toHaveBeenCalledTimes(2);
    });

    it('still opens on a double-click on the label, as two clicks', () => {
        show({ ...flowNodeOf(), type: 'scheduler', at: '2026-09-03T22:00' }, idle);
        const node = screen.getByTestId('flow-node-card');
        pressAt(node, 100, 200);
        fireEvent.click(node);
        fireEvent.click(node);
        fireEvent.doubleClick(node);
        expect(onOpen).toHaveBeenCalledTimes(2);
    });

    it('rings the shape in the status colour', () => {
        show({ ...flowNodeOf(), type: 'gateway', status: 'done' }, idle);
        expect(screen.getByTestId('flow-node-card')).toHaveClass(styles.symbolDone);
    });

    it('marks a Scheduler naming no datetime as incomplete', () => {
        show({ ...flowNodeOf(), type: 'scheduler' }, null);
        expect(screen.getByTestId('flow-node-card')).toHaveAttribute('data-shape', 'circle');
        expect(screen.getByTestId('flow-node-card-invalid')).toBeTruthy();
        expect(screen.queryByTestId('play-flow-node')).toBeNull();
    });

    it('draws the chain from the knob at the shape’s edge', () => {
        show({ ...flowNodeOf(), type: 'scheduler', at: '2026-09-03T22:00' }, idle);
        expect(screen.getByTestId('flow-node-card-chain').className).toContain(styles.symbolKnob);
    });
});


describe('Scheduler controls', () => {
    it('plays without opening or dragging the Scheduler and keeps its name off the board', () => {
        const onPlay = vi.fn();
        show({ ...flowNodeOf(), type: 'scheduler', duration: '15m' }, { state: 'idle', onPlay });
        expect(screen.getByTestId('flow-node-card')).not.toHaveTextContent('Mine');
        expect(chips()).toEqual(['Wait 15m']);
        fireEvent.click(screen.getByTestId('play-flow-node'));
        expect(onPlay).toHaveBeenCalledOnce();
        expect(onOpen).not.toHaveBeenCalled();
    });
    it('shows the running ring and Stop during a duration wait', () => {
        const onStop = vi.fn();
        show({ ...flowNodeOf(), type: 'scheduler', duration: '15m' }, { state: 'scheduled', onStop });
        expect(screen.getByTestId('flow-node-card')).toHaveClass(styles.symbolPlaying);
        expect(screen.queryByTestId('flow-node-card-state')).toBeNull();
        fireEvent.click(screen.getByTestId('flow-node-card-scheduled'));
        expect(onStop).toHaveBeenCalledOnce();
    });
});

describe('display cards', () => {
    it('renders a note as markdown with no title, tags or status', () => {
        show({ ...newFlowNode(''), type: 'note', title: '', note: 'Hello **board**' }, null, null, null);
        expect(screen.getByTestId('flow-node-note-card')).toHaveTextContent('Hello **board**');
        expect(screen.queryByTestId('flow-node-card-chip')).toBeNull();
        expect(screen.queryByTestId('flow-node-card-state')).toBeNull();
    });

    it('renders shared workflow values in note Markdown', () => {
        const workflow = { id: 'release', name: 'Release', values: { revision: 'abc123' } };
        show({
            ...newFlowNode(''), type: 'note', workflow: workflow.id,
            note: 'Revision **{{workflow.revision}}** in {{workflow.name}}',
        }, null, null, null, [], { workflow });
        expect(screen.getByTestId('flow-node-note-body')).toHaveTextContent('Revision **abc123** in Release');
    });

    it('shows only a value title and its kind mark', () => {
        show({ ...newFlowNode('Config'), type: 'value', value: { a: 1 } }, null, null, null);
        const card = screen.getByTestId('flow-node-value-card');
        expect(card).toHaveTextContent(/^Config$/);
        expect(within(card).getByRole('img', { name: 'Value' })).toBeInTheDocument();
        expect(screen.queryByTestId('flow-node-value-copy')).toBeNull();
        expect(screen.queryByTestId('flow-node-value-json')).toBeNull();
        fireEvent.click(card);
        expect(onOpen).toHaveBeenCalledOnce();
    });
});

describe('the Convert menu', () => {
    it('hands Ant Design the icon element it spaces from the label', async () => {
        render(
            <FlowNodeCard
                flowNode={{ ...flowNodeOf(), type: 'ai' }}
                next={null}
                chain={null}
                sessions={[]}
                selected={false}
                play={null}
                menu={{ ...menu, onConvertType: noop }}
                onOpen={onOpen}
                onMark={onMark}
                onKeyDown={noop}
                cardClass={undefined}
                dragProps={dragProps}
            />,
        );
        fireEvent.contextMenu(screen.getByTestId('flow-node-card'));
        fireEvent.mouseOver(await screen.findByRole('menuitem', { name: /Convert/ }));
        for (const label of ['Human task', 'Hybrid task']) {
            const item = await screen.findByRole('menuitem', { name: label });
            // Ant Design spaces the label from the icon through the class it adds to the icon element.
            const icon = item.querySelector('.ant-dropdown-menu-item-icon');
            expect(icon, label).not.toBeNull();
            expect(icon!.nextElementSibling, label).toHaveClass('ant-dropdown-menu-title-content');
        }
    });
});
