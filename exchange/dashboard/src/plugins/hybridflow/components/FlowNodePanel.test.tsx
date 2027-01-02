import React from 'react';
import dataTypes from '../../../../../../testdata/hybridflow/data-types.json';
import { describe, it, expect, vi, beforeEach } from 'vitest';
import { act, render, screen, fireEvent, waitFor, within } from 'src/test/render';

/** The node panel edits the selected flow node through one draft. */

const FLOW_NODE_ID = 'flow-node-1';

const flowNode = (title: string, body: string, settings: Record<string, string> = {}) =>
    ({
        id: FLOW_NODE_ID, title, type: settings.agent || settings.model ? 'ai' : 'human', tags: [] as string[], body,
        criteria: [], complexity: null, settings, at: '', status: 'ready', repeatable: false, chat: '', onSuccess: noSuccess(),
    });

const board = await vi.hoisted(async () => {
    const { createBoardMock } = await import('../test/mocks');
    return createBoardMock();
});

const show = vi.hoisted(() => ({ showConversation: vi.fn() }));
const toolBars = vi.hoisted(() => ({ showTab: vi.fn() }));

const config = vi.hoisted(() => ({ chatEnabled: true }));
const worker = vi.hoisted(() => ({
    deleteHarnessConversation: vi.fn().mockResolvedValue(undefined),
    getContainerProfiles: vi.fn().mockResolvedValue([]),
}));

vi.mock('../Hybridflow-ctx', () => ({
    useHybridflow: () => board,
}));
vi.mock('@kiao-dashboard-core', async importOriginal => ({
    ...(await importOriginal<typeof import('@kiao-dashboard-core')>()),
    markdownLinkDrop: [],
    useFileDrop: () => ({ dropping: false, dropProps: {} }),
    RevealInTreeButton: ({ path, 'data-testid': testId }: { path: string | null; 'data-testid'?: string }) =>
        <button type="button" data-testid={testId} disabled={path === null} />,
    useDashboardConfig: () => config,
    useToolBars: () => toolBars,
    useWorkerClient: () => worker,
    useRefreshFileList: () => vi.fn(),
    extractName: (path: string) => path.slice(path.lastIndexOf('/') + 1),
    parentPath: (path: string) => (path.lastIndexOf('/') === 0 ? '/' : path.slice(0, path.lastIndexOf('/'))),
    ConfiguredMarkdown: ({ children }: { children: string }) => <div data-testid="description-preview">{children}</div>,
    VoiceInputButton: ({ value, onChange }: { value?: string; onChange: (next: string) => void }) => (
        <button type="button" data-testid="voice-input" onClick={() => onChange(`${value} dictated`)}>
            Dictate
        </button>
    ),
    Tooltip: (await import('antd')).Tooltip,
}));

const TEST_AGENTS = await vi.hoisted(async () => {
    const { harnessOptions } = await import('src/test/harnesses');
    return [harnessOptions({
        models: [{ value: 'opus', label: 'Opus' }],
        efforts: [{ value: 'high', label: 'High' }],
        permissionModes: [{ value: 'manualLive', label: 'Manual Live' }],
    }), harnessOptions({ value: 'codex', label: 'Codex' })];
});

vi.mock('../useHarnessOptions', () => ({
    useHarnessOptions: () => ({
        harnesses: TEST_AGENTS,
        optionsFor: (agent: string) => TEST_AGENTS.find(one => one.value === agent) ?? TEST_AGENTS[0],
    }),
}));
vi.mock('@kiao-dashboard-kit/capabilities', () => ({
    useTagsUi: () => ({
        TagChips: () => null,
        TagPicker: ({ value, singleLine: _singleLine, ...rest }: { value: string[]; singleLine?: boolean }) => <div {...rest}>{value.join(' ')}</div>,
    }),
}));
const registry = vi.hoisted(() => ({
    registry: [{ id: 'chat-1', title: 'Original', agentVersion: { name: 'Reviewer' } },
        { id: 'chat-2', title: 'Follow-up', agentVersion: { name: 'Reader' } }],
    patch: vi.fn().mockResolvedValue({}), remove: vi.fn().mockResolvedValue(undefined),
}));
vi.mock('../conversations/useChatConversations', () => ({ useConversationRegistry: () => registry }));

vi.mock('../terminals/TerminalSessions', () => ({
    useTerminalSessions: () => ({ sessions: [], open: vi.fn() }),
    TaskTerminals: () => <section aria-label="Terminals">Exit code 7</section>,
}));
vi.mock('../conversations/ChatShow-ctx', () => ({ useShowChat: () => show.showConversation }));


vi.mock('../BoardsCatalog-ctx', () => ({
    useBoardsCatalog: () => ({
        catalog: { boards: [{ slug: 'release', name: 'Release plan' }] },
        subscribe: () => () => undefined,
    }),
}));

vi.mock('../Agents-ctx', () => ({
    useAgents: () => ({
        agents: [
            { id: 'agent-1', name: 'Reviewer', harnesses: ['claude'], published: { harnesses: ['claude'] } },
            { id: 'agent-2', name: 'Runner', harnesses: ['codex'], published: { harnesses: ['codex'] } },
        ],
        loading: false,
        error: null,
    }),
}));

const paste = vi.hoisted(() => ({
    folder: '',
    documentName: '',
    linkFromRoot: false,
    insert: (_snippet: string) => {},
    onPasteCapture: vi.fn(),
}));

vi.mock('@kiao-dashboard-kit/code-editor', () => ({
    CodeMirrorCodeEditor: () => null,
    CodeMirrorJsonEditor: () => null,
}));

vi.mock('@kiao-dashboard-kit/markdown-editor', () => ({
    ImagePasteModal: () => <div data-testid="image-paste-modal" />,
    useLocalMarkdownEditorControls: () => ({ toolbarProps: {}, bodyProps: {} }),
    MarkdownEditorToolbar: () => <div data-testid="markdown-toolbar" />,
    MarkdownEditorBody: ({ imageFolder, value, onChange }: {
        imageFolder: string; value: string; onChange: (value: string) => void;
    }) => <textarea aria-label="Note" data-folder={imageFolder} value={value} onChange={event => onChange(event.target.value)} />,
    useImagePaste: (folder: string, documentName: string, insert: (snippet: string) => void, linkFromRoot = false) => {
        paste.folder = folder;
        paste.documentName = documentName;
        paste.linkFromRoot = linkFromRoot;
        paste.insert = insert;
        return { onPasteCapture: paste.onPasteCapture, modalProps: {} };
    },
}));

