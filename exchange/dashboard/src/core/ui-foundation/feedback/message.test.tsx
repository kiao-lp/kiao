import { act, fireEvent, screen } from '@testing-library/react';
import { expect, it, vi } from 'vitest';
import { message } from './message';

it('keeps independent alerts visible and dismisses only the message whose button is clicked', async () => {
    vi.useFakeTimers();
    try {
        await act(async () => {
            message.error('A conversation could not be prepared');
            message.warning('The chain ends here.');
        });
        await act(async () => { vi.advanceTimersByTime(30_000); });

        expect(screen.getByText('A conversation could not be prepared')).toBeVisible();
        expect(screen.getByText('The chain ends here.')).toBeVisible();
        const [closeError, closeWarning] = screen.getAllByRole('button', { name: 'Close message' });
        await act(async () => { fireEvent.click(closeError); });

        expect(screen.queryByText('A conversation could not be prepared')).not.toBeInTheDocument();
        expect(screen.getByText('The chain ends here.')).toBeVisible();
        await act(async () => { fireEvent.click(closeWarning); });
        expect(screen.queryByText('The chain ends here.')).not.toBeInTheDocument();
    } finally {
        vi.useRealTimers();
    }
});

it('adds a close button when a keyed progress message becomes an alert', async () => {
    const key = 'word-export';
    await act(async () => {
        message.open({ key, type: 'loading', content: 'Preparing Word export…', duration: 0 });
    });
    expect(screen.getByText('Preparing Word export…')).toBeVisible();
    expect(screen.queryByRole('button', { name: 'Close message' })).not.toBeInTheDocument();

    await act(async () => {
        message.open({ key, type: 'error', content: 'Word export failed' });
    });
    expect(screen.queryByText('Preparing Word export…')).not.toBeInTheDocument();
    expect(screen.getByText('Word export failed')).toBeVisible();
    await act(async () => { fireEvent.click(screen.getByRole('button', { name: 'Close message' })); });
    expect(screen.queryByText('Word export failed')).not.toBeInTheDocument();
});
