import { act, renderHook, waitFor } from '@testing-library/react';
import { expect, it, vi } from 'vitest';
import { applyPlantUmlLayout, serializeArchDiaFile, type ArchDiaFile } from '@kiao-dashboard-kit/archdia';
import { useArchDiaDraft } from './useArchDiaDraft';

vi.mock('@kiao-dashboard-kit/archdia', async importOriginal => ({
    ...await importOriginal<typeof import('@kiao-dashboard-kit/archdia')>(),
    applyPlantUmlLayout: vi.fn(),
}));

it('keeps raw text typed while a layout for the previous source is being computed', async () => {
    const original = serializeArchDiaFile({
        sources: [{ source: 'component Review' }],
        layout: { size: { width: 200, height: 100 }, positions: { Review: { x: 50, y: 50 } } },
    });
    const { result } = renderHook(() => useArchDiaDraft(original));
    await waitFor(() => expect(result.current.archDiaFile).toBeTruthy());
    const previous = result.current.archDiaFile!;
    let finish!: (file: ArchDiaFile) => void;
    vi.mocked(applyPlantUmlLayout).mockReturnValueOnce(new Promise(resolve => { finish = resolve; }));
    act(() => { void result.current.applyPlantUmlLayout(); });
    const text = original.replace('component Review', 'component   Review');
    await act(async () => result.current.updateRawContent(text));
    await act(async () => finish(previous));
    expect(result.current.content).toBe(text);
});
