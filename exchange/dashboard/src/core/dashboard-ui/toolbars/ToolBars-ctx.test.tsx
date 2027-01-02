import React from 'react';
import { describe, expect, it, beforeEach, vi } from 'vitest';
import { fireEvent, render, screen } from 'src/test/render';

// View-state stub with global preferences and existing per-document entries.
const state = vi.hoisted(() => ({
    path: 'first.md',
    files: {} as Record<string, Record<string, any>>,
    global: {} as Record<string, any>,
}));

vi.mock('src/core/view-state', async () => {
    const React = await import('react');
    const scoped = (bag: () => Record<string, any>, key: string, defaults: any) => {
        const [, bump] = React.useState(0);
        const defaultsRef = React.useRef(defaults);
        const value = { ...defaultsRef.current, ...(bag()[key] ?? {}) };
        // Setter stays stable across renders.
        const update = React.useCallback((updater: any) => {
            const previous = { ...defaultsRef.current, ...(bag()[key] ?? {}) };
            const patch = typeof updater === 'function' ? updater(previous) : updater;
            const next = { ...previous, ...patch };
            if (JSON.stringify(next) === JSON.stringify(bag()[key])) return;
            bag()[key] = next;
            bump((n: number) => n + 1);
        }, []);
        return [value, update];
    };
    return {
        useGlobalViewState: (key: string, fallback: any) => scoped(() => state.global, key, fallback),
    };
});

import { ToolBarTab, ToolBarTabRegistration, ToolBarsProvider, useToolBars } from './ToolBars-ctx';
import { ToolBarColumns } from './ToolBar-cmp';
import { CentralPanelControls, CentralStackProvider } from '../documents/CentralStack-ctx';
import { LayoutGridCmp } from './LayoutGrid-cmp';
import { SecondCentralAreaToggle } from '../application-controls/BarToggle';

const tab = (id: string, defaultBar?: string): ToolBarTab => ({
    id,
    title: id,
    defaultBar,
    render: bar => <div data-testid={`panel-${id}`}>{bar.side}</div>,
});

const NAV = tab('files', 'left');
const GIT = tab('git');
const CLAUDE = tab('claude');
/** The document as `LayoutContent` registers it: pinned to the centre, leading it. */
const DOCUMENT: ToolBarTab = { ...tab('document', 'center'), pinned: true };

const NAV_TREE = tab('nav-tree', 'left');

/** The Show menu's rectangle for one tab and one bar. */
const rectangle = (tabId: string, bar: string) => screen.getByTestId(`layout-cell-${tabId}-${bar}`);

const ShowTabButton: React.FC<{ tabId: string; target?: string }> = ({ tabId, target }) => {
    const bars = useToolBars();
    return <button data-testid={`reveal-${tabId}`} onClick={() => bars.showTab(tabId, target)}>reveal</button>;
};

/** Stands in for the banner's column switch. */
const SideToggleButton: React.FC<{ side: 'left' | 'right' | 'center' }> = ({ side }) => {
    const bars = useToolBars();
    return <button data-testid={`toggle-${side}`} onClick={() => bars.toggleSide(side)}>toggle</button>;
};

/** A move no menu offers: the pinned tab, placed by hand. */
const PlaceProbe: React.FC<{ tabId: string; placement: string }> = ({ tabId, placement }) => {
    const bars = useToolBars();
    return <button
        data-testid={`place-${tabId}-${placement}`}
        onClick={() => bars.place(tabId, placement)}
    >place</button>;
};

const ActiveProbe: React.FC<{ bar: string }> = ({ bar }) => {
    const bars = useToolBars();
    return <div data-testid={`active-${bar}`}>{bars.activeIn(bar)}</div>;
};

const pointer = (type: string, target: Element, clientX: number, pointerId = 1) => {
    const event = new MouseEvent(type, { bubbles: true, cancelable: true, clientX, button: 0 });
    Object.defineProperty(event, 'pointerId', { value: pointerId });
    Object.defineProperty(event, 'pointerType', { value: 'mouse' });
    fireEvent(target, event);
};

const sized = (element: Element, width: number) => {
    element.getBoundingClientRect = () => ({
        width, height: 0, top: 0, left: 0, right: width, bottom: 0, x: 0, y: 0, toJSON: () => ({}),
    }) as DOMRect;
};

const SecondCentralAreaButton: React.FC<{ second: boolean }> = ({ second }) => {
    const bars = useToolBars();
    return <button data-testid={`second-central-area-${second}`} onClick={() => bars.setSecondCentralArea(second)}>second</button>;
};