import { CentralStackProvider } from '@kiao-dashboard-core';
import { ChatUsageProvider } from '../conversations/ChatUsage-ctx';
import { RunnersProvider } from '../Runners-ctx';
import { FlowNodePanel } from './FlowNodePanel';
import { FlowNodeEditingProvider } from '../FlowNodeEditing-ctx';
import { noSuccess } from '../flowNodeSuccess';
import { FakeHybridflowClient, HybridflowClientProvider } from '../service';
import { readBoardContent } from '../boardContent';
import styles from '../Hybridflow.module.css';

const Faces: React.FC = () => (
    <CentralStackProvider>
        <FlowNodeEditingProvider>
            <FlowNodePanel />
        </FlowNodeEditingProvider>
    </CentralStackProvider>
);

const openOptions = () => fireEvent.click(screen.getByRole('tab', { name: 'Options' }));
const openSpec = () => fireEvent.click(screen.getByRole('tab', { name: 'Spec' }));
const renderOptions = (ui = <Faces />) => {
    const view = render(ui);
    openOptions();
    return view;
};

/** The panel's description box. */
const panelSource = () => within(screen.getByTestId('flow-node-panel')).getByTestId('panel-source');

/** Opens the panel's model select and takes the option named. */
const choose = (label: string, option: string) => {
    openOptions();
    if (label === 'Agent') {
        fireEvent.click(screen.getByRole('button', { name: 'Agent' }));
        fireEvent.click(screen.getByRole('button', { name: new RegExp(`^${option} · `) }));
        return;
    }
    fireEvent.mouseDown(screen.getByRole('combobox', { name: label }));
    fireEvent.click(screen.getByText(option, { selector: '.ant-select-item-option-content' }));
};

/** Points the panel at a flow node of a board holding it and the others. */
const showing = (held: ReturnType<typeof flowNode>, ...others: ReturnType<typeof flowNode>[]) => {
    board.content = { flowNodes: [held, ...others], workflows: [] };
    board.selectedFlowNode = { flowNode: held, index: 0 };
};

/** A second flow node, which a chain may name wherever it sits. */
const other = (id: string, title: string) => ({ ...flowNode(title, ''), id });

beforeEach(() => {
    vi.clearAllMocks();
    config.chatEnabled = true;
    board.openingId = 1;
    board.titleCaret = null;
    // The board applies the edit locally before the debounced service write.
    board.editFlowNodeBody.mockImplementation((id: string, body: string) => {
        const node = board.selectedFlowNode?.flowNode;
        if (node?.id === id) node.body = body;
    });
    showing(flowNode('Write the plan', 'lead'));
});

it('keeps local start events available and retries a failed cross-board search', async () => {
    const service = new FakeHybridflowClient(readBoardContent({ flowNodes: [
        { id: 'remote', type: 'start', title: 'Publish' },
    ] }), 'release');
    vi.spyOn(service, 'startEvents').mockRejectedValueOnce(new Error('Offline'));
    const task = { ...flowNode('Call', ''), type: 'call', call: { startId: 'local' } };
    showing(task, { ...other('local', 'Check'), type: 'start' });
    render(<HybridflowClientProvider client={service.asClient()}><Faces /></HybridflowClientProvider>);
    const settings = within(screen.getByRole('group', { name: 'Call settings' }));
    expect(await settings.findByRole('alert')).toHaveTextContent('Could not load start events');
    expect(settings.getByText('This board / Check')).toBeVisible();
    fireEvent.click(settings.getByRole('button', { name: 'Retry' }));
    await waitFor(() => expect(settings.queryByRole('alert')).toBeNull());
    fireEvent.mouseDown(settings.getByRole('combobox', { name: 'Start event' }));
    expect(await screen.findByText('Release plan / Publish')).toBeVisible();
});

it('selects a local or remote start event and keeps the other Call settings on edit', async () => {
    const service = new FakeHybridflowClient(readBoardContent({ flowNodes: [
        { id: 'remote', type: 'start', title: 'Publish' },
    ] }), 'release');
    const local = { ...other('local', 'Check'), type: 'start' };
    const task = { ...flowNode('Call', 'hello'), type: 'call' };
    showing(task, local);
    const view = () => <HybridflowClientProvider client={service.asClient()}><Faces /></HybridflowClientProvider>;
    const mounted = render(view());
    const event = screen.getByRole('combobox', { name: 'Start event' });
    expect(event).toHaveAttribute('aria-required', 'true');
    const wait = screen.getByRole('checkbox', { name: 'Wait for the called chain' });
    expect(wait).not.toBeChecked();
    expect(panelSource()).toHaveValue('hello');
    fireEvent.mouseDown(event);
    expect(await screen.findByText('This board / Check')).toBeVisible();
    fireEvent.click(await screen.findByText('Release plan / Publish'));
    expect(board.editFlowNode).toHaveBeenLastCalledWith(FLOW_NODE_ID, { call: { startId: 'remote' } });
    const call = { startId: 'remote', value: 'input' };
    showing({ ...task, call } as typeof task, local);
    mounted.rerender(view());
    fireEvent.click(wait);
    expect(board.editFlowNode).toHaveBeenLastCalledWith(FLOW_NODE_ID, { call: { ...call, wait: true } });
    fireEvent.mouseDown(screen.getByRole('combobox', { name: 'Value to pass' }));
    fireEvent.click(screen.getByText('Task description', { selector: '.ant-select-item-option-content' }));
    expect(board.editFlowNode).toHaveBeenLastCalledWith(FLOW_NODE_ID, { call: { ...call, value: 'description' } });
});

it.each(['start', 'scheduler', 'system-script'])('assigns and clears the runner of a %s', async type => {
    const service = new FakeHybridflowClient(readBoardContent({ flowNodes: [] }), 'relay');
    service.runnersList = [{ id: 'server', name: 'Server', revision: 1, createdAt: '', updatedAt: '' }];
    const node = { ...flowNode('Run', ''), type };
    showing(node);
    const view = () => <HybridflowClientProvider client={service.asClient()}><RunnersProvider><Faces /></RunnersProvider></HybridflowClientProvider>;
    const mounted = render(view());
    const select = screen.getByRole('combobox', { name: 'Runner' });
    expect(screen.getByText('Current runner')).toBeVisible();
    fireEvent.mouseDown(select);
    fireEvent.click(await screen.findByText('Server', { selector: '.ant-select-item-option-content' }));
    expect(board.editFlowNode).toHaveBeenLastCalledWith(FLOW_NODE_ID, { settings: { runner: 'server' } });
    showing({ ...node, settings: { runner: 'server' } });
    mounted.rerender(view());
    const field = screen.getByTestId('flow-node-runner');
    expect(field).toHaveTextContent('Server');
    fireEvent.click(field.querySelector('.ant-select-clear')!);
    expect(board.editFlowNode).toHaveBeenLastCalledWith(FLOW_NODE_ID, { settings: {} });
});

