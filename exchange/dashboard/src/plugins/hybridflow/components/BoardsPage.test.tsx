import React from 'react';
import { render, screen, within, waitFor } from 'src/test/render';
import userEvent from '@testing-library/user-event';
import { describe, it, expect, afterEach, beforeEach, vi } from 'vitest';
import { MemoryRouter, useLocation } from 'react-router-dom';
import { Modal, message } from 'antd';

vi.mock('../Hybridflow-ctx', () => ({ useHybridflow: () => ({ handle: null, updateBoardSummary: vi.fn() }) }));

import { BoardsPage } from './BoardsPage';
import { BoardsCatalogProvider } from '../BoardsCatalog-ctx';
import { BoardSummary, FakeHybridflowClient, HybridflowClientProvider } from '../service';
import { readBoardContent } from '../boardContent';

/** One board, as a listing answers with it. */
const board = (over: Partial<BoardSummary> & { slug: string }): BoardSummary => ({
    id: `id-${over.slug}`,
    name: over.slug,
    createdAt: '2026-01-01T00:00:00.000Z',
    updatedAt: '2026-09-01T10:00:00.000Z',
    revision: 1,
    archived: false,
    ...over,
});

let service: FakeHybridflowClient;
let user: ReturnType<typeof userEvent.setup>;

beforeEach(() => {
    user = userEvent.setup();
    service = new FakeHybridflowClient(readBoardContent({ flowNodes: [] }));
    service.boardsList = [
        board({ slug: 'major', name: 'Major', updatedAt: '2026-09-10T10:00:00.000Z' }),
        board({ slug: 'minor', name: 'Minor', updatedAt: '2026-09-01T10:00:00.000Z' }),
    ];
});

afterEach(() => {
    Modal.destroyAll();
    message.destroy();
});

/** Where the router stands, so a press that navigated is a press that shows. */
const LocationProbe: React.FC = () => {
    const { pathname } = useLocation();
    return <span data-testid="location">{pathname}</span>;
};

const renderPage = (basename = '/') => render(
    <MemoryRouter basename={basename} initialEntries={[`${basename.replace(/\/+$/, '')}/hybridflow/boards`]}>
        <HybridflowClientProvider client={service.asClient()}>
            <LocationProbe />
            <BoardsCatalogProvider><BoardsPage /></BoardsCatalogProvider>
        </HybridflowClientProvider>
    </MemoryRouter>,
);

const rows = () => screen.findAllByTestId(/board-row-/);
const chooseBoardAction = async (slug: string, name: string) => {
    const link = within(screen.getByTestId(`board-row-${slug}`)).getByRole('link');
    await user.pointer({ keys: '[MouseRight]', target: link });
    await user.click(await screen.findByRole('menuitem', { name }));
};

