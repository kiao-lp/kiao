import { act, renderHook, waitFor } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';

const store = vi.hoisted(() => ({
    config: { chatEnabled: true, gitEnabled: true, plugins: ['code-edit'] as string[] },
    save: vi.fn(),
}));

vi.mock('../config/DashboardConfig-ctx', () => ({
    useDashboardConfig: () => store.config,
    useDashboardConfigWriter: () => ({ save: store.save }),
}));

vi.mock('../extensibility/assembly', async importOriginal => ({
    ...(await importOriginal<typeof import('../extensibility/assembly')>()),
    usePluginAssembly: () => ({ plugins: [], missing: [] }),
}));

import { usePlugins } from './usePlugins';

beforeEach(() => {
    store.config = { chatEnabled: true, gitEnabled: true, plugins: ['code-edit'] };
    store.save.mockReset().mockResolvedValue(undefined);
});

describe('usePlugins', () => {
    it('starts from the plugins the store named', () => {
        const { result } = renderHook(() => usePlugins());

        expect(result.current.enabled).toEqual(['code-edit']);
        expect(result.current.error).toBeNull();
    });

    // The assembly follows the saved selection, so the switch has nothing to wait for but the write.
    it('saves the selection in catalogue order, whatever the click order', async () => {
        const { result } = renderHook(() => usePlugins());

        await act(async () => { await result.current.toggle('tags', true); });
        await act(async () => { await result.current.toggle('markdown-edit', true); });

        expect(store.save).toHaveBeenLastCalledWith({
            chatEnabled: true, gitEnabled: true, plugins: ['markdown-edit', 'code-edit', 'tags'],
        });
        expect(result.current.enabled).toEqual(['markdown-edit', 'code-edit', 'tags']);
        expect(result.current.error).toBeNull();
    });

    it('puts the switch back and says why when the choice cannot be saved', async () => {
        store.save.mockRejectedValueOnce(new Error('Service Unavailable'));
        const { result } = renderHook(() => usePlugins());

        await act(async () => { await result.current.toggle('tags', true); });

        await waitFor(() => expect(result.current.error).toBe('Service Unavailable'));
        expect(result.current.enabled).toEqual(['code-edit']);
        expect(result.current.saving).toBeNull();
    });

    it('reports a switch while it is being written', async () => {
        let finish: () => void = () => {};
        store.save.mockReturnValueOnce(new Promise<void>(resolve => { finish = resolve; }));
        const { result } = renderHook(() => usePlugins());

        act(() => { void result.current.toggle('tags', true); });

        await waitFor(() => expect(result.current.saving).toBe('tags'));
        await act(async () => { finish(); await Promise.resolve(); });
        expect(result.current.saving).toBeNull();
    });
});
