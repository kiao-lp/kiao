import { ResourceClientProvider, ResourceClient } from '../agentic-resources';
import { act, render, screen, fireEvent, waitFor, within } from 'src/test/render';
import { describe, it, expect, beforeEach, vi } from 'vitest';
import { WorkerClient, WorkerClientProvider } from 'kiao-worker';

import { CentralStackProvider, CentralStackView } from '@kiao-dashboard-core';
import { AgentsProvider } from '../Agents-ctx';
import AgenticResourcesPanel from '../agentic-resources/components/AgenticResourcesPanel';
import { FakeHybridflowClient } from '../service';
import { readBoardContent } from '../boardContent';

let service: FakeHybridflowClient;
const diagnoseAgentMCP = vi.fn<WorkerClient['diagnoseAgentMCP']>();
const workerClient = { diagnoseAgentMCP } as unknown as WorkerClient;

const show = () => render(
    <WorkerClientProvider workerClient={workerClient}>
        <ResourceClientProvider client={service as unknown as ResourceClient}>
            <AgentsProvider>
                <CentralStackProvider>
                    <AgenticResourcesPanel />
                    <CentralStackView />
                </CentralStackProvider>
            </AgentsProvider>
        </ResourceClientProvider>
    </WorkerClientProvider>,
);

const agentOf = (name: string, over: Record<string, unknown> = {}) => ({
    id: `agent-${name}`, name, harnesses: ['claude'],
    createdAt: '', updatedAt: '', revision: 1, version: '0.0.0', hasUnpublishedChanges: true, ...over,
});

beforeEach(() => {
    vi.clearAllMocks();
    service = new FakeHybridflowClient(readBoardContent({ flowNodes: [] }));
    diagnoseAgentMCP.mockResolvedValue([]);
});

it('shows the skill label and reveals its published name on the card', async () => {
    Object.assign(service, { agenticResources: async () => [{
        name: 'integration-jira', skillName: 'managed-jira', displayName: 'Jira · Managed access',
        kind: 'skill', publishedVersion: '0.3.0', description: 'Jira access',
    }] });
    show();
    fireEvent.click(screen.getByRole('tab', { name: 'Skills' }));
    const card = await screen.findByTestId('skill-card');
    expect(within(card).getByText('Published v0.3.0')).toBeVisible();
    expect(within(card).queryByText('integration-jira')).not.toBeInTheDocument();
    expect(within(card).queryByText('managed-jira')).not.toBeInTheDocument();
    fireEvent.click(within(card).getByRole('button', { name: 'Jira · Managed access' }));
    expect(within(card).getByLabelText('Package ID')).toHaveTextContent('managed-jira');
});

