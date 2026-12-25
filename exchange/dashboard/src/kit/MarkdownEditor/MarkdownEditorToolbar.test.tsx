import { describe, it, expect, vi } from 'vitest';
import { fireEvent, render, screen } from 'src/test/render';
import { MarkdownEditorToolbar } from './MarkdownEditorToolbar';
import type { MarkdownEditorToolbarControlProps } from './useMarkdownEditorControls';

// The export modal has its own store reads; these assertions exercise the preview zoom controls.
vi.mock('./ExportModal', () => ({ ExportModal: () => null }));

// MarkdownEditorToolbar: export button and preview zoom.

const controls = (overrides: Partial<MarkdownEditorToolbarControlProps> = {}): MarkdownEditorToolbarControlProps => ({
    editorRef: { current: null },
    visual: false,
    setVisual: vi.fn(),
    showSource: true,
    setShowSource: vi.fn(),
    showPreview: true,
    setShowPreview: vi.fn(),
    editorMode: 'codemirror',
    setEditorMode: vi.fn(),
    syncScroll: true,
    setSyncScroll: vi.fn(),
    previewZoom: 1,
    setPreviewZoom: vi.fn(),
    ...overrides,
});

const previewZoom = () => screen.queryByRole('button', { name: 'Preview zoom' });

describe('the markdown toolbar', () => {
    it('switches to visual editing without changing either pane', () => {
        const props = controls({ showSource: false });
        const { rerender } = render(<MarkdownEditorToolbar {...props} />);
        const toggle = () => screen.getByRole('button', { name: 'Visual editor' });
        expect(toggle()).toHaveAttribute('aria-pressed', 'false');
        fireEvent.click(toggle());
        expect(props.setVisual).toHaveBeenCalledWith(true);
        rerender(<MarkdownEditorToolbar {...props} visual />);
        expect(toggle()).toHaveAttribute('aria-pressed', 'true');
        expect(previewZoom()).toBeNull();
        expect(screen.queryByRole('button', { name: /Show Editor|Hide Preview|Insert|Voice|Synchronized/ })).toBeNull();
        fireEvent.click(toggle());
        expect(props.setVisual).toHaveBeenLastCalledWith(false);
        expect(props.setShowSource).not.toHaveBeenCalled();
        expect(props.setShowPreview).not.toHaveBeenCalled();
    });

    it('offers only reading and export controls in read-only mode', () => {
        render(<MarkdownEditorToolbar {...controls({ visual: true })} readOnly />);
        expect(screen.queryByRole('button', { name: 'Visual editor' })).toBeNull();
        expect(screen.getByRole('button', { name: 'Export' })).toBeVisible();
        expect(previewZoom()).not.toBeNull();
    });

    it.each([
        { showSource: false, showPreview: true, lastPane: 'Hide Preview', otherPane: 'Show Editor' },
        { showSource: true, showPreview: false, lastPane: 'Hide Editor', otherPane: 'Show Preview' },
    ])('keeps the last visible pane enabled: $lastPane', ({ showSource, showPreview, lastPane, otherPane }) => {
        const props = controls({ showSource, showPreview });
        render(<MarkdownEditorToolbar {...props} />);

        const toggle = screen.getByRole('button', { name: lastPane });
        expect(toggle).toBeDisabled();
        expect(screen.getByRole('button', { name: otherPane })).toBeEnabled();
        fireEvent.click(toggle);
        expect(props.setShowSource).not.toHaveBeenCalled();
        expect(props.setShowPreview).not.toHaveBeenCalled();
    });

    it('allows either pane to be hidden when both are visible', () => {
        const props = controls();
        render(<MarkdownEditorToolbar {...props} />);

        const editor = screen.getByRole('button', { name: 'Hide Editor' });
        const preview = screen.getByRole('button', { name: 'Hide Preview' });
        expect(editor).toBeEnabled();
        expect(preview).toBeEnabled();
        fireEvent.click(editor);
        fireEvent.click(preview);
        expect(props.setShowSource).toHaveBeenCalledWith(false);
        expect(props.setShowPreview).toHaveBeenCalledWith(false);
    });

    it('offers one export button instead of separate download buttons', () => {
        render(<MarkdownEditorToolbar {...controls()} />);

        expect(screen.getByRole('button', { name: 'Export' })).toBeInTheDocument();
        expect(screen.queryByRole('button', { name: 'Download as PDF' })).toBeNull();
        expect(screen.queryByRole('button', { name: /Download as Word/ })).toBeNull();
    });

    it('offers the preview zoom, at the size the preview is being read at', () => {
        render(<MarkdownEditorToolbar {...controls({ previewZoom: 1.25 })} />);

        expect(previewZoom()).toHaveAttribute('aria-description', '125%');
    });

    it('says nothing about zoom while the preview is off', () => {
        render(<MarkdownEditorToolbar {...controls({ showPreview: false })} />);

        expect(previewZoom()).toBeNull();
    });

    it('reports the size that was picked', () => {
        const setPreviewZoom = vi.fn();
        render(<MarkdownEditorToolbar {...controls({ setPreviewZoom })} />);

        fireEvent.click(previewZoom()!);
        fireEvent.click(screen.getByRole('menuitem', { name: '150%' }));

        expect(setPreviewZoom).toHaveBeenCalledWith(1.5);
    });
});
