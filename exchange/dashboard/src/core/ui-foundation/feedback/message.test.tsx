import { act, fireEvent, screen, within } from '@testing-library/react';
import { actWrapper } from 'antd/lib/notification';
import { expect, it, vi } from 'vitest';
import { message } from './message';
import { notification } from './notification';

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

it('dismisses informational, success and progress messages after ten seconds', async () => {
    vi.useFakeTimers();
    try {
        const texts = ['“Wait” is waiting until 2 Jan 15:04.', '“Choose” fired one branch: Next.', 'Files deleted', 'Indexing documents…'];
        await act(async () => {
            message.info(texts[0]);
            message.open({ type: 'info', content: texts[1] });
            message.success(texts[2], 2);
            message.loading({ content: texts[3], duration: 0 });
        });
        await act(async () => { vi.advanceTimersByTime(9_999); });
        for (const text of texts) expect(screen.getByText(text)).toBeVisible();

        await act(async () => { vi.advanceTimersByTime(25); });
        for (const text of texts) expect(screen.queryByText(text)).not.toBeInTheDocument();
    } finally {
        vi.useRealTimers();
    }
});

it('gives a keyed result its own ten seconds after replacing progress', async () => {
    vi.useFakeTimers();
    const key = 'word-export';
    try {
        await act(async () => { message.loading({ key, content: 'Preparing Word export…' }); });
        await act(async () => { vi.advanceTimersByTime(9_000); });
        await act(async () => { message.success({ key, content: 'Word document downloaded' }); });

        expect(screen.queryByText('Preparing Word export…')).not.toBeInTheDocument();
        await act(async () => { vi.advanceTimersByTime(9_999); });
        expect(screen.getByText('Word document downloaded')).toBeVisible();
        await act(async () => { vi.advanceTimersByTime(25); });
        expect(screen.queryByText('Word document downloaded')).not.toBeInTheDocument();
    } finally {
        vi.useRealTimers();
    }
});

it('keeps a keyed failure visible after it replaces a timed progress message', async () => {
    const key = 'word-export';
    await act(async () => {
        message.open({ key, type: 'loading', content: 'Preparing Word export…' });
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

it('dismisses rich success notifications and keeps warnings and errors until closed', async () => {
    actWrapper(act);
    vi.useFakeTimers();
    try {
        await act(async () => {
            notification.success({ title: 'Files moved' });
            notification.warning({ title: 'File changed on disk' });
            notification.error({ title: 'Could not start the task', description: 'Prepare the agent package and try again.' });
        });
        await act(async () => { vi.advanceTimersByTime(9_999); });
        expect(screen.getByText('Files moved')).toBeVisible();

        await act(async () => { vi.advanceTimersByTime(25); });
        expect(screen.queryByText('Files moved')).not.toBeInTheDocument();
        expect(screen.getByText('File changed on disk')).toBeVisible();
        expect(screen.getByText('Prepare the agent package and try again.')).toBeVisible();
        const error = screen.getAllByRole('alert').find(notice => within(notice).queryByText('Could not start the task'))!;
        await act(async () => { fireEvent.click(within(error).getByRole('button', { name: 'Close' })); });
        expect(screen.queryByText('Could not start the task')).not.toBeInTheDocument();
        expect(screen.getByText('File changed on disk')).toBeVisible();
    } finally {
        vi.useRealTimers();
        await act(async () => { notification.destroy(); });
    }
});