it('enables Kiao Ready from its initial unchecked state and disables it after completion', () => {
    const event = { ...flowNode('', ''), type: 'kiao-ready' };
    showing(event);
    const view = render(<Faces />);
    expect(screen.getByRole('combobox', { name: 'Runner' })).toBeEnabled();
    expect(screen.getByText('All runners')).toBeInTheDocument();
    const checkbox = () => screen.getByRole('checkbox', { name: 'Enable Kiao Ready' });
    expect(checkbox()).not.toBeChecked();
    fireEvent.click(checkbox());
    expect(board.editFlowNode).toHaveBeenCalledWith(FLOW_NODE_ID, { enabled: true });

    const completed = { ...event, enabled: true, status: 'done' };
    showing(completed);
    view.rerender(<Faces />);
    expect(checkbox()).toBeChecked();
    fireEvent.click(checkbox());
    expect(board.editFlowNode).toHaveBeenLastCalledWith(FLOW_NODE_ID, { enabled: false });
});

describe('AI task editing by status', () => {
    const task = (status: string, type = 'ai') => ({
        ...flowNode('Write the plan', 'Original description', {
            agent: 'agent-1', effort: 'high', permission: 'manualLive', folder: '/',
        }),
        type, status, outputType: 'schema-1',
        criteria: [{ id: 'criterion-1', text: 'It holds' }],
    } as any);

    const expectLocked = (face: HTMLElement) => {
        const ui = within(face);
        openOptions();
        expect(ui.getByRole('button', { name: 'Agent' })).toBeDisabled();
        for (const label of ['Effort', 'Permission mode', 'Transition mode', 'On success']) {
            expect(ui.getByRole('combobox', { name: label })).toBeDisabled();
        }
        expect(ui.getByTestId('flow-node-compact')).toBeDisabled();
        expect(ui.getByRole('switch', { name: 'Multi-part template' })).toBeDisabled();
        expect(ui.getByRole('button', { name: 'Status' })).not.toBeDisabled();
        openSpec();
        expect(ui.getByRole('combobox', { name: 'Input type' })).toBeDisabled();
        expect(ui.getByRole('combobox', { name: 'Output type' })).toBeDisabled();
        expect(ui.getByLabelText('Task folder')).toHaveAttribute('readonly');
        expect(ui.getByLabelText('Success criterion')).toHaveAttribute('readonly');
        expect(ui.getByTestId('description-preview')).toHaveTextContent('Original description');
        expect(ui.queryByRole('button', { name: 'Add success criterion' })).toBeNull();
        expect(ui.queryByRole('button', { name: 'Remove success criterion' })).toBeNull();
    };

    it.each(['blocked', 'running', 'waiting-refresh', 'interrupted', 'done', 'error'])(
        'locks task inputs in the panel for %s', status => {
            showing(task(status));
            render(<Faces />);
            expectLocked(screen.getByTestId('flow-node-panel'));
            expect(screen.queryByTestId('panel-source')).toBeNull();
            fireEvent.keyDown(screen.getByLabelText('Success criterion'), { key: 'Enter' });
            fireEvent.change(screen.getByLabelText('Success criterion'), { target: { value: 'Changed' } });
            fireEvent.change(screen.getByLabelText('Task folder'), { target: { value: '/changed' } });
            expect(board.editFlowNode).not.toHaveBeenCalled();
        },
    );

    it.each(['draft', 'ready'])('unlocks the panel when the task becomes %s', status => {
        showing(task('running'));
        const { rerender } = render(<Faces />);
        showing(task(status));
        rerender(<Faces />);
        const ui = within(screen.getByTestId('flow-node-panel'));
        openOptions();
        expect(ui.getByRole('button', { name: 'Agent' })).not.toBeDisabled();
        openSpec();
        expect(ui.getByRole('combobox', { name: 'Output type' })).not.toBeDisabled();
        expect(ui.getByRole('switch', { name: 'Multi-part template' })).toBeEnabled();
        expect(ui.getByLabelText('Task folder')).not.toHaveAttribute('readonly');
        expect(ui.getByLabelText('Success criterion')).not.toHaveAttribute('readonly');
        expect(ui.getByRole('button', { name: 'Add success criterion' })).toBeInTheDocument();
        fireEvent.change(panelSource(), { target: { value: 'Updated description' } });
        expect(board.editFlowNodeBody).toHaveBeenCalledWith(FLOW_NODE_ID, 'Updated description');
    });

    it('locks the panel when a task starts', () => {
        showing(task('ready'));
        const { rerender } = render(<Faces />);
        showing(task('running'));
        rerender(<Faces />);
        expectLocked(screen.getByTestId('flow-node-panel'));
    });

    it('locks task text and output schema when chat is unavailable', () => {
        config.chatEnabled = false;
        showing(task('done'));
        render(<Faces />);
        expect(screen.getByRole('combobox', { name: 'Output type' })).toBeDisabled();
        expect(screen.getByTestId('description-preview')).toHaveTextContent('Original description');
        expect(screen.queryByTestId('flow-node-criteria-add')).toBeNull();
    });

    it('keeps Human tasks editable after completion', () => {
        showing(task('done', 'human'));
        render(<Faces />);
        expect(panelSource()).toHaveValue('Original description');
        expect(screen.getByTestId('flow-node-criteria-add')).toBeInTheDocument();
        openOptions();
        expect(screen.getByRole('switch', { name: 'Multi-part template' })).toBeEnabled();
    });
});

