/** CSS highlights keep React-owned text nodes intact. */

/** The Markdown document and the manual may each highlight a passage. */
const PASSAGE_HIGHLIGHT = 'dashboard-passage';

const RESTING_RATIO = 0.3;

/** Tall passages sit nearer the top. */
const TALL_PASSAGE = 0.5;

const TALL_RATIO = 0.08;

const registry = (): HighlightRegistry | null =>
    typeof CSS !== 'undefined' && typeof Highlight !== 'undefined' && CSS.highlights ? CSS.highlights : null;

export const paintPassage = (range: Range): void => {
    const highlights = registry();
    if (!highlights) return;
    const current = highlights.get(PASSAGE_HIGHLIGHT);
    if (current) current.add(range);
    else highlights.set(PASSAGE_HIGHLIGHT, new Highlight(range));
};

export const clearPassage = (range: Range): void => {
    const highlights = registry();
    const current = highlights?.get(PASSAGE_HIGHLIGHT);
    if (!current) return;
    current.delete(range);
    if (!current.size) highlights?.delete(PASSAGE_HIGHLIGHT);
};

/** False until layout supplies a box; retry next frame. */
export const revealPassage = (scroller: HTMLElement, range: Range): boolean => {
    const passage = range.getBoundingClientRect();
    const pane = scroller.getBoundingClientRect();
    if (passage.height === 0 || pane.height === 0) return false;

    const ratio = passage.height > pane.height * TALL_PASSAGE ? TALL_RATIO : RESTING_RATIO;
    const drift = passage.top - (pane.top + pane.height * ratio);
    // Ignore subpixel drift; scrollTop clamps at pane limits.
    if (Math.abs(drift) >= 1) scroller.scrollTop += drift;
    return true;
};
