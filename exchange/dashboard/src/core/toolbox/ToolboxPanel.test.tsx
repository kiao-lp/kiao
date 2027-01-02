import { act, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { WorkerClient, WorkerClientMockProvider, Toolbox, ToolboxComponent, ToolboxJob } from 'kiao-worker';
import { MemoryRouter } from 'react-router-dom';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { pluginCatalogue } from '../extensibility/assembly';
import { ToolboxPanel } from './ToolboxPanel';

const componentOf = (over: Partial<ToolboxComponent>): ToolboxComponent => ({
    id: 'fetch', kind: 'mcp', title: 'fetch', role: 'web page to markdown',
    state: 'available', registered: false, ...over,
});

const toolboxOf = (over: Partial<Toolbox> = {}): Toolbox => ({
    enabled: true, platform: 'debian', prefix: '/toolbox', strict: false,
    components: [componentOf({})], ...over,
});

const client = {
    getToolbox: vi.fn(),
    getToolboxUpdates: vi.fn(),
    getToolboxJob: vi.fn(),
    installToolboxComponents: vi.fn(),
    updateToolboxComponent: vi.fn(),
    uninstallToolboxComponents: vi.fn(),
    setToolboxRegistration: vi.fn(),
} as unknown as WorkerClient;

const renderPanel = () => render(
    <MemoryRouter>
        <WorkerClientMockProvider mock={{ workerClient: client }}>
            <ToolboxPanel />
        </WorkerClientMockProvider>
    </MemoryRouter>,
);

beforeEach(() => {
    vi.clearAllMocks();
    vi.mocked(client.getToolboxUpdates).mockResolvedValue({});
});

describe('ToolboxPanel', () => {
    it('shows an image runtime version and points to container replacement', async () => {
        vi.mocked(client.getToolbox).mockResolvedValue(toolboxOf({ components: [componentOf({
            id: 'graphviz', kind: 'runtime', title: 'Graphviz', channel: 'detect', state: 'present',
            version: 'dot - graphviz version 16.1.2',
            runtime: { origin: 'image', path: '/opt/kiao/graphviz/bin/dot' },
        })] }));
        renderPanel();
        const row = within(await screen.findByTestId('toolbox-row-graphviz'));
        expect(row.getByText('In the KIAO image')).toBeInTheDocument();
        expect(row.getByText('dot - graphviz version 16.1.2')).toBeInTheDocument();
        expect(row.getByRole('link', { name: 'How to update the image' })).toHaveAttribute(
            'href', '/?manual=deep-dive%2Fkiao-docker.md%23update-an-existing-container',
        );
        expect(row.queryByRole('button', { name: 'Uninstall' })).toBeNull();
    });

    it('reports Docker engine readiness separately from client installation', async () => {
        const component = componentOf({
            id: 'docker-engine', kind: 'runtime', title: 'Docker Engine', state: 'present', channel: 'system',
            runtime: { origin: 'image', path: '/usr/bin/docker', package: 'docker-cli-29.9.2-r0' },
        });
        vi.mocked(client.getToolbox)
            .mockResolvedValueOnce(toolboxOf({ components: [{ ...component, dockerStatus: 'daemon-unavailable' }] }))
            .mockResolvedValueOnce(toolboxOf({ components: [{ ...component, dockerStatus: 'ready' }] }));

        renderPanel();
        const row = within(await screen.findByTestId('toolbox-row-docker-engine'));
        expect(row.getByText('Daemon unavailable')).toBeInTheDocument();
        expect(row.getByText('Client · In the KIAO image')).toBeInTheDocument();
        expect(row.getByRole('link', { name: 'Configure Docker access' })).toHaveAttribute('href',
            '/?manual=deep-dive%2Fkiao-docker.md%23connect-the-worker-to-docker-engine-on-linux');
        expect(row.queryByRole('button', { name: /install|update/i })).toBeNull();
        expect(row.queryByRole('link', { name: /update/i })).toBeNull();

        await userEvent.click(screen.getByRole('button', { name: 'Re-read' }));
        expect(await row.findByText('Usable by the worker')).toBeInTheDocument();
        expect(row.queryByText('Daemon unavailable')).toBeNull();
    });

    it.each([
        ['access-denied', 'Access denied', 'Check the socket owner.', 'Check Docker permissions'],
        ['image-missing', 'Probe image missing', 'Run docker pull the-pinned-image', undefined],
        ['workspace-failed', 'Workspace check failed', 'Check the host DCMS path.', 'Configure the DCMS mount'],
        ['control-failed', 'Control directory check failed', 'Check the control bind source.', 'Configure the private control directory'],
    ] as const)('offers the applicable action for Docker status %s', async (dockerStatus, label, reason, action) => {
        vi.mocked(client.getToolbox).mockResolvedValue(toolboxOf({ components: [componentOf({
            id: 'docker-engine', kind: 'runtime', title: 'Docker Engine', state: 'present', dockerStatus, reason,
            runtime: { origin: 'image', path: '/usr/bin/docker' },
        })] }));
        renderPanel();
        const row = within(await screen.findByTestId('toolbox-row-docker-engine'));
        expect(row.getByText(label)).toBeInTheDocument();
        expect(row.getByText(reason)).toBeInTheDocument();
        if (action) expect(row.getByRole('link', { name: action })).toBeInTheDocument();
        expect(row.queryByRole('link', { name: /update/i })).toBeNull();
    });

    it('installs a component with no missing dependency without asking', async () => {
        (client.getToolbox as any).mockResolvedValue(toolboxOf());
        (client.installToolboxComponents as any).mockResolvedValue(
            { id: 'j1', op: 'install', ids: ['fetch'], state: 'done', log: '', startedAt: 'now' } as ToolboxJob);

        renderPanel();
        const row = await screen.findByTestId('toolbox-row-fetch');
        await userEvent.click(row.querySelector('button')!);

        await waitFor(() => expect(client.installToolboxComponents).toHaveBeenCalledWith(['fetch']));
    });

    it.each([
        ['ffmpeg', 'ffmpeg-release'], ['jdk', 'temurin'], ['jdk', 'system'], ['jdk-25', 'temurin'],
        ['python', 'uv-python'], ['python-3.14', 'uv-python'],
    ])('updates managed %s (%s) through the install endpoint', async (id, channel) => {
        vi.mocked(client.getToolbox).mockResolvedValue(toolboxOf({
            components: [componentOf({
                id, kind: 'runtime', title: id, state: 'installed', channel, canInstall: true,
            })],
        }));
        vi.mocked(client.installToolboxComponents).mockResolvedValue(
            { id: 'j1', op: 'install', ids: [id], state: 'done', log: '', startedAt: 'now' });

        renderPanel();
        const row = await screen.findByTestId(`toolbox-row-${id}`);
        await userEvent.click(within(row).getByRole('button', { name: 'Update' }));

        expect(client.installToolboxComponents).toHaveBeenCalledWith([id]);
        expect(client.uninstallToolboxComponents).not.toHaveBeenCalled();
    });

    it('shows installation progress before the service returns a job', async () => {
        vi.mocked(client.getToolbox).mockResolvedValue(toolboxOf());
        let finish!: (job: ToolboxJob) => void;
        vi.mocked(client.installToolboxComponents).mockReturnValueOnce(new Promise(resolve => { finish = resolve; }));
        renderPanel();
        const install = await screen.findByRole('button', { name: 'Install' });

        fireEvent.click(install);
        expect(screen.getByRole('status')).toHaveTextContent('Starting installation…');
        expect(install).toBeDisabled();
        fireEvent.click(install);
        expect(client.installToolboxComponents).toHaveBeenCalledTimes(1);

        await act(async () => {
            finish({ id: 'j1', op: 'install', ids: ['fetch'], state: 'running', log: 'Downloading', startedAt: 'now' });
        });
        expect(screen.getByTestId('toolbox-job-log')).toHaveTextContent('Downloading');
        expect(install).toHaveAttribute('aria-busy', 'true');
    });

    it('offers a harness update after the version check and refreshes the row when the job finishes', async () => {
        const codex = componentOf({
            id: 'codex-cli', kind: 'runtime', harness: 'codex', title: 'Codex CLI',
            state: 'present', channel: 'codex-release', version: 'codex-cli 0.9.0', registered: false,
        });
        const claude = componentOf({
            id: 'claude-cli', kind: 'runtime', harness: 'claude', title: 'Claude Code CLI',
            state: 'installed', channel: 'claude-release', version: '2.1.0 (Claude Code)', registered: true,
        });
        const running: ToolboxJob = { id: 'j1', op: 'update', ids: ['codex-cli'], state: 'running', log: 'Downloading', startedAt: 'now' };
        const done: ToolboxJob = { ...running, state: 'done', log: 'done' };
        vi.mocked(client.getToolbox)
            .mockResolvedValueOnce(toolboxOf({ components: [claude, codex] }))
            .mockResolvedValue(toolboxOf({
                components: [claude, { ...codex, state: 'installed', version: 'codex-cli 0.10.0' }], job: done,
            }));
        let checked!: (available: Awaited<ReturnType<WorkerClient['getToolboxUpdates']>>) => void;
        vi.mocked(client.getToolboxUpdates).mockReturnValueOnce(new Promise(resolve => { checked = resolve; }));
        vi.mocked(client.updateToolboxComponent).mockResolvedValue(running);
        vi.mocked(client.getToolboxJob).mockResolvedValue(done);

        renderPanel();
        const row = within(await screen.findByTestId('toolbox-row-codex-cli'));
        expect(row.getByRole('switch')).toBeEnabled();
        expect(row.queryByRole('button', { name: 'Update Codex CLI' })).toBeNull();
        await act(async () => checked({ 'codex-cli': { version: '0.10.0' }, 'claude-cli': { checkFailed: true } }));
        const update = row.getByRole('button', { name: 'Update Codex CLI' });
        expect(row.getByText('Version 0.10.0 available')).toBeVisible();
        expect(screen.queryByRole('button', { name: 'Update Claude Code CLI' })).toBeNull();
        expect(screen.getByText(/Could not check for an update/)).toBeVisible();

        await userEvent.click(update);
        expect(client.updateToolboxComponent).toHaveBeenCalledOnce();
        expect(client.updateToolboxComponent).toHaveBeenCalledWith('codex-cli');
        expect(update).toBeDisabled();
        expect(update).toHaveAttribute('aria-busy', 'true');
        expect(screen.getByTestId('toolbox-job-log')).toHaveTextContent('Downloading');

        expect(await row.findByText('codex-cli 0.10.0', {}, { timeout: 3000 })).toBeVisible();
        expect(row.queryByRole('button', { name: 'Update Codex CLI' })).toBeNull();
        expect(row.getByRole('switch')).not.toBeChecked();
    });

    it.each([
        ['pi-cli', 'pi-release', '1.12.0', 'pi'],
        ['vibe-cli', 'uv', '3.2.10', 'vibe'],
        ['node', 'node-tarball', '24.24.0'],
        ['node', 'system', '24.24.0'],
        ['jdk', 'system', '21.0.13.1+2'],
        ['jdk-25', 'temurin', '25.0.5+6'],
        ['python', 'uv-python', '3.12.16'],
        ['python-3.14', 'uv-python', '3.14.11'],
    ])('shows a single versioned update for %s (%s) and sends only its ID', async (id, channel, version, harness?: string) => {
        const component = componentOf({
            id, title: id, kind: 'runtime', state: 'installed', channel, harness,
            canInstall: true, checksUpdates: true, runtime: { origin: 'toolbox' },
        });
        vi.mocked(client.getToolbox).mockResolvedValue(toolboxOf({ components: [component] }));
        vi.mocked(client.getToolboxUpdates).mockResolvedValueOnce({ [id]: { version } });
        vi.mocked(client.updateToolboxComponent).mockResolvedValue({
            id: 'update', op: 'update', ids: [id], state: 'done', log: 'done', startedAt: 'now',
        });
        renderPanel();
        const row = within(await screen.findByTestId(`toolbox-row-${id}`));
        expect(await row.findByText(`Version ${version} available`)).toBeVisible();
        expect(row.getAllByRole('button', { name: /^Update/ })).toHaveLength(1);
        if (harness === 'pi') expect(row.getByText(/each execution profile/)).toBeVisible();
        await userEvent.click(row.getByRole('button', { name: `Update ${id}` }));
        expect(client.updateToolboxComponent).toHaveBeenCalledWith(id);
        expect(client.installToolboxComponents).not.toHaveBeenCalled();
        await waitFor(() => expect(row.queryByRole('button', { name: /^Update/ })).toBeNull());
    });

    it('explains a separate Python copy and confirms a missing dependency before updating', async () => {
        vi.mocked(client.getToolbox).mockResolvedValue(toolboxOf({ components: [componentOf({
            id: 'python', title: 'Python 3.12', kind: 'runtime', state: 'present', channel: 'uv-python',
            runtime: { origin: 'system' }, canInstall: true, missingRequires: ['uv'],
        })] }));
        vi.mocked(client.getToolboxUpdates).mockResolvedValue({ python: { version: '3.12.16' } });
        vi.mocked(client.updateToolboxComponent).mockResolvedValue({
            id: 'update', op: 'update', ids: ['uv', 'python'], state: 'running', log: 'Downloading', startedAt: 'now',
        });
        renderPanel();
        const row = within(await screen.findByTestId('toolbox-row-python'));
        expect(await row.findByText(/separate Toolbox copy/)).toBeVisible();
        expect(row.queryByText(/system package manager/)).toBeNull();
        expect(row.queryByRole('button', { name: 'Install' })).toBeNull();
        expect(row.queryByRole('button', { name: 'Uninstall' })).toBeNull();
        await userEvent.click(row.getByRole('button', { name: 'Update Python 3.12' }));
        expect(await screen.findByText(/needs uv/)).toBeVisible();
        expect(client.updateToolboxComponent).not.toHaveBeenCalled();
        await userEvent.click(within(screen.getByRole('dialog')).getByRole('button', { name: 'Update' }));
        expect(client.updateToolboxComponent).toHaveBeenCalledWith('python');
        expect(client.installToolboxComponents).not.toHaveBeenCalled();
    });

    it('keeps a failed update check separate from install and repair', async () => {
        vi.mocked(client.getToolbox).mockResolvedValue(toolboxOf({ components: [componentOf({
            id: 'node', title: 'Node.js', kind: 'runtime', state: 'installed',
            channel: 'node-tarball', canInstall: true, checksUpdates: true,
        })] }));
        vi.mocked(client.getToolboxUpdates).mockRejectedValueOnce(new Error('offline'));
        renderPanel();
        expect(await screen.findByText(/Could not check for component updates/)).toBeVisible();
        expect(screen.queryByRole('button', { name: /^Update/ })).toBeNull();
        await userEvent.click(screen.getByRole('button', { name: 'Re-read' }));
        expect(screen.queryByText(/Could not check for component updates/)).toBeNull();
    });

    // The dependency prompt the panel exists to give: the closure comes from the catalogue the
    // panel already holds, so the confirmation names what will happen before anything is sent.
    it('names the missing dependencies before installing', async () => {
        (client.getToolbox as any).mockResolvedValue(toolboxOf({
            components: [
                componentOf({ requires: ['uv'], missingRequires: ['uv'] }),
                componentOf({ id: 'uv', kind: 'runtime', title: 'uv', role: 'python tools' }),
            ],
        }));
        (client.installToolboxComponents as any).mockResolvedValue(
            { id: 'j1', op: 'install', ids: ['uv', 'fetch'], state: 'running', log: '', startedAt: 'now' } as ToolboxJob);
        (client.getToolboxJob as any).mockResolvedValue(
            { id: 'j1', op: 'install', ids: ['uv', 'fetch'], state: 'done', log: 'done', startedAt: 'now' } as ToolboxJob);

        renderPanel();
        const row = await screen.findByTestId('toolbox-row-fetch');
        await userEvent.click(row.querySelector('button')!);

        expect(await screen.findByText(/needs uv/)).toBeInTheDocument();
        expect(client.installToolboxComponents).not.toHaveBeenCalled();

        await userEvent.click(within(screen.getByRole('dialog')).getByRole('button', { name: 'Install' }));
        await waitFor(() => expect(client.installToolboxComponents).toHaveBeenCalledWith(['fetch']));
    });

    // A row this panel did not install offers nothing to remove: the ledger is the boundary of
    // what it owns, and a JDK the operator installed themselves is not its to delete.
    it('offers no uninstall for something already on the machine', async () => {
        (client.getToolbox as any).mockResolvedValue(toolboxOf({
            components: [componentOf({
                id: 'jdk', kind: 'runtime', title: 'JDK 21', role: 'java', state: 'present',
                reason: 'already on this machine',
            })],
        }));

        renderPanel();
        const row = await screen.findByTestId('toolbox-row-jdk');
        expect(row.querySelectorAll('button')).toHaveLength(0);
        expect(screen.getByText('on this machine')).toBeInTheDocument();
    });

    it('offers a separate install beside a host JDK and keeps removal unavailable', async () => {
        vi.mocked(client.getToolbox).mockResolvedValue(toolboxOf({
            components: [componentOf({
                id: 'jdk', kind: 'runtime', title: 'JDK 21', state: 'present', channel: 'temurin',
                canInstall: true, reason: 'Provided by this machine. JAVA_HOME=/host/jdk',
            })],
        }));
        renderPanel();
        const row = within(await screen.findByTestId('toolbox-row-jdk'));
        expect(row.getByRole('button', { name: 'Install' })).toBeEnabled();
        expect(row.queryByRole('button', { name: 'Uninstall' })).toBeNull();
        expect(row.getByText(/JAVA_HOME=\/host\/jdk/)).toBeVisible();
    });

    // The row that had nothing to offer at all. A harness CLI baked into an image is on the machine
    // and is not this panel's to delete — a `docker run` would put it back — so the switch that
    // takes the harness out of the tab is the control that has to be there, and the one thing that
    // made "disable Codex" impossible was that it was not.
    it('offers the switch on a harness CLI it did not install', async () => {
        (client.getToolbox as any).mockResolvedValue(toolboxOf({
            components: [componentOf({
                id: 'codex-cli', kind: 'runtime', harness: 'codex', title: 'Codex CLI',
                role: 'the second harness', state: 'present', registered: true,
                reason: 'already on this machine',
            })],
        }));
        (client.setToolboxRegistration as any).mockResolvedValue(toolboxOf({ components: [] }));

        renderPanel();
        const row = await screen.findByTestId('toolbox-row-codex-cli');
        // No uninstall — that principle does not move — and a switch that is on.
        expect(row.querySelectorAll('button')).toHaveLength(1);
        await userEvent.click(row.querySelector('button')!);

        await waitFor(() =>
            expect(client.setToolboxRegistration).toHaveBeenCalledWith(['codex-cli'], false));
    });

    // The other half of the same row: a CLI this panel *did* install is removed from it, which is
    // what makes installing one on demand a reversible act rather than a one-way door.
    it('offers both the switch and the uninstall on a harness CLI it installed', async () => {
        (client.getToolbox as any).mockResolvedValue(toolboxOf({
            components: [componentOf({
                id: 'claude-cli', kind: 'runtime', harness: 'claude', title: 'Claude Code CLI',
                role: 'the harness behind the Conversations tab', state: 'installed', registered: true,
                channel: 'claude-release', version: '2.1.0',
            })],
        }));

        renderPanel();
        const row = await screen.findByTestId('toolbox-row-claude-cli');
        expect(row.querySelectorAll('button')).toHaveLength(2);
    });

    it('shows the running install and its log', async () => {
        (client.getToolbox as any).mockResolvedValue(toolboxOf({
            job: { id: 'j1', op: 'install', ids: ['fetch'], state: 'running', log: 'downloading…', startedAt: 'now' },
        }));
        (client.getToolboxJob as any).mockResolvedValue(
            { id: 'j1', op: 'install', ids: ['fetch'], state: 'running', log: 'downloading…', startedAt: 'now' } as ToolboxJob);

        renderPanel();
        expect(await screen.findByTestId('toolbox-job-log')).toHaveTextContent('downloading…');
    });

    // The row this panel used to get wrong: the files are installed, the server answers nothing, and
    // a green "installed" tag was all anyone saw. It has to read as broken, offer the install that
    // re-asks the question, and not offer the switch that would hand it to every turn.
    it('shows an installed server that does not answer as broken', async () => {
        (client.getToolbox as any).mockResolvedValue(toolboxOf({
            components: [componentOf({
                id: 'papers', title: 'papers', state: 'unresponsive', channel: 'uv',
                reason: 'installed, but it did not answer when it was started: paper-search exited without answering',
            })],
        }));

        renderPanel();
        const row = await screen.findByTestId('toolbox-row-papers');
        expect(screen.getByText('does not answer')).toBeInTheDocument();
        expect(screen.getByText(/did not answer when it was started/)).toBeInTheDocument();
        expect(row.querySelector('.ant-switch')).toBeNull();
        expect(row.querySelectorAll('button').length).toBeGreaterThan(0);
    });

    // The panel used to be cut in three, with plugins in a scrolling box of their own. One list
    // now, in one order, whatever kind a row is.
    it('draws runtimes, servers and plugins as one list', async () => {
        (client.getToolbox as any).mockResolvedValue(toolboxOf({
            components: [
                componentOf({}),
                componentOf({ id: 'uv', kind: 'runtime', title: 'uv', role: 'python tools' }),
            ],
        }));

        renderPanel();
        const rows = await screen.findAllByTestId(/^(toolbox|plugin)-row-/);
        const ids = rows.map(row => row.getAttribute('data-testid'));

        // Runtime, then server, then every plugin of this build — in one container.
        expect(ids.slice(0, 2)).toEqual(['toolbox-row-uv', 'toolbox-row-fetch']);
        expect(ids.slice(2)).toEqual(pluginCatalogue.map(entry => `plugin-row-${entry.id}`));
        expect(new Set(rows.map(row => row.parentElement)).size).toBe(1);
    });

    it('narrows the list to one kind', async () => {
        (client.getToolbox as any).mockResolvedValue(toolboxOf());

        renderPanel();
        await screen.findByTestId('toolbox-row-fetch');
        await userEvent.click(screen.getByTestId('filter-plugin'));

        expect(screen.queryByTestId('toolbox-row-fetch')).toBeNull();
        expect(screen.getByTestId(`plugin-row-${pluginCatalogue[0].id}`)).toBeInTheDocument();
    });

    // What somebody actually does with a list this long: type part of a name, or part of what the
    // row says it is for.
    it('searches names and descriptions across the kinds', async () => {
        (client.getToolbox as any).mockResolvedValue(toolboxOf({
            components: [
                componentOf({}),
                componentOf({ id: 'uv', kind: 'runtime', title: 'uv', role: 'python tools' }),
            ],
        }));

        renderPanel();
        await screen.findByTestId('toolbox-row-fetch');
        await userEvent.type(screen.getByTestId('toolbox-search'), 'python');

        expect(screen.getByTestId('toolbox-row-uv')).toBeInTheDocument();
        expect(screen.queryByTestId('toolbox-row-fetch')).toBeNull();
        expect(screen.queryByTestId(`plugin-row-${pluginCatalogue[0].id}`)).toBeNull();
    });

    it('says so when nothing matches', async () => {
        (client.getToolbox as any).mockResolvedValue(toolboxOf());

        renderPanel();
        await screen.findByTestId('toolbox-row-fetch');
        await userEvent.type(screen.getByTestId('toolbox-search'), 'nothing-is-called-this');

        expect(await screen.findByTestId('toolbox-empty')).toBeInTheDocument();
    });

    it('says so when the deployment installs nothing', async () => {
        (client.getToolbox as any).mockResolvedValue(toolboxOf({ enabled: false, prefix: undefined }));
        renderPanel();
        expect(await screen.findByText('This deployment installs nothing')).toBeInTheDocument();
    });
});