describe('FlowNodePanel — which flow node it is showing', () => {
    it('shows the title and the body as the two fields they are', () => {
        render(<Faces />);
        expect(screen.getByTestId('flow-node-title')).toHaveValue('Write the plan');
        expect(panelSource()).toHaveValue('lead');
    });


    it('takes the title focus asked for the flow node it is showing', () => {
        board.titleCaret = FLOW_NODE_ID;
        render(<Faces />);
        expect(screen.getByTestId('flow-node-title')).toHaveFocus();
        expect(board.takeTitleCaret).toHaveBeenCalled();
    });

    it('leaves a title focus asked for another flow node alone', () => {
        board.titleCaret = 'another-flow-node';
        render(<Faces />);
        expect(screen.getByTestId('flow-node-title')).not.toHaveFocus();
        expect(board.takeTitleCaret).not.toHaveBeenCalled();
    });


    it('draws no description for a flow node without a task', () => {
        showing({ ...flowNode('And off', 'lead'), type: 'shutdown' } as any);
        render(<Faces />);
        expect(screen.getByTestId('flow-node-title')).toHaveValue('And off');
        expect(within(screen.getByTestId('flow-node-panel')).queryByTestId('panel-source'))
            .not.toBeInTheDocument();
    });

    it('draws the description on both kinds of task', () => {
        for (const type of ['ai', 'human'] as const) {
            showing({ ...flowNode('Write the plan', 'lead'), type } as any);
            const view = render(<Faces />);
            expect(panelSource()).toHaveValue('lead');
            view.unmount();
        }
    });

    it('says so when there is no flow node open', () => {
        board.selectedFlowNode = null;
        render(<Faces />);
        expect(screen.getByText('Select a node on the board to edit it.')).toBeInTheDocument();
    });

    it('follows a flow node opened while another was open', () => {
        const { rerender } = render(<Faces />);
        expect(panelSource()).toHaveValue('lead');

        showing({
            id: 'flow-node-2', title: 'Ship it', type: 'human', tags: [], body: '', criteria: [], complexity: null,
            settings: {}, at: '', status: 'ready', repeatable: false, chat: '', onSuccess: noSuccess(),
        });
        board.openingId += 1;
        rerender(<Faces />);

        expect(screen.getByTestId('flow-node-title')).toHaveValue('Ship it');
        expect(panelSource()).toHaveValue('');
    });

    it('stays put when the board hands back what the panel just wrote', () => {
        const { rerender } = render(<Faces />);

        fireEvent.change(panelSource(), { target: { value: 'lead\n\nmore' } });
        showing(flowNode('Write the plan', 'lead\n\nmore'));
        rerender(<Faces />);

        expect(panelSource()).toHaveValue('lead\n\nmore');
        expect(board.editFlowNodeBody).toHaveBeenCalledTimes(1);
    });

    it('keeps the insertion point when only the title changes during typing', () => {
        const { rerender } = render(<Faces />);
        const source = panelSource() as HTMLTextAreaElement;
        act(() => source.focus());
        fireEvent.change(source, { target: { value: 'leXad', selectionStart: 3, selectionEnd: 3 } });

        showing({ ...board.selectedFlowNode.flowNode, title: 'New title' });
        rerender(<Faces />);
        expect(source).toHaveValue('leXad');
        expect(source.selectionStart).toBe(3);

        showing(flowNode('New title', 'Revised description'));
        rerender(<Faces />);
        expect(source).toHaveValue('Revised description');
    });

    it('takes a mark made on the flow node it is open on', () => {
        const { rerender } = render(<Faces />);

        showing({ ...flowNode('Write the plan', 'lead'), status: 'done', chat: 'chat-1' });
        rerender(<Faces />);

        expect(panelSource()).toHaveValue('lead');
    });

    it('takes a title written into the open flow node from elsewhere', () => {
        const { rerender } = render(<Faces />);

        showing(flowNode('Renamed by a turn', 'lead'));
        rerender(<Faces />);

        expect(screen.getByTestId('flow-node-title')).toHaveValue('Renamed by a turn');
    });
});

