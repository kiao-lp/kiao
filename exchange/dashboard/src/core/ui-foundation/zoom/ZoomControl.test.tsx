import { useState } from 'react';
import { describe, it, expect, vi } from 'vitest';
import { render, screen, fireEvent } from 'src/test/render';
import { ZoomTargetProvider } from './ZoomTarget-ctx';
import { SelectedElementZoom } from './SelectedElementZoom';
import { READING_ZOOM_LEVELS, ZoomControl } from './ZoomControl';

function Preview() {
    const [zoom, setZoom] = useState(1);
    return <ZoomControl label="Preview zoom" zoom={zoom} onZoomChange={setZoom} zoomLevels={READING_ZOOM_LEVELS} />;
}

const preview = () => screen.getByRole('button', { name: 'Preview zoom' });
const target = () => screen.queryByRole('button', { name: 'Zoom the selected element' });
const guide = () => document.querySelector('.cms-zoom-guide line');

describe('ZoomControl', () => {
    it('keeps the selected element independent of the preview, including after a reset', () => {
        render(<ZoomTargetProvider>
            <div data-zoomable="">a reply</div>
            <SelectedElementZoom />
            <Preview />
        </ZoomTargetProvider>);
        expect(target()).toBeNull();
        const reply = screen.getByText('a reply');
        fireEvent.click(reply, { ctrlKey: true });
        expect(target()).toHaveAttribute('aria-description', '125%');

        fireEvent.click(preview());
        fireEvent.click(screen.getByRole('menuitem', { name: '90%' }));
        fireEvent.keyDown(target()!, { key: 'ArrowRight' });
        expect(reply).toHaveAttribute('data-cms-zoom-floating', '1.3');
        fireEvent.doubleClick(target()!);
        expect(reply).not.toHaveAttribute('data-cms-zoom-floating');
        expect(target()).toHaveAttribute('aria-description', '100%');
        expect(preview()).toHaveAttribute('aria-description', '90%');

        fireEvent.keyDown(document, { key: 'Escape' });
        expect(target()).toBeNull();
        expect(preview()).toHaveAttribute('aria-description', '90%');
    });

    it('measures horizontal travel from the press, keeps the result and consumes the release click', () => {
        render(<Preview />);
        const button = preview();
        fireEvent.pointerDown(button, { pointerId: 1, button: 0, clientX: 100, clientY: 20 });
        fireEvent.pointerMove(button, { pointerId: 1, clientX: 102, clientY: 20 });
        expect(guide()).toBeNull();
        fireEvent.pointerMove(button, { pointerId: 1, clientX: 112, clientY: 60 });
        expect(guide()).toHaveAttribute('y2', '60');
        expect(button).toHaveAttribute('aria-description', '112%');
        fireEvent.pointerMove(button, { pointerId: 1, clientX: 124, clientY: 40 });
        expect(button).toHaveAttribute('aria-description', '124%');
        fireEvent.pointerMove(button, { pointerId: 1, clientX: 88, clientY: 100 });
        fireEvent.pointerUp(button, { pointerId: 1 });
        fireEvent.click(button, { detail: 1 });
        expect(guide()).toBeNull();
        expect(button).toHaveAttribute('aria-expanded', 'false');
        expect(button).toHaveAttribute('aria-description', '88%');

        fireEvent.pointerDown(button, { pointerId: 1, button: 0 });
        fireEvent.pointerUp(button, { pointerId: 1 });
        fireEvent.click(button, { detail: 1 });
        expect(screen.getByRole('menuitem', { name: '88%' })).toHaveAttribute('aria-current', 'true');
        fireEvent.doubleClick(button);
        expect(button).toHaveAttribute('aria-description', '100%');
        expect(button).toHaveAttribute('aria-expanded', 'false');
    });

    it.each(['pointerCancel', 'lostPointerCapture'] as const)('stops on %s and respects the host limits', end => {
        render(<Preview />);
        const button = preview();
        fireEvent.pointerDown(button, { pointerId: 1, button: 0, clientX: 150 });
        fireEvent.pointerMove(button, { pointerId: 1, clientX: 350 });
        expect(button).toHaveAttribute('aria-description', '200%');
        fireEvent.pointerMove(button, { pointerId: 1, clientX: 10 });
        expect(button).toHaveAttribute('aria-description', '50%');
        fireEvent[end](button, { pointerId: 1 });
        fireEvent.pointerMove(button, { pointerId: 1, clientX: 170 });
        expect(guide()).toBeNull();
        expect(button).toHaveAttribute('aria-description', '50%');
    });

    it('leaves disabled controls and secondary button presses alone', () => {
        const change = vi.fn();
        const { rerender } = render(<ZoomControl disabled zoom={1.25} onZoomChange={change} />);
        const button = screen.getByRole('button', { name: 'Zoom' });
        fireEvent.pointerDown(button, { button: 0, clientX: 20 });
        fireEvent.pointerMove(button, { clientX: 60 });
        fireEvent.click(button);
        expect(button).toHaveAttribute('aria-expanded', 'false');
        rerender(<ZoomControl zoom={1.25} onZoomChange={change} />);
        fireEvent.pointerDown(button, { button: 2, clientX: 20 });
        fireEvent.pointerMove(button, { clientX: 60 });
        expect(guide()).toBeNull();
        expect(change).not.toHaveBeenCalled();
    });
});
