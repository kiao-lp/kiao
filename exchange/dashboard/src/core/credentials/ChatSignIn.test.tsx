import { act, render, screen, fireEvent, waitFor } from '@testing-library/react';
import { vi, describe, it, expect, beforeEach, afterEach } from 'vitest';
import type { HarnessLoginOffer } from 'kiao-worker';
import { WorkerError } from 'kiao-worker';
import * as clipboard from 'src/core/ui-foundation/clipboard/clipboard';

const client = vi.hoisted(() => ({
    startHarnessDeviceLogin: vi.fn(),
    getHarnessDeviceLoginStatus: vi.fn(),
    cancelHarnessDeviceLogin: vi.fn(),
    submitHarnessApiKey: vi.fn(),
}));

const feedback = vi.hoisted(() => ({
    success: vi.fn(),
    error: vi.fn(),
}));

vi.mock('../files/service/ui', () => ({ useWorkerClient: () => client }));
vi.mock('../ui-foundation/feedback/message', () => ({ message: feedback }));

vi.mock('antd', async (importOriginal) => {
    const actual = await importOriginal<typeof import('antd')>();
    return {
        ...actual,
        Modal: ({ open, children, footer }: any) =>
            open ? <div data-testid="login-modal">{children}<div>{footer}</div></div> : null,
    };
});

import { ChatSignIn, DEVICE_POLL_MS } from './ChatSignIn';

const both: HarnessLoginOffer = { methods: ['device', 'api-key'], enabled: true, hostCommand: 'codex login' };
const deviceOnly: HarnessLoginOffer = { methods: ['device'], enabled: true, hostCommand: 'codex login' };
const keyOnly: HarnessLoginOffer = { methods: ['api-key'], enabled: true, hostCommand: 'codex login --with-api-key' };
const disabled: HarnessLoginOffer = { methods: ['device', 'api-key'], enabled: false, hostCommand: 'codex login' };

const PAGE = 'https://auth.meta.com/oauth/device/?code=RDSN-TCSF';

const renderSignIn = (login: HarnessLoginOffer = both) =>
    render(<ChatSignIn harness="codex" label="Codex" login={login} />);

const advanceTimers = (ms: number) => act(() => vi.advanceTimersByTimeAsync(ms));

/** Opens the dialog and flushes the device start, leaving the wait on screen. */
const openOnTheWait = async () => {
    client.startHarnessDeviceLogin.mockResolvedValue({ ok: true, url: PAGE, userCode: 'RDSN-TCSF' });
    fireEvent.click(screen.getByRole('button', { name: 'Log in to Codex' }));
    await advanceTimers(0);
};