describe('task views', () => {
    let service: FakeHybridflowClient;
    const face = () => (
        <HybridflowClientProvider client={service.asClient()}>
            <Faces />
        </HybridflowClientProvider>
    );
    const show = async () => {
        const view = render(face());
        await act(async () => {});
        return view;
    };

    beforeEach(() => {
        service = new FakeHybridflowClient(readBoardContent({ flowNodes: [] }));
        service.usageTotalsByFlowNode[FLOW_NODE_ID] = {
            reports: 2, inputTokens: 12400, outputTokens: 3100,
            cacheReadTokens: 8000, cacheWriteTokens: 1200, reasoningTokens: 500,
            costUsdMicros: 1_230_000,
        };
    });

    it('shows consumption and stored result in Result while keeping the Spec draft mounted', async () => {
        showing({ ...flowNode('Write the plan', 'lead', { agent: 'agent-1' }), output: { message: 'Done' } } as any);
        await show();
        const source = panelSource();
        expect(screen.getByRole('tab', { name: 'Spec' })).toHaveAttribute('aria-selected', 'true');
        expect(screen.queryByTestId('flow-node-result')).toBeNull();
        expect(service.calls).not.toContain(`flowNodeUsageTotals major ${FLOW_NODE_ID}`);
        fireEvent.change(source, { target: { value: 'Draft in progress' } });

        fireEvent.click(screen.getByRole('tab', { name: 'Result' }));
        expect(await screen.findByTestId('flow-node-costs')).toHaveTextContent('$1.23 · 12.4K in / 3.1K out');
        expect(screen.getByTestId('flow-node-result')).toHaveTextContent('"message": "Done"');
        expect(source).toBeInTheDocument();
        expect(source.closest('[role="tabpanel"]')).toHaveAttribute('aria-hidden', 'true');
        expect(screen.getByTestId('archive-flow-node')).toBeVisible();
        expect(screen.queryByRole('button', { name: 'Delete node' })).toBeNull();

        openSpec();
        expect(panelSource()).toBe(source);
        expect(source).toBeVisible();
        expect(source).toHaveValue('Draft in progress');
        expect(screen.queryByTestId('flow-node-result')).toBeNull();
    });

    it('refreshes consumption when Result is reopened', async () => {
        showing(flowNode('Write the plan', 'lead', { agent: 'agent-1' }));
        await show();
        fireEvent.click(screen.getByRole('tab', { name: 'Result' }));
        await screen.findByTestId('flow-node-costs');
        openSpec();
        service.usageTotalsByFlowNode[FLOW_NODE_ID].costUsdMicros = 2_000_000;
        fireEvent.click(screen.getByRole('tab', { name: 'Result' }));
        expect(await screen.findByTestId('flow-node-costs')).toHaveTextContent('$2.00');
        expect(service.calls.filter(call => call === `flowNodeUsageTotals major ${FLOW_NODE_ID}`)).toHaveLength(2);
    });

    it('returns to Spec when another task is selected', async () => {
        const view = await show();
        fireEvent.click(screen.getByRole('tab', { name: 'Result' }));
        showing(other('another-task', 'Next task'));
        view.rerender(face());
        await act(async () => {});
        expect(screen.getByRole('tab', { name: 'Spec' })).toHaveAttribute('aria-selected', 'true');
        expect(screen.getByTestId('flow-node-title')).toHaveValue('Next task');
        expect(panelSource()).toBeVisible();
    });

    it.each([null, false, 0, 'Done', { message: 'Done' }])('shows Human output %j without reading consumption', async output => {
        showing({ ...flowNode('Review it', 'lead'), output } as any);
        await show();
        fireEvent.click(screen.getByRole('tab', { name: 'Result' }));
        expect(screen.getByTestId('flow-node-result').querySelector('pre')?.textContent)
            .toBe(JSON.stringify(output, null, 2));
        expect(service.calls.some(call => call.startsWith('flowNodeUsageTotals'))).toBe(false);
    });

    it('shows an empty state before a task has a result', async () => {
        await show();
        fireEvent.click(screen.getByRole('tab', { name: 'Result' }));
        expect(screen.getByText('No result yet.')).toBeVisible();
    });

    it('keeps the typed script result visible alongside its terminal history', async () => {
        showing({ ...flowNode('Check', ''), type: 'system-script', outputType: 'schema',
            output: { exitCode: 7, message: 'Review' }, status: 'done' } as any);
        await show();
        fireEvent.click(screen.getByRole('tab', { name: 'Result' }));
        expect(screen.getByTestId('flow-node-result')).toBeVisible();
        expect(screen.getByRole('region', { name: 'Terminals' })).toHaveTextContent('Exit code 7');
        expect(screen.getByRole('button', { name: 'JSON' })).toBeVisible();
    });

    it('shows the exit code of an untyped script when terminals are unavailable', async () => {
        config.chatEnabled = false;
        showing({ ...flowNode('Check', ''), type: 'system-script', output: { exitCode: 12 }, status: 'done' } as any);
        await show();
        fireEvent.click(screen.getByRole('tab', { name: 'Result' }));
        expect(screen.getByText('Exit code 12')).toBeVisible();
        expect(screen.queryByTestId('flow-node-result')).toBeNull();
    });

    it('shows the result on a completed AI task when chat is unavailable', async () => {
        config.chatEnabled = false;
        showing({ ...flowNode('Write the plan', 'lead', { agent: 'agent-1' }), status: 'done', output: 'Done' } as any);
        await show();
        expect(screen.getByRole('combobox', { name: 'Output type' })).toBeDisabled();
        fireEvent.click(screen.getByRole('tab', { name: 'Result' }));
        expect(await screen.findByTestId('flow-node-costs')).toBeVisible();
        expect(screen.getByTestId('flow-node-result')).toHaveTextContent('"Done"');
    });

    it.each(['shutdown', 'scheduler', 'gateway', 'note', 'value', 'role'])('opens the audit log of a %s node', async type => {
        showing({ ...flowNode('A node', ''), type });
        await show();
        expect(screen.getByRole('tab', { name: 'Spec' })).toHaveAttribute('aria-selected', 'true');
        expect(service.calls).not.toContain(`flowNodeAuditLog ${FLOW_NODE_ID}`);
        fireEvent.click(screen.getByRole('tab', { name: 'Audit log' }));
        const audit = screen.getByRole('tabpanel', { name: 'Audit log' });
        expect(await within(audit).findByText('No status changes recorded.')).toBeVisible();
    });

    it('refreshes the open audit log when the node revision changes', async () => {
        const task = { ...flowNode('Review', ''), revision: 1 };
        showing(task);
        const view = await show();
        fireEvent.click(screen.getByRole('tab', { name: 'Audit log' }));
        const audit = within(screen.getByRole('tabpanel', { name: 'Audit log' }));
        expect(await audit.findByText('No status changes recorded.')).toBeVisible();

        const log = '2027-01-01T09:00:02.000000Z running → ready\n2027-01-01T09:00:00.000000Z ready → running';
        service.auditLogsByFlowNode[FLOW_NODE_ID] = log;
        const updatedTask = { ...task, revision: 3 };
        showing(updatedTask);
        view.rerender(face());
        const text = await audit.findByText(/running → ready/);
        expect(text.textContent?.split('\n')).toEqual([
            expect.stringMatching(/ running → ready$/),
            expect.stringMatching(/ ready → running$/),
        ]);
        expect(text.textContent).not.toContain('2027-01-01T');
        expect(text).toBeVisible();
        expect(service.calls.filter(call => call === `flowNodeAuditLog ${FLOW_NODE_ID}`)).toHaveLength(2);
    });

    it('can retry an unavailable audit log', async () => {
        vi.spyOn(service, 'flowNodeAuditLog').mockRejectedValueOnce(new Error('Offline'));
        await show();
        fireEvent.click(screen.getByRole('tab', { name: 'Audit log' }));
        expect(await screen.findByRole('alert')).toHaveTextContent('Could not read the audit log.');
        fireEvent.click(screen.getByRole('button', { name: 'Try again' }));
        expect(await screen.findByText('No status changes recorded.')).toBeVisible();
    });
});

describe('Flow node data types', () => {
    it.each(dataTypes)('offers the supported directions on $type', ({ type, input, output }) => {
        showing({ ...flowNode('A node', ''), type });
        render(<ChatUsageProvider><Faces /></ChatUsageProvider>);
        expect(!!screen.queryByRole('combobox', { name: 'Input type' })).toBe(input);
        expect(!!screen.queryByRole('combobox', { name: 'Output type' })).toBe(output);
    });

    it.each(['Input', 'Output'])('sets both types with one %s selection on a gateway', async direction => {
        const service = new FakeHybridflowClient(readBoardContent({ flowNodes: [
            { id: 'answer', title: 'Answer', type: 'value', valueType: 'json-schema' },
        ] }));
        showing({ ...flowNode('Choose', ''), type: 'exclusive-gateway' });
        render(<HybridflowClientProvider client={service.asClient()}><Faces /></HybridflowClientProvider>);
        fireEvent.mouseDown(screen.getByRole('combobox', { name: direction + ' type' }));
        fireEvent.click(await screen.findByText('board / Answer', { selector: '.ant-select-item-option-content' }));
        expect(board.editFlowNode).toHaveBeenCalledExactlyOnceWith(FLOW_NODE_ID, { inputType: 'answer', outputType: 'answer' });
    });
});

