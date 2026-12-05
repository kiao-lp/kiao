import { describe, expect, it } from 'vitest';
import {
    BARS,
    DEFAULT_BAR,
    OFF,
    acceptsPlacement,
    activeTabIn,
    barSpec,
    barToShowIn,
    barsFor,
    barsOfSide,
    columnWeightsFromPixels,
    placementAfterClick,
    placementOf,
    placementsWithoutSecondCentralArea,
    tabsIn,
} from './barsModel';

const NAV = { id: 'file-navigation', defaultBar: 'left' };
const GIT = { id: 'git' };
const CLAUDE = { id: 'claude' };
const TABS = [NAV, GIT, CLAUDE];

describe('bar layout', () => {
    it('lists all bars, with the second central area only when it exists', () => {
        expect(BARS.map(bar => bar.id)).toEqual(['left', 'center', 'center-2', 'right']);
        expect(barsOfSide('left').map(bar => bar.id)).toEqual(['left']);
        expect(barsOfSide('center').map(bar => bar.id)).toEqual(['center']);
        expect(barsOfSide('center', true).map(bar => bar.id)).toEqual(['center', 'center-2']);
        expect(barSpec('right')?.side).toBe('right');
        expect(barSpec('center-2')?.side).toBe('center');
        expect(barSpec('top')).toBeUndefined();
    });

    it('offers the second central area only when it exists', () => {
        expect(barsFor(GIT).map(bar => bar.id)).toEqual(['left', 'center', 'right']);
        expect(barsFor(GIT, true).map(bar => bar.id)).toEqual(['left', 'center', 'center-2', 'right']);
        expect(acceptsPlacement(GIT, 'center-2')).toBe(false);
        expect(acceptsPlacement(GIT, 'center-2', true)).toBe(true);
        expect(placementOf({ git: 'center-2' }, GIT)).toBe('center');
        expect(placementOf({ git: 'center-2' }, GIT, true)).toBe('center-2');
    });

    it('moves panels from the second central area to the first one', () => {
        expect(placementsWithoutSecondCentralArea({ git: 'center-2', files: 'left', claude: OFF }))
            .toEqual({ git: 'center', files: 'left', claude: OFF });
    });
});

describe('placementOf', () => {
    it('uses the tab\'s default without a saved placement', () => {
        expect(placementOf({}, NAV)).toBe('left');
        expect(placementOf({}, GIT)).toBe(DEFAULT_BAR);
    });

    it('uses the saved placement', () => {
        expect(placementOf({ 'file-navigation': 'left' }, NAV)).toBe('left');
        expect(placementOf({ git: OFF }, GIT)).toBe(OFF);
    });

    it('falls back to the tab default for a saved placement in a removed bar', () => {
        expect(placementOf({ 'file-navigation': 'top' }, NAV)).toBe('left');
        expect(placementOf({ git: 'top' }, GIT)).toBe(DEFAULT_BAR);
    });
});

describe('where a tab may go', () => {
    it('offers every active bar to a panel', () => {
        expect(barsFor(GIT).map(bar => bar.id)).toEqual(['left', 'center', 'right']);
    });

    it('always accepts being taken out of the layout', () => {
        expect(acceptsPlacement(NAV, OFF)).toBe(true);
        expect(acceptsPlacement(NAV, 'left')).toBe(true);
        expect(acceptsPlacement(NAV, 'top')).toBe(false);
    });
});

describe('barToShowIn', () => {
    it('brings a tab back where it ships', () => {
        expect(barToShowIn(NAV)).toBe('left');
    });

    it('falls back to the house default for a tab that names none', () => {
        expect(barToShowIn(GIT)).toBe(DEFAULT_BAR);
    });

    // Hidden tabs still resolve to a drawable bar.
    it('finds a bar for a tab that ships out of the layout', () => {
        expect(barToShowIn({ id: 'hidden', defaultBar: OFF })).toBe(DEFAULT_BAR);
    });
});