const ToolBarsFixture: React.FC<{ tabs?: ToolBarTab[] }> = ({ tabs = [NAV, GIT, CLAUDE] }) => (
    <ToolBarsProvider>
        {tabs.map(t => <ToolBarTabRegistration key={t.id} tab={t} />)}
        <ToolBarColumns />
        {tabs.map(t => <LayoutGridCmp key={t.id} tabId={t.id} />)}
        <ShowTabButton tabId="git" />
        <ShowTabButton tabId="nav-tree" />
        <ShowTabButton tabId="document" />
        <SecondCentralAreaToggle />
        <SideToggleButton side="left" />
        <SideToggleButton side="right" />
        <SideToggleButton side="center" />
        <PlaceProbe tabId="document" placement="left" />
        <ActiveProbe bar="center" />
        <SecondCentralAreaButton second={false} />
        <SecondCentralAreaButton second={true} />
    </ToolBarsProvider>
);

beforeEach(() => {
    state.path = 'first.md';
    state.files = {};
    state.global = {};
});

describe('the tool bars', () => {
    it('opens a tab in a specified area and keeps pinned tabs in their own area', () => {
        render(<ToolBarsProvider>
            <ToolBarTabRegistration tab={DOCUMENT} />
            <ToolBarTabRegistration tab={GIT} />
            <ToolBarColumns />
            <ShowTabButton tabId="document" target="center-2" />
            <ShowTabButton tabId="git" target="center-2" />
        </ToolBarsProvider>);

        fireEvent.click(screen.getByTestId('reveal-document'));
        expect(screen.queryByTestId('tool-bar-center-2')).toBeNull();
        fireEvent.click(screen.getByTestId('reveal-git'));
        expect(screen.getByTestId('tool-bar-center-2')).toContainElement(screen.getByTestId('panel-git'));
        expect(screen.getByTestId('tool-bar-center')).toContainElement(screen.getByTestId('panel-document'));
    });

    it('converts saved pixels to proportions and accepts pixel widths from plugins', () => {
        const third = window.innerWidth / 3;
        state.global.toolBars = { off: [], width: { left: third, right: third } };
        const Widths = () => {
            const bars = useToolBars();
            return <button onClick={() => bars.setWidth('right', third + 60)}>
                {Math.round(bars.widthOf('right'))} px
            </button>;
        };
        render(<ToolBarsProvider><Widths /></ToolBarsProvider>);
        expect(state.global.toolBars.weights.left).toBeCloseTo(third);
        expect(state.global.toolBars.weights.center).toBeCloseTo(third);
        fireEvent.click(screen.getByRole('button', { name: `${Math.round(third)} px` }));
        expect(screen.getByRole('button', { name: `${Math.round(third + 60)} px` })).toBeVisible();
        expect(state.global.toolBars.weights.left).toBeCloseTo(third);
        expect(state.global.toolBars.weights.center).toBeCloseTo(third - 60);
    });

    it('opens both side columns with their default tabs', () => {
        render(<ToolBarsFixture />);

        expect(screen.getByTestId('layout-grid-files')).toHaveAttribute('data-placement', 'left');
        expect(screen.getByTestId('tool-bar-side-left')).toContainElement(screen.getByTestId('panel-files'));
        expect(screen.getByTestId('tool-bar-side-right')).toContainElement(screen.getByTestId('panel-git'));
    });

    it('tells a tab which side it is drawn in', () => {
        render(<ToolBarsFixture />);
        expect(screen.getByTestId('panel-files')).toHaveTextContent('left');

        fireEvent.click(rectangle('files', 'right'));
        expect(screen.getByTestId('panel-files')).toHaveTextContent('right');
    });

    it('moves a tab to the rectangle that is clicked, and the bar it leaves goes with it', () => {
        render(<ToolBarsFixture />);

        fireEvent.click(rectangle('files', 'right'));

        expect(screen.getByTestId('tool-bar-side-right')).toContainElement(screen.getByTestId('panel-files'));
        expect(screen.queryByTestId('tool-bar-side-left')).toBeNull();
    });

    it('honours a saved hidden column and reveals it when a tab moves there', () => {
        state.global.toolBars = { off: ['right'] };
        render(<ToolBarsFixture />);
        expect(screen.queryByTestId('tool-bar-side-right')).toBeNull();

        fireEvent.click(rectangle('files', 'right'));

        expect(screen.getByTestId('tool-bar-side-right')).toContainElement(screen.getByTestId('panel-files'));
    });

    it('greys the rectangle a tab is in, and that rectangle is what takes it away', () => {
        render(<ToolBarsFixture />);
        expect(rectangle('files', 'left')).toHaveAttribute('aria-pressed', 'true');
        expect(rectangle('files', 'right')).toHaveAttribute('aria-pressed', 'false');

        fireEvent.click(rectangle('files', 'left'));

        expect(screen.queryByTestId('panel-files')).toBeNull();
        expect(screen.getByTestId('layout-grid-files')).toHaveAttribute('data-placement', 'off');
        // Out of the layout, no rectangle claims it.
        expect(rectangle('files', 'left')).toHaveAttribute('aria-pressed', 'false');
    });

    it('offers the tab strip only from two tabs on, so one tab costs no room', () => {
        render(<ToolBarsFixture />);
        expect(screen.getByTestId('tool-bar-left')).toHaveClass('cms-tool-bar-single');

        fireEvent.click(rectangle('git', 'left'));

        expect(screen.getByTestId('tool-bar-left')).not.toHaveClass('cms-tool-bar-single');
    });

    it('brings a tab back and switches its column on when a plugin asks for it', () => {
        render(<ToolBarsFixture />);
        fireEvent.click(rectangle('git', 'right'));
        fireEvent.click(screen.getByTestId('toggle-right'));
        expect(screen.getByTestId('layout-grid-git')).toHaveAttribute('data-placement', 'off');
        expect(screen.queryByTestId('tool-bar-side-right')).toBeNull();

        fireEvent.click(screen.getByTestId('reveal-git'));

        expect(screen.getByTestId('tool-bar-side-right')).toContainElement(screen.getByTestId('panel-git'));
    });
});

