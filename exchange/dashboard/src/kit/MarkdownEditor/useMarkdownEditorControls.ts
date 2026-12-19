import { useCallback, useRef, useState, type Dispatch, type RefObject, type SetStateAction } from 'react';
import { useFileViewState } from '@kiao-dashboard-core';
import type { EditorMode, MarkdownEditorBodyRef } from './MarkdownEditorBody';

export interface UseMarkdownEditorControlsOptions {
    defaultShowSource?: boolean;
    defaultShowPreview?: boolean;
    defaultEditorMode?: EditorMode;
    defaultSyncScroll?: boolean;
}

export interface MarkdownEditorBodyControlProps {
    visual: boolean;
    showSource: boolean;
    showPreview: boolean;
    editorMode: EditorMode;
    syncScroll: boolean;
    previewZoom: number;
}

export interface MarkdownEditorToolbarControlProps extends MarkdownEditorBodyControlProps {
    editorRef: RefObject<MarkdownEditorBodyRef | null>;
    setVisual: (visual: boolean) => void;
    setShowSource: (v: boolean) => void;
    setShowPreview: (v: boolean) => void;
    setEditorMode: (m: EditorMode) => void;
    setSyncScroll: (v: boolean) => void;
    setPreviewZoom: (z: number) => void;
}

export interface MarkdownEditorControls extends MarkdownEditorToolbarControlProps {
    /** Spread onto <MarkdownEditorBody> (plus value/onChange/pdfTitle/ref). */
    bodyProps: MarkdownEditorBodyControlProps;
    /** Spread onto <MarkdownEditorToolbar>. */
    toolbarProps: MarkdownEditorToolbarControlProps;
}

const defaultPanes = ({
    defaultShowSource = true,
    defaultShowPreview = true,
    defaultEditorMode = 'codemirror',
    defaultSyncScroll = true,
}: UseMarkdownEditorControlsOptions = {}): MarkdownEditorBodyControlProps => ({
    visual: false,
    showSource: defaultShowSource,
    showPreview: defaultShowPreview,
    editorMode: defaultEditorMode,
    syncScroll: defaultSyncScroll,
    previewZoom: 1,
});

const useEditorPaneControls = (
    panes: MarkdownEditorBodyControlProps,
    setPanes: Dispatch<SetStateAction<MarkdownEditorBodyControlProps>>,
): MarkdownEditorControls => {
    const editorRef = useRef<MarkdownEditorBodyRef>(null);
    const { visual, showSource, editorMode, syncScroll, previewZoom } = panes;
    const showPreview = panes.showPreview || !showSource;

    const setVisual = useCallback((visual: boolean) => setPanes(prev => ({ ...prev, visual })), [setPanes]);
    const setShowSource = useCallback((v: boolean) => setPanes(prev => {
        const showPreview = prev.showPreview || !prev.showSource;
        return { ...prev, showSource: v || !showPreview, showPreview };
    }), [setPanes]);
    const setShowPreview = useCallback((v: boolean) => setPanes(prev => ({ ...prev, showPreview: v || !prev.showSource })), [setPanes]);
    const setEditorMode = useCallback((m: EditorMode) => setPanes(prev => ({ ...prev, editorMode: m })), [setPanes]);
    const setSyncScroll = useCallback((v: boolean) => setPanes(prev => ({ ...prev, syncScroll: v })), [setPanes]);
    const setPreviewZoom = useCallback((z: number) => setPanes(prev => ({ ...prev, previewZoom: z })), [setPanes]);

    const bodyProps = { visual, showSource, showPreview, editorMode, syncScroll, previewZoom };
    const toolbarProps = {
        ...bodyProps, editorRef, setVisual, setShowSource, setShowPreview, setEditorMode, setSyncScroll, setPreviewZoom,
    };
    return { ...toolbarProps, bodyProps, toolbarProps };
};

/** Pane visibility and preview zoom are remembered for the open file. */
export const useMarkdownEditorControls = (options?: UseMarkdownEditorControlsOptions): MarkdownEditorControls => {
    const [panes, setPanes] = useFileViewState('markdown', defaultPanes(options));
    return useEditorPaneControls(panes, setPanes);
};

/** A standalone editor starts from its defaults each time it opens. */
export const useLocalMarkdownEditorControls = (options?: UseMarkdownEditorControlsOptions): MarkdownEditorControls => {
    const [panes, setPanes] = useState(() => defaultPanes(options));
    return useEditorPaneControls(panes, setPanes);
};