describe('tabsIn', () => {
    it('holds the tabs placed there, in registration order', () => {
        const placements = { git: 'center', claude: 'center' };
        expect(tabsIn(TABS, placements, 'center')).toEqual([GIT, CLAUDE]);
        expect(tabsIn(TABS, placements, 'right')).toEqual([]);
        expect(tabsIn(TABS, placements, 'left')).toEqual([NAV]);
    });

    it('leaves out a tab taken out of the layout', () => {
        expect(tabsIn(TABS, { git: OFF }, 'right')).toEqual([CLAUDE]);
    });
});

describe('activeTabIn', () => {
    it('shows the first tab of a bar nobody has chosen in', () => {
        expect(activeTabIn(TABS, {}, {}, 'right')).toBe('git');
    });

    it('shows the chosen one', () => {
        expect(activeTabIn(TABS, {}, { right: 'claude' }, 'right')).toBe('claude');
    });

    // Fallback keeps the bar non-empty after a move.
    it('falls back when the chosen tab has left the bar', () => {
        expect(activeTabIn(TABS, { claude: 'left' }, { right: 'claude' }, 'right')).toBe('git');
    });

    it('has nothing to show in an empty bar', () => {
        expect(activeTabIn(TABS, {}, {}, 'center')).toBeNull();
    });
});

describe('a pinned tab', () => {
    const DOCUMENT = { id: 'document', defaultBar: 'center', pinned: true } as const;

    it('is offered only the bar it is pinned to', () => {
        expect(barsFor(DOCUMENT).map(bar => bar.id)).toEqual(['center']);
    });

    it('holds its own bar and nothing else — out of the layout refused', () => {
        expect(acceptsPlacement(DOCUMENT, 'center')).toBe(true);
        expect(acceptsPlacement(DOCUMENT, 'left')).toBe(false);
        expect(acceptsPlacement(DOCUMENT, OFF)).toBe(false);
    });

    it('stays where it is pinned whatever was arranged for it', () => {
        expect(placementOf({ document: 'left' }, DOCUMENT)).toBe('center');
        expect(placementOf({ document: OFF }, DOCUMENT)).toBe('center');
        expect(placementOf({}, DOCUMENT)).toBe('center');
    });

    it('leads the bar however late it registered', () => {
        expect(tabsIn([GIT, DOCUMENT], {}, 'center').map(tab => tab.id)).toEqual(['document']);
        expect(tabsIn([GIT, DOCUMENT], { git: 'center' }, 'center').map(tab => tab.id))
            .toEqual(['document', 'git']);
    });

    it('is brought back to its own bar when asked for', () => {
        expect(barToShowIn(DOCUMENT)).toBe('center');
    });
});

describe('placementAfterClick', () => {
    it('moves a tab to the rectangle that was clicked', () => {
        expect(placementAfterClick('right', 'left')).toBe('left');
        expect(placementAfterClick(OFF, 'right')).toBe('right');
    });

    // Clicking the current rectangle hides the tab.
    it('takes a tab out of the layout when its own rectangle is clicked', () => {
        expect(placementAfterClick('left', 'left')).toBe(OFF);
    });
});

describe('saved pixel widths', () => {
    it('recovers the three proportions and supplies a missing side width', () => {
        expect(columnWeightsFromPixels({ left: 500, right: 500 }, 1500)).toEqual({ left: 500, center: 500, right: 500 });
        expect(columnWeightsFromPixels({ right: 400 }, 1280)).toEqual({ left: 220, center: 660, right: 400 });
    });

    it('makes room for the center when the saved sides outgrow the window', () => {
        const { left, center, right } = columnWeightsFromPixels({ left: 600, right: 800 }, 1100);
        expect(center).toBe(80);
        expect(left + center + right).toBeCloseTo(1100);
        expect(left / right).toBeCloseTo(0.75);
    });
});
