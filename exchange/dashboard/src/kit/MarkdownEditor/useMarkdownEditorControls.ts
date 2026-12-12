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
    showSource: boolean;
    showPreview: boolean;
    editorMode: EditorMode;
    syncScroll: boolean;
    previewZoom: number;
}

export interface MarkdownEditorToolbarControlProps {
    editorRef: RefObject<MarkdownEditorBodyRef | null>;
    showSource: boolean;
    setShowSource: (v: boolean) => void;
    showPreview: boolean;
    setShowPreview: (v: boolean) => void;
    editorMode: EditorMode;
    setEditorMode: (m: EditorMode) => void;
    syncScroll: boolean;
    setSyncScroll: (v: boolean) => void;
    previewZoom: number;
    setPreviewZoom: (z: number) => void;
}

export interface MarkdownEditorControls {
    editorRef: RefObject<MarkdownEditorBodyRef | null>;
    showSource: boolean;
    setShowSource: (v: boolean) => void;
    showPreview: boolean;
    setShowPreview: (v: boolean) => void;
    editorMode: EditorMode;
    setEditorMode: (m: EditorMode) => void;
    syncScroll: boolean;
    setSyncScroll: (v: boolean) => void;
    previewZoom: number;
    setPreviewZoom: (z: number) => void;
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
    const { showSource, editorMode, syncScroll, previewZoom } = panes;
    const showPreview = panes.showPreview || !showSource;

    const setShowSource = useCallback((v: boolean) => setPanes(prev => {
        const showPreview = prev.showPreview || !prev.showSource;
        return { ...prev, showSource: v || !showPreview, showPreview };
    }), [setPanes]);
    const setShowPreview = useCallback((v: boolean) => setPanes(prev => ({ ...prev, showPreview: v || !prev.showSource })), [setPanes]);
    const setEditorMode = useCallback((m: EditorMode) => setPanes(prev => ({ ...prev, editorMode: m })), [setPanes]);
    const setSyncScroll = useCallback((v: boolean) => setPanes(prev => ({ ...prev, syncScroll: v })), [setPanes]);
    const setPreviewZoom = useCallback((z: number) => setPanes(prev => ({ ...prev, previewZoom: z })), [setPanes]);

    return {
        editorRef,
        showSource,
        setShowSource,
        showPreview,
        setShowPreview,
        editorMode,
        setEditorMode,
        syncScroll,
        setSyncScroll,
        previewZoom,
        setPreviewZoom,
        bodyProps: { showSource, showPreview, editorMode, syncScroll, previewZoom },
        toolbarProps: {
            editorRef,
            showSource,
            setShowSource,
            showPreview,
            setShowPreview,
            editorMode,
            setEditorMode,
            syncScroll,
            setSyncScroll,
            previewZoom,
            setPreviewZoom,
        },
    };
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
