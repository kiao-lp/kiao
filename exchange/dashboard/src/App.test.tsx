import { render, screen, waitFor } from '@testing-library/react';
import { User, UserManager } from 'oidc-client-ts';
import { BrowserRouter, useLocation } from 'react-router-dom';
import { afterAll, afterEach, expect, it, vi } from 'vitest';
import App from './App';

vi.hoisted(() => {
    vi.stubEnv('BASE_URL', '/dashboard/');
    vi.stubEnv('VITE_NO_SECURITY', 'false');
});

const base = import.meta.env.BASE_URL.replace(/\/+$/, '');

vi.mock('./core/dashboard-ui/app/DashboardApp', () => {
    const Destination = () => {
        const { pathname, search, hash } = useLocation();
        return <output aria-label="Destination">{pathname}{search}{hash}</output>;
    };
    return {
        DashboardApp: () => <BrowserRouter basename={import.meta.env.BASE_URL}><Destination /></BrowserRouter>,
    };
});

afterEach(() => {
    window.history.replaceState(null, '', '/');
    vi.restoreAllMocks();
});
afterAll(() => vi.unstubAllEnvs());

it.each([
    ['/notes/Release%20plan.md?line=12#follow-up', '/notes/Release%20plan.md?line=12#follow-up'],
    ['/hybridflow/boards/main/flow-nodes/review', '/hybridflow/boards/main/flow-nodes/review'],
    ['?tool=configuration', '/?tool=configuration'],
])('restores %s under the Dashboard base after OIDC sign-in', async (requested, destination) => {
    const returnPath = base + requested;
    window.history.replaceState(null, '', returnPath);
    vi.spyOn(UserManager.prototype, 'getUser').mockResolvedValue(null);
    const signin = vi.spyOn(UserManager.prototype, 'signinRedirect').mockResolvedValue(undefined);
    const { unmount } = render(<App />);

    await waitFor(() => expect(signin).toHaveBeenCalledExactlyOnceWith({ state: { returnPath } }));
    unmount();

    window.history.replaceState(null, '', `${base || '/'}?code=example-code&state=example-state`);
    const callback = vi.spyOn(UserManager.prototype, 'signinCallback').mockResolvedValue(new User({
        access_token: 'test-token',
        token_type: 'Bearer',
        profile: { sub: 'test-user', iss: 'https://issuer.example.com', aud: 'dashboard', iat: 0, exp: 3600 },
        userState: signin.mock.lastCall?.[0]?.state,
    }));
    render(<App />);

    expect(await screen.findByLabelText('Destination')).toHaveTextContent(destination);
    expect(callback).toHaveBeenCalledTimes(1);
    expect(window.location.href).toBe(window.location.origin + base + destination);
});
