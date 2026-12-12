import { render as renderView, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, it, expect, vi, beforeEach } from 'vitest';

const navigate = vi.hoisted(() => vi.fn());
const bars = vi.hoisted(() => ({ showTab: vi.fn(), on: false as boolean }));

vi.mock('react-router-dom', () => ({
    useLocation: () => ({ pathname: '/units/abc/cadre.md', search: '', hash: '' }),
    // The menu offers the pages plugins claimed a URL prefix for — the boards — and navigating is
    // how it opens one, unless the menu names a lateral panel to open instead.
    useNavigate: () => navigate,
}));
vi.mock('src/core/files/service/ui', () => ({ useWorkerClient: () => ({}) }));
vi.mock('../../ui-foundation/theme/ThemeContext', () => ({ useTheme: () => ({ theme: 'pro-light', setTheme: vi.fn() }) }));
vi.mock('../../git/GitDiff-ctx', () => ({ useGitDiffOptional: () => null }));
vi.mock('../../config/DashboardConfig-ctx', () => ({ useDashboardConfig: () => ({ gitEnabled: false }) }));
vi.mock('./ShowMenu', () => ({ useShowMenuItems: () => [] }));
vi.mock('../toolbars/ToolBars-ctx', () => ({
    useToolBarsOptional: () => (bars.on ? { showTab: bars.showTab } : null),
}));

import { ToolsDropdown } from './ToolsDropdown';
import { AppRoutesProvider } from '../../app-routes';
import { VoiceInputProvider } from '../../ui-foundation/voice-input/VoiceInputContext';

const render = (element: React.ReactElement) => renderView(element, { wrapper: VoiceInputProvider });

/** Opens the "..." menu and clicks the entry with that label. */
const clickTool = async (label: string) => {
    await userEvent.click(screen.getByRole('button'));
    await userEvent.click(await screen.findByText(label));
};

describe('ToolsDropdown', () => {

    beforeEach(() => {
        navigate.mockClear();
        bars.showTab.mockClear();
        bars.on = false;
    });

    // Copy formats live in the file tree's "Copy as..." menu, not here.
    it('offers no copy entry', async () => {
        render(<ToolsDropdown />);
        await userEvent.click(screen.getByRole('button'));

        expect(screen.queryByText('Copy path')).toBeNull();
        expect(screen.queryByText('Copy markdown link')).toBeNull();
    });

    // The pages plugins own that are not documents of the store — the boards. They are found here
    // because they are found nowhere else: a board is not in the file browser any more, so the
    // claim of a URL prefix carries the way in to it.
    it('offers the pages a plugin claimed a URL for, and goes to one', async () => {
        render(
            <AppRoutesProvider routes={[{ prefix: '/boards', render: () => null, menu: { label: 'Boards…' } }]}>
                <ToolsDropdown />
            </AppRoutesProvider>,
        );

        await clickTool('Boards…');

        expect(navigate).toHaveBeenCalledWith('/boards');
    });

    // A page whose menu names a lateral panel opens that panel instead of navigating: the list
    // lives in the panel, and the open document stays where it is.
    it('opens the lateral panel a page menu names, without navigating', async () => {
        bars.on = true;
        render(
            <AppRoutesProvider routes={[{
                prefix: '/boards',
                render: () => null,
                menu: { label: 'Boards…', showTab: 'hybridflow-ui-boards' },
            }]}>
                <ToolsDropdown />
            </AppRoutesProvider>,
        );

        await clickTool('Boards…');

        expect(bars.showTab).toHaveBeenCalledWith('hybridflow-ui-boards');
        expect(navigate).not.toHaveBeenCalled();
    });

    // A page that says nothing about how it is reached is one arrived at by link only.
    it('offers nothing for a page that declared no menu entry', async () => {
        render(
            <AppRoutesProvider routes={[{ prefix: '/hidden', render: () => null }]}>
                <ToolsDropdown />
            </AppRoutesProvider>,
        );
        await userEvent.click(screen.getByRole('button'));

        expect(screen.queryByText('/hidden')).toBeNull();
    });
});