describe('AgenticResourcesPanel, Agents tab', () => {
    it('opens a delivered agent at its source path without draft or Git actions', async () => {
        const path = 'tools/agents/reviewer';
        const published = { agentId: 'agent-Reviewer', name: 'Reviewer', harnesses: ['claude'], version: '1.0.0',
            publishedAt: '2026-12-01T00:00:00Z', commit: 'a'.repeat(40), instructions: 'Delivered instructions.' };
        service.agentsList = [agentOf('Reviewer', { path, published, project: 'reviewer', version: '1.0.0' })];
        const files = {
            listFiles: async () => [],
            getFileSnapshot: async () => ({ response: new Response('name: reviewer'), revision: '1' }),
        };
        Object.assign(service, {
            files: () => files,
            agenticResource: async () => ({ name: 'reviewer', path, kind: 'agent', entryFile: 'apm.yml', hasManifest: true }),
        });
        show();
        fireEvent.click(await screen.findByRole('button', { name: 'View Reviewer' }));
        expect(await screen.findByText(path)).toBeVisible();
        expect(screen.getByText('Delivered instructions.')).toBeVisible();
        expect(screen.queryByLabelText('Package version')).toBeNull();
        expect(screen.queryByRole('button', { name: /Pull|Repository|Publish v/ })).toBeNull();
        fireEvent.click(screen.getByRole('tab', { name: 'Resources' }));
        expect(await screen.findByDisplayValue('name: reviewer')).toHaveAttribute('readonly');
        expect(screen.queryByRole('button', { name: 'Add resource' })).toBeNull();
    });

    it('publishes the typed draft and retains previous published instructions', async () => {
        service.agentsList = [agentOf('Reviewer', { instructions: 'First instructions.' })];
        show();
        fireEvent.click(await screen.findByTestId('edit-agent'));
        const major = screen.getByRole('button', { name: 'Publish v1.0.0' });
        await waitFor(() => expect(major).toBeEnabled());
        fireEvent.click(major);
        const patch = await screen.findByRole('button', { name: 'Publish v1.0.1' });
        expect(patch).toBeDisabled();
        fireEvent.click(patch);
        expect(service.calls.filter(call => call.startsWith('publishAgent'))).toEqual(['publishAgent agent-Reviewer major']);
        const instructions = screen.getByTestId('agent-instructions');
        fireEvent.change(instructions, { target: { value: 'Draft instructions.' } });
        expect(patch).toBeDisabled();
        fireEvent.blur(instructions);
        await waitFor(() => expect(patch).toBeEnabled());
        fireEvent.change(instructions, { target: { value: 'Second instructions.' } });
        fireEvent.click(patch);
        await waitFor(() => expect(service.agentsList[0].published?.version).toBe('1.0.1'));
        expect(service.agentsList[0].published?.instructions).toBe('Second instructions.');
        expect(service.agentHistory.get('agent-Reviewer')?.[0].instructions).toBe('First instructions.');
        expect(service.calls.filter(call => call.startsWith('publishAgent'))).toEqual([
            'publishAgent agent-Reviewer major', 'publishAgent agent-Reviewer patch',
        ]);
    });

    it('lists the agents the service holds, with what each runs on', async () => {
        service.agentsList = [agentOf('Reviewer'), agentOf('Runner', { harnesses: ['codex'] })];
        show();

        await waitFor(() => expect(screen.getAllByTestId('agent-card')).toHaveLength(2));
        expect(screen.getByText('Reviewer')).toBeTruthy();
        expect(screen.getByText('Runner')).toBeTruthy();
        expect(screen.queryByTestId('agent-name')).toBeNull();
        expect(screen.queryByTestId('agent-instructions')).toBeNull();
    });

    it('reports an empty agent catalogue', async () => {
        show();

        await waitFor(() => expect(screen.getByText(/Add an agent from/)).toBeTruthy());
    });

    it('reports when agentic-resource-manager is unavailable', () => {
        render(
            <CentralStackProvider>
                <AgenticResourcesPanel />
            </CentralStackProvider>,
        );

        expect(screen.getByText('Agentic resource manager unavailable')).toBeTruthy();
        expect(screen.queryByTestId('agent-card')).toBeNull();
    });

    it('keeps the description folded until asked, and never shows the instructions there', async () => {
        service.agentsList = [agentOf('Reviewer', {
            description: 'Review code.', instructions: 'Be concise.',
        })];
        show();
        await waitFor(() => expect(screen.getAllByTestId('agent-card')).toHaveLength(1));

        expect(screen.queryByTestId('agent-description-text')).toBeNull();
        expect(screen.queryByText('agent-Reviewer')).toBeNull();

        const toggle = screen.getByRole('button', { name: 'Reviewer' });
        fireEvent.click(toggle);
        expect(screen.getByTestId('agent-description-text')).toHaveTextContent('Review code.');
        expect(screen.getByLabelText('Agent ID')).toHaveTextContent('agent-Reviewer');
        expect(screen.queryByText('Be concise.')).toBeNull();

        fireEvent.click(toggle);
        expect(screen.queryByTestId('agent-description-text')).toBeNull();
        expect(screen.queryByLabelText('Agent ID')).toBeNull();
    });

    it('offers no disclosure when there is no additional detail', async () => {
        service.agentsList = [agentOf('Reviewer', { id: 'Reviewer' })];
        show();
        await waitFor(() => expect(screen.getAllByTestId('agent-card')).toHaveLength(1));

        expect(screen.queryByRole('button', { name: 'Reviewer' })).toBeNull();
    });

    it('edits an agent in the central area', async () => {
        service.agentsList = [agentOf('Reviewer', {
            description: 'Review code.', instructions: 'Be concise.',
        })];
        show();
        await waitFor(() => expect(screen.getAllByTestId('agent-card')).toHaveLength(1));

        fireEvent.click(screen.getByTestId('edit-agent'));

        const editor = await screen.findByTestId('package-editor');
        expect(screen.getByRole('dialog', { name: 'Edit Reviewer' })).toContainElement(editor);
        expect(within(editor).queryByText('Reviewer', { exact: true })).not.toBeInTheDocument();
        expect(screen.getByTestId('agent-name')).toHaveValue('Reviewer');
        expect(screen.getByTestId('agent-description')).toHaveValue('Review code.');
        expect(screen.getByTestId('agent-instructions')).toHaveValue('Be concise.');
        expect(within(editor).getByRole('combobox', { name: 'Supported harnesses' })).toBeEnabled();
    });

    it('explains why Pull is disabled while the remote is being checked and when it is up to date', async () => {
        service.agentsList = [agentOf('Reviewer')];
        let finishCheck!: (remote: { hasRemote: boolean; behind: number }) => void;
        vi.spyOn(service, 'agentRemote').mockReturnValueOnce(new Promise(resolve => { finishCheck = resolve; }));
        show();
        fireEvent.click(await screen.findByTestId('edit-agent'));

        const pull = screen.getByRole('button', { name: 'Pull' });
        expect(pull).toBeDisabled();
        expect(pull).toHaveAttribute('aria-busy', 'true');
        expect(screen.getByText('Checking Git…')).toBeVisible();

        await act(async () => { finishCheck({ hasRemote: true, behind: 0 }); });

        const status = await screen.findByText('No incoming Git changes');
        expect(status).toBeVisible();
        fireEvent.focus(status);
        expect(await screen.findByRole('tooltip')).toHaveTextContent('The remote has no incoming commits or release tags.');
        expect(pull).toBeDisabled();
        expect(pull).toHaveAttribute('aria-busy', 'false');
    });

    it('offers Pull when only new release tags are available', async () => {
        service.agentsList = [agentOf('Reviewer')];
        vi.spyOn(service, 'agentRemote').mockImplementation(async () => ({ hasRemote: true, behind: 0, newReleaseTags: 1 }));
        show();
        fireEvent.click(await screen.findByTestId('edit-agent'));

        expect(await screen.findByText('New release tags')).toBeVisible();
        expect(screen.getByRole('button', { name: 'Pull' })).toBeEnabled();
    });

    it('reports the runner diagnostic and checks again after a repair', async () => {
        service.agentsList = [agentOf('Reviewer')];
        diagnoseAgentMCP.mockResolvedValueOnce([{
            server: 'proof', available: false, stage: 'runtime', message: 'Install the proof executable on the runner.',
        }]).mockResolvedValueOnce([{ server: 'proof', available: true }]);
        show();
        fireEvent.click(await screen.findByTestId('edit-agent'));
        fireEvent.click(screen.getByRole('tab', { name: 'Diagnostics' }));

        expect(await screen.findByText('proof · Unavailable')).toBeVisible();
        expect(screen.getByText('Install the proof executable on the runner.')).toBeVisible();
        fireEvent.click(screen.getByRole('button', { name: 'Check again' }));
        expect(await screen.findByText('proof · Available')).toBeVisible();
    });

    it('saves draft edits before switching to dependencies and locks the draft during an update', async () => {
        service.agentsList = [agentOf('Reviewer')];
        let finish!: () => void;
        const setAgentDependency = vi.fn(() => new Promise<void>(resolve => { finish = resolve; }));
        Object.assign(service, {
            agentDependencies: async (_id: string, kind: string) => kind === 'skills'
                ? [{ name: 'integration-jira', skillName: 'managed-jira', displayName: 'Jira · Managed access',
                    linked: true, available: true, hasRemote: true, local: false }]
                : [],
            setAgentDependency,
        });
        show();
        fireEvent.click(await screen.findByTestId('edit-agent'));
        const instructions = screen.getByTestId('agent-instructions');
        fireEvent.change(instructions, { target: { value: 'Review the diff.' } });
        fireEvent.click(screen.getByRole('tab', { name: 'Dependencies' }));
        const unlink = await screen.findByRole('button', { name: 'Unlink Jira · Managed access' });
        expect(service.agentsList[0].instructions).toBe('Review the diff.');
        fireEvent.click(unlink);

        expect(screen.getByText('Updating agent dependencies…')).toBeVisible();
        expect(instructions).toBeDisabled();
        expect(unlink).toBeDisabled();
        await waitFor(() => expect(setAgentDependency).toHaveBeenCalledWith('agent-Reviewer', 'skills', 'integration-jira', false, false));

        await act(async () => { finish(); });
        expect(instructions).toBeEnabled();
    });

    it('renames an agent once when Enter is followed by blur', async () => {
        service.agentsList = [agentOf('Reviewer')];
        show();
        await waitFor(() => expect(screen.getAllByTestId('agent-card')).toHaveLength(1));

        fireEvent.click(screen.getByTestId('edit-agent'));
        const box = await screen.findByTestId('agent-name');
        fireEvent.change(box, { target: { value: 'Critic' } });
        fireEvent.keyDown(box, { key: 'Enter' });
        fireEvent.blur(box);

        await waitFor(() => expect(service.agentsList[0].name).toBe('Critic'));
        expect(await screen.findByRole('dialog', { name: 'Edit Critic' })).toContainElement(box);
        expect(service.calls.filter(call => call.startsWith('patchAgent agent-Reviewer name'))).toHaveLength(1);
    });

    it('keeps the insertion point in agent settings while earlier edits reload the catalogue', async () => {
        service.agentsList = [agentOf('Reviewer', { description: 'review tests' })];
        const patch = service.patchAgent.bind(service);
        let first!: () => void;
        let second!: () => void;
        vi.spyOn(service, 'patchAgent')
            .mockImplementationOnce(async (...args) => {
                await new Promise<void>(resolve => { first = resolve; });
                return patch(...args);
            })
            .mockImplementationOnce(async (...args) => {
                await new Promise<void>(resolve => { second = resolve; });
                return patch(...args);
            });
        show();
        fireEvent.click(await screen.findByTestId('edit-agent'));
        const input = screen.getByRole<HTMLTextAreaElement>('textbox', { name: 'Description' });
        act(() => input.focus());
        fireEvent.change(input, { target: { value: 'review Go tests', selectionStart: 9, selectionEnd: 9 } });
        fireEvent.blur(input);
        await waitFor(() => expect(first).toBeDefined());
        fireEvent.change(input, { target: { value: 'review Go and TS tests', selectionStart: 16, selectionEnd: 16 } });
        await act(async () => first());
        expect(input).toHaveValue('review Go and TS tests');
        expect(input.selectionStart).toBe(16);
        fireEvent.blur(input);
        await waitFor(() => expect(second).toBeDefined());
        await act(async () => second());
        expect(service.agentsList[0].description).toBe(input.value);
    });

    it('writes the standing instructions from the central editor', async () => {
        service.agentsList = [agentOf('Reviewer')];
        show();
        await waitFor(() => expect(screen.getAllByTestId('agent-card')).toHaveLength(1));

        fireEvent.click(screen.getByTestId('edit-agent'));
        const box = await screen.findByTestId('agent-instructions');
        fireEvent.change(box, { target: { value: 'Be concise.' } });
        fireEvent.blur(box);

        await waitFor(() => expect(service.agentsList[0].instructions).toBe('Be concise.'));
    });

    it('edits and clears selection guidance without changing instructions', async () => {
        service.agentsList = [agentOf('Reviewer', { description: 'Review code.', instructions: 'Be concise.' })];
        show();
        await waitFor(() => expect(screen.getAllByTestId('agent-card')).toHaveLength(1));

        fireEvent.click(screen.getByTestId('edit-agent'));
        const box = await screen.findByTestId('agent-description');
        expect(box).toHaveValue('Review code.');

        for (const description of [' Review Go code. ', '']) {
            fireEvent.change(box, { target: { value: description } });
            fireEvent.blur(box);
            await waitFor(() => expect(service.agentsList[0].description).toBe(description.trim()));
            expect(service.agentsList[0].instructions).toBe('Be concise.');
        }
    });

    it('files the agent the central creator describes', async () => {
        show();
        await waitFor(() => expect(screen.getByText(/Add an agent from/)).toBeTruthy());

        fireEvent.click(screen.getByTestId('new-agent'));
        await screen.findByTestId('agent-creator');
        fireEvent.change(screen.getByTestId('new-agent-name'), { target: { value: 'Reviewer' } });
        fireEvent.change(screen.getByTestId('new-agent-description'), { target: { value: ' Review code. ' } });
        fireEvent.change(screen.getByTestId('new-agent-instructions'), { target: { value: 'Be concise.' } });
        fireEvent.click(screen.getByTestId('create-agent'));

        await waitFor(() => expect(screen.getByText('Reviewer')).toBeTruthy());
        expect(service.calls).toContainEqual(expect.stringMatching(/^createAgent Reviewer/));
        const filed = service.agentsList.find(agent => agent.name === 'Reviewer')!;
        expect(filed.harnesses).toEqual(['claude', 'codex', 'muse', 'pi', 'vibe']);
        expect(filed.description).toBe('Review code.');
        expect(filed.instructions).toBe('Be concise.');
    });

    it('requires a name to create a local agent', async () => {
        show();
        await waitFor(() => expect(screen.getByText(/Add an agent from/)).toBeTruthy());

        fireEvent.click(screen.getByTestId('new-agent'));
        await screen.findByTestId('agent-creator');
        expect(screen.getByTestId('create-agent')).toBeDisabled();

        fireEvent.change(screen.getByTestId('new-agent-name'), { target: { value: 'Reviewer' } });
        expect(screen.getByTestId('create-agent')).toBeEnabled();
    });

    it('deletes an agent that is confirmed', async () => {
        service.agentsList = [agentOf('Reviewer')];
        show();
        await waitFor(() => expect(screen.getAllByTestId('agent-card')).toHaveLength(1));

        fireEvent.click(screen.getByRole('button', { name: 'More actions' }));
        fireEvent.click(await screen.findByRole('menuitem', { name: /Delete local clone/ }));
        fireEvent.click(await screen.findByRole('button', { name: 'Delete' }));

        await waitFor(() => expect(service.agentsList).toHaveLength(0));
        expect(service.calls).toContainEqual(expect.stringMatching(/^deleteAgent agent-Reviewer/));
    });
});