describe('FlowNodePanel — writing the flow node', () => {
    it('writes the title on its own', () => {
        render(<Faces />);
        fireEvent.change(screen.getByTestId('flow-node-title'), { target: { value: 'Renamed' } });
        expect(board.editFlowNode).toHaveBeenCalledWith(FLOW_NODE_ID, { title: 'Renamed' });
    });

    it('writes the body on its own', () => {
        render(<Faces />);
        fireEvent.change(panelSource(), { target: { value: 'new body' } });
        expect(board.editFlowNodeBody).toHaveBeenCalledWith(FLOW_NODE_ID, 'new body');
    });

    it('writes a dictated description onto the flow node', () => {
        render(<Faces />);
        fireEvent.click(screen.getByTestId('voice-input'));
        expect(board.editFlowNodeBody).toHaveBeenCalledWith(FLOW_NODE_ID, 'lead dictated');
    });

    it('leaves a heading in the body exactly as it is typed', () => {
        render(<Faces />);
        fireEvent.change(panelSource(), { target: { value: '# Steps\n\n## Later' } });
        expect(board.editFlowNodeBody).toHaveBeenCalledWith(FLOW_NODE_ID, '# Steps\n\n## Later');
    });

    it('writes the agent picked onto the flow node', () => {
        showing(flowNode('Write the plan', 'lead', { agent: 'agent-1', effort: 'high' }));
        render(<Faces />);

        choose('Agent', 'Runner');

        expect(board.editFlowNode).toHaveBeenCalledWith(FLOW_NODE_ID, {
            settings: { agent: 'agent-2', harness: 'codex', effort: 'low' },
        });
    });

    it('writes the other three settings without touching the body', () => {
        showing(flowNode('Write the plan', 'lead', { model: 'opus' }));
        render(<Faces />);

        fireEvent.change(screen.getByLabelText('Task folder'), { target: { value: 'exchange' } });

        expect(board.editFlowNode).toHaveBeenCalledWith(FLOW_NODE_ID, { settings: { model: 'opus', folder: '/exchange' } });
        expect(panelSource()).toHaveValue('lead');
    });

    describe('the crosshair at the end of the folder box', () => {
        const crosshair = () => screen.getAllByTestId('flow-node-folder-locate')[0];

        it('points at the folder the flow node names', () => {
            showing(flowNode('Write the plan', 'lead', { model: 'opus', folder: 'exchange/dashboard' }));
            render(<Faces />);

            expect(crosshair()).toBeEnabled();
        });

        it('is dark on a flow node whose folder has not been filled in', () => {
            showing(flowNode('Write the plan', 'lead', { model: 'opus' }));
            render(<Faces />);

            expect(crosshair()).toBeDisabled();
        });

        it('resolves an input-based folder without changing the saved reference', () => {
            const folder = '{{input.folder}}';
            const task = flowNode('Review', '', { folder });
            const predecessor = {
                ...other('previous', 'Prepare'), status: 'done', output: { folder: '/exchange' },
                onSuccess: { ...noSuccess(), flowNode: task.id },
            };
            showing(task, predecessor);
            render(<Faces />);
            expect(screen.getByLabelText('Task folder')).toHaveValue(folder);
            expect(crosshair()).toBeEnabled();
            const reference = '{{workflow.folder}}';
            fireEvent.change(screen.getByLabelText('Task folder'), { target: { value: reference } });
            expect(board.editFlowNode).toHaveBeenCalledWith(FLOW_NODE_ID, { settings: { folder: reference } });
        });
    });
});

/** A screenshot is half of what a flow node about a screen is, and it is pasted into whichever box is. */
describe('FlowNodePanel — the image pasted into a flow node', () => {
    it('takes the paste on the body editor', () => {
        render(<Faces />);
        fireEvent.paste(panelSource());
        expect(paste.onPasteCapture).toHaveBeenCalled();
    });

    it.each(['ai', 'human'])('defaults pasted %s task images to tmp and links them from the DCMS root', type => {
        showing({ ...flowNode('Write the plan', 'lead'), type });
        render(<Faces />);
        expect(paste.folder).toBe('tmp');
        expect(paste.documentName).toBe('major');
        expect(paste.linkFromRoot).toBe(true);
    });

    it('edits a board note with the Markdown toolbar and defaults its images to the board folder', () => {
        showing({ ...flowNode('Board note', ''), type: 'note' });
        render(<Faces />);
        expect(screen.getByTestId('markdown-toolbar')).toBeVisible();
        const note = screen.getByRole('textbox', { name: 'Note' });
        expect(note).toHaveAttribute('data-folder', 'boards/major');
        fireEvent.change(note, { target: { value: '**Plan**' } });
        expect(board.editFlowNode).toHaveBeenCalledWith(FLOW_NODE_ID, { note: '**Plan**' });
    });

    it('writes the link at the caret of the description', () => {
        showing(flowNode('Write the plan', 'Look at this.'));
        render(<Faces />);

        const box = panelSource() as HTMLTextAreaElement;
        box.setSelectionRange(13, 13);
        act(() => paste.insert('![shot.png](/tmp/shot.png)'));

        expect(box).toHaveValue('Look at this.\n\n![shot.png](/tmp/shot.png)');
    });

    it('does not double a line break already there', () => {
        showing(flowNode('Write the plan', 'Look at this.\n'));
        render(<Faces />);

        const box = panelSource() as HTMLTextAreaElement;
        box.setSelectionRange(14, 14);
        act(() => paste.insert('![shot.png](/tmp/shot.png)'));

        expect(box).toHaveValue('Look at this.\n\n![shot.png](/tmp/shot.png)');
    });

    it('makes the link the whole body of a flow node with nothing in it yet', () => {
        showing(flowNode('Write the plan', ''));
        render(<Faces />);

        act(() => paste.insert('![shot.png](/tmp/shot.png)'));

        expect(board.editFlowNodeBody).toHaveBeenCalledWith(FLOW_NODE_ID, '![shot.png](/tmp/shot.png)');
    });
});