describe('BoardsPage', () => {
    it('opens the list menu from the keyboard', async () => {
        renderPage();
        await rows();

        const list = screen.getByRole('region', { name: 'Boards list' });
        list.focus();
        await user.keyboard('{Shift>}{F10}{/Shift}');
        expect((await screen.findAllByRole('menuitem')).map(item => item.textContent)).toEqual([
            'Paste board', 'Import board', 'Export tasks', 'Create board or folder',
        ]);
        await waitFor(() => expect(screen.getByRole('menuitem', { name: 'Paste board' })).toHaveFocus());
        await user.keyboard('{Escape}');
        expect(list).toHaveFocus();
    });

    it('lists every board alphabetically, each opening its own address', async () => {
        service.boardsList = [
            board({ slug: 'zebra', name: 'Zebra', updatedAt: '2026-09-10T10:00:00.000Z' }),
            board({ slug: 'alpha', name: 'Alpha', updatedAt: '2026-09-01T10:00:00.000Z' }),
        ];
        renderPage();

        const held = await rows();
        expect(held).toHaveLength(2);
        expect(within(held[0]).getByRole('link')).toHaveAttribute('href', '/hybridflow/boards/alpha');
        expect(within(held[0]).getByText('Alpha')).toBeInTheDocument();
        expect(within(held[0]).getByText('/alpha')).toBeInTheDocument();
        expect(within(held[1]).getByRole('link')).toHaveAttribute('href', '/hybridflow/boards/zebra');
    });

    it('renames a board and updates its address in the list', async () => {
        renderPage();
        await rows();

        await chooseBoardAction('major', 'Rename');
        const dialog = await screen.findByRole('dialog');
        expect(within(dialog).getByLabelText('Board name')).toHaveValue('Major');
        expect(within(dialog).getByRole('checkbox', { name: 'Generate ID from name' })).toBeChecked();
        const id = within(dialog).getByLabelText('Board ID');
        expect(id).toHaveValue('major');
        expect(id).toHaveAttribute('readonly');

        await user.clear(within(dialog).getByLabelText('Board name'));
        await user.type(within(dialog).getByLabelText('Board name'), 'Zebra');
        expect(id).toHaveValue('zebra');
        await user.click(within(dialog).getByRole('button', { name: 'Rename' }));

        const row = await screen.findByTestId('board-row-zebra');
        expect(within(row).getByText('Zebra')).toBeInTheDocument();
        expect(within(row).getByRole('link')).toHaveAttribute('href', '/hybridflow/boards/zebra');
        expect(service.calls).toContain('patchBoard id-major {"name":"Zebra","slug":"zebra"}');
        expect((await rows()).map(row => within(row).getByRole('link').getAttribute('href')))
            .toEqual(['/hybridflow/boards/minor', '/hybridflow/boards/zebra']);
    });

    it('refuses a rename onto a name another board has, and the board keeps its name', async () => {
        renderPage();
        await rows();

        await chooseBoardAction('minor', 'Rename');
        const dialog = await screen.findByRole('dialog');
        await user.clear(within(dialog).getByLabelText('Board name'));
        await user.type(within(dialog).getByLabelText('Board name'), 'Major');
        await user.click(within(dialog).getByRole('button', { name: 'Rename' }));

        expect(await screen.findByText('board name is taken')).toBeInTheDocument();
        expect(screen.getByLabelText('Board name')).toHaveValue('Major');
        expect(within(screen.getByTestId('board-row-minor')).getByText('Minor'))
            .toBeInTheDocument();
    });

    it('sends nothing when the rename is closed on the name the board already has', async () => {
        renderPage();
        await rows();

        await chooseBoardAction('major', 'Rename');
        const dialog = await screen.findByRole('dialog');
        await user.click(within(dialog).getByRole('button', { name: 'Rename' }));

        await waitFor(() => expect(screen.queryByRole('dialog')).not.toBeInTheDocument());
        expect(service.calls.filter(call => call.startsWith('patchBoard'))).toHaveLength(0);
    });

    it('deletes a board once the confirmation is answered, and only that board', async () => {
        renderPage();
        await rows();

        await chooseBoardAction('minor', 'Delete');
        const dialog = await screen.findByRole('dialog', { name: 'Delete “Minor”?' });
        await user.click(within(dialog).getByRole('button', { name: 'Delete' }));

        await waitFor(
            () => expect(screen.queryByTestId('board-row-minor')).not.toBeInTheDocument());
        expect(screen.getByTestId('board-row-major')).toBeInTheDocument();
        expect(service.calls).toContain('deleteBoard id-minor');
    });

    it('leaves a board alone when its delete is cancelled', async () => {
        renderPage();
        await rows();

        await chooseBoardAction('minor', 'Delete');
        const dialog = await screen.findByRole('dialog');
        await user.click(within(dialog).getByRole('button', { name: 'Cancel' }));

        await waitFor(() => expect(screen.queryByRole('dialog')).not.toBeInTheDocument());
        expect(screen.getByTestId('board-row-minor')).toBeInTheDocument();
        expect(service.calls.filter(call => call.startsWith('deleteBoard'))).toHaveLength(0);
    });

    // Made and then opened: the point of the dialog is the board you are about to work on.
    it('opens the board it just made, under the base path the application is mounted at', async () => {
        renderPage('/dashboard');
        await rows();

        await user.pointer({ keys: '[MouseRight]', target: screen.getByTestId('boards-page') });
        await user.hover(await screen.findByRole('menuitem', { name: /Create board or folder/ }));
        await user.click(await screen.findByRole('menuitem', { name: 'New board' }));
        const dialog = await screen.findByRole('dialog');
        await user.type(within(dialog).getByRole('textbox'), 'Third');
        await user.click(within(dialog).getByRole('button', { name: 'Create' }));

        await waitFor(() => expect(screen.getByTestId('location')).toHaveTextContent('/hybridflow/boards/third'));
        expect(service.calls).toContain('createBoard Third');
    });

    it('opens the actions on right-click and the board on left-click', async () => {
        renderPage();
        await rows();

        await chooseBoardAction('major', 'Rename');
        const renaming = await screen.findByRole('dialog');
        expect(screen.getByTestId('location')).toHaveTextContent('/hybridflow/boards');
        await user.click(within(renaming).getByRole('button', { name: 'Cancel' }));
        await waitFor(() => expect(screen.queryByRole('dialog')).not.toBeInTheDocument());

        await chooseBoardAction('major', 'Delete');
        const deleting = await screen.findByRole('dialog');
        expect(screen.getByTestId('location')).toHaveTextContent('/hybridflow/boards');
        await user.click(within(deleting).getByRole('button', { name: 'Cancel' }));
        await waitFor(() => expect(screen.queryByRole('dialog')).not.toBeInTheDocument());

        await user.click(within(screen.getByTestId('board-row-major')).getByRole('link'));
        expect(screen.getByTestId('location')).toHaveTextContent('/hybridflow/boards/major');
    });
});