describe('tab controls', () => {
    const controls = <button data-testid="tab-control">Control</button>;

    it('keeps live controls with their tab and preserves panel state when switching away', () => {
        const Panel = () => {
            const [count, setCount] = React.useState(0);
            return <><CentralPanelControls><button onClick={() => setCount(n => n + 1)}>Increment</button></CentralPanelControls>
                <output>{count}</output></>;
        };
        render(<CentralStackProvider><ToolBarsFixture tabs={[
            { ...NAV, defaultBar: 'center', render: () => <Panel /> }, { ...GIT, defaultBar: 'center' },
        ]} /></CentralStackProvider>);
        fireEvent.click(screen.getByRole('tab', { name: 'files' }));
        const control = screen.getByRole('button', { name: 'Increment' });
        expect(control.closest('.ant-tabs-nav')).toBeInTheDocument();
        fireEvent.click(control);
        fireEvent.click(screen.getByRole('tab', { name: 'git' }));
        expect(screen.queryByRole('button', { name: 'Increment' })).toBeNull();
        fireEvent.click(screen.getByRole('tab', { name: 'files' }));
        expect(screen.getByRole('status')).toHaveTextContent('1');
        expect(screen.getByRole('button', { name: 'Increment' })).toBeVisible();
    });

    it.each(['left', 'center', 'right'])('puts controls in the %s strip after its tabs', side => {
        render(<ToolBarsFixture tabs={[{ ...GIT, defaultBar: 'off', additionalPanels: controls }]} />);
        fireEvent.click(rectangle('git', side));

        const bar = screen.getByTestId(`tool-bar-${side}`);
        const strip = bar.querySelector(':scope > .ant-tabs > .ant-tabs-nav')!;
        const extra = strip.querySelector('.ant-tabs-extra-content')!;
        expect(bar).not.toHaveClass('cms-tool-bar-single');
        expect(extra).toContainElement(screen.getByTestId('tab-control'));
        expect(strip.lastElementChild).toBe(extra);
    });

    it('shows only the active tab\'s controls when switching tabs', () => {
        render(<ToolBarsFixture tabs={[
            { ...DOCUMENT, forceRender: true, additionalPanels: controls },
            { ...GIT, additionalPanels: <button data-testid="git-control">Git control</button> },
        ]} />);
        fireEvent.click(rectangle('git', 'center'));
        const bar = screen.getByTestId('tool-bar-center');
        const labels = bar.querySelectorAll('.ant-tabs-tab');

        expect(bar).toContainElement(screen.getByTestId('tab-control'));
        expect(screen.queryByTestId('git-control')).toBeNull();

        fireEvent.click(labels[1]);

        expect(bar).toContainElement(screen.getByTestId('git-control'));
        expect(screen.queryByTestId('tab-control')).toBeNull();
        expect(bar).toContainElement(screen.getByTestId('panel-document'));

        fireEvent.click(labels[0]);

        expect(bar).toContainElement(screen.getByTestId('tab-control'));
        expect(screen.queryByTestId('git-control')).toBeNull();
    });

    it('keeps updated controls in their arranged bar without remounting its panel', () => {
        const renderPanel = () => <input aria-label="Panel draft" defaultValue="" />;
        const { rerender } = render(<ToolBarsFixture tabs={[
            { ...GIT, render: renderPanel, additionalPanels: controls },
        ]} />);
        fireEvent.click(rectangle('git', 'left'));
        fireEvent.change(screen.getByRole('textbox', { name: 'Panel draft' }), { target: { value: 'draft' } });

        rerender(<ToolBarsFixture tabs={[
            { ...GIT, render: renderPanel, additionalPanels: <button>Updated control</button> },
        ]} />);

        const bar = screen.getByTestId('tool-bar-left');
        expect(bar).toContainElement(screen.getByText('Updated control'));
        expect(screen.getByRole('textbox', { name: 'Panel draft' })).toHaveValue('draft');
        expect(screen.queryByTestId('tab-control')).toBeNull();

        rerender(<ToolBarsFixture tabs={[{ ...GIT, render: renderPanel }]} />);

        expect(bar).toHaveClass('cms-tool-bar-single');
        expect(screen.queryByText('Updated control')).toBeNull();
    });
});