describe('FlowNodePanel — what comes after the flow node', () => {
    beforeEach(() => {
        showing(flowNode('Write the plan', 'lead', { model: 'opus' }), other('flow-node-2', 'Ship it'));
    });

    it('offers the board’s other flow nodes, and not the flow node itself', () => {
        renderOptions();
        fireEvent.mouseDown(screen.getByRole('combobox', { name: 'On success' }));

        expect(screen.getByText('Ship it', { selector: '.ant-select-item-option-content' })).toBeInTheDocument();
        expect(screen.queryByText('Write the plan', { selector: '.ant-select-item-option-content' })).toBeNull();
    });

    it('writes the flow node it names onto the flow node', () => {
        renderOptions();
        choose('On success', 'Ship it');
        expect(board.editFlowNode).toHaveBeenCalledWith(FLOW_NODE_ID, {
            onSuccess: { flowNode: 'flow-node-2', flowNodes: [], mode: 'end', compact: false },
        });
    });

    // Nothing next is what a flow node says by saying nothing — and only that: what becomes of the chat
    it('takes the id out when it goes back to nothing next, and leaves the rest', () => {
        showing(
            {
                ...flowNode('Write the plan', 'lead', { model: 'opus' }),
                onSuccess: { flowNode: 'flow-node-2', flowNodes: [], mode: 'continue', compact: true },
            },
            other('flow-node-2', 'Ship it'),
        );
        renderOptions();
        choose('On success', 'Nothing next');
        expect(board.editFlowNode).toHaveBeenCalledWith(FLOW_NODE_ID, {
            onSuccess: { flowNode: '', flowNodes: [], mode: 'continue', compact: true },
        });
    });

    it.each([
        ['Continue', 'continue', 'end'],
        ['End conversation', 'end', 'continue'],
    ] as const)('writes %s as the transition mode', (label, value, before) => {
        showing(
            {
                ...flowNode('Write the plan', 'lead', { model: 'opus' }),
                onSuccess: { flowNode: 'flow-node-2', flowNodes: [], mode: before, compact: false },
            },
            other('flow-node-2', 'Ship it'),
        );
        renderOptions();
        choose('Transition mode', label);
        expect(board.editFlowNode).toHaveBeenCalledWith(FLOW_NODE_ID, {
            onSuccess: { flowNode: 'flow-node-2', flowNodes: [], mode: value, compact: false },
        });
    });

    // The compaction is a box of its own because it answers its own question: an AI task may shorten
    it('writes the compaction beside whatever the mode says', () => {
        showing(
            {
                ...flowNode('Write the plan', 'lead', { model: 'opus' }),
                onSuccess: { flowNode: 'flow-node-2', flowNodes: [], mode: 'end', compact: false },
            },
            other('flow-node-2', 'Ship it'),
        );
        renderOptions();
        fireEvent.click(screen.getAllByTestId('flow-node-compact')[0]);
        expect(board.editFlowNode).toHaveBeenCalledWith(FLOW_NODE_ID, {
            onSuccess: { flowNode: 'flow-node-2', flowNodes: [], mode: 'end', compact: true },
        });
    });

    it('asks about the chat while nothing comes next', () => {
        showing(flowNode('Write the plan', 'lead', { model: 'opus' }));
        renderOptions();
        expect(screen.getByRole('combobox', { name: 'Transition mode' })).toBeEnabled();
        choose('Transition mode', 'Continue');
        expect(board.editFlowNode).toHaveBeenCalledWith(FLOW_NODE_ID, {
            onSuccess: { flowNode: '', flowNodes: [], mode: 'continue', compact: false },
        });
    });

    it('asks about the compaction while nothing comes next', () => {
        showing(flowNode('Write the plan', 'lead', { model: 'opus' }));
        renderOptions();
        fireEvent.click(screen.getAllByTestId('flow-node-compact')[0]);
        expect(board.editFlowNode).toHaveBeenCalledWith(FLOW_NODE_ID, {
            onSuccess: { flowNode: '', flowNodes: [], mode: 'end', compact: true },
        });
    });

    it('names the flow node that comes next whoever plays the node', () => {
        showing(flowNode('Write the plan', 'lead'), other('flow-node-2', 'Ship it'));
        renderOptions();

        expect(screen.getByRole('combobox', { name: 'On success' })).toBeEnabled();
        choose('On success', 'Ship it');
        expect(board.editFlowNode).toHaveBeenCalledWith(FLOW_NODE_ID, {
            onSuccess: { flowNode: 'flow-node-2', flowNodes: [], mode: 'end', compact: false },
        });
    });

    it('does not ask the mode of a Human flow node, and asks it the chain all the same', () => {
        showing(flowNode('Write the plan', 'lead'), other('flow-node-2', 'Ship it'));
        renderOptions();
        expect(screen.queryByRole('combobox', { name: 'Transition mode' })).toBeNull();
        expect(screen.queryByRole('combobox', { name: 'On success' })).not.toBeNull();
    });

    // is a plan, not an error — and it is marked where the settings cannot honour it.
    it('marks a mode the settings of an AI flow node cannot honour', () => {
        showing(
            {
                ...flowNode('Write the plan', 'lead', { model: 'opus' }),
                onSuccess: { flowNode: '', flowNodes: [], mode: 'continue', compact: false },
            },
            other('flow-node-2', 'Ship it'),
        );
        renderOptions();
        const box = screen.getByRole('combobox', { name: 'Transition mode' }).closest('.ant-select')!;
        expect(box.className).not.toContain('ant-select-disabled');
        expect(box.className).toContain('ant-select-status-warning');
    });

    it('leaves the mode that claims nothing unmarked', () => {
        showing(flowNode('Write the plan', 'lead', { model: 'opus' }), other('flow-node-2', 'Ship it'));
        renderOptions();
        expect(screen.getByRole('combobox', { name: 'Transition mode' }).closest('.ant-select')!.className)
            .not.toContain('ant-select-status-warning');
    });

    // other direction: it is marked where the settings cannot honour it.
    it('marks a compaction the settings of an AI flow node cannot honour', () => {
        showing(
            {
                ...flowNode('Write the plan', 'lead', { model: 'opus' }),
                onSuccess: { flowNode: '', flowNodes: [], mode: 'end', compact: true },
            },
            other('flow-node-2', 'Ship it'),
        );
        renderOptions();
        expect(screen.getAllByTestId('flow-node-compact')[0].closest('label')!.className)
            .toContain(styles.metaCheckBroken);
    });

    it('is not offered at all where Claude is off', () => {
        config.chatEnabled = false;
        renderOptions();
        expect(screen.queryByTestId('flow-node-success')).toBeNull();
    });
});

