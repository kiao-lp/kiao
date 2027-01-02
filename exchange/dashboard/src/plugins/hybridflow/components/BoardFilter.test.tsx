import { fireEvent, render, screen, within } from 'src/test/render';
import { describe, it, expect, vi } from 'vitest';
import { BoardFilter } from './BoardFilter';

/** The filter row in the document tab strip: the tags the board can be asked about, and the size it is. */

vi.mock('@kiao-dashboard-kit/capabilities', async importOriginal => ({
    ...(await importOriginal<typeof import('@kiao-dashboard-kit/capabilities')>()),
    useTagsAvailable: () => true,
    useTagsUi: () => ({
        TagChips: ({ labels }: { labels?: string[] }) => (
            <>{(labels ?? []).map(label => <span key={label} data-testid="tag-chip">{label}</span>)}</>
        ),
        TagPicker: () => null,
    }),
}));

const show = (over: Record<string, unknown> = {}) => render(
    <BoardFilter
        tags={['bug', 'ui']}
        selected={[]}
        onToggle={() => {}}
        onClear={() => {}}
        shown={3}
        total={3}
        zoom={1}
        onZoomChange={() => {}}
        {...over}
    />,
);

const zoom = () => within(screen.getByTestId('board-filter')).getByRole('button', { name: 'Zoom' });

describe('the filter row in the tab strip', () => {
    it('shows the size the board is being read at', () => {
        show({ zoom: 1.25 });

        expect(zoom()).toHaveAttribute('aria-description', '125%');
    });

    it('offers the board from a quarter of its size to a quarter past it', () => {
        show();
        fireEvent.click(zoom());

        expect(screen.getAllByRole('menuitem')
            .map(item => item.textContent)).toEqual(['25%', '50%', '70%', '80%', '90%', '100%', '125%']);
    });

    it('reports the size that was picked', () => {
        const onZoomChange = vi.fn();
        show({ onZoomChange });
        fireEvent.click(zoom());

        fireEvent.click(screen.getByRole('menuitem', { name: '50%' }));

        expect(onZoomChange).toHaveBeenCalledWith(0.5);
    });

    it('keeps the zoom where the board wears no tag', () => {
        show({ tags: [] });

        expect(screen.queryAllByTestId('board-filter-tag')).toHaveLength(0);
        expect(zoom()).toBeVisible();
    });
});
