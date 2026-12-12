import { act, render, screen } from '@testing-library/react';
import { expect, it, vi } from 'vitest';
import { ActivityLogPanel } from './ActivityLogPanel';

const client = vi.hoisted(() => ({ getFileText: vi.fn<() => Promise<string>>() }));
vi.mock('@kiao-dashboard-core', () => ({
    useWorkerClient: () => client,
    useFileBrowsingPersistenceContext: () => ({ currentPath: 'work' }),
    useFileSelection: () => ({}),
    useRefreshFileList: () => vi.fn(),
}));

it('loads the saved timesheet fields before accepting input', async () => {
    let finish!: (text: string) => void;
    client.getFileText.mockReturnValueOnce(new Promise(resolve => { finish = resolve; }));
    render(<ActivityLogPanel />);
    const unit = screen.getByRole('textbox', { name: /Resource unit/ });
    const name = screen.getByRole('textbox', { name: /Resource name/ });
    expect(unit).toBeDisabled();
    expect(name).toBeDisabled();
    await act(async () => finish(JSON.stringify({ resourceUnit: 'Team', resourceName: 'Review team' })));
    expect(name).toBeEnabled();
    expect(name).toHaveValue('Review team');
    expect(unit).toHaveValue('Team');
});
