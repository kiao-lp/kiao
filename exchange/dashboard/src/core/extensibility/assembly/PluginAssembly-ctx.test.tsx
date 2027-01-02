import { act, render, screen, waitFor } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';

/** The document the shell read at startup; a save replaces it under a running page. */
const store = vi.hoisted(() => ({ plugins: ['markdown-edit'] as string[] }));

vi.mock('../../config/DashboardConfig-ctx', () => ({
    useDashboardConfig: () => ({ chatEnabled: true, gitEnabled: true, plugins: store.plugins }),
}));

vi.mock('./pluginAssembly', () => ({ loadPluginAssembly: vi.fn() }));

import { loadPluginAssembly } from './pluginAssembly';
import { PluginAssemblyProvider, usePluginAssembly } from './PluginAssembly-ctx';

const loaded = (ids: string[]) => ({ plugins: ids.map(id => ({ id })), missing: [] });

const Probe = () => {
    const { plugins } = usePluginAssembly();
    return <span data-testid="loaded">{plugins.map(plugin => plugin.id).join(',')}</span>;
};

const renderProvider = () =>
    render(<PluginAssemblyProvider><Probe /></PluginAssemblyProvider>);

beforeEach(() => {
    store.plugins = ['markdown-edit'];
    vi.mocked(loadPluginAssembly).mockImplementation(async ids => loaded(ids));
});

describe('PluginAssemblyProvider', () => {
    it('loads the plugins the store named', async () => {
        store.plugins = ['markdown-edit', 'hybridflow'];

        renderProvider();

        await waitFor(() => expect(screen.getByTestId('loaded')).toHaveTextContent('markdown-edit,hybridflow'));
    });

    // Extensions and Components switches a plugin on while the page runs: its module is imported
    // then, so its panel is there without reloading the browser.
    it('loads a plugin the store switches on while the page runs', async () => {
        const { rerender } = renderProvider();
        await waitFor(() => expect(screen.getByTestId('loaded')).toHaveTextContent('markdown-edit'));

        store.plugins = ['markdown-edit', 'code-adjacent-architecture'];
        rerender(<PluginAssemblyProvider><Probe /></PluginAssemblyProvider>);

        await waitFor(() => expect(screen.getByTestId('loaded'))
            .toHaveTextContent('markdown-edit,code-adjacent-architecture'));
        expect(loadPluginAssembly).toHaveBeenLastCalledWith(['markdown-edit', 'code-adjacent-architecture']);
    });

    it('keeps the set on screen until the next one is ready', async () => {
        const { rerender } = renderProvider();
        await waitFor(() => expect(screen.getByTestId('loaded')).toHaveTextContent('markdown-edit'));

        let finish: (value: ReturnType<typeof loaded>) => void = () => {};
        vi.mocked(loadPluginAssembly).mockReturnValueOnce(new Promise(resolve => { finish = resolve; }));
        store.plugins = ['markdown-edit', 'tags'];
        rerender(<PluginAssemblyProvider><Probe /></PluginAssemblyProvider>);

        // The module is still downloading, so the previous set stays on screen.
        expect(screen.getByTestId('loaded')).toHaveTextContent('markdown-edit');

        await act(async () => { finish(loaded(['markdown-edit', 'tags'])); });
        await waitFor(() => expect(screen.getByTestId('loaded')).toHaveTextContent('markdown-edit,tags'));
    });

    it('reports a plugin the store names and this build does not carry', async () => {
        store.plugins = ['mindmap-edit'];
        vi.mocked(loadPluginAssembly).mockResolvedValueOnce({ plugins: [], missing: ['mindmap-edit'] });

        const Missing = () => {
            const { missing } = usePluginAssembly();
            return <span data-testid="missing">{missing.join(',')}</span>;
        };
        render(<PluginAssemblyProvider><Missing /></PluginAssemblyProvider>);

        await waitFor(() => expect(screen.getByTestId('missing')).toHaveTextContent('mindmap-edit'));
    });
});
