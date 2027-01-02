import { render, renderHook, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { WorkerClientMockProvider, WorkerError } from 'kiao-worker';
import { WorkerClient } from 'kiao-worker';
import { vi, describe, it, expect, beforeEach } from 'vitest';
import {
    DashboardConfigProvider,
    useDashboardConfig,
    useDashboardConfigWriter,
    normalizeConfig,
    DEFAULT_CONFIG,
    DASHBOARD_CONFIG_DOC,
} from './DashboardConfig-ctx';

const mockFilesystemService = {
    getConfigJson: vi.fn(),
    saveConfigJson: vi.fn(),
} as unknown as WorkerClient;

const Probe = () => {
    const { chatEnabled, gitEnabled } = useDashboardConfig();
    return <span data-testid="flags">{`${chatEnabled}|${gitEnabled}`}</span>;
};

const renderProvider = () =>
    render(
        <WorkerClientMockProvider mock={{ workerClient: mockFilesystemService }}>
            <DashboardConfigProvider>
                <Probe />
            </DashboardConfigProvider>
        </WorkerClientMockProvider>
    );

describe('normalizeConfig', () => {
    const flags = ({ chatEnabled, gitEnabled }: ReturnType<typeof normalizeConfig>) =>
        ({ chatEnabled, gitEnabled });

    it('defaults missing keys to enabled', () => {
        expect(flags(normalizeConfig({}))).toEqual({ chatEnabled: true, gitEnabled: true });
        expect(flags(normalizeConfig(undefined))).toEqual({ chatEnabled: true, gitEnabled: true });
        expect(flags(normalizeConfig({ gitEnabled: false })))
            .toEqual({ chatEnabled: true, gitEnabled: false });
    });

    it('only an explicit false disables a flag', () => {
        expect(flags(normalizeConfig({ chatEnabled: false, gitEnabled: false })))
            .toEqual({ chatEnabled: false, gitEnabled: false });
    });

    // Stored config keeps legacy names `agentEnabled` and `claudeCodeEnabled`.
    it('reads the names the flag had before it was the panel’s', () => {
        expect(normalizeConfig({ agentEnabled: false }).chatEnabled).toBe(false);
        expect(normalizeConfig({ agentEnabled: true }).chatEnabled).toBe(true);
        expect(normalizeConfig({ claudeCodeEnabled: false }).chatEnabled).toBe(false);
        expect(normalizeConfig({ claudeCodeEnabled: true }).chatEnabled).toBe(true);
    });

    it('reads the plugin under the name it had', () => {
        expect(normalizeConfig({ plugins: ['tags', 'agent'] }).plugins).toEqual(['tags', 'hybridflow']);
        expect(normalizeConfig({ plugins: ['tags', 'claude'] }).plugins).toEqual(['tags', 'hybridflow']);
    });

    it('reads the video player under the name of the editor it became', () => {
        expect(normalizeConfig({ plugins: ['movie-view', 'pdf-view'] }).plugins).toEqual(['movie-edit', 'pdf-view']);
    });

    it('reads the tasks board under the name of the UI it became', () => {
        expect(normalizeConfig({ plugins: ['tasks-board', 'pdf-view'] }).plugins).toEqual(['hybridflow', 'pdf-view']);
    });

    it('loads the merged plugin once at its first position', () => {
        expect(normalizeConfig({ plugins: ['chat', 'tags', 'hybridflow-ui', 'hybridflow'] }).plugins)
            .toEqual(['hybridflow', 'tags']);
    });

    it('uses the default selection when the store names no plugins', () => {
        expect(normalizeConfig({}).plugins).toEqual(DEFAULT_CONFIG.plugins);
        expect(normalizeConfig({ plugins: undefined }).plugins).toEqual(DEFAULT_CONFIG.plugins);
    });

    it('lets stores opt in to Architecture and Criteria × Options Matrix under either plugin ID', () => {
        expect(DEFAULT_CONFIG.plugins).not.toContain('code-adjacent-architecture');
        expect(DEFAULT_CONFIG.plugins).not.toContain('cropt-view');
        expect(normalizeConfig({
            plugins: ['decisions', 'featmat-view', 'code-adjacent-architecture', 'cropt-view'],
        }).plugins).toEqual(['code-adjacent-architecture', 'cropt-view']);
    });

    it('honours an empty list as the choice it is', () => {
        expect(normalizeConfig({ plugins: [] }).plugins).toEqual([]);
    });

    it('keeps the order the store named them in', () => {
        expect(normalizeConfig({ plugins: ['tags', 'code-edit'] }).plugins)
            .toEqual(['tags', 'code-edit']);
    });
});

describe('DashboardConfigProvider', () => {
    beforeEach(() => {
        vi.clearAllMocks();
    });

    it('applies an existing config document', async () => {
        (mockFilesystemService.getConfigJson as any).mockResolvedValue({ chatEnabled: false, gitEnabled: true });

        renderProvider();

        await waitFor(() => expect(screen.getByTestId('flags').textContent).toBe('false|true'));
        expect(mockFilesystemService.saveConfigJson).not.toHaveBeenCalled();
    });

    it('seeds defaults when the document is missing (404)', async () => {
        (mockFilesystemService.getConfigJson as any).mockRejectedValue(
            new WorkerError('Get config document failed: Not Found', 404, 'Not Found')
        );
        (mockFilesystemService.saveConfigJson as any).mockResolvedValue(undefined);

        renderProvider();

        await waitFor(() =>
            expect(mockFilesystemService.saveConfigJson).toHaveBeenCalledWith(DASHBOARD_CONFIG_DOC, DEFAULT_CONFIG)
        );
        await waitFor(() => expect(screen.getByTestId('flags').textContent).toBe('true|true'));
    });

    it('fails open with defaults on a non-404 error (e.g. backend down)', async () => {
        const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
        (mockFilesystemService.getConfigJson as any).mockRejectedValue(
            new WorkerError('Get config document failed: Service Unavailable', 503, 'Service Unavailable')
        );

        renderProvider();

        await waitFor(() => expect(screen.getByTestId('flags').textContent).toBe('true|true'));
        expect(mockFilesystemService.saveConfigJson).not.toHaveBeenCalled();
        warn.mockRestore();
    });
});

describe('useDashboardConfigWriter', () => {
    const PluginProbe = () => {
        const { plugins } = useDashboardConfig();
        const { save } = useDashboardConfigWriter();
        return (
            <>
                <span data-testid="plugins">{plugins.join(',')}</span>
                <button onClick={() => void save({ chatEnabled: true, gitEnabled: true, plugins: ['tags'] }).catch(() => {})}>
                    Save
                </button>
            </>
        );
    };

    const renderPluginProbe = () =>
        render(
            <WorkerClientMockProvider mock={{ workerClient: mockFilesystemService }}>
                <DashboardConfigProvider>
                    <PluginProbe />
                </DashboardConfigProvider>
            </WorkerClientMockProvider>
        );

    beforeEach(() => {
        vi.clearAllMocks();
        (mockFilesystemService.getConfigJson as any).mockResolvedValue({ plugins: ['code-edit'] });
    });

    // Extensions and Components changes the plugin set while the page runs: the saved document is
    // also what this page reads, so the assembly follows without reloading the browser.
    it('applies the saved document to the running page', async () => {
        (mockFilesystemService.saveConfigJson as any).mockResolvedValue(undefined);

        renderPluginProbe();
        await waitFor(() => expect(screen.getByTestId('plugins').textContent).toBe('code-edit'));

        await userEvent.click(screen.getByRole('button', { name: 'Save' }));

        await waitFor(() => expect(screen.getByTestId('plugins').textContent).toBe('tags'));
        expect(mockFilesystemService.saveConfigJson)
            .toHaveBeenCalledWith(DASHBOARD_CONFIG_DOC, { chatEnabled: true, gitEnabled: true, plugins: ['tags'] });
    });

    it('keeps the configuration under the page when the write fails', async () => {
        (mockFilesystemService.saveConfigJson as any).mockRejectedValue(new Error('Service Unavailable'));

        renderPluginProbe();
        await waitFor(() => expect(screen.getByTestId('plugins').textContent).toBe('code-edit'));

        await userEvent.click(screen.getByRole('button', { name: 'Save' }));

        await waitFor(() => expect(mockFilesystemService.saveConfigJson).toHaveBeenCalled());
        expect(screen.getByTestId('plugins').textContent).toBe('code-edit');
    });

    // Rendered alone, a panel that writes the configuration has nowhere to write it.
    it('reports that a save cannot happen outside the shell', async () => {
        const { result } = renderHook(() => useDashboardConfigWriter());

        await expect(result.current.save(DEFAULT_CONFIG)).rejects.toThrow(/outside the Dashboard shell/);
    });
});

