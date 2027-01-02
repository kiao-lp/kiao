import { render, screen, fireEvent } from '@testing-library/react';
import { vi, describe, it, expect, beforeEach } from 'vitest';

const bars = vi.hoisted(() => ({ showTab: vi.fn() }));
const resourceClient = vi.hoisted(() => ({ preparePublication: vi.fn() }));
vi.mock('../agentic-resources/Client-ctx', () => ({ useResourceClient: () => resourceClient }));

vi.mock('@kiao-dashboard-core', async () => ({
    USAGE_TAB_ID: (await import('src/core/dashboard-ui/usage/usageTabContract')).USAGE_TAB_ID,
    IconButton: (await import('src/core/ui-foundation/toolbar/IconButton')).IconButton,
    useToolBars: () => bars,
}));

import { ChatErrorNotice } from './ChatErrorNotice';

describe('ChatErrorNotice', () => {
    beforeEach(() => {
        vi.clearAllMocks();
    });

    it('renders nothing without an error', () => {
        const { container } = render(<ChatErrorNotice error={null} onDismiss={vi.fn()} />);
        expect(container).toBeEmptyDOMElement();
    });

    it('says a mid-turn complaint with no link', () => {
        render(
            <ChatErrorNotice
                error={{ code: 'cli_error', message: 'the stream stumbled' }}
                onDismiss={vi.fn()}
            />,
        );

        expect(screen.getByText('the stream stumbled')).toBeInTheDocument();
        expect(screen.queryByRole('button', { name: /usage/i })).not.toBeInTheDocument();
    });

    it('prepares the publication from the failed message', async () => {
        const publication = { agentId: 'agent-id', label: 'Example v1.2.6', commit: 'a'.repeat(40) };
        render(<ChatErrorNotice error={{ code: 'agent_package_unavailable', message: 'Git could not reach the dependency.',
            package: publication }} onDismiss={vi.fn()} />);
        fireEvent.click(screen.getByRole('button', { name: 'Prepare dependencies for Example v1.2.6' }));
        expect(resourceClient.preparePublication).toHaveBeenCalledWith(publication.agentId, publication.commit);
        expect(await screen.findByRole('status')).toHaveTextContent('Example v1.2.6 is ready');
    });

    // The one refusal with somewhere to go: a turn that never ran for want of credentials links to
    it('links a signed-out failure to the Usage tab', () => {
        render(
            <ChatErrorNotice
                error={{ code: 'not_signed_in', message: 'not logged in: run /login to add an API key' }}
                onDismiss={vi.fn()}
            />,
        );

        expect(screen.getByText('not logged in: run /login to add an API key')).toBeInTheDocument();
        fireEvent.click(screen.getByRole('button', { name: 'Open Usage to sign in' }));
        expect(bars.showTab).toHaveBeenCalledWith('chat-usage');
    });

    it('dismisses', () => {
        const onDismiss = vi.fn();
        render(
            <ChatErrorNotice error={{ code: 'cli_error', message: 'the stream stumbled' }} onDismiss={onDismiss} />,
        );

        fireEvent.click(screen.getByRole('button', { name: 'Dismiss' }));
        expect(onDismiss).toHaveBeenCalled();
    });
});