describe('revealing the tree', () => {
    it('opens the column the tree ships in when it is asked for by name', () => {
        state.global.toolBars = { off: ['left'] };
        render(<ToolBarsFixture tabs={[NAV_TREE]} />);

        fireEvent.click(screen.getByTestId('reveal-nav-tree'));

        expect(screen.getByTestId('tool-bar-side-left')).toContainElement(screen.getByTestId('panel-nav-tree'));
    });
});

describe('global toolbar state', () => {
    it('keeps the arrangement when switching documents', () => {
        const { rerender } = render(<ToolBarsFixture />);
        fireEvent.click(rectangle('files', 'right'));

        state.path = 'never-seen.md';
        rerender(<ToolBarsFixture />);

        expect(screen.getByTestId('layout-grid-files')).toHaveAttribute('data-placement', 'right');
    });

    it('uses the latest arrangement when returning to a document', () => {
        const { rerender } = render(<ToolBarsFixture />);
        fireEvent.click(rectangle('files', 'right'));

        state.path = 'own.md';
        rerender(<ToolBarsFixture />);
        fireEvent.click(rectangle('files', 'left'));

        state.path = 'first.md';
        rerender(<ToolBarsFixture />);
        expect(screen.getByTestId('layout-grid-files')).toHaveAttribute('data-placement', 'left');

        state.path = 'own.md';
        rerender(<ToolBarsFixture />);
        expect(screen.getByTestId('layout-grid-files')).toHaveAttribute('data-placement', 'left');
    });

    it('ignores per-document placements and selections', () => {
        state.global.toolBars = { placement: { git: 'center' }, selected: { center: 'git' } };
        state.files[state.path] = { toolBars: { placement: { git: 'left' }, selected: { center: 'document' } } };

        render(<ToolBarsFixture tabs={[DOCUMENT, GIT]} />);

        expect(screen.getByTestId('layout-grid-git')).toHaveAttribute('data-placement', 'center');
        expect(screen.getByTestId('active-center')).toHaveTextContent('git');
    });

    it('falls back from saved top placements without rewriting them', () => {
        const saved = { placement: { files: 'top', git: 'top' } };
        state.global.toolBars = { off: [], ...saved };

        render(<ToolBarsFixture />);

        expect(screen.getByTestId('layout-grid-files')).toHaveAttribute('data-placement', 'left');
        expect(screen.getByTestId('layout-grid-git')).toHaveAttribute('data-placement', 'right');
        expect(screen.getByTestId('tool-bar-side-left')).toContainElement(screen.getByTestId('panel-files'));
        expect(screen.getByTestId('tool-bar-side-right')).toContainElement(screen.getByTestId('panel-git'));
        expect(saved.placement).toEqual({ files: 'top', git: 'top' });
    });

    it('creates no per-document entry when opening a file', () => {
        render(<ToolBarsFixture />);
        expect(state.files).toEqual({});
    });

    it('stores placement and selection only globally', () => {
        render(<ToolBarsFixture tabs={[DOCUMENT, GIT]} />);

        fireEvent.click(rectangle('git', 'center'));
        fireEvent.click(screen.getByTestId('reveal-git'));

        expect(state.global.toolBars).toMatchObject({ placement: { git: 'center' }, selected: { center: 'git' } });
        expect(state.files).toEqual({});
    });
});