describe('FlowNodePanel — the tags the flow node is filed under', () => {
    const picker = () => screen.getAllByTestId('flow-node-tags')[0];

    it('shows the words the flow node carries', () => {
        showing({ ...flowNode('Write the plan', 'lead'), tags: ['bug'] });
        renderOptions();
        expect(picker()).toHaveTextContent('bug');
    });

    it('is asked of every flow node, Claude’s or not', () => {
        config.chatEnabled = false;
        renderOptions();
        expect(screen.queryByTestId('flow-node-tags')).not.toBeNull();
    });
});


describe('FlowNodePanel — the state a play writes onto the flow node', () => {
    it('changes status from the tab bar', async () => {
        showing({ ...flowNode('Write the plan', 'lead'), status: 'error' });
        render(<Faces />);

        const button = screen.getByRole('button', { name: 'Status' });
        const archive = screen.getByRole('button', { name: 'Archive node' });
        expect(button).toHaveAttribute('data-status', 'error');
        const header = button.closest(`.${styles.panelHeader}`);
        expect(header).toContainElement(archive);
        expect(button.compareDocumentPosition(archive) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
        expect(button.closest('.ant-tabs-nav')).not.toBeNull();
        fireEvent.click(button);
        const menu = await screen.findByRole('menu');
        await waitFor(() => expect(menu.contains(document.activeElement)).toBe(true));
        expect(within(menu).getByRole('menuitem', { name: 'Error' })).toHaveClass('ant-dropdown-menu-item-selected');
        fireEvent.click(within(menu).getByRole('menuitem', { name: 'Ready' }));

        expect(board.setFlowNodeStatus).toHaveBeenCalledWith(FLOW_NODE_ID, 'ready');
        openOptions();
        expect(within(screen.getByRole('tabpanel', { name: 'Options' }))
            .queryByTestId('flow-node-status')).toBeNull();
        expect(screen.getAllByRole('button', { name: 'Status' })).toHaveLength(1);
    });

    it('offers the Human task statuses with a symbol and their card border colour', async () => {
        showing({ ...flowNode('Write the plan', 'lead'), status: 'error' });
        render(<Faces />);

        fireEvent.click(screen.getByRole('button', { name: 'Status' }));
        const menu = await screen.findByRole('menu');
        const items = within(menu).getAllByRole('menuitem');
        expect(items.map(item => {
            const tone = item.querySelector<HTMLElement>(`.${styles.statusTone}`)!;
            expect(within(tone).getByRole('img', { hidden: true })).toBeInTheDocument();
            return [tone.dataset.status, item.textContent];
        })).toEqual([
            ['draft', 'Draft'], ['ready', 'Ready'], ['todo', 'To do'], ['blocked', 'Blocked'],
            ['running', 'In progress'], ['done', 'Done'], ['error', 'Error'],
        ]);
    });

    it.each(['scheduler', 'gateway', 'shutdown', 'call'] as const)('limits the statuses of a %s node', async type => {
        showing({ ...flowNode('A node', ''), type, repeatable: true });
        render(<Faces />);
        const repeatable = screen.getByRole('checkbox', { name: 'Repeatable' });
        expect(repeatable).toBeChecked();
        expect(repeatable).toBeDisabled();
        fireEvent.click(screen.getByRole('button', { name: 'Status' }));
        const menu = await screen.findByRole('menu');
        expect(within(menu).getAllByRole('menuitem').map(item => item.textContent)).toEqual(['Ready', 'In progress', 'Error']);
        fireEvent.click(within(menu).getByRole('menuitem', { name: 'Error' }));
        expect(board.setFlowNodeStatus).toHaveBeenCalledWith(FLOW_NODE_ID, 'error');
    });

    it('offers it whether or not Claude is part of the build', () => {
        config.chatEnabled = false;
        render(<Faces />);
        expect(screen.getByRole('button', { name: 'Status' })).not.toBeDisabled();
    });

    it('offers Forward content before Conversation on a Human task with no primary', () => {
        renderOptions();
        const conversations = within(screen.getByRole('region', { name: 'Task conversations' }));
        expect(conversations.getByRole('table', { name: 'Conversations' })).toHaveTextContent('No conversations yet.');
        const forward = conversations.getByRole('button', { name: 'Forward content' });
        const conversation = conversations.getByRole('button', { name: 'Conversation' });
        expect(forward).toBeVisible();
        expect(conversation).toBeVisible();
        expect(forward.compareDocumentPosition(conversation) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    });

    it('opens either conversation and changes only the selected task link', async () => {
        const service = new FakeHybridflowClient(readBoardContent({}));
        const patch = vi.spyOn(service, 'patchFlowNode');
        const task = { ...flowNode('Review', '', { model: 'opus' }), chat: 'chat-1', secondaryChats: ['chat-2'] };
        showing(task);
        renderOptions(<HybridflowClientProvider client={service.asClient()}><Faces /></HybridflowClientProvider>);
        fireEvent.click(screen.getByRole('button', { name: 'Follow-up' }));
        expect(show.showConversation).toHaveBeenCalledWith('chat-2');
        expect(screen.getByRole('checkbox', { name: 'Primary conversation: Original' })).toBeChecked();

        const secondary = screen.getByRole('checkbox', { name: 'Primary conversation: Follow-up' });
        expect(secondary).not.toBeChecked();
        fireEvent.click(secondary);
        expect(patch).toHaveBeenCalledWith('major', FLOW_NODE_ID, { conversation: { id: 'chat-2', action: 'promote' } });
        await waitFor(() => expect(secondary).toBeEnabled());
        fireEvent.click(screen.getByRole('checkbox', { name: 'Primary conversation: Original' }));
        expect(patch).toHaveBeenCalledWith('major', FLOW_NODE_ID, { conversation: { id: 'chat-1', action: 'demote' } });
        await waitFor(() => expect(secondary).toBeEnabled());
        fireEvent.click(screen.getByRole('button', { name: 'Unlink Follow-up' }));
        expect(patch).toHaveBeenCalledWith('major', FLOW_NODE_ID, { conversation: { id: 'chat-2', action: 'unlink' } });
        expect(registry.remove).not.toHaveBeenCalled();
        await waitFor(() => expect(secondary).toBeEnabled());
    });

    it('hides task conversations when chat is disabled', () => {
        config.chatEnabled = false;
        renderOptions();
        expect(screen.queryByRole('table', { name: 'Conversations' })).toBeNull();
    });
});