describe('ChatSignIn', () => {
    it('signs Codex in using the shared device flow and harness-specific labels', async () => {
        vi.useFakeTimers();
        client.startHarnessDeviceLogin.mockResolvedValue({ ok: true, url: 'https://auth.openai.com/codex/device', userCode: 'ABCD-EFGHI' });
        client.getHarnessDeviceLoginStatus.mockResolvedValue({ pending: false, ok: true });
        client.cancelHarnessDeviceLogin.mockResolvedValue({ ok: true });
        render(<ChatSignIn harness="codex" label="Codex" login={both} />);
        fireEvent.click(screen.getByRole('button', { name: 'Log in to Codex' }));
        await advanceTimers(0);
        expect(client.startHarnessDeviceLogin).toHaveBeenCalledWith('codex');
        expect(screen.getByText('ABCD-EFGHI')).toBeInTheDocument();
        expect(screen.getByRole('link', { name: /Open the sign-in page/ })).toHaveAttribute('href', 'https://auth.openai.com/codex/device');
        await advanceTimers(DEVICE_POLL_MS);
        expect(client.getHarnessDeviceLoginStatus).toHaveBeenCalledWith('codex');
        expect(screen.queryByTestId('login-modal')).toBeNull();
    });

    it('offers the Codex sign-in again from the API key view', async () => {
        client.startHarnessDeviceLogin.mockResolvedValue({ ok: true, url: 'https://auth.openai.com/codex/device' });
        client.cancelHarnessDeviceLogin.mockResolvedValue({ ok: true });
        render(<ChatSignIn harness="codex" label="Codex" login={both} />);
        fireEvent.click(screen.getByRole('button', { name: 'Log in to Codex' }));
        fireEvent.click(await screen.findByRole('button', { name: 'Use an API key instead' }));
        expect(screen.getByRole('button', { name: 'Back to the Codex sign-in' })).toBeInTheDocument();
    });
    beforeEach(() => {
        vi.clearAllMocks();
    });

    afterEach(() => {
        vi.restoreAllMocks();
        vi.useRealTimers();
    });

    // button that would only ever 404.
    it('offers the host command instead of a button when signing in is disabled', () => {
        renderSignIn(disabled);

        expect(screen.queryByRole('button', { name: /log in/i })).not.toBeInTheDocument();
        expect(screen.getByText('codex login')).toBeInTheDocument();
    });

    it('shows only the disabled state when sign-in has no host command', () => {
        renderSignIn({ methods: ['device'], enabled: false });
        expect(screen.getByText('Sign-in from here is switched off.')).toBeInTheDocument();
        expect(screen.queryByRole('button')).toBeNull();
    });

    it('waits the device flow out and closes on approval', async () => {
        vi.useFakeTimers();
        client.cancelHarnessDeviceLogin.mockResolvedValue({ ok: true });
        renderSignIn();
        await openOnTheWait();

        expect(client.startHarnessDeviceLogin).toHaveBeenCalledWith('codex');
        expect(screen.getByRole('link', { name: /open the sign-in page/i })).toHaveAttribute('href', PAGE);
        expect(screen.getByText('RDSN-TCSF')).toBeInTheDocument();
        expect(screen.getByText('Waiting for approval…')).toBeInTheDocument();

        client.getHarnessDeviceLoginStatus.mockResolvedValueOnce({ pending: true, ok: false });
        await advanceTimers(DEVICE_POLL_MS);
        expect(screen.getByText('Waiting for approval…')).toBeInTheDocument();

        client.getHarnessDeviceLoginStatus.mockResolvedValueOnce({ pending: false, ok: true, message: 'Logged in.' });
        await advanceTimers(DEVICE_POLL_MS);
        expect(feedback.success).toHaveBeenCalledWith('Logged in.');
        expect(screen.queryByTestId('login-modal')).not.toBeInTheDocument();
        expect(client.cancelHarnessDeviceLogin).not.toHaveBeenCalled();
    });

    it('copies the link and the code with their respective confirmations', async () => {
        const write = vi.spyOn(clipboard, 'setClipboard').mockResolvedValue(undefined);
        client.startHarnessDeviceLogin.mockResolvedValue({ ok: true, url: PAGE, userCode: 'RDSN-TCSF' });
        renderSignIn();
        fireEvent.click(screen.getByRole('button', { name: 'Log in to Codex' }));

        fireEvent.click(await screen.findByRole('button', { name: 'Copy the sign-in link' }));
        await waitFor(() => expect(feedback.success).toHaveBeenCalledWith('Link copied'));
        fireEvent.click(screen.getByRole('button', { name: 'Copy the sign-in code' }));
        await waitFor(() => expect(feedback.success).toHaveBeenCalledWith('Code copied'));
        expect(write.mock.calls).toEqual([[PAGE], ['RDSN-TCSF']]);
    });

    it('says a refused approval and offers another start', async () => {
        vi.useFakeTimers();
        renderSignIn();
        await openOnTheWait();

        client.getHarnessDeviceLoginStatus.mockResolvedValueOnce({ pending: false, ok: false, message: 'approval denied' });
        await advanceTimers(DEVICE_POLL_MS);

        expect(screen.getByText('approval denied')).toBeInTheDocument();
        fireEvent.click(screen.getByRole('button', { name: 'Start again' }));
        await advanceTimers(0);
        expect(client.startHarnessDeviceLogin).toHaveBeenCalledTimes(2);
    });

    it('cancels the wait when the dialog is closed on it', async () => {
        vi.useFakeTimers();
        client.cancelHarnessDeviceLogin.mockResolvedValue({ ok: true });
        renderSignIn();
        await openOnTheWait();

        fireEvent.click(screen.getByRole('button', { name: 'Cancel' }));

        expect(client.cancelHarnessDeviceLogin).toHaveBeenCalledWith('codex');
        expect(screen.queryByTestId('login-modal')).not.toBeInTheDocument();
    });

    it('says a wait that ended elsewhere and offers another start', async () => {
        vi.useFakeTimers();
        renderSignIn();
        await openOnTheWait();

        client.getHarnessDeviceLoginStatus.mockRejectedValue(new WorkerError('gone', 409, 'Conflict'));
        await advanceTimers(DEVICE_POLL_MS);

        expect(screen.getByText(/ended before the approval landed/)).toBeInTheDocument();
        expect(screen.getByRole('button', { name: 'Start again' })).toBeInTheDocument();
    });

    it('polls past an unreachable service', async () => {
        vi.useFakeTimers();
        renderSignIn();
        await openOnTheWait();

        client.getHarnessDeviceLoginStatus.mockRejectedValueOnce(new Error('network down'));
        await advanceTimers(DEVICE_POLL_MS);
        expect(screen.getByText('Waiting for approval…')).toBeInTheDocument();
        expect(screen.queryByText('Sign-in failed')).not.toBeInTheDocument();

        client.getHarnessDeviceLoginStatus.mockResolvedValueOnce({ pending: false, ok: true, message: 'Logged in.' });
        await advanceTimers(DEVICE_POLL_MS);
        expect(feedback.success).toHaveBeenCalledWith('Logged in.');
    });

    it('says a start that yielded no page', async () => {
        vi.useFakeTimers();
        client.startHarnessDeviceLogin.mockResolvedValue({ ok: false, message: 'the CLI exited before printing a sign-in page' });
        renderSignIn();

        fireEvent.click(screen.getByRole('button', { name: 'Log in to Codex' }));
        await advanceTimers(0);

        expect(screen.getByText(/exited before printing a sign-in page/)).toBeInTheDocument();
        expect(screen.getByRole('button', { name: 'Start again' })).toBeInTheDocument();
    });

    it('signs in with an API key instead', async () => {
        vi.useFakeTimers();
        client.cancelHarnessDeviceLogin.mockResolvedValue({ ok: true });
        let finish!: (result: { ok: boolean; message: string }) => void;
        client.submitHarnessApiKey.mockReturnValueOnce(new Promise(resolve => { finish = resolve; }));
        renderSignIn();
        await openOnTheWait();

        fireEvent.click(screen.getByRole('button', { name: 'Use an API key instead' }));
        expect(client.cancelHarnessDeviceLogin).toHaveBeenCalledWith('codex');

        const key = screen.getByPlaceholderText('Paste the API key');
        fireEvent.change(key, { target: { value: 'the-key' } });
        const submit = screen.getByRole('button', { name: 'Log in' });
        fireEvent.click(submit);

        expect(submit).toHaveAttribute('aria-busy', 'true');
        expect(key).toBeDisabled();
        expect(screen.getByRole('button', { name: 'Cancel' })).toBeDisabled();
        expect(screen.getByRole('button', { name: 'Back to the Codex sign-in' })).toBeDisabled();
        await act(async () => { finish({ ok: true, message: 'credentials saved for provider meta' }); });
        expect(client.submitHarnessApiKey).toHaveBeenCalledWith('codex', 'the-key');
        expect(feedback.success).toHaveBeenCalledWith('credentials saved for provider meta');
        expect(screen.queryByTestId('login-modal')).not.toBeInTheDocument();
    });

    it('says a refused key and stays open for another paste', async () => {
        client.submitHarnessApiKey.mockResolvedValue({ ok: false, message: 'not a key this CLI accepts' });
        renderSignIn(keyOnly);

        fireEvent.click(screen.getByRole('button', { name: 'Log in to Codex' }));
        fireEvent.change(screen.getByPlaceholderText('Paste the API key'), { target: { value: 'wrong-key' } });
        fireEvent.click(screen.getByRole('button', { name: 'Log in' }));

        await waitFor(() => expect(screen.getByText('not a key this CLI accepts')).toBeInTheDocument());
        expect(screen.getByTestId('login-modal')).toBeInTheDocument();
        expect(feedback.success).not.toHaveBeenCalled();
    });

    // With only one shape offered, the dialog opens on it and offers no switch.
    it('opens on the one shape offered', async () => {
        renderSignIn(keyOnly);
        fireEvent.click(screen.getByRole('button', { name: 'Log in to Codex' }));
        expect(screen.getByPlaceholderText('Paste the API key')).toBeInTheDocument();
        expect(screen.queryByRole('button', { name: /meta sign-in/i })).not.toBeInTheDocument();
    });

    it('offers no key where the service advertises none', async () => {
        vi.useFakeTimers();
        renderSignIn(deviceOnly);
        await openOnTheWait();
        expect(screen.queryByRole('button', { name: /api key/i })).not.toBeInTheDocument();
    });
});