describe('the centre', () => {
    // Document registered last still leads; fresh elements force rerender.
    const withDocument = () => <ToolBarsFixture tabs={[GIT, DOCUMENT]} />;

    it('draws the document alone with no tab strip, like every bar holding one tab', () => {
        render(withDocument());

        expect(screen.getByTestId('tool-bar-side-center'))
            .toContainElement(screen.getByTestId('panel-document'));
        expect(screen.getByTestId('tool-bar-center')).toHaveClass('cms-tool-bar-single');
    });

    it('takes any tab a column takes, and the document leads the strip', () => {
        render(withDocument());

        fireEvent.click(rectangle('git', 'center'));

        const bar = screen.getByTestId('tool-bar-center');
        expect(bar).not.toHaveClass('cms-tool-bar-single');
        const labels = [...bar.querySelectorAll('.ant-tabs-tab [aria-label]')]
            .map(el => el.getAttribute('aria-label'));
        expect(labels).toEqual(['document', 'git']);
        // Tabs mount on first view.
        expect(bar).toContainElement(screen.getByTestId('panel-document'));
        expect(screen.queryByTestId('panel-git')).toBeNull();

        fireEvent.click(bar.querySelectorAll('.ant-tabs-tab')[1]);

        expect(bar).toContainElement(screen.getByTestId('panel-git'));
    });

    it('refuses to move the pinned tab, even by hand', () => {
        render(withDocument());

        fireEvent.click(screen.getByTestId('place-document-left'));

        expect(screen.getByTestId('layout-grid-document')).toHaveAttribute('data-placement', 'center');
        expect(screen.getByTestId('tool-bar-side-center'))
            .toContainElement(screen.getByTestId('panel-document'));
        expect(screen.queryByTestId('tool-bar-side-left')).toBeNull();
    });

    it('is never switched off', () => {
        render(withDocument());

        fireEvent.click(screen.getByTestId('toggle-center'));

        expect(screen.getByTestId('tool-bar-side-center'))
            .toContainElement(screen.getByTestId('panel-document'));
    });

    it('keeps the selected central tab when switching documents', () => {
        const { rerender } = render(withDocument());
        fireEvent.click(rectangle('git', 'center'));
        fireEvent.click(screen.getByTestId('tool-bar-center').querySelectorAll('.ant-tabs-tab')[1]);
        expect(screen.getByTestId('active-center')).toHaveTextContent('git');

        state.path = 'never-seen.md';
        rerender(withDocument());
        expect(screen.getByTestId('active-center')).toHaveTextContent('git');

        state.path = 'first.md';
        rerender(withDocument());
        expect(screen.getByTestId('active-center')).toHaveTextContent('git');
    });
});

