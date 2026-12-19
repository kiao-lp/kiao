import { act, fireEvent, render, screen } from '@testing-library/react';
import { WorkerClient, WorkerClientMockProvider } from 'kiao-worker';
import { expect, it, vi } from 'vitest';
import { HarnessModelsPanel } from './HarnessModelsPanel';
import { HarnessProfilesPanel } from './HarnessProfilesPanel';

const name = 'Retry stalled turns';

it.each(['claude', 'codex', 'muse', 'vibe', 'pi'])('saves retries independently of the %s catalogue or profiles', async harness => {
    let finish!: () => void;
    const client = {
        getHarnessRetryPreferences: vi.fn().mockResolvedValue({ retryStalledTurns: false }),
        putHarnessRetryPreferences: vi.fn(() => new Promise<void>(resolve => { finish = resolve; })),
        getHarnessModelConfiguration: vi.fn().mockResolvedValue({ models: [], activeModels: [], defaultModel: '' }),
        getHarnessProfiles: vi.fn().mockResolvedValue({ version: 1, installations: [], availableInstallations: [], profiles: [] }),
        getHarnessProfileSecrets: vi.fn().mockResolvedValue([]),
    };
    render(<WorkerClientMockProvider mock={{ workerClient: client as unknown as WorkerClient }}>
        {harness === 'pi' ? <HarnessProfilesPanel /> : <HarnessModelsPanel harness={harness} />}
    </WorkerClientMockProvider>);
    const checkbox = await screen.findByRole('checkbox', { name });
    expect(client.getHarnessRetryPreferences).toHaveBeenCalledWith(harness);
    expect(checkbox).not.toBeChecked();
    fireEvent.click(checkbox);
    expect(checkbox).toBeDisabled();
    expect(checkbox).toHaveAttribute('aria-busy', 'true');
    expect(client.putHarnessRetryPreferences).toHaveBeenCalledWith(harness, { retryStalledTurns: true });
    await act(async () => { finish(); });
    expect(checkbox).toBeChecked();
    expect(checkbox).toBeEnabled();
});

it('offers reload after a failed read and keeps the last saved setting after a failed write', async () => {
    const client = {
        getHarnessRetryPreferences: vi.fn().mockRejectedValueOnce(new Error('unavailable')).mockResolvedValue({ retryStalledTurns: true }),
        putHarnessRetryPreferences: vi.fn().mockRejectedValue(new Error('unavailable')),
        getHarnessModelConfiguration: vi.fn().mockResolvedValue({
            models: [{ label: 'Model', value: 'test' }], activeModels: ['test'], defaultModel: 'test',
        }),
    };
    render(<WorkerClientMockProvider mock={{ workerClient: client as unknown as WorkerClient }}>
        <HarnessModelsPanel harness="muse" />
    </WorkerClientMockProvider>);
    fireEvent.click(await screen.findByRole('button', { name: 'Reload setting' }));
    const checkbox = await screen.findByRole('checkbox', { name });
    expect(checkbox).toBeChecked();
    fireEvent.click(checkbox);
    await screen.findByText(/Could not save the retry setting/);
    expect(client.putHarnessRetryPreferences).toHaveBeenCalledWith('muse', { retryStalledTurns: false });
    expect(checkbox).toBeEnabled();
    expect(checkbox).toBeChecked();
    expect(screen.getByRole('radio', { name: 'Use test by default' })).toBeEnabled();
});
