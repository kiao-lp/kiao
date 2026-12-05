import React, { forwardRef, useImperativeHandle, useLayoutEffect, useMemo, useRef, useState } from 'react';
import type { EditorView } from '@codemirror/view';
import type { Extension } from '@codemirror/state';
import { nanoid } from 'nanoid';
import { ConfiguredMarkdown, extractName, parentPath, useFileBrowsingPersistenceContext, useTextFragment, PassageContextMenu, SplitRow, SOURCE_LINE_ATTRIBUTE, type EditableBlock, type SplitPart, VoiceTextArea, printMarkdownToPdf, type PdfTheme, escapeKiaoDiagramCode, isKiaoDiagramRange, message } from '@kiao-dashboard-core';
import { CodeMirrorMarkdownEditor, CodeMirrorMarkdownEditorRef } from './CodeMirrorMarkdownEditor';
import { ImagePasteModal } from './ImagePasteModal';
import { ArchDiaBlockModal } from './ArchDiaBlockModal';
import { ArchDiaExtractModal } from './ArchDiaExtractModal';
import { buildFencedBlockEdit } from './fencedBlock';
import { handleMarkdownTextareaKey } from './markdownInlineFormat';
import { useImagePaste } from './useImagePaste';
import { useMarkdownScrollSync } from './useMarkdownScrollSync';
import { useCursorFromQuery } from './useCursorFromQuery';
import { anchorAtTop, restoreAnchor, type PreviewAnchor } from './previewAnchor';
import { exportMarkdownToDocx, storePathOfImage, useWorkerClient } from '@kiao-dashboard-core';

export type EditorMode = 'codemirror' | 'voice';

export interface MarkdownEditorBodyRef {
    formatTables: () => void;
    insertTable: (rows: number, cols: number) => void;
    insertRowBelow: () => void;
    insertColumnRight: () => void;
    insertBlock: (text: string) => void;
    isCursorInTable: () => boolean;
    /** Bring a 1-based source line to the top of the open panes, caret included where there is one. */
    goToLine: (line: number) => void;
    downloadPdf: (theme?: PdfTheme) => void;
    downloadDocx: (theme?: PdfTheme) => Promise<void>;
}

export type MarkdownEditorBodyProps = {
    value: string;
    /** Omit for a read-only preview. */
    onChange?: (value: string) => void;
    onSourceKeyDown?: React.KeyboardEventHandler<HTMLDivElement>;
    pdfTitle?: string;
    showSource?: boolean;
    showPreview?: boolean;
    editorMode?: EditorMode;
    syncScroll?: boolean;
    /** Preview only; the source pane is not zoomed. 1 = pane size. */
    previewZoom?: number;
    /** Only when the preview is the open document itself. Off for hosts with no URL for the content. */
    passageLinks?: boolean;
    /** Must be constant or memoized: a new value reconfigures the editor. */
    extensions?: Extension;
    /** Base folder for relative images in the preview and exports. */
    documentFolder?: string;
    /** Overrides the folder offered when pasting an image. */
    imageFolder?: string;
    imageDocumentName?: string;
    /** Use DCMS links for pasted image destinations. */
    imageLinksFromRoot?: boolean;
    /** Identifies the split and its saved widths. */
    splitId?: string;
    style?: React.CSSProperties;
};

