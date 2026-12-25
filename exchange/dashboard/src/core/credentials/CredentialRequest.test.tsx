import { render, screen, within } from '@testing-library/react';
import { describe, expect, it } from 'vitest';
import type { CredentialEntry } from 'kiao-worker';
import { CredentialRequest } from './CredentialRequest';

const entry: CredentialEntry = {
    id: 'key', name: 'Key', fields: [], hasSecret: false, tested: false, demand: 'declared',
};

describe('Credential request details', () => {
    it('distinguishes host and profile declarations with the same key', () => {
        render(<CredentialRequest draft={false} configured={false} entry={{ ...entry, requesters: [
            { kind: 'git', name: 'Git on the worker', purpose: 'Git may try this key.' },
            { kind: 'execution-profile', name: 'build', purpose: 'Fetch Git data.' },
        ] }} />);
        const rows = screen.getAllByRole('listitem');
        expect(rows).toHaveLength(2);
        expect(rows[0]).toHaveTextContent(/Git on the worker.*Git may try/);
        expect(rows[1]).toHaveTextContent(/Execution profile · build.*Fetch Git data/);
        expect(screen.queryByText(/No purpose/)).toBeNull();
    });

    it('keeps the source of native status checks separate from a managed Bitbucket connection', () => {
        const { rerender } = render(<CredentialRequest draft={false} configured={false} entry={{ ...entry,
            requesters: [{ kind: 'bitbucket-card', name: 'Bitbucket commit status' }],
            description: 'Check commit status for workflows.',
        }} />);
        expect(screen.getByRole('list')).toHaveTextContent('Hybridflow cards · Bitbucket commit status');
        expect(screen.queryByText(/grant/)).toBeNull();
        rerender(<CredentialRequest draft configured={false} entry={{ ...entry,
            connection: { type: 'bitbucket-cloud', authScheme: 'bitbucketBearer', mode: 'bearer' },
            requesters: [
                { kind: 'agent', id: 'a', name: 'Reviewer', integration: 'Bitbucket', purpose: 'Read pull request details.' },
                { kind: 'agent', id: 'b', name: 'Reviewer', integration: 'Bitbucket', purpose: 'Read pull request details.' },
                { kind: 'agent', id: 'c', integration: 'Other' },
            ], unavailableSources: ['agent publications'],
        }} />);
        const agents = screen.getByRole('list', { name: 'Agents declaring Bitbucket' });
        expect(within(agents).getAllByRole('listitem').map(row => row.textContent)).toEqual(['Agent · Reviewer (a)', 'Agent · Reviewer (b)']);
        expect(screen.getByRole('list', { name: 'Agents declaring Other' })).toHaveTextContent('Agent · c');
        expect(screen.getByText(/No specific operation/)).toBeVisible();
        expect(screen.getByText(/Read pull request details/)).toBeVisible();
        expect(screen.getByText(/separate grant/)).toBeVisible();
        expect(screen.getByText(/Could not check all agent publications/)).toBeVisible();
        expect(screen.queryByText(/commit status/)).toBeNull();
    });

    it('shows only current attributions, including during discovery failures', () => {
        const profile: CredentialEntry = { ...entry, requesters: [{ kind: 'pi-profile', name: 'Chat' }] };
        const { rerender } = render(<CredentialRequest draft={false} configured entry={profile} />);
        expect(screen.getByRole('list')).toHaveTextContent('Pi profile · Chat');
        rerender(<CredentialRequest draft={false} configured entry={{ ...profile, demand: 'unknown', unavailableSources: ['Pi profiles'] }} />);
        expect(screen.getByText(/Could not check Pi profiles/)).toBeVisible();
        expect(screen.queryByText(/Chat/)).toBeNull();
        rerender(<CredentialRequest draft={false} configured entry={{ ...profile, demand: 'none' }} />);
        expect(screen.getByText(/No current request.*saved values/)).toBeVisible();
        expect(screen.queryByRole('list')).toBeNull();
    });

    it('uses explicit fallbacks for missing information and retains public descriptions', () => {
        const { rerender } = render(<CredentialRequest draft={false} configured={false} entry={entry} />);
        expect(screen.getByText(/requester is unspecified/)).toBeVisible();
        expect(screen.getByText(/No purpose was provided/)).toBeVisible();
        rerender(<CredentialRequest draft={false} configured={false} entry={{ ...entry,
            requesters: [{ kind: 'harness', name: 'Codex' }], description: 'Sign in on this worker.',
        }} />);
        expect(screen.getByRole('list')).toHaveTextContent('Host sign-in · Codex');
        expect(screen.getByText('Sign in on this worker.')).toBeVisible();
    });
});