describe('the second central area', () => {
    it('is switched by its banner toggle, which is always offered', () => {
        render(<ToolBarsFixture />);
        const toggle = screen.getByTestId('bar-toggle-center-2');
        expect(toggle).toBeEnabled();
        expect(toggle).toHaveAccessibleName('Show the second central area');
        expect(toggle).toHaveAttribute('aria-pressed', 'false');
        expect(screen.queryByTestId('bar-toggle-center')).toBeNull();
        expect(screen.queryByTestId('tool-bar-center-2')).toBeNull();

        fireEvent.click(toggle);
        expect(screen.getByTestId('bar-toggle-center-2')).toHaveAccessibleName('Hide the second central area');
        expect(screen.getByTestId('bar-toggle-center-2')).toHaveAttribute('aria-pressed', 'true');
        expect(screen.getByTestId('tool-bar-center-2')).toBeInTheDocument();

        fireEvent.click(screen.getByTestId('bar-toggle-center-2'));
        expect(screen.queryByTestId('tool-bar-center-2')).toBeNull();
        expect(screen.getByTestId('tool-bar-center')).toBeInTheDocument();
    });

    it('adds an empty area when switched on', () => {
        render(<ToolBarsFixture />);
        expect(screen.queryByTestId('layout-cell-git-center-2')).toBeNull();

        fireEvent.click(screen.getByTestId('second-central-area-true'));

        expect(screen.getByTestId('tool-bar-center-2')).toBeInTheDocument();
        expect(screen.getByTestId('layout-cell-git-center-2')).toBeEnabled();
    });

    it('places a panel in the second area with its own strip', () => {
        render(<ToolBarsFixture />);
        fireEvent.click(screen.getByTestId('second-central-area-true'));
        fireEvent.click(rectangle('git', 'center-2'));
        fireEvent.click(rectangle('claude', 'center-2'));

        expect(screen.getByTestId('tool-bar-center-2')).toContainElement(screen.getByTestId('panel-git'));
        expect(screen.getByTestId('tool-bar-center-2')).not.toHaveClass('cms-tool-bar-single');
        expect(screen.getByTestId('layout-grid-git')).toHaveAttribute('data-placement', 'center-2');
    });

    it('sizes the areas by dragging the separator between them', () => {
        const { container } = render(<ToolBarsFixture />);
        expect(screen.queryByTestId('split-resize-center-2')).toBeNull();

        fireEvent.click(screen.getByTestId('second-central-area-true'));

        const first = container.querySelector<HTMLElement>('#centralAreas > [data-split-part="center"]')!;
        const second = container.querySelector<HTMLElement>('[data-split-part="center-2"]')!;
        expect(first.style.flexGrow).toBe('1');
        expect(second.style.flexGrow).toBe('1');

        sized(first, 500);
        sized(second, 500);
        const handle = screen.getByTestId('split-resize-center-2');
        pointer('pointerdown', handle, 0);
        pointer('pointermove', handle, 100);
        pointer('pointerup', handle, 100);

        expect(Number(first.style.flexGrow)).toBeCloseTo(1.2, 1);
        expect(Number(second.style.flexGrow)).toBeCloseTo(0.8, 1);
    });

    it('moves its panels to the first area when switched off and keeps the selected tab', () => {
        render(<ToolBarsFixture tabs={[DOCUMENT, GIT, CLAUDE]} />);
        fireEvent.click(screen.getByTestId('second-central-area-true'));
        fireEvent.click(rectangle('git', 'center'));
        fireEvent.click(screen.getByTestId('tool-bar-center').querySelectorAll('.ant-tabs-tab')[1]);
        expect(screen.getByTestId('active-center')).toHaveTextContent('git');
        fireEvent.click(rectangle('claude', 'center-2'));
        expect(screen.getByTestId('layout-grid-claude')).toHaveAttribute('data-placement', 'center-2');

        fireEvent.click(screen.getByTestId('second-central-area-false'));

        expect(screen.queryByTestId('tool-bar-center-2')).toBeNull();
        expect(screen.getByTestId('layout-grid-git')).toHaveAttribute('data-placement', 'center');
        expect(screen.getByTestId('layout-grid-claude')).toHaveAttribute('data-placement', 'center');
        expect(screen.getByTestId('active-center')).toHaveTextContent('git');
        expect(screen.getByTestId('tool-bar-center')).toContainElement(screen.getByTestId('panel-git'));
        expect(state.global.toolBars.secondCentralArea).toBe(false);
    });

    it('restores the split proportions when switched back on', () => {
        state.global.toolBars = { secondCentralArea: true };
        state.global['split:centralAreas'] = { center: 1.2, 'center-2': 0.8 };
        const { container } = render(<ToolBarsFixture tabs={[DOCUMENT, GIT]} />);
        const first = () => container.querySelector<HTMLElement>('#centralAreas > [data-split-part="center"]')!;
        const second = () => container.querySelector<HTMLElement>('[data-split-part="center-2"]')!;
        expect(first()).toHaveStyle({ flexGrow: 1.2 });
        expect(second()).toHaveStyle({ flexGrow: 0.8 });

        fireEvent.click(screen.getByTestId('second-central-area-false'));
        expect(container.querySelector('[data-split-part="center-2"]')).toBeNull();
        expect(screen.queryByTestId('split-resize-center-2')).toBeNull();

        fireEvent.click(screen.getByTestId('second-central-area-true'));
        expect(first()).toHaveStyle({ flexGrow: 1.2 });
        expect(second()).toHaveStyle({ flexGrow: 0.8 });
        expect(screen.getByTestId('split-resize-center-2')).toBeInTheDocument();
    });
});