/** Controlled source and preview. The host loads and saves the Markdown. */
export const MarkdownEditorBody = forwardRef<MarkdownEditorBodyRef, MarkdownEditorBodyProps>(
    ({
        value, onChange, onSourceKeyDown, pdfTitle, showSource = true, showPreview = true, editorMode = 'codemirror',
        syncScroll = true, previewZoom = 1, passageLinks = false, extensions, documentFolder, imageFolder,
        imageDocumentName, imageLinksFromRoot = false, splitId = 'markdown', style,
    }, ref) => {
        const editorRef = useRef<CodeMirrorMarkdownEditorRef>(null);
        const previewRef = useRef<HTMLDivElement>(null);
        const { currentFile } = useFileBrowsingPersistenceContext();
        const client = useWorkerClient();
        const exportingDocx = useRef(false);
        const [editedDiagram, setEditedDiagram] = useState<EditableBlock | null>(null);
        const [extractedDiagram, setExtractedDiagram] = useState<EditableBlock | null>(null);
        const [editorView, setEditorView] = useState<EditorView | null>(null);

        const previewVisible = showPreview || !onChange;
        const bothPanesVisible = !!onChange && showSource && showPreview;
        useMarkdownScrollSync({
            enabled: syncScroll && bothPanesVisible,
            view: editorView,
            getPreview: () => previewRef.current,
        });

        useTextFragment(previewRef, passageLinks && previewVisible);

        // Only the open document answers; gated by passageLinks.
        useCursorFromQuery(editorView, passageLinks);

        // Hold the top block across a zoom change; pixel offsets shift on relayout.
        const readAt = useRef<PreviewAnchor | null>(null);
        const rememberPlace = () => {
            const pane = previewRef.current;
            if (pane) readAt.current = anchorAtTop(pane);
        };
        const zoomOnScreen = useRef(previewZoom);
        useLayoutEffect(() => {
            const pane = previewRef.current;
            // No restore when the zoom did not change, e.g. on open.
            if (!pane || zoomOnScreen.current === previewZoom) return;
            zoomOnScreen.current = previewZoom;
            if (readAt.current) restoreAnchor(pane, readAt.current);
        }, [previewZoom]);

        useImperativeHandle(ref, () => ({
            formatTables: () => editorRef.current?.formatTables(),
            insertTable: (rows: number, cols: number) => editorRef.current?.insertTable(rows, cols),
            insertRowBelow: () => editorRef.current?.insertRowBelow(),
            insertColumnRight: () => editorRef.current?.insertColumnRight(),
            insertBlock: (text: string) => editorRef.current?.insertBlock(text),
            isCursorInTable: () => editorRef.current?.isCursorInTable() ?? false,
            goToLine: (line: number) => {
                previewRef.current
                    ?.querySelector(`[${SOURCE_LINE_ATTRIBUTE}="${line}"]`)
                    ?.scrollIntoView({ block: 'start' });
                editorRef.current?.goToLine(line);
            },
            downloadPdf: (theme?: PdfTheme) => {
                const container = previewRef.current?.querySelector('.configured-markdown-container');
                if (!container) return;
                printMarkdownToPdf(container as HTMLElement, { title: pdfTitle || 'document', theme });
            },
            downloadDocx: async (theme?: PdfTheme) => {
                if (exportingDocx.current) return;
                exportingDocx.current = true;
                const key = nanoid();
                const progress = (content: string) => message.open({ key, type: 'loading', content, duration: 0 });
                progress('Preparing Word export…');
                try {
                    // Capture this render's controlled value: pending autosaves are irrelevant.
                    const blob = await exportMarkdownToDocx(value, {
                        title: pdfTitle || 'document',
                        theme,
                        onProgress: progress,
                        loadResource: async src => {
                            if (/^(https?:|data:|blob:)/i.test(src)) {
                                const response = await fetch(src, { signal: AbortSignal.timeout(30000) });
                                if (!response.ok) throw new Error(`Image answered ${response.status}: ${src}`);
                                return response.blob();
                            }
                            return client.getFileBlob(storePathOfImage(decodeURIComponent(src), baseFolder));
                        },
                    });
                    const url = URL.createObjectURL(blob);
                    const link = document.createElement('a');
                    link.href = url;
                    link.download = `${(pdfTitle || 'document').replace(/[\\/:*?"<>|]/g, '_')}.docx`;
                    link.click();
                    setTimeout(() => URL.revokeObjectURL(url), 60000);
                    message.open({ key, type: 'success', content: 'Word document downloaded', duration: 4 });
                } catch (error) {
                    message.open({ key, type: 'error', content: `Word export failed: ${error instanceof Error ? error.message : String(error)}` });
                } finally {
                    exportingDocx.current = false;
                }
            },
        }));

        const handleTextAreaChange = (e: React.ChangeEvent<HTMLTextAreaElement>) => {
            onChange?.(e.target.value);
        };

        const documentPath = currentFile && !currentFile.isDirectory ? currentFile.path : null;
        const baseFolder = documentFolder ?? imageFolder
            ?? (documentPath ? parentPath(documentPath) : (currentFile?.path ?? ''));
        const documentName = imageDocumentName
            ?? (documentPath ? extractName(documentPath) : 'image');

        const insertMarkdown = (snippet: string) => {
            if (editorRef.current) {
                editorRef.current.insertBlock(snippet);
            } else {
                // Voice mode has no caret API: append as a trailing block
                const separator = value.trim() === '' ? '' : '\n\n';
                onChange?.(value + separator + snippet);
            }
        };

        const imagePaste = useImagePaste(imageFolder ?? baseFolder, documentName, insertMarkdown, imageLinksFromRoot);

        // plantuml/mermaid are converted in and written back as archdia.
        const blockEditors = useMemo(
            () => ({ archdia: setEditedDiagram, plantuml: setEditedDiagram, mermaid: setEditedDiagram }),
            [],
        );

        // Only archdia has a diagram to extract.
        const blockExtractors = useMemo(() => ({ archdia: setExtractedDiagram }), []);

        const replaceBlock = (block: EditableBlock, body: string, newLanguage: string) => {
            if (!onChange) return;
            // Keep kiao:diagram escaping; raw `A-->B` would close the comment.
            const writeBody = isKiaoDiagramRange(value, block.range.start)
                ? escapeKiaoDiagramCode(body)
                : body;
            const edit = buildFencedBlockEdit(value, block.range, block.language, writeBody, newLanguage);
            if (!edit) {
                message.error('The diagram block moved in the source, so the change was not applied.');
                return;
            }
            if (value.slice(edit.from, edit.to) === edit.text) return;

            // Ranged edit keeps caret, folds and one undo step.
            if (!editorRef.current?.replaceRange(edit.from, edit.to, edit.text)) {
                onChange(value.slice(0, edit.from) + edit.text + value.slice(edit.to));
            }
        };

        const handleDiagramConfirm = (body: string) => {
            const block = editedDiagram;
            setEditedDiagram(null);
            if (block) replaceBlock(block, body, 'archdia');
        };

        const handleDiagramExtract = (source: string) => {
            const block = extractedDiagram;
            setExtractedDiagram(null);
            if (block) replaceBlock(block, source, 'plantuml');
        };

        // No menu off-document: it replaces the browser menu.
        const withPassageLinks = (rendered: React.ReactElement) =>
            passageLinks && documentPath
                ? <PassageContextMenu path={documentPath}>{rendered}</PassageContextMenu>
                : rendered;

        const panes: SplitPart[] = [];
        if (onChange && showSource) panes.push({
            name: 'source',
            onKeyDown: onSourceKeyDown,
            onPasteCapture: imagePaste.onPasteCapture,
            style: { borderRight: showPreview ? '1px solid var(--border)' : 'none', overflow: 'hidden', backgroundColor: 'var(--bg)' },
            children: editorMode === 'codemirror' ? (
                <CodeMirrorMarkdownEditor
                    ref={editorRef}
                    value={value}
                    onChange={onChange}
                    onViewReady={setEditorView}
                    extensions={extensions}
                />
            ) : (
                <VoiceTextArea
                    value={value}
                    onChange={handleTextAreaChange}
                    onKeyDown={(event) => { handleMarkdownTextareaKey(event, value, onChange); }}
                    style={{
                        height: '100%',
                        width: '100%',
                        resize: 'none',
                        fontFamily: 'monospace'
                    }}
                />
            ),
        });
        if (previewVisible) panes.push({
            name: 'preview',
            ref: previewRef,
            onScroll: rememberPlace,
            style: { overflow: 'auto', padding: '20px', backgroundColor: 'var(--bg)' },
            // `zoom` inside the scroller: relayout at read size, pane keeps its column.
            children: withPassageLinks(
                <div style={{ zoom: previewZoom }}>
                    <ConfiguredMarkdown
                        documentFolder={documentFolder}
                        showCopyHtml={true}
                        // Stamped with both panes shown and with the preview alone: the table of
                        // contents navigates by source line, not only synchronized scrolling.
                        sourceLineAttributes
                        blockEditors={onChange ? blockEditors : undefined}
                        blockExtractors={onChange ? blockExtractors : undefined}
                    >
                        {value}
                    </ConfiguredMarkdown>
                </div>
            ),
        });

        return (
            <>
                <SplitRow id={splitId} style={style} parts={panes} />
                {onChange && (
                    <>
                        <ImagePasteModal {...imagePaste.modalProps} />
                        <ArchDiaBlockModal
                            block={editedDiagram}
                            onCancel={() => setEditedDiagram(null)}
                            onConfirm={handleDiagramConfirm}
                        />
                        <ArchDiaExtractModal
                            block={extractedDiagram}
                            onCancel={() => setExtractedDiagram(null)}
                            onConfirm={handleDiagramExtract}
                        />
                    </>
                )}
            </>
        );
    }
);

MarkdownEditorBody.displayName = 'MarkdownEditorBody';
